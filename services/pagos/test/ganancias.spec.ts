// El libro contable (contracts/api/pagos.openapi.yaml v0.4.0, docs/adr/017-libro-contable.md): cada entrega y cada
// propina dejan un asiento de doble entrada que suma cero; el libro no se edita, solo se compensa con reversas.
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { inject } from 'vitest';
import { BusDePrueba, contratoApi, esperarQue } from '@delivery/shared';
import type { PrismaClient } from '../src/generated/prisma/client';
import { bearer, dejarPropina, nuevaClave, nuevoCliente, pagar, PedidosFalso, startApp, testDb } from './support/helpers';

const contrato = contratoApi('pagos.openapi.yaml');
const HORA_MS = 3_600_000;
/** El día (YYYY-MM-DD) de un instante en Managua. */
const diaEnManagua = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Managua' }).format(d);

describe('Libro contable de las ganancias (v0.4.0)', () => {
  const db: PrismaClient = testDb();
  let pedidos: PedidosFalso;
  let bus: BusDePrueba;
  let app: INestApplication;

  beforeAll(async () => {
    pedidos = await new PedidosFalso().iniciar();
    bus = await BusDePrueba.abrir(inject('rabbitmqUrl'));
    ({ app } = await startApp(pedidos.url, { comisionEnvioPct: 20 }));
  });

  afterAll(async () => {
    await app?.close();
    await bus?.cerrar();
    await pedidos?.detener();
    await db.$disconnect();
  });

  const http = () => request(app.getHttpServer());
  const asientosDe = (pedidoId: string) => db.asiento.findMany({ where: { pedidoId }, include: { movimientos: true }, orderBy: { creadoEn: 'asc' } });
  const montos = (movs: { cuenta: string; montoCentavos: number }[]) => Object.fromEntries(movs.map((m) => [m.cuenta, m.montoCentavos]));
  const misGanancias = (repartidor: string, query = '') => http().get(`/ganancias/me${query}`).set('Authorization', bearer(repartidor, 'REPARTIDOR'));
  const reporte = (query = '', rol: 'ADMIN' | 'REPARTIDOR' | 'CLIENTE' | 'COMERCIO' = 'ADMIN') =>
    http().get(`/ganancias/reporte${query}`).set('Authorization', bearer(randomUUID(), rol));
  const revertir = (asientoId: string, motivo: unknown = 'El cliente nunca recibió el pedido', rol: 'ADMIN' | 'REPARTIDOR' = 'ADMIN') =>
    http().post(`/ganancias/asientos/${asientoId}/reversa`).set('Authorization', bearer(randomUUID(), rol)).send({ motivo });

  /** Un pedido cobrado (con su costo de envío) y entregado por `repartidor`. Espera a que se anote la entrega. */
  async function entregado(repartidor: string, envio = 3000, { esperar = true } = {}) {
    const cliente = nuevoCliente();
    const pedido = pedidos.nuevo(cliente, { costo_envio_centavos: envio, total_centavos: 12000 + envio });
    await pagar(app, cliente, nuevaClave(), { pedido_id: pedido.id, token_tarjeta: 'tok_visa_aprobada' }).expect(201);
    Object.assign(pedido, { estado: 'ENTREGADO', repartidor_id: repartidor, entregado_en: new Date().toISOString() });
    await bus.publicar('pedido.entregado.v1', { pedido_id: pedido.id, repartidor_id: repartidor, entregado_en: pedido.entregado_en });
    if (esperar) await esperarQue(async () => (await asientosDe(pedido.id)).length > 0, 10_000, 'el asiento de la entrega');
    return { cliente, pedido };
  }

  describe('asientos', () => {
    it('una entrega anota ENVIOS −envío, REPARTIDOR +(envío − 20 %) y COMISIONES +20 %: suma cero', async () => {
      const repartidor = randomUUID();
      const { pedido } = await entregado(repartidor, 3000);

      const [asiento] = await asientosDe(pedido.id);
      expect(asiento).toMatchObject({ tipo: 'ENTREGA', repartidorId: repartidor, moneda: 'NIO', revierteA: null });
      expect(montos(asiento.movimientos)).toEqual({ 'PLATAFORMA:ENVIOS': -3000, [`REPARTIDOR:${repartidor}`]: 2400, 'PLATAFORMA:COMISIONES': 600 });
    });

    it('el centavo del redondeo queda en la plataforma: la comisión se redondea hacia arriba', async () => {
      const repartidor = randomUUID();
      const { pedido } = await entregado(repartidor, 2999);
      const [asiento] = await asientosDe(pedido.id);
      expect(montos(asiento.movimientos)).toEqual({ 'PLATAFORMA:ENVIOS': -2999, [`REPARTIDOR:${repartidor}`]: 2399, 'PLATAFORMA:COMISIONES': 600 });
    });

    it('el mismo evento repetido no anota dos veces', async () => {
      const repartidor = randomUUID();
      const { pedido } = await entregado(repartidor);
      const sobre = { pedido_id: pedido.id, repartidor_id: repartidor, entregado_en: new Date().toISOString() };
      await bus.publicar('pedido.entregado.v1', sobre);
      await bus.publicar('pedido.entregado.v1', sobre);
      // Un pedido posterior se anota: los repetidos ya pasaron por la cola.
      const otro = await entregado(repartidor);
      expect(await asientosDe(otro.pedido.id)).toHaveLength(1);
      expect(await asientosDe(pedido.id)).toHaveLength(1);
    });

    it('un pedido sin pago aprobado con costo de envío no anota nada (y la cola sigue)', async () => {
      const repartidor = randomUUID();
      const sinPago = randomUUID();
      await bus.publicar('pedido.entregado.v1', { pedido_id: sinPago, repartidor_id: repartidor, entregado_en: new Date().toISOString() });
      await entregado(repartidor);
      expect(await asientosDe(sinPago)).toHaveLength(0);
      expect(await bus.mensajesEn('pagos.pedidos.dlq')).toBe(0);
    });

    it('una propina aprobada anota PROPINAS −monto y REPARTIDOR +monto; una rechazada, nada', async () => {
      const repartidor = randomUUID();
      const { cliente, pedido } = await entregado(repartidor);

      await dejarPropina(app, cliente, nuevaClave(), { pedido_id: pedido.id, monto_centavos: 4000, token_tarjeta: 'tok_fondos_insuficientes' }).expect(201);
      expect((await asientosDe(pedido.id)).filter((a) => a.tipo === 'PROPINA')).toHaveLength(0);

      await dejarPropina(app, cliente, nuevaClave(), { pedido_id: pedido.id, monto_centavos: 4000, token_tarjeta: 'tok_visa_aprobada' }).expect(201);
      const propinas = (await asientosDe(pedido.id)).filter((a) => a.tipo === 'PROPINA');
      expect(propinas).toHaveLength(1);
      expect(montos(propinas[0].movimientos)).toEqual({ 'PLATAFORMA:PROPINAS': -4000, [`REPARTIDOR:${repartidor}`]: 4000 });
    });
  });

  describe('inmutable', () => {
    it('la base no deja editar ni borrar movimientos ni asientos', async () => {
      const { pedido } = await entregado(randomUUID());
      const [asiento] = await asientosDe(pedido.id);

      await expect(db.$executeRaw`UPDATE movimientos SET monto_centavos = monto_centavos + 1 WHERE asiento_id = ${asiento.id}::uuid`).rejects.toThrow(/no se edita/);
      await expect(db.$executeRaw`DELETE FROM movimientos WHERE asiento_id = ${asiento.id}::uuid`).rejects.toThrow(/no se edita/);
      await expect(db.$executeRaw`UPDATE asientos SET motivo = 'x' WHERE id = ${asiento.id}::uuid`).rejects.toThrow(/no se edita/);
      await expect(db.$executeRaw`DELETE FROM asientos WHERE id = ${asiento.id}::uuid`).rejects.toThrow(/no se edita/);
      expect(montos((await asientosDe(pedido.id))[0].movimientos)).toEqual(montos(asiento.movimientos));
    });

    it('un asiento que no suma cero no se puede guardar', async () => {
      const id = randomUUID();
      const repartidor = randomUUID();
      await expect(
        db.$transaction([
          db.asiento.create({ data: { id, tipo: 'ENTREGA', origen: `PRUEBA:${id}`, pedidoId: randomUUID(), repartidorId: repartidor, moneda: 'NIO' } }),
          db.movimiento.createMany({ data: [{ asientoId: id, cuenta: 'PLATAFORMA:ENVIOS', montoCentavos: -3000 }, { asientoId: id, cuenta: `REPARTIDOR:${repartidor}`, montoCentavos: 2999 }] }),
        ]),
      ).rejects.toThrow(/no suma cero/);
      expect(await db.asiento.count({ where: { id } })).toBe(0);
    });
  });

  describe('POST /ganancias/asientos/{id}/reversa', () => {
    it('201: anota la reversa (mismos movimientos, signo al revés) y el original no cambia', async () => {
      const repartidor = randomUUID();
      const { pedido } = await entregado(repartidor);
      const [original] = await asientosDe(pedido.id);

      const res = await revertir(original.id).expect(201);

      expect(contrato.validar('Asiento', res.body)).toEqual({ ok: true });
      expect(res.body).toMatchObject({ tipo: 'ENTREGA', pedido_id: pedido.id, repartidor_id: repartidor, revierte_a: original.id, motivo: 'El cliente nunca recibió el pedido' });
      expect(montos(res.body.movimientos.map((m: { cuenta: string; monto_centavos: number }) => ({ cuenta: m.cuenta, montoCentavos: m.monto_centavos })))).toEqual({
        'PLATAFORMA:ENVIOS': 3000,
        [`REPARTIDOR:${repartidor}`]: -2400,
        'PLATAFORMA:COMISIONES': -600,
      });
      const [igual] = await asientosDe(pedido.id);
      expect(montos(igual.movimientos)).toEqual(montos(original.movimientos));
      expect((await misGanancias(repartidor).expect(200)).body.saldo_centavos).toBe(0);
    });

    it('un asiento se revierte una sola vez, y una reversa no se revierte → 409', async () => {
      const { pedido } = await entregado(randomUUID());
      const [original] = await asientosDe(pedido.id);
      const reversa = await revertir(original.id).expect(201);
      await revertir(original.id).expect(409);
      await revertir(reversa.body.id).expect(409);
    });

    it('404 si no existe; 403 si no es ADMIN; 400 si el motivo no cumple el contrato', async () => {
      const { pedido } = await entregado(randomUUID());
      const [original] = await asientosDe(pedido.id);
      await revertir(randomUUID()).expect(404);
      await revertir(original.id, 'Motivo válido', 'REPARTIDOR').expect(403);
      await revertir(original.id, 'no').expect(400);
      await revertir(original.id, null).expect(400);
    });
  });

  describe('GET /ganancias/me', () => {
    it('el saldo, lo de hoy, cada día y los movimientos, según el contrato', async () => {
      const repartidor = randomUUID();
      const uno = await entregado(repartidor, 3000);
      await entregado(repartidor, 5000);
      await dejarPropina(app, uno.cliente, nuevaClave(), { pedido_id: uno.pedido.id, monto_centavos: 2000, token_tarjeta: 'tok_visa_aprobada' }).expect(201);

      const res = await misGanancias(repartidor).expect(200);

      expect(contrato.validar('MisGanancias', res.body)).toEqual({ ok: true });
      expect(res.body).toMatchObject({ moneda: 'NIO', zona_horaria: 'America/Managua', saldo_centavos: 2400 + 4000 + 2000, hoy_centavos: 8400 });
      expect(res.body.por_dia).toHaveLength(7);
      expect(res.body.por_dia[0]).toEqual({ dia: diaEnManagua(new Date()), total_centavos: 8400, entregas: 2, propinas: 1 });
      expect(res.body.por_dia.slice(1).every((d: { total_centavos: number }) => d.total_centavos === 0)).toBe(true);
      expect(res.body.movimientos.map((m: { tipo: string; monto_centavos: number }) => [m.tipo, m.monto_centavos])).toEqual([
        ['PROPINA', 2000],
        ['ENTREGA', 4000],
        ['ENTREGA', 2400],
      ]);
    });

    it('los días se cuentan en la hora de Managua: un asiento de las 23:30 de ayer en Managua es de ayer', async () => {
      const repartidor = randomUUID();
      const hoy = diaEnManagua(new Date());
      // Medianoche de hoy en Managua (UTC−6) es las 06:00 UTC; media hora antes todavía es ayer allá.
      const ayerTarde = new Date(Date.parse(`${hoy}T06:00:00.000Z`) - HORA_MS / 2);
      const id = randomUUID();
      await db.$transaction([
        db.asiento.create({ data: { id, tipo: 'ENTREGA', origen: `PRUEBA:${id}`, pedidoId: randomUUID(), repartidorId: repartidor, moneda: 'NIO', creadoEn: ayerTarde } }),
        db.movimiento.createMany({ data: [{ asientoId: id, cuenta: 'PLATAFORMA:ENVIOS', montoCentavos: -1000 }, { asientoId: id, cuenta: `REPARTIDOR:${repartidor}`, montoCentavos: 1000 }] }),
      ]);

      const res = await misGanancias(repartidor, '?dias=2').expect(200);

      expect(res.body.hoy_centavos).toBe(0);
      expect(res.body.por_dia).toEqual([
        { dia: hoy, total_centavos: 0, entregas: 0, propinas: 0 },
        { dia: diaEnManagua(ayerTarde), total_centavos: 1000, entregas: 1, propinas: 0 },
      ]);
    });

    it('un repartidor sin movimientos: todo en cero', async () => {
      const res = await misGanancias(randomUUID(), '?dias=1').expect(200);
      expect(res.body).toMatchObject({ saldo_centavos: 0, hoy_centavos: 0, movimientos: [] });
      expect(res.body.por_dia).toHaveLength(1);
    });

    it('400 si `dias` no está entre 1 y 31; 403 para otros roles', async () => {
      await misGanancias(randomUUID(), '?dias=0').expect(400);
      await misGanancias(randomUUID(), '?dias=32').expect(400);
      await misGanancias(randomUUID(), '?dias=dos').expect(400);
      for (const rol of ['CLIENTE', 'COMERCIO', 'ADMIN'] as const) {
        await http().get('/ganancias/me').set('Authorization', bearer(randomUUID(), rol)).expect(403);
      }
    });
  });

  describe('GET /ganancias/reporte', () => {
    it('los totales del período cuadran, con el detalle de cada repartidor', async () => {
      const repartidor = randomUUID();
      const uno = await entregado(repartidor, 3000);
      const dos = await entregado(repartidor, 5000);
      await dejarPropina(app, uno.cliente, nuevaClave(), { pedido_id: uno.pedido.id, monto_centavos: 2000, token_tarjeta: 'tok_visa_aprobada' }).expect(201);
      const [entregaDos] = await asientosDe(dos.pedido.id);
      await revertir(entregaDos.id).expect(201);

      const res = await reporte().expect(200);

      expect(contrato.validar('ReporteGanancias', res.body)).toEqual({ ok: true });
      expect(res.body).toMatchObject({ moneda: 'NIO', zona_horaria: 'America/Managua', hasta: diaEnManagua(new Date()), cuadra: true });
      const t = res.body.totales;
      expect(t.envios_centavos).toBe(t.comisiones_centavos + t.a_repartidores_centavos - t.propinas_centavos);
      expect(res.body.repartidores.find((r: { repartidor_id: string }) => r.repartidor_id === repartidor)).toEqual({
        repartidor_id: repartidor,
        entregas: 1,
        envios_centavos: 2400,
        propinas_centavos: 2000,
        total_centavos: 4400,
      });
      expect(res.body.asientos[0]).toMatchObject({ revierte_a: entregaDos.id });
    });

    it('un período sin movimientos también cuadra', async () => {
      const res = await reporte('?desde=2020-01-01&hasta=2020-01-31').expect(200);
      expect(res.body).toMatchObject({ desde: '2020-01-01', hasta: '2020-01-31', cuadra: true, repartidores: [], asientos: [] });
      expect(res.body.totales).toEqual({ envios_centavos: 0, comisiones_centavos: 0, propinas_centavos: 0, a_repartidores_centavos: 0 });
    });

    it.each([
      ['desde después de hasta', '?desde=2026-02-10&hasta=2026-02-01'],
      ['más de 92 días', '?desde=2026-01-01&hasta=2026-06-01'],
      ['fecha inválida', '?desde=2026-02-30&hasta=2026-03-01'],
      ['formato inválido', '?desde=ayer'],
    ])('400: %s', async (_caso, query) => {
      await reporte(query).expect(400);
    });

    it.each(['REPARTIDOR', 'CLIENTE', 'COMERCIO'] as const)('el rol %s → 403', async (rol) => {
      await reporte('', rol).expect(403);
    });
  });
});
