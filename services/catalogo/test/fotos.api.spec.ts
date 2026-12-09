// Tests de integración de las fotos (Fase 18) contra contracts/api/catalogo.openapi.yaml v0.4.0, con un MinIO
// desechable: pedir el pase (URLs prefirmadas), subir DIRECTO al almacenamiento, confirmar y limpiar.
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { contratoApi } from '@delivery/shared';
import { FotosService } from '../src/fotos/fotos.service';
import { PrismaClient } from '../src/generated/prisma/client';
import { bearer, crearProducto, nuevoComercio, startApp, testDb } from './support/helpers';

/** Un "WebP" mínimo: lo que importa es que empiece como uno (RIFF....WEBP). */
const webp = (relleno: number) => Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 '), Buffer.alloc(relleno, 7)]);
/** Un "JPEG" mínimo: empieza con FF D8 FF. */
const jpeg = (relleno: number) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(relleno, 7)]);

interface Destino {
  url: string;
  cabeceras: Record<string, string>;
}
interface Pase {
  subida_id: string;
  vence_en: string;
  confirmar_antes_de: string;
  grande: Destino;
  miniatura: Destino;
}

/** Lo que hace el navegador: un PUT directo al almacenamiento, con las cabeceras del pase. */
const subirA = (destino: Destino, cuerpo: Buffer, cabeceras: Record<string, string> = {}) =>
  fetch(destino.url, { method: 'PUT', headers: { ...destino.cabeceras, ...cabeceras }, body: cuerpo });

describe('Fotos de productos y comercios', () => {
  let app: INestApplication;
  let db: PrismaClient;
  const contrato = contratoApi('catalogo.openapi.yaml');

  beforeAll(async () => {
    app = await startApp();
    db = testDb();
  });

  afterAll(async () => {
    await db?.$disconnect();
    await app?.close();
  });

  const http = () => request(app.getHttpServer());
  const como = (comercio: string) => ({ Authorization: bearer(comercio) });

  const nuevoProducto = async (comercio: string) => {
    const res = await crearProducto(app, comercio);
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  const pedirPase = (comercio: string, productoId: string, cuerpo: object) =>
    http().post(`/productos/${productoId}/foto/subida`).set(como(comercio)).send(cuerpo);
  const confirmar = (comercio: string, productoId: string, subidaId: string) =>
    http().put(`/productos/${productoId}/foto`).set(como(comercio)).send({ subida_id: subidaId });

  /** El recorrido completo: pase → subir las dos → confirmar. Devuelve la respuesta de confirmar. */
  async function ponerFoto(comercio: string, productoId: string, grande = webp(2000), mini = webp(300)) {
    const pase = (await pedirPase(comercio, productoId, { tipo: 'image/webp', bytes_grande: grande.length, bytes_miniatura: mini.length })).body as Pase;
    expect((await subirA(pase.grande, grande)).status).toBe(200);
    expect((await subirA(pase.miniatura, mini)).status).toBe(200);
    return confirmar(comercio, productoId, pase.subida_id);
  }

  const esperarProblema = (res: request.Response, status: number) => {
    expect(res.status).toBe(status);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(contrato.validar('Problema', res.body)).toEqual({ ok: true });
  };

  describe('el pase (URL prefirmada)', () => {
    it('un comercio pide el pase para su producto: 201, dos URLs firmadas con las cabeceras a mandar', async () => {
      const comercio = nuevoComercio();
      const producto = await nuevoProducto(comercio);

      const res = await pedirPase(comercio, producto, { tipo: 'image/webp', bytes_grande: 2048, bytes_miniatura: 256 });

      expect(res.status).toBe(201);
      expect(contrato.validar('SubidaFoto', res.body)).toEqual({ ok: true });
      const pase = res.body as Pase;
      expect(pase.grande.url).toContain(`/productos/${producto}/${pase.subida_id}/grande.webp?`);
      expect(pase.grande.url).toContain('X-Amz-Signature=');
      expect(pase.grande.cabeceras).toEqual({ 'content-type': 'image/webp', 'cache-control': 'public, max-age=31536000, immutable' });
      const minutos = (fecha: string) => (new Date(fecha).getTime() - Date.now()) / 60_000;
      expect(minutos(pase.vence_en)).toBeGreaterThan(4);
      expect(minutos(pase.vence_en)).toBeLessThanOrEqual(5);
      expect(minutos(pase.confirmar_antes_de)).toBeGreaterThan(9);
    });

    it('el pase solo sirve para ESE archivo: otro tamaño u otro tipo → el almacenamiento lo rechaza (403)', async () => {
      const comercio = nuevoComercio();
      const producto = await nuevoProducto(comercio);
      const grande = webp(1000);
      const pase = (await pedirPase(comercio, producto, { tipo: 'image/webp', bytes_grande: grande.length, bytes_miniatura: 100 })).body as Pase;

      expect((await subirA(pase.grande, webp(1001))).status).toBe(403);
      expect((await subirA(pase.grande, grande, { 'content-type': 'text/html' })).status).toBe(403);
      expect((await subirA(pase.grande, grande)).status).toBe(200);
    });

    it('JPEG también se acepta', async () => {
      const comercio = nuevoComercio();
      const producto = await nuevoProducto(comercio);
      const grande = jpeg(1500);
      const mini = jpeg(200);

      const pase = (await pedirPase(comercio, producto, { tipo: 'image/jpeg', bytes_grande: grande.length, bytes_miniatura: mini.length })).body as Pase;
      expect(pase.grande.url).toContain('/grande.jpg?');
      await subirA(pase.grande, grande);
      await subirA(pase.miniatura, mini);

      const res = await confirmar(comercio, producto, pase.subida_id);
      expect(res.status).toBe(200);
      expect(res.body.foto.url).toMatch(/grande\.jpg$/);
    });

    it.each([
      ['un tipo que no es webp ni jpeg', { tipo: 'image/png', bytes_grande: 10, bytes_miniatura: 10 }],
      ['la grande de más de 1,5 MB', { tipo: 'image/webp', bytes_grande: 1_500_001, bytes_miniatura: 10 }],
      ['la miniatura de más de 150 KB', { tipo: 'image/webp', bytes_grande: 10, bytes_miniatura: 150_001 }],
      ['tamaño 0', { tipo: 'image/webp', bytes_grande: 0, bytes_miniatura: 10 }],
      ['un campo de más', { tipo: 'image/webp', bytes_grande: 10, bytes_miniatura: 10, clave: 'otra/ruta' }],
    ])('400 con %s', async (_caso, cuerpo) => {
      const comercio = nuevoComercio();
      esperarProblema(await pedirPase(comercio, await nuevoProducto(comercio), cuerpo), 400);
    });

    it('producto ajeno → 404; CLIENTE → 403; sin token → 401', async () => {
      const dueno = nuevoComercio();
      const producto = await nuevoProducto(dueno);
      const cuerpo = { tipo: 'image/webp', bytes_grande: 10, bytes_miniatura: 10 };

      esperarProblema(await pedirPase(nuevoComercio(), producto, cuerpo), 404);
      esperarProblema(await http().post(`/productos/${producto}/foto/subida`).set('Authorization', bearer(dueno, 'CLIENTE')).send(cuerpo), 403);
      esperarProblema(await http().post(`/productos/${producto}/foto/subida`).send(cuerpo), 401);
    });

    it('como mucho 10 subidas pendientes por comercio → la 11.ª da 429', async () => {
      const comercio = nuevoComercio();
      const producto = await nuevoProducto(comercio);
      const cuerpo = { tipo: 'image/webp', bytes_grande: 10, bytes_miniatura: 10 };
      for (let i = 0; i < 10; i++) expect((await pedirPase(comercio, producto, cuerpo)).status).toBe(201);

      esperarProblema(await pedirPase(comercio, producto, cuerpo), 429);
    });
  });

  describe('confirmar', () => {
    it('con los dos archivos bien subidos, esa es la foto: públicas, en el menú y en la búsqueda', async () => {
      const comercio = nuevoComercio();
      const producto = await nuevoProducto(comercio);
      // El menú queda en la caché antes del cambio: confirmar debe borrarla.
      await http().get(`/comercios/${comercio}/productos`);
      const grande = webp(4000);

      const res = await ponerFoto(comercio, producto, grande);

      expect(res.status).toBe(200);
      expect(contrato.validar('Producto', res.body)).toEqual({ ok: true });
      const { url, miniatura_url } = res.body.foto;
      // Cualquiera la puede ver, sin token, y se guarda en caché un año (la URL no cambia nunca).
      const foto = await fetch(url);
      expect(foto.status).toBe(200);
      expect(Buffer.from(await foto.arrayBuffer()).equals(grande)).toBe(true);
      expect(foto.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
      expect((await fetch(miniatura_url)).status).toBe(200);

      const menu = await http().get(`/comercios/${comercio}/productos`);
      expect(menu.headers['x-cache']).toBe('MISS');
      expect(menu.body.productos[0].foto).toEqual({ url, miniatura_url });
      expect(contrato.validar('Menu', menu.body)).toEqual({ ok: true });

      const busqueda = await http().get('/productos/buscar').query({ q: 'muzzarella', limite: '50' });
      expect(busqueda.body.productos.find((p: { id: string }) => p.id === producto).foto).toEqual({ url, miniatura_url });
    });

    it('un producto sin foto trae foto: null', async () => {
      const comercio = nuevoComercio();
      await nuevoProducto(comercio);

      const menu = await http().get(`/comercios/${comercio}/productos`);
      expect(menu.body.productos[0].foto).toBeNull();
    });

    it('confirmar dos veces la misma subida devuelve lo mismo', async () => {
      const comercio = nuevoComercio();
      const producto = await nuevoProducto(comercio);
      const primera = await ponerFoto(comercio, producto);
      const subida = (await db.foto.findFirstOrThrow({ where: { productoId: producto, estado: 'ACTIVA' } })).id;

      const segunda = await confirmar(comercio, producto, subida);

      expect(segunda.status).toBe(200);
      expect(segunda.body.foto).toEqual(primera.body.foto);
    });

    it('una foto nueva reemplaza a la anterior, y los archivos viejos se borran', async () => {
      const comercio = nuevoComercio();
      const producto = await nuevoProducto(comercio);
      const vieja = (await ponerFoto(comercio, producto)).body.foto;

      const nueva = (await ponerFoto(comercio, producto)).body.foto;

      expect(nueva.url).not.toBe(vieja.url);
      expect((await fetch(nueva.url)).status).toBe(200);
      expect((await fetch(vieja.url)).status).toBe(404);
      expect((await fetch(vieja.miniatura_url)).status).toBe(404);
      expect(await db.foto.count({ where: { productoId: producto } })).toBe(1);
    });

    it('si falta subir un archivo → 409, y se puede confirmar cuando termina', async () => {
      const comercio = nuevoComercio();
      const producto = await nuevoProducto(comercio);
      const grande = webp(900);
      const mini = webp(90);
      const pase = (await pedirPase(comercio, producto, { tipo: 'image/webp', bytes_grande: grande.length, bytes_miniatura: mini.length })).body as Pase;
      await subirA(pase.grande, grande);

      esperarProblema(await confirmar(comercio, producto, pase.subida_id), 409);

      await subirA(pase.miniatura, mini);
      expect((await confirmar(comercio, producto, pase.subida_id)).status).toBe(200);
    });

    it('si lo subido no es una imagen (aunque tenga el tamaño y el tipo declarados) → 422 y la subida se descarta', async () => {
      const comercio = nuevoComercio();
      const producto = await nuevoProducto(comercio);
      const trampa = Buffer.from('<html><script>alert(1)</script></html>'.padEnd(500, ' '));
      const mini = webp(90);
      const pase = (await pedirPase(comercio, producto, { tipo: 'image/webp', bytes_grande: trampa.length, bytes_miniatura: mini.length })).body as Pase;
      await subirA(pase.grande, trampa);
      await subirA(pase.miniatura, mini);

      esperarProblema(await confirmar(comercio, producto, pase.subida_id), 422);

      // Descartada: ya no se puede confirmar, y sus archivos no quedan en la bodega.
      esperarProblema(await confirmar(comercio, producto, pase.subida_id), 404);
      await app.get(FotosService).barrer();
      expect((await fetch(pase.grande.url.split('?')[0])).status).toBe(404);
      expect((await http().get(`/comercios/${comercio}/productos`)).body.productos[0].foto).toBeNull();
    });

    it('la subida de un producto no sirve para otro, ni la de otro comercio', async () => {
      const comercio = nuevoComercio();
      const a = await nuevoProducto(comercio);
      const b = await nuevoProducto(comercio);
      const pase = (await pedirPase(comercio, a, { tipo: 'image/webp', bytes_grande: 10, bytes_miniatura: 10 })).body as Pase;

      esperarProblema(await confirmar(comercio, b, pase.subida_id), 404);
      esperarProblema(await confirmar(nuevoComercio(), a, pase.subida_id), 404);
    });

    it('subida_id que no es un uuid → 400', async () => {
      const comercio = nuevoComercio();
      esperarProblema(await http().put(`/productos/${await nuevoProducto(comercio)}/foto`).set(como(comercio)).send({ subida_id: 'x' }), 400);
    });
  });

  describe('limpieza', () => {
    it('una subida sin confirmar vence: ya no se confirma, y el barrido borra sus archivos', async () => {
      const comercio = nuevoComercio();
      const producto = await nuevoProducto(comercio);
      const grande = webp(500);
      const mini = webp(50);
      const pase = (await pedirPase(comercio, producto, { tipo: 'image/webp', bytes_grande: grande.length, bytes_miniatura: mini.length })).body as Pase;
      await subirA(pase.grande, grande);
      await subirA(pase.miniatura, mini);
      await db.foto.update({ where: { id: pase.subida_id }, data: { venceEn: new Date(Date.now() - 1000) } });

      esperarProblema(await confirmar(comercio, producto, pase.subida_id), 404);
      await app.get(FotosService).barrer();

      expect(await db.foto.findUnique({ where: { id: pase.subida_id } })).toBeNull();
      expect((await fetch(pase.grande.url.split('?')[0])).status).toBe(404);
    });

    it('quitar la foto: 204, el menú vuelve a foto null y los archivos se borran (quitar dos veces también da 204)', async () => {
      const comercio = nuevoComercio();
      const producto = await nuevoProducto(comercio);
      const foto = (await ponerFoto(comercio, producto)).body.foto;

      expect((await http().delete(`/productos/${producto}/foto`).set(como(comercio))).status).toBe(204);
      expect((await http().delete(`/productos/${producto}/foto`).set(como(comercio))).status).toBe(204);

      expect((await http().get(`/comercios/${comercio}/productos`)).body.productos[0].foto).toBeNull();
      expect((await fetch(foto.url)).status).toBe(404);
    });

    it('al borrar un producto, se borran sus fotos', async () => {
      const comercio = nuevoComercio();
      const producto = await nuevoProducto(comercio);
      const foto = (await ponerFoto(comercio, producto)).body.foto;

      expect((await http().delete(`/productos/${producto}`).set(como(comercio))).status).toBe(204);

      expect((await fetch(foto.url)).status).toBe(404);
      expect(await db.foto.count({ where: { productoId: producto } })).toBe(0);
    });
  });

  describe('la foto del comercio', () => {
    const pedirPaseComercio = (comercio: string, cuerpo: object) => http().post('/comercios/me/foto/subida').set(como(comercio)).send(cuerpo);

    it('el recorrido completo, y aparece en GET /comercios/fotos (público)', async () => {
      const comercio = nuevoComercio();
      const grande = webp(3000);
      const mini = webp(200);
      const pase = (await pedirPaseComercio(comercio, { tipo: 'image/webp', bytes_grande: grande.length, bytes_miniatura: mini.length })).body as Pase;
      expect(pase.grande.url).toContain(`/comercios/${comercio}/${pase.subida_id}/grande.webp?`);
      await subirA(pase.grande, grande);
      await subirA(pase.miniatura, mini);

      const res = await http().put('/comercios/me/foto').set(como(comercio)).send({ subida_id: pase.subida_id });

      expect(res.status).toBe(200);
      expect(contrato.validar('FotoDeComercio', res.body)).toEqual({ ok: true });
      expect(res.body.comercio_id).toBe(comercio);
      const lista = await http().get('/comercios/fotos');
      expect(contrato.validar('ListaFotosDeComercios', lista.body)).toEqual({ ok: true });
      expect(lista.body.comercios).toContainEqual(res.body);
      expect((await fetch(res.body.foto.url)).status).toBe(200);
    });

    it('la subida de un producto no sirve como foto del comercio', async () => {
      const comercio = nuevoComercio();
      const pase = (await pedirPase(comercio, await nuevoProducto(comercio), { tipo: 'image/webp', bytes_grande: 10, bytes_miniatura: 10 })).body as Pase;

      esperarProblema(await http().put('/comercios/me/foto').set(como(comercio)).send({ subida_id: pase.subida_id }), 404);
    });

    it('quitarla la saca de la lista; CLIENTE → 403', async () => {
      const comercio = nuevoComercio();
      const grande = webp(100);
      const pase = (await pedirPaseComercio(comercio, { tipo: 'image/webp', bytes_grande: grande.length, bytes_miniatura: grande.length })).body as Pase;
      await subirA(pase.grande, grande);
      await subirA(pase.miniatura, grande);
      await http().put('/comercios/me/foto').set(como(comercio)).send({ subida_id: pase.subida_id });

      esperarProblema(await http().delete('/comercios/me/foto').set('Authorization', bearer(comercio, 'CLIENTE')), 403);
      expect((await http().delete('/comercios/me/foto').set(como(comercio))).status).toBe(204);

      const lista = await http().get('/comercios/fotos');
      expect(lista.body.comercios.map((c: { comercio_id: string }) => c.comercio_id)).not.toContain(comercio);
    });
  });

  describe('si el almacenamiento no responde', () => {
    let sinS3: INestApplication;

    beforeAll(async () => {
      const config = { region: 'us-east-1', bucket: 'x', accessKey: 'x', secretKey: 'x', endpoint: 'http://127.0.0.1:1', endpointPublico: 'http://127.0.0.1:1' };
      sinS3 = await startApp({ s3: config });
    });
    afterAll(async () => sinS3?.close());

    it('las subidas dan 503, pero el menú sigue funcionando', async () => {
      const comercio = nuevoComercio();
      const producto = (await crearProducto(sinS3, comercio)).body.id;

      const pase = await request(sinS3.getHttpServer())
        .post(`/productos/${producto}/foto/subida`)
        .set(como(comercio))
        .send({ tipo: 'image/webp', bytes_grande: 10, bytes_miniatura: 10 });
      esperarProblema(pase, 503);

      expect((await request(sinS3.getHttpServer()).get(`/comercios/${comercio}/productos`)).status).toBe(200);
    });
  });
});
