// Fase 19 (docs/adr/015-notificaciones-push.md): celulares, preferencias y el enviador de Expo Push.
// Contratos: contracts/api/notificaciones.openapi.yaml v0.2.0 y contracts/events/notificaciones.asyncapi.yaml v0.5.0 (sección 4).
// Postgres y RabbitMQ son reales; Expo es un servidor falso (test/support/expo-falso.ts).
import { randomBytes, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ChannelModel, ConfirmChannel } from 'amqplib';
import request from 'supertest';
import { contratoApi } from '@delivery/shared';
import { PrismaClient } from '../src/generated/prisma/client';
import { EnviadorPush } from '../src/push/enviador';
import { iniciarExpoFalso, type ExpoFalso } from './support/expo-falso';
import { bearer, conectarRabbit, dormir, esperarHasta, eventoPedidoConfirmado, publicar, startApp, testDb } from './support/helpers';

const tokenNuevo = () => `ExponentPushToken[${randomBytes(11).toString('base64url')}]`;

describe('Push (Fase 19)', () => {
  let app: INestApplication;
  let db: PrismaClient;
  let expo: ExpoFalso;
  let conexion: ChannelModel;
  let canal: ConfirmChannel;
  const contrato = contratoApi('notificaciones.openapi.yaml');

  beforeAll(async () => {
    expo = await iniciarExpoFalso();
    ({ conexion, canal } = await conectarRabbit());
    db = testDb();
    // Sin trabajador automático: cada test corre las vueltas del enviador cuando quiere (deterministas).
    app = await startApp({ expoPushUrl: expo.url, pushIntervaloMs: 0, pushReintentoBaseMs: 40, pushRecibosMs: 0 });
  });

  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
    await conexion?.close();
    await expo?.cerrar();
  });

  beforeEach(async () => {
    expo.limpiar();
    // Lo que quedó a medio camino de un test anterior (un reintento programado) no se mezcla con el siguiente.
    await db.envio.updateMany({ where: { estado: { in: ['PENDIENTE', 'ENVIADO'] } }, data: { estado: 'FALLIDO' } });
  });

  const http = () => request(app.getHttpServer());
  const enviador = () => app.get(EnviadorPush);
  const registrar = (usuario: string, token: string, rol: 'CLIENTE' | 'REPARTIDOR' = 'CLIENTE', plataforma = 'android') =>
    http().post('/notificaciones/dispositivos').set('Authorization', bearer(usuario, rol)).send({ token, plataforma });

  /** Confirma un pedido de `cliente` por RabbitMQ y espera su aviso en la bandeja. */
  async function pedidoDe(cliente: string) {
    const evento = eventoPedidoConfirmado();
    evento.payload.cliente_id = cliente;
    await publicar(canal, evento, evento.event_id);
    return esperarHasta(() => db.notificacion.findFirst({ where: { pedidoId: evento.payload.pedido_id, destinatarioId: cliente } }).then((a) => a ?? undefined));
  }
  const enviosDe = (notificacionId: string) => db.envio.findMany({ where: { notificacionId }, orderBy: { token: 'asc' } });

  describe('POST /notificaciones/dispositivos', () => {
    it('registra el celular del cliente y del repartidor (204)', async () => {
      const [cliente, repartidor] = [randomUUID(), randomUUID()];
      const [t1, t2] = [tokenNuevo(), tokenNuevo()];

      expect((await registrar(cliente, t1, 'CLIENTE', 'ios')).status).toBe(204);
      expect((await registrar(repartidor, t2, 'REPARTIDOR')).status).toBe(204);

      expect(await db.dispositivo.findUnique({ where: { token: t1 } })).toMatchObject({ usuarioId: cliente, rol: 'CLIENTE', plataforma: 'ios' });
      expect(await db.dispositivo.findUnique({ where: { token: t2 } })).toMatchObject({ usuarioId: repartidor, rol: 'REPARTIDOR' });
    });

    it('registrar de nuevo es idempotente; si otro usuario entra en el mismo celular, el token pasa a él', async () => {
      const [ana, beto] = [randomUUID(), randomUUID()];
      const token = tokenNuevo();

      await registrar(ana, token);
      await registrar(ana, token);
      await registrar(beto, token);

      const filas = await db.dispositivo.findMany({ where: { token } });
      expect(filas).toHaveLength(1);
      expect(filas[0].usuarioId).toBe(beto);
    });

    it('como mucho 10 celulares por usuario: el 11.º da de baja el que hace más tiempo no se registra', async () => {
      const usuario = randomUUID();
      const tokens = Array.from({ length: 11 }, tokenNuevo);
      for (const t of tokens) {
        await registrar(usuario, t);
        await dormir(5);
      }

      const quedan = (await db.dispositivo.findMany({ where: { usuarioId: usuario } })).map((d) => d.token);
      expect(quedan).toHaveLength(10);
      expect(quedan).not.toContain(tokens[0]);
    });

    it.each([
      ['un token que no es de Expo', { token: 'fcm:abc123', plataforma: 'android' }],
      ['una plataforma desconocida', { token: 'ExponentPushToken[abc]', plataforma: 'windows-phone' }],
      ['campos de más', { token: 'ExponentPushToken[abc]', plataforma: 'ios', usuario_id: randomUUID() }],
    ])('rechaza %s (400)', async (_caso, cuerpo) => {
      const res = await http().post('/notificaciones/dispositivos').set('Authorization', bearer(randomUUID(), 'CLIENTE')).send(cuerpo);

      expect(res.status).toBe(400);
      expect(contrato.validar('Problema', res.body)).toEqual({ ok: true });
    });

    it('sin token → 401; un comercio o un admin → 403', async () => {
      expect((await http().post('/notificaciones/dispositivos').send({ token: tokenNuevo(), plataforma: 'ios' })).status).toBe(401);
      for (const rol of ['COMERCIO', 'ADMIN'] as const) {
        const res = await http().post('/notificaciones/dispositivos').set('Authorization', bearer(randomUUID(), rol)).send({ token: tokenNuevo(), plataforma: 'ios' });
        expect(res.status).toBe(403);
      }
    });
  });

  describe('DELETE /notificaciones/dispositivos/{token}', () => {
    it('da de baja el celular propio (204)', async () => {
      const usuario = randomUUID();
      const token = tokenNuevo();
      await registrar(usuario, token);

      const res = await http().delete(`/notificaciones/dispositivos/${encodeURIComponent(token)}`).set('Authorization', bearer(usuario, 'CLIENTE'));

      expect(res.status).toBe(204);
      expect(await db.dispositivo.findUnique({ where: { token } })).toBeNull();
    });

    it('el de otro usuario no se toca, pero responde 204 igual (no revela nada)', async () => {
      const [duena, otro] = [randomUUID(), randomUUID()];
      const token = tokenNuevo();
      await registrar(duena, token);

      const res = await http().delete(`/notificaciones/dispositivos/${encodeURIComponent(token)}`).set('Authorization', bearer(otro, 'CLIENTE'));

      expect(res.status).toBe(204);
      expect(await db.dispositivo.findUnique({ where: { token } })).toMatchObject({ usuarioId: duena });
    });

    it('un token mal formado → 400', async () => {
      const res = await http().delete('/notificaciones/dispositivos/no-es-un-token').set('Authorization', bearer(randomUUID(), 'CLIENTE'));
      expect(res.status).toBe(400);
    });
  });

  describe('preferencias', () => {
    it('por defecto suenan todos los avisos del rol, en el orden del contrato', async () => {
      const cliente = await http().get('/notificaciones/preferencias').set('Authorization', bearer(randomUUID(), 'CLIENTE'));
      const repartidor = await http().get('/notificaciones/preferencias').set('Authorization', bearer(randomUUID(), 'REPARTIDOR'));

      expect(cliente.status).toBe(200);
      expect(contrato.validar('Preferencias', cliente.body)).toEqual({ ok: true });
      expect(cliente.body.preferencias.map((p: { tipo: string }) => p.tipo)).toEqual(['PEDIDO_RECIBIDO', 'PEDIDO_LISTO', 'PEDIDO_EN_CAMINO', 'PEDIDO_ENTREGADO', 'PEDIDO_CANCELADO']);
      expect(repartidor.body.preferencias.map((p: { tipo: string }) => p.tipo)).toEqual(['PEDIDO_ASIGNADO', 'PEDIDO_PARA_RETIRAR', 'PEDIDO_CANCELADO']);
      for (const p of [...cliente.body.preferencias, ...repartidor.body.preferencias]) {
        expect(p.activa).toBe(true);
        expect(p.descripcion.length).toBeGreaterThan(5);
      }
    });

    it('PUT cambia solo los tipos enviados y devuelve todas', async () => {
      const usuario = randomUUID();

      const res = await http().put('/notificaciones/preferencias').set('Authorization', bearer(usuario, 'CLIENTE')).send({ preferencias: { PEDIDO_LISTO: false } });
      await http().put('/notificaciones/preferencias').set('Authorization', bearer(usuario, 'CLIENTE')).send({ preferencias: { PEDIDO_RECIBIDO: false } });
      const despues = await http().put('/notificaciones/preferencias').set('Authorization', bearer(usuario, 'CLIENTE')).send({ preferencias: { PEDIDO_RECIBIDO: true } });

      expect(res.status).toBe(200);
      expect(contrato.validar('Preferencias', despues.body)).toEqual({ ok: true });
      const activas = Object.fromEntries(despues.body.preferencias.map((p: { tipo: string; activa: boolean }) => [p.tipo, p.activa]));
      expect(activas).toEqual({ PEDIDO_RECIBIDO: true, PEDIDO_LISTO: false, PEDIDO_EN_CAMINO: true, PEDIDO_ENTREGADO: true, PEDIDO_CANCELADO: true });
      // Las de otro usuario no cambian.
      const otro = await http().get('/notificaciones/preferencias').set('Authorization', bearer(randomUUID(), 'CLIENTE'));
      expect(otro.body.preferencias.every((p: { activa: boolean }) => p.activa)).toBe(true);
    });

    it.each([
      ['un tipo de otro rol', { preferencias: { PEDIDO_ASIGNADO: false } }],
      ['un tipo que no existe', { preferencias: { PEDIDO_VOLADOR: false } }],
      ['un valor que no es sí o no', { preferencias: { PEDIDO_LISTO: 'no' } }],
      ['nada para cambiar', { preferencias: {} }],
    ])('rechaza %s (400)', async (_caso, cuerpo) => {
      const res = await http().put('/notificaciones/preferencias').set('Authorization', bearer(randomUUID(), 'CLIENTE')).send(cuerpo);
      expect(res.status).toBe(400);
    });

    it('un comercio → 403', async () => {
      expect((await http().get('/notificaciones/preferencias').set('Authorization', bearer(randomUUID(), 'COMERCIO'))).status).toBe(403);
    });
  });

  describe('fan-out: un aviso, cada celular de la persona', () => {
    it('cada celular del cliente recibe el push con título, texto y a qué pedido lleva', async () => {
      const cliente = randomUUID();
      const [t1, t2, ajeno] = [tokenNuevo(), tokenNuevo(), tokenNuevo()];
      await registrar(cliente, t1);
      await registrar(cliente, t2, 'CLIENTE', 'ios');
      await registrar(randomUUID(), ajeno);

      const aviso = await pedidoDe(cliente);
      await enviador().vuelta();

      expect(expo.mensajes.map((m) => m.to).sort()).toEqual([t1, t2].sort());
      for (const m of expo.mensajes) {
        expect(m).toMatchObject({ title: 'Recibimos tu pedido', body: aviso.mensaje, sound: 'default', data: { pedido_id: aviso.pedidoId, tipo: 'PEDIDO_RECIBIDO', notificacion_id: aviso.id } });
      }
      expect((await enviosDe(aviso.id)).map((e) => e.estado)).toEqual(['ENVIADO', 'ENVIADO']);
    });

    it('con la preferencia apagada no suena, pero el aviso queda en la bandeja', async () => {
      const cliente = randomUUID();
      await registrar(cliente, tokenNuevo());
      await http().put('/notificaciones/preferencias').set('Authorization', bearer(cliente, 'CLIENTE')).send({ preferencias: { PEDIDO_RECIBIDO: false } });

      const aviso = await pedidoDe(cliente);
      await enviador().vuelta();

      expect(expo.mensajes).toHaveLength(0);
      expect(await enviosDe(aviso.id)).toHaveLength(0);
      expect(aviso.titulo).toBe('Recibimos tu pedido');
    });

    it('manda en tandas de hasta `pushTanda` mensajes', async () => {
      const otra = await startApp({ expoPushUrl: expo.url, pushIntervaloMs: 0, pushTanda: 2 });
      try {
        const cliente = randomUUID();
        for (let i = 0; i < 3; i++) await registrar(cliente, tokenNuevo());

        await pedidoDe(cliente);
        await otra.get(EnviadorPush).vuelta();
        await otra.get(EnviadorPush).vuelta();

        expect(expo.tandas.map((t) => t.length)).toEqual([2, 1]);
      } finally {
        await otra.close();
      }
    });

    it('dos enviadores a la vez nunca mandan el mismo envío (FOR UPDATE SKIP LOCKED)', async () => {
      const otra = await startApp({ expoPushUrl: expo.url, pushIntervaloMs: 0, pushTanda: 3 });
      try {
        const clientes = Array.from({ length: 4 }, () => randomUUID());
        const tokens: string[] = [];
        for (const c of clientes)
          for (let i = 0; i < 3; i++) {
            const t = tokenNuevo();
            tokens.push(t);
            await registrar(c, t);
          }
        for (const c of clientes) await pedidoDe(c);

        await Promise.all([enviador().vuelta(), otra.get(EnviadorPush).vuelta(), enviador().vuelta(), otra.get(EnviadorPush).vuelta()]);
        await Promise.all([enviador().vuelta(), otra.get(EnviadorPush).vuelta()]);

        const enviados = expo.mensajes.map((m) => m.to);
        expect(enviados.sort()).toEqual([...tokens].sort()); // cada uno, exactamente una vez
      } finally {
        await otra.close();
      }
    });

    it('con el trabajador encendido, el push sale solo, sin que nadie lo pida', async () => {
      const otra = await startApp({ expoPushUrl: expo.url, pushIntervaloMs: 200 });
      try {
        const cliente = randomUUID();
        const token = tokenNuevo();
        await registrar(cliente, token);

        await pedidoDe(cliente);

        await esperarHasta(() => (expo.mensajes.some((m) => m.to === token) ? true : undefined), 5_000);
      } finally {
        await otra.close();
      }
    });
  });

  describe('Expo poco confiable: reintentos', () => {
    it('si Expo falla (500, 429), reintenta con espera creciente hasta que sale', async () => {
      const cliente = randomUUID();
      await registrar(cliente, tokenNuevo());
      const aviso = await pedidoDe(cliente);
      expo.fallarSend(500, 1);

      await enviador().vuelta(); // 500
      const [tras1] = await enviosDe(aviso.id);
      expect(tras1).toMatchObject({ estado: 'PENDIENTE', intentos: 1 });
      expect(tras1.proximoIntentoEn.getTime()).toBeGreaterThan(Date.now());

      expo.fallarSend(429, 1);
      await dormir(60);
      await enviador().vuelta(); // 429
      const [tras2] = await enviosDe(aviso.id);
      expect(tras2.intentos).toBe(2);
      // La espera se duplica: 40 ms, después 80 ms.
      expect(tras2.proximoIntentoEn.getTime() - tras2.actualizadoEn.getTime()).toBeGreaterThanOrEqual(75);

      await enviador().vuelta(); // todavía no le toca
      expect(expo.mensajes).toHaveLength(0);
      await dormir(100);
      await enviador().vuelta();
      expect(expo.mensajes).toHaveLength(1);
      expect((await enviosDe(aviso.id))[0]).toMatchObject({ estado: 'ENVIADO', intentos: 3 });
    });

    it('al 5.º intento fallido queda FALLIDO y no se insiste más', async () => {
      const cliente = randomUUID();
      await registrar(cliente, tokenNuevo());
      const aviso = await pedidoDe(cliente);
      expo.fallarSend(503, 100);

      for (let i = 0; i < 7; i++) {
        await enviador().vuelta();
        await dormir(40 * 2 ** i + 10);
      }

      const [envio] = await enviosDe(aviso.id);
      expect(envio).toMatchObject({ estado: 'FALLIDO', intentos: 5 });
      expect(envio.error).toMatch(/503/);
    });

    it('sin conexión con Expo también reintenta', async () => {
      const caida = await startApp({ expoPushUrl: 'http://127.0.0.1:9/--/api/v2/push', pushIntervaloMs: 0 });
      try {
        const cliente = randomUUID();
        await registrar(cliente, tokenNuevo());
        const aviso = await pedidoDe(cliente);

        await caida.get(EnviadorPush).vuelta();

        expect((await enviosDe(aviso.id))[0]).toMatchObject({ estado: 'PENDIENTE', intentos: 1 });
      } finally {
        await caida.close();
        await enviador().vuelta(); // que no quede pendiente para otros tests
      }
    });

    it('un 400 de Expo no se reintenta: reintentar no lo arregla', async () => {
      const cliente = randomUUID();
      await registrar(cliente, tokenNuevo());
      const aviso = await pedidoDe(cliente);
      expo.fallarSend(400, 1);

      await enviador().vuelta();

      expect((await enviosDe(aviso.id))[0]).toMatchObject({ estado: 'FALLIDO', intentos: 1 });
    });

    it('manda el access token de Expo si está configurado', async () => {
      const otra = await startApp({ expoPushUrl: expo.url, pushIntervaloMs: 0, expoAccessToken: 'token-de-prueba' });
      try {
        const cliente = randomUUID();
        await registrar(cliente, tokenNuevo());
        await pedidoDe(cliente);

        await otra.get(EnviadorPush).vuelta();

        expect(expo.ultimasCabeceras.authorization).toBe('Bearer token-de-prueba');
      } finally {
        await otra.close();
      }
    });
  });

  describe('tickets, recibos y limpieza de tokens inválidos', () => {
    it('ticket DeviceNotRegistered: FALLIDO y el celular se da de baja (la app se desinstaló)', async () => {
      const cliente = randomUUID();
      const [vivo, muerto] = [tokenNuevo(), tokenNuevo()];
      await registrar(cliente, vivo);
      await registrar(cliente, muerto);
      expo.ticketConError(muerto, 'DeviceNotRegistered');
      const aviso = await pedidoDe(cliente);

      await enviador().vuelta();

      const envios = await enviosDe(aviso.id);
      expect(envios.find((e) => e.token === muerto)).toMatchObject({ estado: 'FALLIDO', error: 'DeviceNotRegistered' });
      expect(envios.find((e) => e.token === vivo)?.estado).toBe('ENVIADO');
      expect(await db.dispositivo.findUnique({ where: { token: muerto } })).toBeNull();
      expect(await db.dispositivo.findUnique({ where: { token: vivo } })).not.toBeNull();
    });

    it('ticket MessageRateExceeded: se reintenta', async () => {
      const cliente = randomUUID();
      const token = tokenNuevo();
      await registrar(cliente, token);
      expo.ticketConError(token, 'MessageRateExceeded');
      const aviso = await pedidoDe(cliente);

      await enviador().vuelta();

      expect((await enviosDe(aviso.id))[0]).toMatchObject({ estado: 'PENDIENTE', intentos: 1, error: 'MessageRateExceeded' });
    });

    it('recibo ok → ENTREGADO; recibo DeviceNotRegistered → FALLIDO y baja del celular', async () => {
      const cliente = randomUUID();
      const [bien, mal] = [tokenNuevo(), tokenNuevo()];
      await registrar(cliente, bien);
      await registrar(cliente, mal);
      expo.reciboConError(mal, 'DeviceNotRegistered');
      const aviso = await pedidoDe(cliente);

      await enviador().vuelta(); // envía (tickets ok)
      await enviador().vuelta(); // pide los recibos (pushRecibosMs = 0 en estos tests)

      expect(expo.pedidosDeRecibos.flat()).toHaveLength(2);
      const envios = await enviosDe(aviso.id);
      expect(envios.find((e) => e.token === bien)?.estado).toBe('ENTREGADO');
      expect(envios.find((e) => e.token === mal)).toMatchObject({ estado: 'FALLIDO', error: 'DeviceNotRegistered' });
      expect(await db.dispositivo.findUnique({ where: { token: mal } })).toBeNull();
    });

    it('si el recibo todavía no está, lo vuelve a pedir más tarde', async () => {
      const cliente = randomUUID();
      const token = tokenNuevo();
      await registrar(cliente, token);
      expo.reciboPendiente(token);
      const aviso = await pedidoDe(cliente);

      await enviador().vuelta();
      await enviador().vuelta();
      await enviador().vuelta();

      expect(expo.pedidosDeRecibos.flat().length).toBeGreaterThanOrEqual(2);
      expect((await enviosDe(aviso.id))[0].estado).toBe('ENVIADO');
    });

    it('limpieza: borra envíos terminados de más de 7 días y celulares sin registrarse en 60 días', async () => {
      const usuario = randomUUID();
      const [viejo, reciente] = [tokenNuevo(), tokenNuevo()];
      await registrar(usuario, viejo);
      await registrar(usuario, reciente);
      await db.dispositivo.update({ where: { token: viejo }, data: { vistoEn: new Date(Date.now() - 61 * 86_400_000) } });
      const aviso = await pedidoDe(usuario);
      await enviador().vuelta();
      await db.envio.updateMany({ where: { notificacionId: aviso.id }, data: { estado: 'ENTREGADO', actualizadoEn: new Date(Date.now() - 8 * 86_400_000) } });

      await enviador().limpiar();

      expect(await db.dispositivo.findUnique({ where: { token: viejo } })).toBeNull();
      expect(await db.dispositivo.findUnique({ where: { token: reciente } })).not.toBeNull();
      expect(await enviosDe(aviso.id)).toHaveLength(0);
      // El aviso de la bandeja no se toca.
      expect(await db.notificacion.findUnique({ where: { id: aviso.id } })).not.toBeNull();
    });
  });

  it('el repartidor recibe el push de su pedido asignado', async () => {
    // Esto lo cubre el consumidor; acá se confirma que el aviso del repartidor también se reparte a su celular.
    const repartidor = randomUUID();
    const token = tokenNuevo();
    await registrar(repartidor, token, 'REPARTIDOR');
    const confirmado = eventoPedidoConfirmado();
    await publicar(canal, confirmado, confirmado.event_id);
    const { eventos, publicarEvento } = await import('./support/helpers');
    await esperarHasta(() => db.pedido.findUnique({ where: { pedidoId: confirmado.payload.pedido_id } }).then((p) => p ?? undefined));
    await publicarEvento(canal, eventos.asignado(confirmado.payload, repartidor));
    await esperarHasta(() => db.notificacion.findFirst({ where: { destinatarioId: repartidor } }).then((a) => a ?? undefined));

    await enviador().vuelta();

    expect(expo.mensajes.find((m) => m.to === token)).toMatchObject({ title: 'Tienes un pedido para llevar', priority: 'high', channelId: 'pedidos' });
  });
});
