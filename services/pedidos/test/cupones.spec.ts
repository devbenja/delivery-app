// Cupones (contracts/api/pedidos.openapi.yaml v0.9.0, docs/adr/018-cupones.md): descuentos con límites de uso
// que no se pueden burlar, ni siquiera pidiendo a la vez el último uso.
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { contratoApi, contratoEventos } from '@delivery/shared';
import { bearer, crearPedido, ENVIO_CENTAVOS, pedidoValido, startApp, testDb } from './support/helpers';

const api = contratoApi('pedidos.openapi.yaml');
const eventos = contratoEventos('pedidos.asyncapi.yaml');

/** El subtotal de `pedidoValido`: 2 × 1250 + 800. */
const SUBTOTAL = 3300;
const enUnaHora = () => new Date(Date.now() + 3_600_000).toISOString();
const haceUnaHora = () => new Date(Date.now() - 3_600_000).toISOString();
let secuencia = 0;
/** Un código que no choca con los de otros tests. */
const codigoNuevo = (prefijo = 'PRUEBA') => `${prefijo}-${Date.now().toString(36).toUpperCase()}${(secuencia++).toString(36).toUpperCase()}`.slice(0, 20);

type Cupon = { id: string; codigo: string; comercio_id: string | null; usos: number; activo: boolean; limite_por_cliente: number; minimo_compra_centavos: number; tope_centavos: number | null };

describe('Cupones (v0.9.0)', () => {
  let app: INestApplication;
  const db = testDb();

  beforeAll(async () => {
    app = await startApp();
  });

  afterAll(async () => {
    await app?.close();
    await db.$disconnect();
  });

  const http = () => request(app.getHttpServer());
  const comoComercio = (id: string) => bearer(id, 'COMERCIO');
  const comoAdmin = () => bearer(randomUUID(), 'ADMIN');

  function crearCupon(autorizacion: string, cuerpo: Record<string, unknown> = {}) {
    return http()
      .post('/cupones')
      .set('Authorization', autorizacion)
      .send({ codigo: codigoNuevo(), descripcion: '20 % en tu pedido', tipo: 'PORCENTAJE', valor: 20, vigente_hasta: enUnaHora(), limite_usos: 100, ...cuerpo });
  }

  async function cuponOk(comercioId: string | null, cuerpo: Record<string, unknown> = {}): Promise<Cupon> {
    const res = await (comercioId ? crearCupon(comoComercio(comercioId), cuerpo) : crearCupon(comoAdmin(), cuerpo));
    if (res.status !== 201) throw new Error(`POST /cupones respondió ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body as Cupon;
  }

  /** Un pedido válido de `clienteId` en `comercioId`, con el cupón. */
  async function pedirCon(codigo: string | undefined, comercioId: ReturnType<typeof randomUUID>, clienteId = randomUUID()) {
    const cuerpo = { ...(await pedidoValido(clienteId, { comercioId })), ...(codigo ? { codigo_cupon: codigo } : {}) };
    return crearPedido(app, cuerpo);
  }

  const usosDe = async (id: string) => (await db.cupon.findUniqueOrThrow({ where: { id } })).usos;

  const validar = (codigo: string, comercioId: string, subtotal = SUBTOTAL, clienteId = randomUUID()) =>
    http().post('/cupones/validar').set('Authorization', bearer(clienteId)).send({ codigo, comercio_id: comercioId, subtotal_centavos: subtotal });

  describe('gestión', () => {
    it('un COMERCIO crea un cupón de su negocio: el código queda en mayúsculas, sin usos y activo', async () => {
      const comercio = randomUUID();
      const codigo = codigoNuevo('vigoron').toLowerCase();
      const res = await crearCupon(comoComercio(comercio), { codigo }).expect(201);

      expect(api.validar('Cupon', res.body)).toEqual({ ok: true });
      expect(res.body).toMatchObject({ codigo: codigo.toUpperCase(), comercio_id: comercio, usos: 0, activo: true, limite_por_cliente: 1, minimo_compra_centavos: 0, tope_centavos: null });
    });

    it('un COMERCIO no crea cupones de otro comercio; CLIENTE y REPARTIDOR no crean cupones', async () => {
      await crearCupon(comoComercio(randomUUID()), { comercio_id: randomUUID() }).expect(403);
      await crearCupon(bearer(randomUUID())).expect(403);
      await crearCupon(bearer(randomUUID(), 'REPARTIDOR')).expect(403);
    });

    it('un ADMIN crea cupones de la plataforma (sin comercio) o de un comercio', async () => {
      const plataforma = await cuponOk(null);
      expect(plataforma.comercio_id).toBeNull();
      const comercio = randomUUID();
      expect((await crearCupon(comoAdmin(), { comercio_id: comercio }).expect(201)).body.comercio_id).toBe(comercio);
    });

    it('el código es único en toda la plataforma, sin importar mayúsculas → 409', async () => {
      const { codigo } = await cuponOk(randomUUID());
      await crearCupon(comoComercio(randomUUID()), { codigo: codigo.toLowerCase() }).expect(409);
    });

    it.each([
      ['un porcentaje mayor que 100', { valor: 101 }],
      ['un tope en un monto fijo', { tipo: 'MONTO_FIJO', valor: 5000, tope_centavos: 1000 }],
      ['una vigencia que termina antes de empezar', { vigente_desde: enUnaHora(), vigente_hasta: haceUnaHora() }],
      ['una vigencia que ya terminó', { vigente_hasta: haceUnaHora() }],
      ['un código con espacios', { codigo: 'DOS PALABRAS' }],
      ['un campo de más', { usos: 5 }],
    ])('rechaza %s → 400', async (_, cuerpo) => {
      const res = await crearCupon(comoComercio(randomUUID()), cuerpo).expect(400);
      expect(api.validar('Problema', res.body)).toEqual({ ok: true });
    });

    it('el COMERCIO lista solo los suyos; el ADMIN, todos; el CLIENTE no', async () => {
      const comercio = randomUUID();
      const mio = await cuponOk(comercio);
      const ajeno = await cuponOk(randomUUID());

      const suyos = (await http().get('/cupones').set('Authorization', comoComercio(comercio)).expect(200)).body;
      expect(suyos.cupones.map((c: Cupon) => c.id)).toEqual([mio.id]);
      const todos = (await http().get('/cupones').set('Authorization', comoAdmin()).expect(200)).body;
      expect(todos.cupones.map((c: Cupon) => c.id)).toEqual(expect.arrayContaining([mio.id, ajeno.id]));
      for (const c of todos.cupones) expect(api.validar('Cupon', c)).toEqual({ ok: true });
      await http().get('/cupones').set('Authorization', bearer(randomUUID())).expect(403);
    });

    it('desactivar: el dueño o un ADMIN; repetirlo responde igual; un comercio ajeno → 404', async () => {
      const comercio = randomUUID();
      const cupon = await cuponOk(comercio);
      const desactivar = (id: string, autorizacion: string) => http().post(`/cupones/${id}/desactivar`).set('Authorization', autorizacion);

      await desactivar(cupon.id, comoComercio(randomUUID())).expect(404);
      expect((await desactivar(cupon.id, comoComercio(comercio)).expect(200)).body.activo).toBe(false);
      expect((await desactivar(cupon.id, comoComercio(comercio)).expect(200)).body.activo).toBe(false);
      expect((await desactivar((await cuponOk(randomUUID())).id, comoAdmin()).expect(200)).body.activo).toBe(false);
      await desactivar(randomUUID(), comoAdmin()).expect(404);
      await desactivar('no-es-un-uuid', comoAdmin()).expect(400);
      await desactivar(cupon.id, bearer(randomUUID())).expect(403);
    });
  });

  describe('validar (sin reservar)', () => {
    it('calcula el descuento: porcentaje hacia abajo, con tope; un monto fijo no pasa de los productos', async () => {
      const comercio = randomUUID();
      const veinte = await cuponOk(comercio, { valor: 15 });
      const conTope = await cuponOk(comercio, { valor: 50, tope_centavos: 1000 });
      const fijo = await cuponOk(comercio, { tipo: 'MONTO_FIJO', valor: 999_999 });

      const res = await validar(veinte.codigo.toLowerCase(), comercio).expect(200);
      expect(api.validar('CuponAplicable', res.body)).toEqual({ ok: true });
      expect(res.body).toEqual({ codigo: veinte.codigo, descripcion: '20 % en tu pedido', descuento_centavos: 495 }); // 15 % de 3300
      expect((await validar(veinte.codigo, comercio, 3333).expect(200)).body.descuento_centavos).toBe(499); // 499,95 → 499
      expect((await validar(conTope.codigo, comercio).expect(200)).body.descuento_centavos).toBe(1000);
      expect((await validar(fijo.codigo, comercio).expect(200)).body.descuento_centavos).toBe(SUBTOTAL);
      expect(await usosDe(veinte.id)).toBe(0);
    });

    it('un cupón de la plataforma vale en cualquier comercio', async () => {
      const cupon = await cuponOk(null);
      await validar(cupon.codigo, randomUUID()).expect(200);
    });

    it.each([
      ['no existe', async () => ({ codigo: 'NO-EXISTE-NUNCA', comercio: randomUUID() }), /no existe/],
      ['es de otro comercio', async () => ({ codigo: (await cuponOk(randomUUID())).codigo, comercio: randomUUID() }), /no vale en este comercio/],
      ['todavía no empieza', async () => {
        const comercio = randomUUID();
        return { codigo: (await cuponOk(comercio, { vigente_desde: enUnaHora(), vigente_hasta: new Date(Date.now() + 7_200_000).toISOString() })).codigo, comercio };
      }, /todavía no/],
      ['no llega al mínimo', async () => {
        const comercio = randomUUID();
        return { codigo: (await cuponOk(comercio, { minimo_compra_centavos: 50_000 })).codigo, comercio };
      }, /mínimo/],
      ['está desactivado', async () => {
        const comercio = randomUUID();
        const c = await cuponOk(comercio);
        await http().post(`/cupones/${c.id}/desactivar`).set('Authorization', comoComercio(comercio)).expect(200);
        return { codigo: c.codigo, comercio };
      }, /no está disponible/],
    ])('si %s → 422 Cupón inválido con el motivo', async (_, preparar, motivo) => {
      const { codigo, comercio } = await preparar();
      const res = await validar(codigo, comercio).expect(422);
      expect(res.body.title).toBe('Cupón inválido');
      expect(res.body.detail).toMatch(motivo);
    });

    it('si ya venció → 422', async () => {
      const comercio = randomUUID();
      const c = await cuponOk(comercio);
      await db.$executeRaw`UPDATE cupones SET vigente_desde = now() - interval '2 hours', vigente_hasta = now() - interval '1 hour' WHERE id = ${c.id}::uuid`;
      expect((await validar(c.codigo, comercio).expect(422)).body.detail).toMatch(/venció/);
    });

    it('solo un CLIENTE valida', async () => {
      await http().post('/cupones/validar').set('Authorization', comoComercio(randomUUID())).send({ codigo: 'ABCD', comercio_id: randomUUID(), subtotal_centavos: 100 }).expect(403);
    });
  });

  describe('canje al crear el pedido', () => {
    it('descuenta de los productos (nunca del envío), anota el uso y lo publica en pedido.creado.v1', async () => {
      const comercio = randomUUID();
      const cupon = await cuponOk(comercio, { valor: 20 });

      const res = await pedirCon(cupon.codigo.toLowerCase(), comercio);
      expect(res.status).toBe(201);
      expect(api.validar('Pedido', res.body)).toEqual({ ok: true });
      expect(res.body).toMatchObject({ subtotal_centavos: SUBTOTAL, descuento_centavos: 660, costo_envio_centavos: ENVIO_CENTAVOS, total_centavos: SUBTOTAL - 660 + ENVIO_CENTAVOS, codigo_cupon: cupon.codigo });
      expect(await usosDe(cupon.id)).toBe(1);

      const [fila] = await db.outboxEvent.findMany({ where: { aggregateId: res.body.id, eventType: 'pedido.creado.v1' } });
      expect(eventos.validar('PedidoCreadoEvento', fila.payload)).toEqual({ ok: true });
      expect(fila.payload).toMatchObject({ payload: { descuento_centavos: 660, codigo_cupon: cupon.codigo, total_centavos: SUBTOTAL - 660 + ENVIO_CENTAVOS } });
    });

    it('sin cupón: descuento 0 y codigo_cupon null', async () => {
      const res = await pedirCon(undefined, randomUUID());
      expect(res.body).toMatchObject({ descuento_centavos: 0, codigo_cupon: null, total_centavos: SUBTOTAL + ENVIO_CENTAVOS });
    });

    it('un cupón que no sirve → 422 y el pedido NO se guarda', async () => {
      const clienteId = randomUUID();
      const res = await pedirCon('NO-EXISTE-NUNCA', randomUUID(), clienteId);
      expect(res.status).toBe(422);
      expect(res.body.title).toBe('Cupón inválido');
      expect(await db.pedido.count({ where: { clienteId } })).toBe(0);
    });

    it('el límite por cliente: el mismo cliente no lo usa dos veces; otro cliente sí', async () => {
      const comercio = randomUUID();
      const cupon = await cuponOk(comercio, { limite_por_cliente: 1 });
      const cliente = randomUUID();

      expect((await pedirCon(cupon.codigo, comercio, cliente)).status).toBe(201);
      const otraVez = await pedirCon(cupon.codigo, comercio, cliente);
      expect(otraVez.status).toBe(422);
      expect(otraVez.body.detail).toMatch(/ya usaste/);
      expect((await validar(cupon.codigo, comercio, SUBTOTAL, cliente).expect(422)).body.detail).toMatch(/ya usaste/);
      expect((await pedirCon(cupon.codigo, comercio)).status).toBe(201);
      expect(await usosDe(cupon.id)).toBe(2);
    });

    it('agotado → 422 "ya no tiene usos"', async () => {
      const comercio = randomUUID();
      const cupon = await cuponOk(comercio, { limite_usos: 1 });
      expect((await pedirCon(cupon.codigo, comercio)).status).toBe(201);
      const tarde = await pedirCon(cupon.codigo, comercio);
      expect(tarde.status).toBe(422);
      expect(tarde.body.detail).toMatch(/ya no tiene usos/);
    });
  });

  describe('la condición de carrera', () => {
    it('8 clientes piden a la vez el ÚNICO uso: exactamente uno lo consigue', async () => {
      const comercio = randomUUID();
      const cupon = await cuponOk(comercio, { limite_usos: 1 });
      const cuerpos = await Promise.all(Array.from({ length: 8 }, async () => ({ ...(await pedidoValido(randomUUID(), { comercioId: comercio })), codigo_cupon: cupon.codigo })));

      const respuestas = await Promise.all(cuerpos.map((c) => crearPedido(app, c)));

      expect(respuestas.map((r) => r.status).sort()).toEqual([201, 422, 422, 422, 422, 422, 422, 422]);
      expect(await usosDe(cupon.id)).toBe(1);
      expect(await db.canjeCupon.count({ where: { cuponId: cupon.id } })).toBe(1);
    });

    it('10 clientes a la vez por 3 usos: exactamente 3', async () => {
      const comercio = randomUUID();
      const cupon = await cuponOk(comercio, { limite_usos: 3 });
      const cuerpos = await Promise.all(Array.from({ length: 10 }, async () => ({ ...(await pedidoValido(randomUUID(), { comercioId: comercio })), codigo_cupon: cupon.codigo })));

      const respuestas = await Promise.all(cuerpos.map((c) => crearPedido(app, c)));

      expect(respuestas.filter((r) => r.status === 201)).toHaveLength(3);
      expect(await usosDe(cupon.id)).toBe(3);
    });

    it('el mismo cliente desde 5 pestañas a la vez, con límite 1 por cliente: un solo canje', async () => {
      const comercio = randomUUID();
      const cliente = randomUUID();
      const cupon = await cuponOk(comercio, { limite_usos: 50, limite_por_cliente: 1 });
      const cuerpo = { ...(await pedidoValido(cliente, { comercioId: comercio })), codigo_cupon: cupon.codigo };

      const respuestas = await Promise.all(Array.from({ length: 5 }, () => crearPedido(app, cuerpo)));

      expect(respuestas.filter((r) => r.status === 201)).toHaveLength(1);
      expect(await usosDe(cupon.id)).toBe(1);
    });

    it('la base es la última red: no acepta más usos que el límite aunque el código se equivoque', async () => {
      const cupon = await cuponOk(randomUUID(), { limite_usos: 2 });
      await expect(db.$executeRaw`UPDATE cupones SET usos = 3 WHERE id = ${cupon.id}::uuid`).rejects.toThrow(/usos/);
      await expect(db.$executeRaw`UPDATE cupones SET usos = -1 WHERE id = ${cupon.id}::uuid`).rejects.toThrow(/usos/);
    });
  });

  describe('devolución del uso al cancelar', () => {
    it('si el cliente cancela, el uso vuelve: otro cliente lo usa y el mismo cliente también', async () => {
      const comercio = randomUUID();
      const cliente = randomUUID();
      const cupon = await cuponOk(comercio, { limite_usos: 1 });
      const pedido = (await pedirCon(cupon.codigo, comercio, cliente)).body;
      expect(await usosDe(cupon.id)).toBe(1);

      await http().post(`/pedidos/${pedido.id}/cancelar`).set('Authorization', bearer(cliente)).expect(200);

      expect(await usosDe(cupon.id)).toBe(0);
      const canje = await db.canjeCupon.findUniqueOrThrow({ where: { pedidoId: pedido.id } });
      expect(canje.devueltoEn).not.toBeNull();
      expect((await pedirCon(cupon.codigo, comercio, cliente)).status).toBe(201);
      expect(await usosDe(cupon.id)).toBe(1);
    });

    it('devolver es una sola vez: cancelar de nuevo no resta otro uso', async () => {
      const comercio = randomUUID();
      const cliente = randomUUID();
      const cupon = await cuponOk(comercio, { limite_usos: 5 });
      await pedirCon(cupon.codigo, comercio);
      const pedido = (await pedirCon(cupon.codigo, comercio, cliente)).body;
      expect(await usosDe(cupon.id)).toBe(2);

      await http().post(`/pedidos/${pedido.id}/cancelar`).set('Authorization', bearer(cliente)).expect(200);
      await http().post(`/pedidos/${pedido.id}/cancelar`).set('Authorization', bearer(cliente));

      expect(await usosDe(cupon.id)).toBe(1);
    });
  });
});
