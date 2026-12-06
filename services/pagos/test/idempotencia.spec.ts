// El corazón de la fase: la misma Idempotency-Key nunca cobra dos veces (contracts/api/pagos.openapi.yaml).
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import type { PasarelaSimulada } from '../src/pasarela/pasarela';
import { IdempotenciaService } from '../src/pagos/idempotencia.service';
import { nuevaClave, nuevoCliente, pagar, PedidosFalso, startApp, testDb } from './support/helpers';

describe('Idempotencia de pagos', () => {
  const db = testDb();
  let pedidos: PedidosFalso;

  beforeAll(async () => {
    pedidos = await new PedidosFalso().iniciar();
  });

  afterAll(async () => {
    await pedidos?.detener();
    await db.$disconnect();
  });

  describe('con una pasarela rápida', () => {
    let app: INestApplication;
    let pasarela: PasarelaSimulada;

    beforeAll(async () => {
      ({ app, pasarela } = await startApp(pedidos.url));
    });
    afterAll(() => app?.close());

    const cargosDelPedido = async (pedidoId: string) => {
      const ids = (await db.pago.findMany({ where: { pedidoId }, select: { id: true } })).map((p) => p.id);
      return pasarela.cargos.filter((c) => ids.includes(c.referencia));
    };

    it('repetir la misma solicitud con la misma clave devuelve la MISMA respuesta y no cobra otra vez', async () => {
      const cliente = nuevoCliente();
      const pedido = pedidos.nuevo(cliente);
      const clave = nuevaClave();
      const body = { pedido_id: pedido.id, token_tarjeta: 'tok_visa_aprobada' };

      const primera = await pagar(app, cliente, clave, body);
      const llamadasAPedidos = pedidos.llamadas.length;
      const segunda = await pagar(app, cliente, clave, body);
      const tercera = await pagar(app, cliente, clave, body);

      expect(primera.status).toBe(201);
      for (const repetida of [segunda, tercera]) {
        expect(repetida.status).toBe(201);
        expect(repetida.body).toEqual(primera.body);
        expect(repetida.headers['idempotent-replayed']).toBe('true');
        expect(repetida.headers.location).toBe(primera.headers.location);
      }
      expect(await cargosDelPedido(pedido.id)).toHaveLength(1);
      expect(await db.pago.count({ where: { pedidoId: pedido.id } })).toBe(1);
      // La respuesta guardada alcanza: ni siquiera se vuelve a preguntar a pedidos.
      expect(pedidos.llamadas.length).toBe(llamadasAPedidos);
    });

    it('un rechazo también se guarda: repetirlo devuelve el mismo RECHAZADO sin volver a la pasarela', async () => {
      const cliente = nuevoCliente();
      const pedido = pedidos.nuevo(cliente);
      const clave = nuevaClave();
      const body = { pedido_id: pedido.id, token_tarjeta: 'tok_fondos_insuficientes' };

      const primera = await pagar(app, cliente, clave, body);
      const llamadas = pasarela.llamadas;
      const segunda = await pagar(app, cliente, clave, body);

      expect(segunda.body).toEqual(primera.body);
      expect(segunda.body.estado).toBe('RECHAZADO');
      expect(pasarela.llamadas).toBe(llamadas);
    });

    it('la misma clave con OTRA solicitud → 422 y no se cobra nada nuevo', async () => {
      const cliente = nuevoCliente();
      const pedido = pedidos.nuevo(cliente);
      const otroPedido = pedidos.nuevo(cliente);
      const clave = nuevaClave();
      await pagar(app, cliente, clave, { pedido_id: pedido.id, token_tarjeta: 'tok_visa_aprobada' }).expect(201);

      const otroPedidoMismaClave = await pagar(app, cliente, clave, { pedido_id: otroPedido.id, token_tarjeta: 'tok_visa_aprobada' });
      const otraTarjetaMismaClave = await pagar(app, cliente, clave, { pedido_id: pedido.id, token_tarjeta: 'tok_mastercard_aprobada' });

      expect(otroPedidoMismaClave.status).toBe(422);
      expect(otraTarjetaMismaClave.status).toBe(422);
      expect(await db.pago.count({ where: { pedidoId: otroPedido.id } })).toBe(0);
      expect(await cargosDelPedido(pedido.id)).toHaveLength(1);
    });

    it('la clave es por cliente: la misma clave de otro cliente es otro intento y no ve la respuesta ajena', async () => {
      const clave = nuevaClave();
      const ana = nuevoCliente();
      const beto = nuevoCliente();
      const deAna = await pagar(app, ana, clave, { pedido_id: pedidos.nuevo(ana).id, token_tarjeta: 'tok_visa_aprobada' });

      const deBeto = await pagar(app, beto, clave, { pedido_id: pedidos.nuevo(beto).id, token_tarjeta: 'tok_visa_aprobada' });

      expect(deBeto.status).toBe(201);
      expect(deBeto.headers['idempotent-replayed']).toBeUndefined();
      expect(deBeto.body.id).not.toBe(deAna.body.id);
      expect(deBeto.body.cliente_id).toBe(beto);
    });

    it('un pedido ya pagado no se puede volver a pagar con otra clave (409): la base es la segunda red', async () => {
      const cliente = nuevoCliente();
      const pedido = pedidos.nuevo(cliente);
      await pagar(app, cliente, nuevaClave(), { pedido_id: pedido.id, token_tarjeta: 'tok_visa_aprobada' }).expect(201);

      const doble = await pagar(app, cliente, nuevaClave(), { pedido_id: pedido.id, token_tarjeta: 'tok_visa_aprobada' });

      expect(doble.status).toBe(409);
      expect(await cargosDelPedido(pedido.id)).toHaveLength(1);
    });

    it('si se perdió la respuesta de la pasarela (502), reintentar con la misma clave retoma el MISMO pago sin cobrar dos veces', async () => {
      const cliente = nuevoCliente();
      const pedido = pedidos.nuevo(cliente);
      const clave = nuevaClave();
      const body = { pedido_id: pedido.id, token_tarjeta: 'tok_timeout_tras_cobrar' };

      const primera = await pagar(app, cliente, clave, body);
      expect(primera.status).toBe(502);
      const pendiente = await db.pago.findFirstOrThrow({ where: { pedidoId: pedido.id } });
      expect(pendiente.estado).toBe('PENDIENTE');

      // Mientras tanto, otra clave para el mismo pedido no puede abrir un segundo pago.
      expect((await pagar(app, cliente, nuevaClave(), body)).status).toBe(409);

      const reintento = await pagar(app, cliente, clave, body);

      expect(reintento.status).toBe(201);
      expect(reintento.body).toMatchObject({ id: pendiente.id, estado: 'APROBADO' });
      expect(await db.pago.count({ where: { pedidoId: pedido.id } })).toBe(1);
      expect(await cargosDelPedido(pedido.id)).toHaveLength(1);
    });

    it('si el proceso se cayó con la clave tomada, cuando vence la reserva otro intento la retoma', async () => {
      const cliente = nuevoCliente();
      const pedido = pedidos.nuevo(cliente);
      const clave = nuevaClave();
      const body = { pedido_id: pedido.id, token_tarjeta: 'tok_visa_aprobada' };
      // Simula un primer intento que tomó la clave y se cayó antes de terminar (reserva vencida).
      await db.claveIdempotencia.create({
        data: {
          clienteId: cliente,
          clave,
          huella: IdempotenciaService.huella(body),
          estado: 'EN_PROCESO',
          bloqueadaHasta: new Date(Date.now() - 1_000),
          expiraEn: new Date(Date.now() + 60_000),
        },
      });

      const res = await pagar(app, cliente, clave, body);

      expect(res.status).toBe(201);
      expect(res.body.estado).toBe('APROBADO');
    });

    it('limpiarVencidas borra las claves de más de 24 h y deja las vigentes', async () => {
      const cliente = nuevoCliente();
      const base = { clienteId: cliente, huella: 'a'.repeat(64), estado: 'COMPLETADA' as const, bloqueadaHasta: new Date() };
      const vieja = randomUUID();
      const vigente = randomUUID();
      await db.claveIdempotencia.createMany({
        data: [
          { ...base, clave: vieja, expiraEn: new Date(Date.now() - 1_000) },
          { ...base, clave: vigente, expiraEn: new Date(Date.now() + 60_000) },
        ],
      });

      await app.get(IdempotenciaService).limpiarVencidas();

      const quedan = (await db.claveIdempotencia.findMany({ where: { clienteId: cliente } })).map((c) => c.clave);
      expect(quedan).toEqual([vigente]);
    });
  });

  describe('con una pasarela lenta (dos toques al mismo tiempo)', () => {
    let app: INestApplication;
    let pasarela: PasarelaSimulada;

    beforeAll(async () => {
      ({ app, pasarela } = await startApp(pedidos.url, { pasarelaLatenciaMs: 400 }));
    });
    afterAll(() => app?.close());

    it('5 solicitudes simultáneas con la misma clave: una cobra, las demás reciben 409 con Retry-After', async () => {
      const cliente = nuevoCliente();
      const pedido = pedidos.nuevo(cliente);
      const clave = nuevaClave();
      const body = { pedido_id: pedido.id, token_tarjeta: 'tok_visa_aprobada' };

      const respuestas = await Promise.all(Array.from({ length: 5 }, () => pagar(app, cliente, clave, body)));

      const estados = respuestas.map((r) => r.status).sort();
      expect(estados).toEqual([201, 409, 409, 409, 409]);
      for (const r of respuestas.filter((r) => r.status === 409)) expect(r.headers['retry-after']).toBe('1');
      const pago = respuestas.find((r) => r.status === 201)!.body;
      expect(pasarela.cargos.filter((c) => c.referencia === pago.id)).toHaveLength(1);

      // Cuando el primero termina, reintentar con la clave devuelve su respuesta.
      const despues = await pagar(app, cliente, clave, body);
      expect(despues.status).toBe(201);
      expect(despues.body).toEqual(pago);
    });

    it('dos claves distintas al mismo tiempo para el mismo pedido: solo una cobra (índice único parcial)', async () => {
      const cliente = nuevoCliente();
      const pedido = pedidos.nuevo(cliente);
      const body = { pedido_id: pedido.id, token_tarjeta: 'tok_visa_aprobada' };

      const [a, b] = await Promise.all([pagar(app, cliente, nuevaClave(), body), pagar(app, cliente, nuevaClave(), body)]);

      expect([a.status, b.status].sort()).toEqual([201, 409]);
      expect(await db.pago.count({ where: { pedidoId: pedido.id } })).toBe(1);
    });
  });
});
