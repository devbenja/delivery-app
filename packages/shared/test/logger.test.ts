// Logs estructurados: una línea JSON por evento, con el trace_id del span activo.
import { contextoDesde, enSpan, iniciarTelemetria, LoggerJson, trazaActual } from '../src';

const TRACE = '4bf92f3577b34da6a3ce929d0e0e4736';

function capturar(nivel?: string) {
  const lineas: { texto: string; error: boolean }[] = [];
  const logger = new LoggerJson('pedidos', { nivel, escribir: (texto, error) => lineas.push({ texto, error }) });
  const json = () => lineas.map((l) => JSON.parse(l.texto));
  return { logger, lineas, json };
}

describe('LoggerJson', () => {
  beforeAll(() => iniciarTelemetria('prueba'));

  it('escribe una línea JSON con hora, nivel, servicio, contexto y mensaje', () => {
    const { logger, lineas, json } = capturar();
    logger.log('Pedido creado', 'PedidosService');

    expect(lineas).toHaveLength(1);
    expect(lineas[0].texto.endsWith('\n')).toBe(true);
    expect(lineas[0].texto.trim()).not.toContain('\n'); // una sola línea
    const [l] = json();
    expect(l).toMatchObject({ nivel: 'log', servicio: 'pedidos', contexto: 'PedidosService', mensaje: 'Pedido creado' });
    expect(new Date(l.ts).toISOString()).toBe(l.ts);
    expect(l).not.toHaveProperty('trace_id');
  });

  it('dentro de un span agrega trace_id y span_id solos', async () => {
    const { logger, json } = capturar();
    let span: ReturnType<typeof trazaActual>;
    await enSpan('x', { tipo: 'servidor', padre: contextoDesde({ traceId: TRACE }) }, async () => {
      span = trazaActual();
      logger.warn('Algo raro', 'Saga');
    });
    expect(json()[0]).toMatchObject({ nivel: 'warn', trace_id: TRACE, span_id: span!.span_id, contexto: 'Saga' });
  });

  it('un objeto suma sus campos a la línea (para datos que se quieren filtrar)', () => {
    const { logger, json } = capturar();
    logger.log({ mensaje: 'POST /pedidos 201', metodo: 'POST', estado: 201, duracion_ms: 12 }, 'Http');
    expect(json()[0]).toMatchObject({ mensaje: 'POST /pedidos 201', metodo: 'POST', estado: 201, duracion_ms: 12, contexto: 'Http' });
  });

  it('los errores van a stderr con su stack', () => {
    const { logger, lineas, json } = capturar();
    const err = new Error('boom');
    logger.error('Falló la outbox', err.stack, 'OutboxWorker');
    expect(lineas[0].error).toBe(true);
    expect(json()[0]).toMatchObject({ nivel: 'error', mensaje: 'Falló la outbox', contexto: 'OutboxWorker' });
    expect(json()[0].stack).toContain('boom');
  });

  it('un Error como mensaje se escribe con su texto y su stack', () => {
    const { logger, json } = capturar();
    logger.error(new Error('sin conexión'), 'Consumidor');
    expect(json()[0]).toMatchObject({ mensaje: 'sin conexión', contexto: 'Consumidor' });
    expect(json()[0].stack).toContain('sin conexión');
  });

  it('respeta el nivel: con "warn" no salen log ni debug; con "log" no sale debug', () => {
    const warn = capturar('warn');
    warn.logger.log('no');
    warn.logger.debug('no');
    warn.logger.warn('sí');
    warn.logger.error('sí');
    expect(warn.json().map((l) => l.mensaje)).toEqual(['sí', 'sí']);

    const log = capturar('log');
    log.logger.debug('no');
    log.logger.verbose('no');
    log.logger.log('sí');
    expect(log.json().map((l) => l.mensaje)).toEqual(['sí']);
  });

  it('un nivel desconocido usa "log"', () => {
    const { logger, json } = capturar('cualquiera');
    logger.debug('no');
    logger.log('sí');
    expect(json()).toHaveLength(1);
  });
});
