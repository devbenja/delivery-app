// WebSocket de seguimiento en vivo contra contracts/events/seguimiento.asyncapi.yaml.
// despacho se reemplaza por un stub; Redis es real (desechable) porque por ahí llegan las posiciones.
import { randomUUID } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { INestApplication } from '@nestjs/common';
import { RedisContainer, StartedRedisContainer } from '@testcontainers/redis';
import Redis from 'ioredis';
import WebSocket from 'ws';
import { contratoEventos } from '@delivery/shared';
import { buildApp } from '../src/app.factory';
import { StubUpstream } from './support/stub-upstream';
import { emitirToken, generarClaves } from './support/tokens';

type Mensaje = { tipo: string; [k: string]: unknown };

/** Un cliente de prueba que guarda todo lo que recibe y permite esperar un mensaje o el cierre. */
class ClienteWs {
  readonly recibidos: Mensaje[] = [];
  cierre?: { codigo: number };
  private constructor(readonly ws: WebSocket) {
    ws.on('message', (datos) => this.recibidos.push(JSON.parse(datos.toString())));
    ws.on('close', (codigo) => (this.cierre = { codigo }));
  }

  static conectar(url: string): Promise<ClienteWs> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      const cliente = new ClienteWs(ws);
      ws.once('open', () => resolve(cliente));
      ws.once('error', reject);
    });
  }

  enviar(mensaje: unknown) {
    this.ws.send(typeof mensaje === 'string' ? mensaje : JSON.stringify(mensaje));
  }

  async esperar(tipo: string, timeoutMs = 3_000): Promise<Mensaje> {
    const limite = Date.now() + timeoutMs;
    for (;;) {
      const m = this.recibidos.find((r) => r.tipo === tipo);
      if (m) {
        this.recibidos.splice(this.recibidos.indexOf(m), 1);
        return m;
      }
      if (Date.now() > limite) throw new Error(`No llegó un mensaje "${tipo}" (llegaron: ${JSON.stringify(this.recibidos)})`);
      await new Promise((r) => setTimeout(r, 20));
    }
  }

  async esperarCierre(timeoutMs = 3_000): Promise<number> {
    const limite = Date.now() + timeoutMs;
    while (!this.cierre) {
      if (Date.now() > limite) throw new Error('La conexión no se cerró');
      await new Promise((r) => setTimeout(r, 20));
    }
    return this.cierre.codigo;
  }

  cerrar() {
    this.ws.close();
  }
}

describe('WebSocket /api/seguimiento', () => {
  const claves = generarClaves();
  const contrato = contratoEventos('seguimiento.asyncapi.yaml');
  let redisContenedor: StartedRedisContainer;
  let redis: Redis;
  let despacho: StubUpstream;
  let app: INestApplication;
  let url = '';
  const abiertos: ClienteWs[] = [];

  beforeAll(async () => {
    redisContenedor = await new RedisContainer('redis:7-alpine').start();
    redis = new Redis(redisContenedor.getConnectionUrl());
    despacho = await new StubUpstream().iniciar();
    const stub = 'http://127.0.0.1:9';
    app = await buildApp({
      port: 0,
      usuariosUrl: stub,
      pedidosUrl: stub,
      catalogoUrl: stub,
      notificacionesUrl: stub,
      despachoUrl: despacho.url,
      pagosUrl: stub,
      operacionesUrl: stub,
      redisUrl: redisContenedor.getConnectionUrl(),
      wsAutenticacionMs: 400,
      corsOrigenes: [],
      jwtPublicKeyPem: claves.publicKey,
      upstreamTimeoutMs: 500,
      limiteAuth: { maximo: 1000, ventanaMs: 60_000 },
    });
    await app.listen(0, '127.0.0.1');
    url = `ws://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api/seguimiento`;
  }, 120_000);

  afterEach(() => {
    despacho.reiniciar();
    abiertos.splice(0).forEach((c) => c.cerrar());
  });

  afterAll(async () => {
    await app?.close();
    await despacho?.detener();
    redis?.disconnect();
    await redisContenedor?.stop();
  });

  async function conectar() {
    const c = await ClienteWs.conectar(url);
    abiertos.push(c);
    return c;
  }

  /** Conecta y se autentica con un token del rol pedido. */
  async function autenticado(rol = 'CLIENTE') {
    const { token, sub } = await emitirToken(claves.privateKey, { rol });
    const c = await conectar();
    c.enviar({ tipo: 'autenticar', token });
    await c.esperar('autenticado');
    return { c, token, sub };
  }

  const seguimientoDe = (pedidoId: string) => ({ pedido_id: pedidoId, estado: 'ASIGNADO', repartidor: null, entrega: { calle: 'x', lat: 0, lng: 0 }, eta: null });
  const posicion = (pedidoId: string) => ({
    pedido_id: pedidoId,
    repartidor_id: randomUUID(),
    lat: -34.6037,
    lng: -58.3816,
    actualizado_en: new Date().toISOString(),
  });

  /** Publica en Redis como lo hace despacho, hasta que el cliente lo reciba (la suscripción tarda unos ms). */
  async function publicarHastaRecibir(c: ClienteWs, pedidoId: string) {
    const p = posicion(pedidoId);
    const limite = Date.now() + 3_000;
    while (!c.recibidos.some((m) => m.tipo === 'posicion')) {
      if (Date.now() > limite) throw new Error('No llegó la posición');
      await redis.publish(`despacho:seguimiento:${pedidoId}`, JSON.stringify(p));
      await new Promise((r) => setTimeout(r, 50));
    }
    return p;
  }

  describe('autenticación', () => {
    it('con un token válido responde "autenticado"', async () => {
      const { c } = await autenticado();

      expect(c.cierre).toBeUndefined();
    });

    it('sin autenticarse a tiempo, cierra con 4401', async () => {
      const c = await conectar();

      expect(await c.esperarCierre()).toBe(4401);
    });

    it('con un token inválido avisa NO_AUTENTICADO y cierra con 4401', async () => {
      const c = await conectar();
      c.enviar({ tipo: 'autenticar', token: 'no-es-un-jwt' });

      const error = await c.esperar('error');
      expect(contrato.validar('Error', error)).toEqual({ ok: true });
      expect(error.codigo).toBe('NO_AUTENTICADO');
      expect(await c.esperarCierre()).toBe(4401);
    });

    it('pedir "seguir" sin autenticarse cierra con 4401', async () => {
      const c = await conectar();
      c.enviar({ tipo: 'seguir', pedido_id: randomUUID() });

      expect((await c.esperar('error')).codigo).toBe('NO_AUTENTICADO');
      expect(await c.esperarCierre()).toBe(4401);
      expect(despacho.recibidas).toHaveLength(0);
    });

    it('un mensaje mal formado responde MENSAJE_INVALIDO sin cortar la conexión', async () => {
      const { c } = await autenticado();

      c.enviar('esto no es JSON');
      expect((await c.esperar('error')).codigo).toBe('MENSAJE_INVALIDO');
      c.enviar({ tipo: 'seguir', pedido_id: 'no-es-uuid' });
      expect((await c.esperar('error')).codigo).toBe('MENSAJE_INVALIDO');
      expect(c.cierre).toBeUndefined();
    });
  });

  describe('seguir un pedido', () => {
    it('pregunta a despacho con el token de la persona, manda la foto inicial y después las posiciones en vivo', async () => {
      const { c, token } = await autenticado();
      const pedidoId = randomUUID();
      despacho.responder({ status: 200, body: seguimientoDe(pedidoId) });

      c.enviar({ tipo: 'seguir', pedido_id: pedidoId });

      const siguiendo = await c.esperar('siguiendo');
      expect(contrato.validar('Siguiendo', siguiendo)).toEqual({ ok: true });
      expect(siguiendo.seguimiento).toEqual(seguimientoDe(pedidoId));
      expect(despacho.recibidas[0]).toMatchObject({ method: 'GET', url: `/pedidos/${pedidoId}/seguimiento` });
      expect(despacho.recibidas[0].headers.authorization).toBe(`Bearer ${token}`);

      const p = await publicarHastaRecibir(c, pedidoId);
      const recibida = await c.esperar('posicion');
      expect(contrato.validar('Posicion', recibida)).toEqual({ ok: true });
      expect(recibida).toEqual({ tipo: 'posicion', ...p });
    });

    it('si despacho dice 404 (no existe o no es suyo), avisa NO_ENCONTRADO y no le llegan posiciones', async () => {
      const { c } = await autenticado();
      const pedidoId = randomUUID();
      despacho.responder({ status: 404, body: { type: 'about:blank', title: 'No encontrado', status: 404 } });

      c.enviar({ tipo: 'seguir', pedido_id: pedidoId });

      expect(await c.esperar('error')).toMatchObject({ codigo: 'NO_ENCONTRADO', pedido_id: pedidoId });
      await redis.publish(`despacho:seguimiento:${pedidoId}`, JSON.stringify(posicion(pedidoId)));
      await new Promise((r) => setTimeout(r, 200));
      expect(c.recibidos.filter((m) => m.tipo === 'posicion')).toHaveLength(0);
    });

    it('si despacho no responde, avisa SERVICIO_NO_DISPONIBLE', async () => {
      const { c } = await autenticado();
      despacho.responder({ status: 200, body: {}, demoraMs: 2_000 });

      c.enviar({ tipo: 'seguir', pedido_id: randomUUID() });

      expect((await c.esperar('error')).codigo).toBe('SERVICIO_NO_DISPONIBLE');
    });

    it('no deja seguir más de 5 pedidos por conexión', async () => {
      const { c } = await autenticado('ADMIN');
      despacho.responder({ status: 200, body: seguimientoDe(randomUUID()) });

      for (let i = 0; i < 5; i++) {
        c.enviar({ tipo: 'seguir', pedido_id: randomUUID() });
        await c.esperar('siguiendo');
      }
      c.enviar({ tipo: 'seguir', pedido_id: randomUUID() });

      expect((await c.esperar('error')).codigo).toBe('DEMASIADOS_PEDIDOS');
    });

    it('dos personas siguiendo el mismo pedido reciben las dos; si una se va, la otra sigue recibiendo', async () => {
      const pedidoId = randomUUID();
      despacho.responder({ status: 200, body: seguimientoDe(pedidoId) });
      const uno = (await autenticado()).c;
      const dos = (await autenticado('ADMIN')).c;
      uno.enviar({ tipo: 'seguir', pedido_id: pedidoId });
      dos.enviar({ tipo: 'seguir', pedido_id: pedidoId });
      await uno.esperar('siguiendo');
      await dos.esperar('siguiendo');

      await publicarHastaRecibir(uno, pedidoId);
      await dos.esperar('posicion');
      uno.cerrar();
      await uno.esperarCierre();
      dos.recibidos.length = 0;

      await publicarHastaRecibir(dos, pedidoId);
      expect(dos.recibidos.some((m) => m.tipo === 'posicion')).toBe(true);
    });
  });

  it('otra ruta no acepta WebSocket', async () => {
    await expect(ClienteWs.conectar(url.replace('/api/seguimiento', '/api/otra'))).rejects.toThrow();
  });
});
