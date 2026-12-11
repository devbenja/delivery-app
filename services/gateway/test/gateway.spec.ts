// Tests de integración del API Gateway contra contracts/api/gateway.openapi.yaml
// Los microservicios se reemplazan por stubs: así vemos exactamente qué les llega (o que no les llega nada).
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { buildApp } from '../src/app.factory';
import { AppConfig } from '../src/config';
import { StubUpstream } from './support/stub-upstream';
import { emitirToken, generarClaves } from './support/tokens';

describe('API Gateway', () => {
  const claves = generarClaves();
  let usuarios: StubUpstream;
  let pedidos: StubUpstream;
  let catalogo: StubUpstream;
  let notificaciones: StubUpstream;
  let despacho: StubUpstream;
  let pagos: StubUpstream;
  let operaciones: StubUpstream;
  let app: INestApplication;

  async function crearGateway(overrides: Partial<AppConfig> = {}) {
    const gateway = await buildApp({
      port: 0,
      usuariosUrl: usuarios.url,
      pedidosUrl: pedidos.url,
      catalogoUrl: catalogo.url,
      notificacionesUrl: notificaciones.url,
      despachoUrl: despacho.url,
      pagosUrl: pagos.url,
      operacionesUrl: operaciones.url,
      // Sin Redis en esta suite: el WebSocket se prueba aparte (seguimiento.ws.spec.ts).
      redisUrl: 'redis://127.0.0.1:9',
      wsAutenticacionMs: 5_000,
      corsOrigenes: ['http://localhost:8081'],
      jwtPublicKeyPem: claves.publicKey,
      upstreamTimeoutMs: 500,
      // Alto en la suite general; los tests del límite crean su propio gateway con un límite chico.
      limiteAuth: { maximo: 1000, ventanaMs: 60_000 },
      ...overrides,
    });
    await gateway.init();
    return gateway;
  }

  beforeAll(async () => {
    usuarios = await new StubUpstream().iniciar();
    pedidos = await new StubUpstream().iniciar();
    catalogo = await new StubUpstream().iniciar();
    notificaciones = await new StubUpstream().iniciar();
    despacho = await new StubUpstream().iniciar();
    pagos = await new StubUpstream().iniciar();
    operaciones = await new StubUpstream().iniciar();
    app = await crearGateway();
  });

  afterAll(async () => {
    await app?.close();
    await Promise.all([usuarios?.detener(), pedidos?.detener(), catalogo?.detener(), notificaciones?.detener(), despacho?.detener(), pagos?.detener(), operaciones?.detener()]);
  });

  beforeEach(() => {
    usuarios.reiniciar();
    pedidos.reiniciar();
    catalogo.reiniciar();
    notificaciones.reiniciar();
    despacho.reiniciar();
    pagos.reiniciar();
    operaciones.reiniciar();
  });

  const http = () => request(app.getHttpServer());
  const tokenDe = async (rol: string, sub?: string) => emitirToken(claves.privateKey, { rol, sub });

  const esperarProblema = (res: request.Response, status: number) => {
    expect(res.status).toBe(status);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.body).toMatchObject({ status, title: expect.any(String) });
  };

  const pedidoDe = (clienteId: string) => ({
    cliente_id: clienteId,
    comercio_id: randomUUID(),
    moneda: 'ARS',
    items: [{ producto_id: randomUUID(), nombre: 'Pizza', cantidad: 1, precio_unitario_centavos: 1000 }],
    direccion_entrega: { calle: 'Av. Siempre Viva 742', lat: -34.6, lng: -58.4 },
  });

  describe('enrutamiento: cada ruta pública llega al servicio correcto', () => {
    it('POST /api/auth/registro → usuarios POST /auth/registro, sin token, con el cuerpo intacto', async () => {
      usuarios.responder({ status: 201, body: { id: 'u1', email: 'benja@example.com' } });
      const cuerpo = { email: 'benja@example.com', password: 'una-clave-larga', nombre: 'Benja', rol: 'CLIENTE' };

      const res = await http().post('/api/auth/registro').send(cuerpo);

      expect(res.status).toBe(201);
      expect(res.body).toEqual({ id: 'u1', email: 'benja@example.com' });
      expect(usuarios.recibidas).toHaveLength(1);
      expect(usuarios.recibidas[0]).toMatchObject({ method: 'POST', url: '/auth/registro', body: cuerpo });
      expect(pedidos.recibidas).toHaveLength(0);
    });

    it('POST /api/auth/login → usuarios POST /auth/login, sin token', async () => {
      usuarios.responder({ status: 200, body: { access_token: 'x', token_type: 'Bearer' } });

      const res = await http().post('/api/auth/login').send({ email: 'benja@example.com', password: 'clave' });

      expect(res.status).toBe(200);
      expect(usuarios.recibidas[0]).toMatchObject({ method: 'POST', url: '/auth/login' });
    });

    it('POST /api/auth/refresh → usuarios POST /auth/refresh, sin token y con el refresh token en el cuerpo', async () => {
      const cuerpo = { refresh_token: 'q3Jx9c0nVbL8yP2mT5wR7eK1uA4sD6fG0hJ3kZ8xC2v' };
      usuarios.responder({ status: 200, body: { access_token: 'x', token_type: 'Bearer' } });

      const res = await http().post('/api/auth/refresh').send(cuerpo);

      expect(res.status).toBe(200);
      expect(usuarios.recibidas[0]).toMatchObject({ method: 'POST', url: '/auth/refresh', body: cuerpo });
    });

    it('POST /api/auth/logout → usuarios POST /auth/logout, sin token, y devuelve el 204', async () => {
      usuarios.responder({ status: 204 });

      const res = await http().post('/api/auth/logout').send({ refresh_token: 'q3Jx9c0nVbL8yP2mT5wR7eK1uA4sD6fG0hJ3kZ8xC2v' });

      expect(res.status).toBe(204);
      expect(usuarios.recibidas[0]).toMatchObject({ method: 'POST', url: '/auth/logout' });
    });

    it.each(['CLIENTE', 'COMERCIO', 'REPARTIDOR', 'ADMIN'] as const)(
      'DELETE /api/usuarios/me/sesiones → usuarios DELETE /usuarios/me/sesiones como %s (cerrar todas)',
      async (rol) => {
        const { token } = await tokenDe(rol);
        usuarios.responder({ status: 204 });

        const res = await http().delete('/api/usuarios/me/sesiones').set('Authorization', `Bearer ${token}`);

        expect(res.status).toBe(204);
        expect(usuarios.recibidas[0]).toMatchObject({ method: 'DELETE', url: '/usuarios/me/sesiones' });
      },
    );

    it('cerrar todas las sesiones sin token → 401, sin llegar a usuarios', async () => {
      esperarProblema(await http().delete('/api/usuarios/me/sesiones'), 401);
      expect(usuarios.recibidas).toHaveLength(0);
    });

    it('GET /api/usuarios/me → usuarios GET /usuarios/me, reenviando el Authorization', async () => {
      const { token } = await tokenDe('REPARTIDOR');
      usuarios.responder({ status: 200, body: { id: 'u1' } });

      const res = await http().get('/api/usuarios/me').set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(200);
      expect(usuarios.recibidas[0]).toMatchObject({ method: 'GET', url: '/usuarios/me' });
      expect(usuarios.recibidas[0].headers.authorization).toBe(`Bearer ${token}`);
    });

    it('POST /api/pedidos → pedidos POST /pedidos, continúa el traceparent y reescribe Location con /api', async () => {
      const { token, sub } = await tokenDe('CLIENTE');
      const traceparent = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
      pedidos.responder({ status: 201, headers: { location: '/pedidos/p-123' }, body: { id: 'p-123', estado: 'CREADO' } });

      const res = await http()
        .post('/api/pedidos')
        .set('Authorization', `Bearer ${token}`)
        .set('traceparent', traceparent)
        .send(pedidoDe(sub));

      expect(res.status).toBe(201);
      expect(res.body).toEqual({ id: 'p-123', estado: 'CREADO' });
      expect(res.headers.location).toBe('/api/pedidos/p-123');
      expect(pedidos.recibidas[0]).toMatchObject({ method: 'POST', url: '/pedidos', body: expect.objectContaining({ cliente_id: sub }) });
      // Mismo recorrido (trace id), pero el tramo gateway → pedidos es un span nuevo del gateway.
      expect(pedidos.recibidas[0].headers.traceparent).toMatch(/^00-4bf92f3577b34da6a3ce929d0e0e4736-[0-9a-f]{16}-01$/);
      expect(pedidos.recibidas[0].headers.traceparent).not.toBe(traceparent);
      expect(usuarios.recibidas).toHaveLength(0);
    });

    it('GET /api/pedidos/{id} → pedidos GET /pedidos/{id}', async () => {
      const { token } = await tokenDe('CLIENTE');
      const id = randomUUID();
      pedidos.responder({ status: 200, body: { id } });

      const res = await http().get(`/api/pedidos/${id}`).set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(200);
      expect(pedidos.recibidas[0]).toMatchObject({ method: 'GET', url: `/pedidos/${id}` });
    });

    it('POST /api/pedidos/{id}/cancelar → pedidos POST /pedidos/{id}/cancelar como CLIENTE (y devuelve su 409 tal cual)', async () => {
      const { token } = await tokenDe('CLIENTE');
      const id = randomUUID();
      pedidos.responder({ status: 409, headers: { 'content-type': 'application/problem+json' }, body: { type: 'about:blank', title: 'Conflicto', status: 409 } });

      const res = await http().post(`/api/pedidos/${id}/cancelar`).set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(409);
      expect(pedidos.recibidas[0]).toMatchObject({ method: 'POST', url: `/pedidos/${id}/cancelar` });
    });

    it('GET /api/pedidos/activos → pedidos GET /pedidos/activos como COMERCIO (no se confunde con un id)', async () => {
      const { token } = await tokenDe('COMERCIO');
      pedidos.responder({ status: 200, body: { pedidos: [] } });

      const res = await http().get('/api/pedidos/activos').set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(200);
      expect(pedidos.recibidas[0]).toMatchObject({ method: 'GET', url: '/pedidos/activos' });
    });

    it.each(['CLIENTE', 'COMERCIO'])('GET /api/pedidos como %s → pedidos GET /pedidos con el query string intacto (cursor incluido)', async (rol) => {
      const { token } = await tokenDe(rol);
      pedidos.responder({ status: 200, body: { pedidos: [], siguiente_cursor: null } });
      const query = '?estado=ENTREGADO,CANCELADO&limite=10&cursor=eyJjIjoiMjAyNi0xMi0wNiJ9';

      const res = await http().get(`/api/pedidos${query}`).set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(200);
      expect(pedidos.recibidas[0]).toMatchObject({ method: 'GET', url: `/pedidos${query}` });
    });

    it('GET /api/pedidos con rol REPARTIDOR → 403, sin llegar a pedidos', async () => {
      const rol = 'REPARTIDOR';
      const { token } = await tokenDe(rol);

      esperarProblema(await http().get('/api/pedidos').set('Authorization', `Bearer ${token}`), 403);
      expect(pedidos.recibidas).toHaveLength(0);
    });

    it('GET /api/pedidos/resumen?fecha=… → pedidos como COMERCIO (no se confunde con un id)', async () => {
      const { token } = await tokenDe('COMERCIO');
      pedidos.responder({ status: 200, body: {} });

      const res = await http().get('/api/pedidos/resumen?fecha=2026-12-06').set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(200);
      expect(pedidos.recibidas[0]).toMatchObject({ method: 'GET', url: '/pedidos/resumen?fecha=2026-12-06' });
    });

    it.each(['CLIENTE', 'REPARTIDOR', 'ADMIN'])('GET /api/pedidos/resumen con rol %s → 403', async (rol) => {
      const { token } = await tokenDe(rol);

      esperarProblema(await http().get('/api/pedidos/resumen').set('Authorization', `Bearer ${token}`), 403);
      expect(pedidos.recibidas).toHaveLength(0);
    });

    it.each(['CLIENTE', 'REPARTIDOR', 'ADMIN'])('GET /api/pedidos/activos con rol %s → 403, sin llegar a pedidos', async (rol) => {
      const { token } = await tokenDe(rol);

      esperarProblema(await http().get('/api/pedidos/activos').set('Authorization', `Bearer ${token}`), 403);
      expect(pedidos.recibidas).toHaveLength(0);
    });

    it.each(['aceptar', 'rechazar', 'listo'])('POST /api/pedidos/{id}/%s → pedidos como COMERCIO (y devuelve su 409 tal cual)', async (accion) => {
      const { token } = await tokenDe('COMERCIO');
      const id = randomUUID();
      pedidos.responder({ status: 409, headers: { 'content-type': 'application/problem+json' }, body: { type: 'about:blank', title: 'Conflicto', status: 409 } });

      const res = await http().post(`/api/pedidos/${id}/${accion}`).set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(409);
      expect(pedidos.recibidas[0]).toMatchObject({ method: 'POST', url: `/pedidos/${id}/${accion}` });
    });

    it.each(['CLIENTE', 'REPARTIDOR', 'ADMIN'])('aceptar, rechazar o marcar listo con rol %s → 403, sin llegar a pedidos', async (rol) => {
      const { token } = await tokenDe(rol);

      for (const accion of ['aceptar', 'rechazar', 'listo']) {
        esperarProblema(await http().post(`/api/pedidos/${randomUUID()}/${accion}`).set('Authorization', `Bearer ${token}`), 403);
      }
      expect(pedidos.recibidas).toHaveLength(0);
    });

    it('cancelar un pedido con otro rol → 403, sin llegar a pedidos', async () => {
      const { token } = await tokenDe('COMERCIO');

      const res = await http().post(`/api/pedidos/${randomUUID()}/cancelar`).set('Authorization', `Bearer ${token}`);

      esperarProblema(res, 403);
      expect(pedidos.recibidas).toHaveLength(0);
    });

    it('GET /api/comercios → usuarios GET /comercios, sin token (directorio público)', async () => {
      usuarios.responder({ status: 200, body: { comercios: [] } });

      const res = await http().get('/api/comercios');

      expect(res.status).toBe(200);
      expect(usuarios.recibidas[0]).toMatchObject({ method: 'GET', url: '/comercios' });
    });

    it('devuelve los errores del servicio sin cambiarlos (código, cuerpo y content-type)', async () => {
      const { token, sub } = await tokenDe('CLIENTE');
      const problema = { type: 'about:blank', title: 'Datos inválidos', status: 400, errores: [{ campo: 'items', mensaje: 'x' }] };
      pedidos.responder({ status: 400, headers: { 'content-type': 'application/problem+json' }, body: problema });

      const res = await http().post('/api/pedidos').set('Authorization', `Bearer ${token}`).send({ cliente_id: sub });

      expect(res.status).toBe(400);
      expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
      expect(res.body).toEqual(problema);
    });

    it('una ruta que no existe responde 404 sin llamar a ningún servicio', async () => {
      const res = await http().get('/api/ruta-inexistente');

      esperarProblema(res, 404);
      expect(usuarios.recibidas).toHaveLength(0);
      expect(pedidos.recibidas).toHaveLength(0);
    });

    it('los servicios internos no se exponen: /pedidos sin /api no existe en el gateway', async () => {
      esperarProblema(await http().get(`/pedidos/${randomUUID()}`), 404);
      expect(pedidos.recibidas).toHaveLength(0);
    });
  });

  describe('catálogo', () => {
    const producto = { nombre: 'Pizza', precio_centavos: 1250, moneda: 'ARS', stock: 10 };

    it('GET /api/comercios/{id}/productos → catalogo, sin token, con el header X-Cache del servicio', async () => {
      const comercio = randomUUID();
      catalogo.responder({ status: 200, headers: { 'x-cache': 'HIT' }, body: { comercio_id: comercio, productos: [] } });

      const res = await http().get(`/api/comercios/${comercio}/productos`);

      expect(res.status).toBe(200);
      expect(res.headers['x-cache']).toBe('HIT');
      expect(catalogo.recibidas[0]).toMatchObject({ method: 'GET', url: `/comercios/${comercio}/productos` });
      expect(pedidos.recibidas).toHaveLength(0);
      expect(usuarios.recibidas).toHaveLength(0);
    });

    it('GET /api/productos/buscar → catalogo GET /productos/buscar, sin token y con el query string intacto (Fase 17)', async () => {
      catalogo.responder({ status: 200, body: { q: 'vigorón', productos: [] } });
      const query = '?q=vigor%C3%B3n&limite=5';

      const res = await http().get(`/api/productos/buscar${query}`);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ q: 'vigorón', productos: [] });
      expect(catalogo.recibidas[0]).toMatchObject({ method: 'GET', url: `/productos/buscar${query}` });
      expect(catalogo.recibidas[0].headers.authorization).toBeUndefined();
    });

    it('POST /api/productos → catalogo POST /productos como COMERCIO, y Location con /api', async () => {
      const { token } = await tokenDe('COMERCIO');
      catalogo.responder({ status: 201, headers: { location: '/productos/pr-1' }, body: { id: 'pr-1' } });

      const res = await http().post('/api/productos').set('Authorization', `Bearer ${token}`).send(producto);

      expect(res.status).toBe(201);
      expect(res.headers.location).toBe('/api/productos/pr-1');
      expect(catalogo.recibidas[0]).toMatchObject({ method: 'POST', url: '/productos', body: producto });
      expect(catalogo.recibidas[0].headers.authorization).toBe(`Bearer ${token}`);
    });

    it('PATCH /api/productos/{id} → catalogo PATCH /productos/{id} con el cuerpo', async () => {
      const { token } = await tokenDe('COMERCIO');
      const id = randomUUID();
      catalogo.responder({ status: 200, body: { id, stock: 0 } });

      const res = await http().patch(`/api/productos/${id}`).set('Authorization', `Bearer ${token}`).send({ stock: 0 });

      expect(res.status).toBe(200);
      expect(catalogo.recibidas[0]).toMatchObject({ method: 'PATCH', url: `/productos/${id}`, body: { stock: 0 } });
    });

    it('DELETE /api/productos/{id} → catalogo DELETE /productos/{id}, y devuelve el 204', async () => {
      const { token } = await tokenDe('COMERCIO');
      const id = randomUUID();
      catalogo.responder({ status: 204 });

      const res = await http().delete(`/api/productos/${id}`).set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(204);
      expect(catalogo.recibidas[0]).toMatchObject({ method: 'DELETE', url: `/productos/${id}` });
    });

    it.each(['CLIENTE', 'REPARTIDOR', 'ADMIN'])('rol %s no puede administrar productos → 403, sin llegar a catalogo', async (rol) => {
      const { token } = await tokenDe(rol);

      esperarProblema(await http().post('/api/productos').set('Authorization', `Bearer ${token}`).send(producto), 403);
      esperarProblema(await http().delete(`/api/productos/${randomUUID()}`).set('Authorization', `Bearer ${token}`), 403);
      expect(catalogo.recibidas).toHaveLength(0);
    });

    it('administrar productos sin token → 401, sin llegar a catalogo', async () => {
      esperarProblema(await http().patch(`/api/productos/${randomUUID()}`).send({ stock: 1 }), 401);
      expect(catalogo.recibidas).toHaveLength(0);
    });

    describe('fotos (Fase 18): el gateway solo entrega pases; los archivos van directo al almacenamiento', () => {
      const id = randomUUID();
      const pase = { tipo: 'image/webp', bytes_grande: 2048, bytes_miniatura: 256 };
      const confirmacion = { subida_id: randomUUID() };

      it.each([
        ['POST', `/api/productos/${id}/foto/subida`, `/productos/${id}/foto/subida`, pase, 201],
        ['PUT', `/api/productos/${id}/foto`, `/productos/${id}/foto`, confirmacion, 200],
        ['DELETE', `/api/productos/${id}/foto`, `/productos/${id}/foto`, undefined, 204],
        ['POST', '/api/comercios/me/foto/subida', '/comercios/me/foto/subida', pase, 201],
        ['PUT', '/api/comercios/me/foto', '/comercios/me/foto', confirmacion, 200],
        ['DELETE', '/api/comercios/me/foto', '/comercios/me/foto', undefined, 204],
      ] as const)('%s %s → catalogo como COMERCIO', async (metodo, publica, interna, cuerpo, status) => {
        const { token } = await tokenDe('COMERCIO');
        catalogo.responder({ status, ...(status === 204 ? {} : { body: {} }) });

        let req = http()[metodo.toLowerCase() as 'post' | 'put' | 'delete'](publica).set('Authorization', `Bearer ${token}`);
        if (cuerpo) req = req.send(cuerpo);
        const res = await req;

        expect(res.status).toBe(status);
        expect(catalogo.recibidas[0]).toMatchObject({ method: metodo, url: interna, ...(cuerpo ? { body: cuerpo } : {}) });
      });

      it.each(['CLIENTE', 'REPARTIDOR', 'ADMIN'])('rol %s no puede subir fotos → 403, sin llegar a catalogo', async (rol) => {
        const { token } = await tokenDe(rol);

        esperarProblema(await http().post(`/api/productos/${id}/foto/subida`).set('Authorization', `Bearer ${token}`).send(pase), 403);
        esperarProblema(await http().put('/api/comercios/me/foto').set('Authorization', `Bearer ${token}`).send(confirmacion), 403);
        expect(catalogo.recibidas).toHaveLength(0);
      });

      it('subir fotos sin token → 401', async () => {
        esperarProblema(await http().post('/api/comercios/me/foto/subida').send(pase), 401);
        expect(catalogo.recibidas).toHaveLength(0);
      });

      it('GET /api/comercios/fotos → catalogo, sin token (público)', async () => {
        catalogo.responder({ status: 200, body: { comercios: [] } });

        const res = await http().get('/api/comercios/fotos');

        expect(res.status).toBe(200);
        expect(catalogo.recibidas[0]).toMatchObject({ method: 'GET', url: '/comercios/fotos' });
      });
    });
  });

  describe('push (Fase 19): el celular y las preferencias de clientes y repartidores', () => {
    const token = 'ExponentPushToken%5BabcDEF123_-%5D';
    const registro = { token: 'ExponentPushToken[abcDEF123_-]', plataforma: 'android' };

    it.each([
      ['POST', '/api/notificaciones/dispositivos', '/notificaciones/dispositivos', registro, 204, 'CLIENTE'],
      ['DELETE', `/api/notificaciones/dispositivos/${token}`, `/notificaciones/dispositivos/${token}`, undefined, 204, 'REPARTIDOR'],
      ['GET', '/api/notificaciones/preferencias', '/notificaciones/preferencias', undefined, 200, 'CLIENTE'],
      ['PUT', '/api/notificaciones/preferencias', '/notificaciones/preferencias', { preferencias: { PEDIDO_LISTO: false } }, 200, 'REPARTIDOR'],
    ] as const)('%s %s → notificaciones', async (metodo, publica, interna, cuerpo, status, rol) => {
      const { token: jwt } = await tokenDe(rol);
      notificaciones.responder({ status, ...(status === 204 ? {} : { body: { preferencias: [] } }) });

      let req = http()[metodo.toLowerCase() as 'post' | 'put' | 'delete' | 'get'](publica).set('Authorization', `Bearer ${jwt}`);
      if (cuerpo) req = req.send(cuerpo);
      const res = await req;

      expect(res.status).toBe(status);
      expect(notificaciones.recibidas[0]).toMatchObject({ method: metodo, url: interna, ...(cuerpo ? { body: cuerpo } : {}) });
    });

    it.each(['COMERCIO', 'ADMIN'])('rol %s → 403, sin llegar a notificaciones', async (rol) => {
      const { token: jwt } = await tokenDe(rol);

      esperarProblema(await http().post('/api/notificaciones/dispositivos').set('Authorization', `Bearer ${jwt}`).send(registro), 403);
      esperarProblema(await http().get('/api/notificaciones/preferencias').set('Authorization', `Bearer ${jwt}`), 403);
      expect(notificaciones.recibidas).toHaveLength(0);
    });

    it('sin token → 401', async () => {
      esperarProblema(await http().delete(`/api/notificaciones/dispositivos/${token}`), 401);
      expect(notificaciones.recibidas).toHaveLength(0);
    });
  });

  describe('calificaciones y propinas (Fase 20)', () => {
    const pedidoId = randomUUID();
    const calificacion = { comercio: { estrellas: 5 }, repartidor: { estrellas: 4, comentario: 'Muy amable' } };
    const propina = { pedido_id: pedidoId, monto_centavos: 4000, token_tarjeta: 'tok_visa_aprobada' };

    it.each([
      ['POST', `/api/pedidos/${pedidoId}/calificacion`, () => pedidos, `/pedidos/${pedidoId}/calificacion`, calificacion, 201, 'CLIENTE'],
      ['GET', `/api/pedidos/${pedidoId}/calificacion`, () => pedidos, `/pedidos/${pedidoId}/calificacion`, undefined, 200, 'ADMIN'],
      ['GET', '/api/repartidores/me/calificacion', () => despacho, '/repartidores/me/calificacion', undefined, 200, 'REPARTIDOR'],
      ['POST', '/api/pagos/propinas', () => pagos, '/pagos/propinas', propina, 201, 'CLIENTE'],
      ['GET', '/api/pagos/propinas/recibidas', () => pagos, '/pagos/propinas/recibidas', undefined, 200, 'REPARTIDOR'],
    ] as const)('%s %s → su servicio', async (metodo, publica, servicio, interna, cuerpo, status, rol) => {
      const { token: jwt } = await tokenDe(rol);
      servicio().responder({ status, body: {} });

      let req = http()[metodo.toLowerCase() as 'post' | 'get'](publica).set('Authorization', `Bearer ${jwt}`);
      if (metodo === 'POST' && publica.includes('propinas')) req = req.set('Idempotency-Key', randomUUID());
      if (cuerpo) req = req.send(cuerpo);
      const res = await req;

      expect(res.status).toBe(status);
      expect(servicio().recibidas[0]).toMatchObject({ method: metodo, url: interna, ...(cuerpo ? { body: cuerpo } : {}) });
    });

    it('la propina reenvía la Idempotency-Key tal cual', async () => {
      const { token: jwt } = await tokenDe('CLIENTE');
      const clave = randomUUID();
      pagos.responder({ status: 201, body: {} });

      await http().post('/api/pagos/propinas').set('Authorization', `Bearer ${jwt}`).set('Idempotency-Key', clave).send(propina);

      expect(pagos.recibidas[0].headers['idempotency-key']).toBe(clave);
    });

    it('GET /api/comercios/calificaciones es pública → catalogo', async () => {
      catalogo.responder({ status: 200, body: { comercios: [] } });
      const res = await http().get('/api/comercios/calificaciones');
      expect(res.status).toBe(200);
      expect(catalogo.recibidas[0]).toMatchObject({ method: 'GET', url: '/comercios/calificaciones' });
    });

    it.each([
      ['POST', `/api/pedidos/${pedidoId}/calificacion`, ['COMERCIO', 'REPARTIDOR', 'ADMIN']],
      ['GET', `/api/pedidos/${pedidoId}/calificacion`, ['COMERCIO', 'REPARTIDOR']],
      ['GET', '/api/repartidores/me/calificacion', ['CLIENTE', 'COMERCIO', 'ADMIN']],
      ['POST', '/api/pagos/propinas', ['COMERCIO', 'REPARTIDOR', 'ADMIN']],
      ['GET', '/api/pagos/propinas/recibidas', ['CLIENTE', 'COMERCIO', 'ADMIN']],
    ] as const)('%s %s con otro rol → 403, sin llegar al servicio', async (metodo, ruta, roles) => {
      for (const rol of roles) {
        const { token: jwt } = await tokenDe(rol);
        esperarProblema(await http()[metodo.toLowerCase() as 'post' | 'get'](ruta).set('Authorization', `Bearer ${jwt}`).send({}), 403);
      }
      expect([...pedidos.recibidas, ...despacho.recibidas, ...pagos.recibidas]).toHaveLength(0);
    });

    it('sin token → 401', async () => {
      esperarProblema(await http().post('/api/pagos/propinas').send(propina), 401);
      esperarProblema(await http().get('/api/repartidores/me/calificacion'), 401);
      expect([...despacho.recibidas, ...pagos.recibidas]).toHaveLength(0);
    });
  });

  describe('libro contable (Fase 21)', () => {
    const asiento = randomUUID();

    it.each([
      ['GET', '/api/ganancias/me?dias=14', '/ganancias/me?dias=14', undefined, 200, 'REPARTIDOR'],
      ['GET', '/api/ganancias/reporte?desde=2026-12-01&hasta=2026-12-09', '/ganancias/reporte?desde=2026-12-01&hasta=2026-12-09', undefined, 200, 'ADMIN'],
      ['POST', `/api/ganancias/asientos/${asiento}/reversa`, `/ganancias/asientos/${asiento}/reversa`, { motivo: 'Pedido nunca entregado' }, 201, 'ADMIN'],
    ] as const)('%s %s → pagos, con el query string intacto', async (metodo, publica, interna, cuerpo, status, rol) => {
      const { token: jwt } = await tokenDe(rol);
      pagos.responder({ status, body: {} });

      let req = http()[metodo.toLowerCase() as 'post' | 'get'](publica).set('Authorization', `Bearer ${jwt}`);
      if (cuerpo) req = req.send(cuerpo);
      const res = await req;

      expect(res.status).toBe(status);
      expect(pagos.recibidas[0]).toMatchObject({ method: metodo, url: interna, ...(cuerpo ? { body: cuerpo } : {}) });
    });

    it.each([
      ['GET', '/api/ganancias/me', ['CLIENTE', 'COMERCIO', 'ADMIN']],
      ['GET', '/api/ganancias/reporte', ['CLIENTE', 'COMERCIO', 'REPARTIDOR']],
      ['POST', `/api/ganancias/asientos/${asiento}/reversa`, ['CLIENTE', 'COMERCIO', 'REPARTIDOR']],
    ] as const)('%s %s con otro rol → 403, sin llegar a pagos', async (metodo, ruta, roles) => {
      for (const rol of roles) {
        const { token: jwt } = await tokenDe(rol);
        esperarProblema(await http()[metodo.toLowerCase() as 'post' | 'get'](ruta).set('Authorization', `Bearer ${jwt}`).send({}), 403);
      }
      expect(pagos.recibidas).toHaveLength(0);
    });

    it('sin token → 401', async () => {
      esperarProblema(await http().get('/api/ganancias/me'), 401);
      esperarProblema(await http().get('/api/ganancias/reporte'), 401);
      expect(pagos.recibidas).toHaveLength(0);
    });
  });

  describe('cupones (Fase 22)', () => {
    const cupon = randomUUID();

    it.each([
      ['GET', '/api/cupones', '/cupones', undefined, 200, 'COMERCIO'],
      ['GET', '/api/cupones', '/cupones', undefined, 200, 'ADMIN'],
      ['POST', '/api/cupones', '/cupones', { codigo: 'VIGORON', descripcion: 'Promo', tipo: 'PORCENTAJE', valor: 10 }, 201, 'COMERCIO'],
      ['POST', '/api/cupones', '/cupones', { codigo: 'BIENVENIDA', descripcion: 'Promo', tipo: 'MONTO_FIJO', valor: 5000 }, 201, 'ADMIN'],
      ['POST', `/api/cupones/${cupon}/desactivar`, `/cupones/${cupon}/desactivar`, undefined, 200, 'COMERCIO'],
      ['POST', `/api/cupones/${cupon}/desactivar`, `/cupones/${cupon}/desactivar`, undefined, 200, 'ADMIN'],
      ['POST', '/api/cupones/validar', '/cupones/validar', { codigo: 'VIGORON', comercio_id: cupon, subtotal_centavos: 3300 }, 200, 'CLIENTE'],
    ] as const)('%s %s → pedidos (rol %s)', async (metodo, publica, interna, cuerpo, status, rol) => {
      const { token: jwt } = await tokenDe(rol);
      pedidos.responder({ status, body: {} });

      let req = http()[metodo.toLowerCase() as 'post' | 'get'](publica).set('Authorization', `Bearer ${jwt}`);
      if (cuerpo) req = req.send(cuerpo);
      const res = await req;

      expect(res.status).toBe(status);
      expect(pedidos.recibidas[0]).toMatchObject({ method: metodo, url: interna, ...(cuerpo ? { body: cuerpo } : {}) });
    });

    it.each([
      ['GET', '/api/cupones', ['CLIENTE', 'REPARTIDOR']],
      ['POST', '/api/cupones', ['CLIENTE', 'REPARTIDOR']],
      ['POST', `/api/cupones/${cupon}/desactivar`, ['CLIENTE', 'REPARTIDOR']],
      ['POST', '/api/cupones/validar', ['COMERCIO', 'REPARTIDOR', 'ADMIN']],
    ] as const)('%s %s con otro rol → 403, sin llegar a pedidos', async (metodo, ruta, roles) => {
      for (const rol of roles) {
        const { token: jwt } = await tokenDe(rol);
        esperarProblema(await http()[metodo.toLowerCase() as 'post' | 'get'](ruta).set('Authorization', `Bearer ${jwt}`).send({}), 403);
      }
      expect(pedidos.recibidas).toHaveLength(0);
    });

    it('sin token → 401', async () => {
      esperarProblema(await http().get('/api/cupones'), 401);
      esperarProblema(await http().post('/api/cupones/validar').send({}), 401);
      expect(pedidos.recibidas).toHaveLength(0);
    });
  });

  describe('notificaciones', () => {
    it.each(['CLIENTE', 'COMERCIO', 'REPARTIDOR', 'ADMIN'])(
      'GET /api/notificaciones → notificaciones, con el query string intacto (rol %s)',
      async (rol) => {
        const { token } = await tokenDe(rol);
        notificaciones.responder({ status: 200, body: { notificaciones: [], no_leidas: 0 } });

        const res = await http().get('/api/notificaciones?estado=todas&limite=5').set('Authorization', `Bearer ${token}`);

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ notificaciones: [], no_leidas: 0 });
        expect(notificaciones.recibidas[0]).toMatchObject({ method: 'GET', url: '/notificaciones?estado=todas&limite=5' });
        expect(notificaciones.recibidas[0].headers.authorization).toBe(`Bearer ${token}`);
      },
    );

    it('PUT /api/notificaciones/{id}/leida → notificaciones PUT /notificaciones/{id}/leida, y devuelve el 204', async () => {
      const { token } = await tokenDe('COMERCIO');
      const id = randomUUID();
      notificaciones.responder({ status: 204 });

      const res = await http().put(`/api/notificaciones/${id}/leida`).set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(204);
      expect(notificaciones.recibidas[0]).toMatchObject({ method: 'PUT', url: `/notificaciones/${id}/leida` });
    });

    it('sin token → 401, sin llegar a notificaciones', async () => {
      esperarProblema(await http().get('/api/notificaciones'), 401);
      esperarProblema(await http().put(`/api/notificaciones/${randomUUID()}/leida`), 401);
      expect(notificaciones.recibidas).toHaveLength(0);
    });
  });

  // Fase 16: las llaves del edificio. Las rutas del panel solo abren con la llave ADMIN.
  describe('panel de administración (solo ADMIN)', () => {
    const id = randomUUID();
    const rutasAdmin: [string, string, string, () => StubUpstream][] = [
      ['GET', '/api/usuarios?rol=COMERCIO&limite=50', '/usuarios?rol=COMERCIO&limite=50', () => usuarios],
      ['GET', '/api/pedidos?estado=EN_CAMINO', '/pedidos?estado=EN_CAMINO', () => pedidos],
      ['GET', '/api/pedidos/metricas?fecha=2026-12-07', '/pedidos/metricas?fecha=2026-12-07', () => pedidos],
      ['GET', '/api/repartidores/conectados', '/repartidores/conectados', () => despacho],
      ['GET', '/api/operaciones/mensajes-fallidos?estado=PENDIENTE', '/operaciones/mensajes-fallidos?estado=PENDIENTE', () => operaciones],
      ['GET', `/api/operaciones/mensajes-fallidos/${id}`, `/operaciones/mensajes-fallidos/${id}`, () => operaciones],
      ['POST', `/api/operaciones/mensajes-fallidos/${id}/reprocesar`, `/operaciones/mensajes-fallidos/${id}/reprocesar`, () => operaciones],
      ['POST', `/api/operaciones/mensajes-fallidos/${id}/descartar`, `/operaciones/mensajes-fallidos/${id}/descartar`, () => operaciones],
      ['GET', '/api/operaciones/auditoria?limite=10', '/operaciones/auditoria?limite=10', () => operaciones],
    ];

    it.each(rutasAdmin)('%s %s → %s como ADMIN', async (metodo, publica, interna, servicio) => {
      const { token } = await tokenDe('ADMIN');
      servicio().responder({ status: 200, body: { ok: true } });

      const req = metodo === 'POST' ? http().post(publica).send({ nota: 'ya se arregló' }) : http().get(publica);
      const res = await req.set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(200);
      expect(servicio().recibidas[0]).toMatchObject({ method: metodo, url: interna });
      if (metodo === 'POST') expect(servicio().recibidas[0].body).toEqual({ nota: 'ya se arregló' });
    });

    it.each(['CLIENTE', 'COMERCIO', 'REPARTIDOR'])('el rol %s no abre ninguna ruta del panel → 403, sin llegar al servicio', async (rol) => {
      const { token } = await tokenDe(rol);
      // GET /api/pedidos también lo usan CLIENTE y COMERCIO (su historial): se deja afuera de esta prueba.
      for (const [metodo, publica, , servicio] of rutasAdmin.filter(([, p]) => !p.startsWith('/api/pedidos?'))) {
        const req = metodo === 'POST' ? http().post(publica).send({}) : http().get(publica);
        esperarProblema(await req.set('Authorization', `Bearer ${token}`), 403);
        expect(servicio().recibidas).toHaveLength(0);
      }
    });

    it('sin token → 401 en todas', async () => {
      for (const [metodo, publica] of rutasAdmin) {
        esperarProblema(await (metodo === 'POST' ? http().post(publica).send({}) : http().get(publica)), 401);
      }
      expect(operaciones.recibidas).toHaveLength(0);
    });

    it('si operaciones no responde → 502/504 en Problem Details', async () => {
      const { token } = await tokenDe('ADMIN');
      const caido = await crearGateway({ operacionesUrl: 'http://127.0.0.1:9' });
      const res = await request(caido.getHttpServer()).get('/api/operaciones/auditoria').set('Authorization', `Bearer ${token}`);
      await caido.close();
      expect([502, 503, 504]).toContain(res.status);
      expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    });
  });

  describe('despacho', () => {
    const punto = { lat: -34.6037, lng: -58.3816 };

    it.each([
      ['PUT', '/api/repartidores/me/ubicacion', '/repartidores/me/ubicacion', 'REPARTIDOR', punto],
      ['GET', '/api/repartidores/me/asignacion', '/repartidores/me/asignacion', 'REPARTIDOR', undefined],
      ['GET', '/api/repartidores/cercanos?lat=-34.6&lng=-58.38&radio_m=2000', '/repartidores/cercanos?lat=-34.6&lng=-58.38&radio_m=2000', 'ADMIN', undefined],
      ['PUT', '/api/comercios/me/ubicacion', '/comercios/me/ubicacion', 'COMERCIO', punto],
    ])('%s %s → despacho %s (rol %s)', async (metodo, publica, interna, rol, cuerpo) => {
      const { token } = await tokenDe(rol);
      despacho.responder({ status: metodo === 'PUT' ? 204 : 200, body: metodo === 'PUT' ? undefined : { ok: true } });

      const req = metodo === 'PUT' ? http().put(publica).send(cuerpo) : http().get(publica);
      const res = await req.set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(metodo === 'PUT' ? 204 : 200);
      expect(despacho.recibidas[0]).toMatchObject({ method: metodo, url: interna, body: cuerpo });
    });

    it.each(['CLIENTE', 'REPARTIDOR', 'ADMIN'])('GET /api/pedidos/{id}/seguimiento → despacho para %s', async (rol) => {
      const { token } = await tokenDe(rol);
      const id = randomUUID();

      const res = await http().get(`/api/pedidos/${id}/seguimiento`).set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(200);
      expect(despacho.recibidas[0]).toMatchObject({ method: 'GET', url: `/pedidos/${id}/seguimiento` });
      expect(pedidos.recibidas).toHaveLength(0);
    });

    it.each(['retirado', 'entregado'])('PUT /api/pedidos/{id}/%s → despacho como REPARTIDOR', async (paso) => {
      const { token } = await tokenDe('REPARTIDOR');
      const id = randomUUID();
      despacho.responder({ status: 204 });

      const res = await http().put(`/api/pedidos/${id}/${paso}`).set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(204);
      expect(despacho.recibidas[0]).toMatchObject({ method: 'PUT', url: `/pedidos/${id}/${paso}` });
      expect(pedidos.recibidas).toHaveLength(0);
    });

    it.each([
      ['PUT', '/api/repartidores/me/ubicacion', 'CLIENTE'],
      ['GET', '/api/repartidores/cercanos?lat=0&lng=0', 'REPARTIDOR'],
      ['PUT', '/api/comercios/me/ubicacion', 'REPARTIDOR'],
      ['GET', `/api/pedidos/${randomUUID()}/seguimiento`, 'COMERCIO'],
      ['PUT', `/api/pedidos/${randomUUID()}/entregado`, 'CLIENTE'],
      ['PUT', `/api/pedidos/${randomUUID()}/retirado`, 'COMERCIO'],
    ])('%s %s con rol %s → 403, sin llegar a despacho', async (metodo, ruta, rol) => {
      const { token } = await tokenDe(rol);

      const req = metodo === 'PUT' ? http().put(ruta).send(punto) : http().get(ruta);
      esperarProblema(await req.set('Authorization', `Bearer ${token}`), 403);
      expect(despacho.recibidas).toHaveLength(0);
    });

    it('sin token → 401, sin llegar a despacho', async () => {
      esperarProblema(await http().put('/api/repartidores/me/ubicacion').send(punto), 401);
      expect(despacho.recibidas).toHaveLength(0);
    });
  });

  describe('pagos', () => {
    const cobro = () => ({ pedido_id: randomUUID(), token_tarjeta: 'tok_visa_aprobada' });

    it('POST /api/pagos → pagos POST /pagos, reenviando la Idempotency-Key (sin ella no se reconocería un reintento)', async () => {
      const { token } = await tokenDe('CLIENTE');
      const clave = randomUUID();
      const pagoId = randomUUID();
      const body = cobro();
      pagos.responder({ status: 201, headers: { location: `/pagos/${pagoId}`, 'idempotent-replayed': 'true' }, body: { id: pagoId } });

      const res = await http().post('/api/pagos').set('Authorization', `Bearer ${token}`).set('Idempotency-Key', clave).send(body);

      expect(res.status).toBe(201);
      expect(pagos.recibidas[0]).toMatchObject({ method: 'POST', url: '/pagos', body });
      expect(pagos.recibidas[0].headers['idempotency-key']).toBe(clave);
      expect(res.headers.location).toBe(`/api/pagos/${pagoId}`);
      expect(res.headers['idempotent-replayed']).toBe('true');
    });

    it.each(['CLIENTE', 'ADMIN'])('GET /api/pagos/{id} → pagos para %s', async (rol) => {
      const { token } = await tokenDe(rol);
      const id = randomUUID();

      const res = await http().get(`/api/pagos/${id}`).set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(200);
      expect(pagos.recibidas[0]).toMatchObject({ method: 'GET', url: `/pagos/${id}` });
    });

    it.each(['COMERCIO', 'REPARTIDOR', 'ADMIN'])('POST /api/pagos con rol %s → 403, sin llegar a pagos', async (rol) => {
      const { token } = await tokenDe(rol);

      esperarProblema(await http().post('/api/pagos').set('Authorization', `Bearer ${token}`).set('Idempotency-Key', randomUUID()).send(cobro()), 403);
      expect(pagos.recibidas).toHaveLength(0);
    });

    it('sin token → 401, sin llegar a pagos', async () => {
      esperarProblema(await http().post('/api/pagos').set('Idempotency-Key', randomUUID()).send(cobro()), 401);
      expect(pagos.recibidas).toHaveLength(0);
    });
  });

  describe('rastreo (docs/adr/005-observabilidad.md)', () => {
    const TRACE = '4bf92f3577b34da6a3ce929d0e0e4736';
    const TRACEPARENT = `00-${TRACE}-00f067aa0ba902b7-01`;
    const traceIdDe = (traceparent: unknown) => String(traceparent).split('-')[1];

    it('toda respuesta trae X-Trace-Id, y el servicio recibe un traceparent con ese mismo número', async () => {
      const { token } = await tokenDe('CLIENTE');
      usuarios.responder({ status: 200, body: {} });

      const res = await http().get('/api/usuarios/me').set('Authorization', `Bearer ${token}`);

      expect(res.headers['x-trace-id']).toMatch(/^[0-9a-f]{32}$/);
      expect(usuarios.recibidas[0].headers.traceparent).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
      expect(traceIdDe(usuarios.recibidas[0].headers.traceparent)).toBe(res.headers['x-trace-id']);
    });

    it('si la app manda traceparent, el recorrido continúa con su trace id', async () => {
      const res = await http().get(`/api/comercios`).set('traceparent', TRACEPARENT);

      expect(res.headers['x-trace-id']).toBe(TRACE);
      expect(traceIdDe(usuarios.recibidas[0].headers.traceparent)).toBe(TRACE);
    });

    it('un traceparent inválido no se reenvía: empieza un recorrido nuevo', async () => {
      const res = await http().get('/api/comercios').set('traceparent', 'no-es-un-traceparent');

      expect(res.headers['x-trace-id']).toMatch(/^[0-9a-f]{32}$/);
      expect(usuarios.recibidas[0].headers.traceparent).not.toBe('no-es-un-traceparent');
      expect(traceIdDe(usuarios.recibidas[0].headers.traceparent)).toBe(res.headers['x-trace-id']);
    });

    it('cada solicitud es un recorrido distinto', async () => {
      const a = await http().get('/api/comercios');
      const b = await http().get('/api/comercios');
      expect(a.headers['x-trace-id']).not.toBe(b.headers['x-trace-id']);
    });

    it('los errores también traen X-Trace-Id (401 sin token, 404 ruta desconocida)', async () => {
      const sinToken = await http().get('/api/usuarios/me').set('traceparent', TRACEPARENT);
      const noExiste = await http().get('/api/no-existe');

      expect(sinToken.status).toBe(401);
      expect(sinToken.headers['x-trace-id']).toBe(TRACE);
      expect(noExiste.status).toBe(404);
      expect(noExiste.headers['x-trace-id']).toMatch(/^[0-9a-f]{32}$/);
    });

    it('CORS: el navegador puede mandar traceparent y leer X-Trace-Id', async () => {
      const preflight = await http()
        .options('/api/pedidos')
        .set('Origin', 'http://localhost:8081')
        .set('Access-Control-Request-Method', 'POST')
        .set('Access-Control-Request-Headers', 'authorization,content-type,traceparent');
      const res = await http().get('/api/comercios').set('Origin', 'http://localhost:8081');

      expect(preflight.headers['access-control-allow-headers']).toMatch(/traceparent/i);
      expect(res.headers['access-control-expose-headers']).toMatch(/x-trace-id/i);
    });
  });

  describe('CORS (apps web en otro origen, p. ej. Expo web en :8081)', () => {
    it('permite mandar Idempotency-Key y deja leer Idempotent-Replayed', async () => {
      const preflight = await http()
        .options('/api/pagos')
        .set('Origin', 'http://localhost:8081')
        .set('Access-Control-Request-Method', 'POST')
        .set('Access-Control-Request-Headers', 'authorization,content-type,idempotency-key');
      const { token } = await tokenDe('CLIENTE');
      pagos.responder({ status: 201, headers: { 'idempotent-replayed': 'true' }, body: {} });
      const respuesta = await http()
        .post('/api/pagos')
        .set('Origin', 'http://localhost:8081')
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', randomUUID())
        .send({ pedido_id: randomUUID(), token_tarjeta: 'tok_visa_aprobada' });

      expect(preflight.headers['access-control-allow-headers']).toMatch(/idempotency-key/i);
      expect(respuesta.headers['access-control-expose-headers']).toMatch(/idempotent-replayed/i);
    });

    it('un origen permitido recibe los headers CORS en el preflight', async () => {
      const res = await http()
        .options('/api/repartidores/me/ubicacion')
        .set('Origin', 'http://localhost:8081')
        .set('Access-Control-Request-Method', 'PUT')
        .set('Access-Control-Request-Headers', 'authorization,content-type');

      expect(res.status).toBe(204);
      expect(res.headers['access-control-allow-origin']).toBe('http://localhost:8081');
      expect(res.headers['access-control-allow-headers']).toMatch(/authorization/i);
      expect(res.headers['access-control-allow-methods']).toMatch(/PUT/);
    });

    it('un origen que no está en la lista no recibe permiso', async () => {
      const res = await http().get(`/api/comercios/${randomUUID()}/productos`).set('Origin', 'https://sitio-malicioso.example');

      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    });
  });

  describe('seguridad en la puerta: lo que se rechaza nunca llega al servicio', () => {
    it('ruta protegida sin token → 401 con WWW-Authenticate', async () => {
      const res = await http().get('/api/usuarios/me');

      esperarProblema(res, 401);
      expect(res.headers['www-authenticate']).toMatch(/^Bearer/);
      expect(usuarios.recibidas).toHaveLength(0);
    });

    it('token vencido → 401', async () => {
      const { token } = await emitirToken(claves.privateKey, { exp: Math.floor(Date.now() / 1000) - 60 });

      esperarProblema(await http().get(`/api/pedidos/${randomUUID()}`).set('Authorization', `Bearer ${token}`), 401);
      expect(pedidos.recibidas).toHaveLength(0);
    });

    it('token firmado con otra clave (pulsera falsa) → 401', async () => {
      const { token } = await emitirToken(generarClaves().privateKey, { rol: 'ADMIN' });

      esperarProblema(await http().get('/api/usuarios/me').set('Authorization', `Bearer ${token}`), 401);
      expect(usuarios.recibidas).toHaveLength(0);
    });

    it('token para otra audiencia → 401', async () => {
      const { token } = await emitirToken(claves.privateKey, { aud: 'otra-app' });

      esperarProblema(await http().get('/api/usuarios/me').set('Authorization', `Bearer ${token}`), 401);
      expect(usuarios.recibidas).toHaveLength(0);
    });

    it.each(['REPARTIDOR', 'COMERCIO', 'ADMIN'])('rol %s no puede crear pedidos → 403', async (rol) => {
      const { token, sub } = await tokenDe(rol);

      esperarProblema(await http().post('/api/pedidos').set('Authorization', `Bearer ${token}`).send(pedidoDe(sub)), 403);
      expect(pedidos.recibidas).toHaveLength(0);
    });

    it('un ADMIN puede consultar pedidos (pedidos decide qué ve cada uno)', async () => {
      const { token } = await tokenDe('ADMIN');
      pedidos.responder({ status: 200, body: { id: 'p-1' } });

      const res = await http().get(`/api/pedidos/${randomUUID()}`).set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(200);
      expect(pedidos.recibidas).toHaveLength(1);
    });

    it('un COMERCIO puede consultar un pedido (pedidos decide si es de su negocio)', async () => {
      const { token } = await tokenDe('COMERCIO');
      pedidos.responder({ status: 200, body: { id: 'p-1' } });

      const res = await http().get(`/api/pedidos/${randomUUID()}`).set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(200);
      expect(pedidos.recibidas).toHaveLength(1);
    });

    it.each(['REPARTIDOR'])('rol %s no consulta pedidos en pedidos (lo suyo lo ve en despacho) → 403', async (rol) => {
      const { token } = await tokenDe(rol);

      esperarProblema(await http().get(`/api/pedidos/${randomUUID()}`).set('Authorization', `Bearer ${token}`), 403);
      expect(pedidos.recibidas).toHaveLength(0);
    });

    it('un CLIENTE no puede crear pedidos a nombre de otro cliente → 403', async () => {
      const { token } = await tokenDe('CLIENTE');

      const res = await http().post('/api/pedidos').set('Authorization', `Bearer ${token}`).send(pedidoDe(randomUUID()));

      esperarProblema(res, 403);
      expect(pedidos.recibidas).toHaveLength(0);
    });
  });

  describe('límite de intentos en login y registro (anti fuerza bruta)', () => {
    const login = (gateway: INestApplication) =>
      request(gateway.getHttpServer()).post('/api/auth/login').send({ email: 'benja@example.com', password: 'adivinando' });

    it('pasado el máximo responde 429 con Retry-After, y lo rechazado no llega a usuarios', async () => {
      const gateway = await crearGateway({ limiteAuth: { maximo: 3, ventanaMs: 60_000 } });
      try {
        usuarios.responder({ status: 401, body: { status: 401, title: 'Credenciales inválidas' } });
        for (let i = 0; i < 3; i++) expect((await login(gateway)).status).toBe(401);

        const res = await login(gateway);

        esperarProblema(res, 429);
        const espera = Number(res.headers['retry-after']);
        expect(Number.isInteger(espera)).toBe(true);
        expect(espera).toBeGreaterThan(0);
        expect(espera).toBeLessThanOrEqual(60);
        expect(usuarios.recibidas).toHaveLength(3);
      } finally {
        await gateway.close();
      }
    });

    it('login y registro comparten el contador: es la misma puerta', async () => {
      const gateway = await crearGateway({ limiteAuth: { maximo: 2, ventanaMs: 60_000 } });
      try {
        await login(gateway);
        await request(gateway.getHttpServer()).post('/api/auth/registro').send({});

        esperarProblema(await request(gateway.getHttpServer()).post('/api/auth/registro').send({}), 429);
        expect(usuarios.recibidas).toHaveLength(2);
      } finally {
        await gateway.close();
      }
    });

    it('sin proxy de confianza, inventar X-Forwarded-For no esquiva el límite', async () => {
      const gateway = await crearGateway({ limiteAuth: { maximo: 1, ventanaMs: 60_000 } });
      try {
        await login(gateway).set('x-forwarded-for', '203.0.113.1');
        const res = await login(gateway).set('x-forwarded-for', '203.0.113.2');
        esperarProblema(res, 429);
      } finally {
        await gateway.close();
      }
    });

    it('detrás de un proxy de confianza (nginx), cada cliente tiene su propio contador', async () => {
      // Los tests se conectan desde 127.0.0.1: confiar en "loopback" simula a nginx en la red interna.
      const gateway = await crearGateway({ limiteAuth: { maximo: 1, ventanaMs: 60_000 }, confiarEnProxy: 'loopback' });
      try {
        usuarios.responder({ status: 401, body: { status: 401, title: 'Credenciales inválidas' } });
        expect((await login(gateway).set('x-forwarded-for', '203.0.113.1')).status).toBe(401);
        // Otro cliente detrás del mismo proxy: no hereda el bloqueo del primero.
        expect((await login(gateway).set('x-forwarded-for', '203.0.113.2')).status).toBe(401);
        // El primero sí está bloqueado.
        esperarProblema(await login(gateway).set('x-forwarded-for', '203.0.113.1'), 429);
      } finally {
        await gateway.close();
      }
    });

    it('renovar la sesión no cuenta para el límite: una app con muchas pestañas no se bloquea', async () => {
      const gateway = await crearGateway({ limiteAuth: { maximo: 1, ventanaMs: 60_000 } });
      try {
        usuarios.responder({ status: 200, body: {} });
        await login(gateway);
        for (let i = 0; i < 3; i++) {
          const res = await request(gateway.getHttpServer())
            .post('/api/auth/refresh')
            .send({ refresh_token: 'q3Jx9c0nVbL8yP2mT5wR7eK1uA4sD6fG0hJ3kZ8xC2v' });
          expect(res.status).toBe(200);
        }
      } finally {
        await gateway.close();
      }
    });

    it('cuando pasa la ventana se puede volver a intentar', async () => {
      const gateway = await crearGateway({ limiteAuth: { maximo: 1, ventanaMs: 300 } });
      try {
        await login(gateway);
        esperarProblema(await login(gateway), 429);

        await new Promise((r) => setTimeout(r, 350));

        expect((await login(gateway)).status).toBe(200);
      } finally {
        await gateway.close();
      }
    });

    it('las rutas con token no se ven afectadas por el límite de auth', async () => {
      const gateway = await crearGateway({ limiteAuth: { maximo: 1, ventanaMs: 60_000 } });
      try {
        await login(gateway);
        esperarProblema(await login(gateway), 429);
        const { token } = await tokenDe('CLIENTE');

        const res = await request(gateway.getHttpServer()).get('/api/usuarios/me').set('Authorization', `Bearer ${token}`);

        expect(res.status).toBe(200);
      } finally {
        await gateway.close();
      }
    });
  });

  describe('fallas de los servicios de atrás', () => {
    it('servicio caído → 502 Problem Details', async () => {
      const gateway = await crearGateway({ usuariosUrl: 'http://127.0.0.1:1' });
      try {
        esperarProblema(await request(gateway.getHttpServer()).post('/api/auth/login').send({ email: 'a@b.com', password: 'x' }), 502);
      } finally {
        await gateway.close();
      }
    });

    it('servicio que no responde a tiempo → 504 Problem Details', async () => {
      const { token } = await tokenDe('CLIENTE');
      pedidos.responder({ status: 200, body: {}, demoraMs: 2000 });

      const res = await http().get(`/api/pedidos/${randomUUID()}`).set('Authorization', `Bearer ${token}`);

      esperarProblema(res, 504);
    });
  });
});
