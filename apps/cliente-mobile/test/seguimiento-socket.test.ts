// El cliente del WebSocket de seguimiento contra un servidor `ws` real que imita al gateway
// (contracts/events/seguimiento.asyncapi.yaml). El cliente usa el WebSocket global de Node, igual que en el celular.
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import { esperaReintento, seguirPedido, type EstadoSeguimiento, type SeguimientoInicial, type PosicionEnVivo } from '../src/seguimiento-socket';

type Mensaje = { tipo: string; [k: string]: unknown };

/** Un gateway de mentira: anota lo que recibe y responde según `comportamiento`. */
class GatewayFalso {
  readonly wss: WebSocketServer;
  readonly conexiones: WebSocket[] = [];
  readonly recibidos: Mensaje[] = [];
  comportamiento: 'normal' | 'rechazar-token' | 'no-encontrado' = 'normal';
  /** Se resuelve cuando el servidor ya escucha (antes, no tiene puerto). */
  readonly listo: Promise<void>;

  constructor() {
    this.wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    this.listo = new Promise((r) => this.wss.once('listening', () => r()));
    this.wss.on('connection', (ws) => {
      this.conexiones.push(ws);
      ws.on('message', (datos) => this.atender(ws, JSON.parse(datos.toString()) as Mensaje));
    });
  }

  get url() {
    return `ws://127.0.0.1:${(this.wss.address() as AddressInfo).port}/api/seguimiento`;
  }

  private atender(ws: WebSocket, m: Mensaje) {
    this.recibidos.push(m);
    if (m.tipo === 'autenticar') {
      if (this.comportamiento === 'rechazar-token') {
        ws.send(JSON.stringify({ tipo: 'error', codigo: 'NO_AUTENTICADO', mensaje: 'Token inválido' }));
        ws.close(4401, 'No autenticado');
        return;
      }
      ws.send(JSON.stringify({ tipo: 'autenticado' }));
    }
    if (m.tipo === 'seguir') {
      if (this.comportamiento === 'no-encontrado') {
        ws.send(JSON.stringify({ tipo: 'error', codigo: 'NO_ENCONTRADO', mensaje: 'No existe', pedido_id: m.pedido_id }));
        return;
      }
      ws.send(JSON.stringify({ tipo: 'siguiendo', seguimiento: seguimientoDe(m.pedido_id as string) }));
    }
  }

  /** Manda algo a la última conexión abierta. */
  emitir(mensaje: object) {
    this.conexiones.at(-1)!.send(JSON.stringify(mensaje));
  }

  cortarTodas() {
    for (const ws of this.conexiones) ws.terminate();
  }

  cerrar() {
    for (const ws of this.wss.clients) ws.terminate();
    return new Promise<void>((r) => this.wss.close(() => r()));
  }
}

const seguimientoDe = (pedidoId: string): SeguimientoInicial => ({
  pedido_id: pedidoId,
  estado: 'ASIGNADO',
  repartidor: { repartidor_id: 'r1', lat: -34.6, lng: -58.38, actualizado_en: '2026-12-05T10:00:00.000Z' },
  entrega: { calle: 'Av. Corrientes 1234', lat: -34.6037, lng: -58.3816 },
  eta: { distancia_m: 450, duracion_s: 120, fuente: 'ESTIMADA' },
});

const posicionDe = (pedidoId: string): PosicionEnVivo => ({
  pedido_id: pedidoId,
  repartidor_id: 'r1',
  lat: -34.601,
  lng: -58.381,
  actualizado_en: new Date().toISOString(),
});

async function esperarQue(condicion: () => boolean, timeoutMs = 3_000) {
  const limite = Date.now() + timeoutMs;
  while (!condicion()) {
    if (Date.now() > limite) throw new Error('La condición no se cumplió a tiempo');
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('seguirPedido (WebSocket de seguimiento)', () => {
  let gateway: GatewayFalso;
  let detener: (() => void) | undefined;
  const estados: { estado: EstadoSeguimiento; detalle?: string }[] = [];
  const fotos: SeguimientoInicial[] = [];
  const posiciones: PosicionEnVivo[] = [];

  beforeEach(async () => {
    gateway = new GatewayFalso();
    await gateway.listo;
    estados.length = 0;
    fotos.length = 0;
    posiciones.length = 0;
  });

  afterEach(async () => {
    detener?.();
    detener = undefined;
    await gateway.cerrar();
  });

  function iniciar(pedidoId: string, token = 'token-del-cliente') {
    const s = seguirPedido({
      url: gateway.url,
      token,
      pedidoId,
      alSeguimiento: (f) => fotos.push(f),
      alPosicion: (p) => posiciones.push(p),
      alEstado: (estado, detalle) => estados.push({ estado, detalle }),
      reintentoBaseMs: 20,
      reintentoMaxMs: 100,
    });
    detener = s.cerrar;
    return s;
  }

  it('se autentica primero, después pide seguir el pedido y entrega la foto inicial', async () => {
    const pedidoId = randomUUID();
    iniciar(pedidoId);

    await esperarQue(() => fotos.length === 1);
    expect(gateway.recibidos).toEqual([
      { tipo: 'autenticar', token: 'token-del-cliente' },
      { tipo: 'seguir', pedido_id: pedidoId },
    ]);
    expect(fotos[0]).toEqual(seguimientoDe(pedidoId));
    expect(estados.map((e) => e.estado)).toEqual(['conectando', 'siguiendo']);
  });

  it('el token puede ser una función: se pide uno vigente en cada conexión (la sesión se renueva sola)', async () => {
    const pedidoId = randomUUID();
    let n = 0;
    const s = seguirPedido({
      url: gateway.url,
      token: async () => `token-${++n}`,
      pedidoId,
      alSeguimiento: (f) => fotos.push(f),
      alPosicion: (p) => posiciones.push(p),
      alEstado: (estado, detalle) => estados.push({ estado, detalle }),
      reintentoBaseMs: 20,
      reintentoMaxMs: 100,
    });
    detener = s.cerrar;

    await esperarQue(() => fotos.length === 1);
    expect(gateway.recibidos[0]).toEqual({ tipo: 'autenticar', token: 'token-1' });
  });

  it('entrega las posiciones en vivo de SU pedido e ignora las de otros', async () => {
    const pedidoId = randomUUID();
    iniciar(pedidoId);
    await esperarQue(() => fotos.length === 1);

    const otra = posicionDe(randomUUID());
    const suya = posicionDe(pedidoId);
    gateway.emitir({ tipo: 'posicion', ...otra });
    gateway.emitir({ tipo: 'posicion', ...suya });

    await esperarQue(() => posiciones.length === 1);
    await new Promise((r) => setTimeout(r, 50));
    expect(posiciones).toEqual([suya]);
  });

  it('si se corta la conexión, reconecta sola y vuelve a autenticarse y seguir', async () => {
    const pedidoId = randomUUID();
    iniciar(pedidoId);
    await esperarQue(() => fotos.length === 1);

    gateway.cortarTodas();

    await esperarQue(() => fotos.length === 2);
    expect(gateway.conexiones).toHaveLength(2);
    expect(gateway.recibidos.filter((m) => m.tipo === 'autenticar')).toHaveLength(2);
    expect(estados.map((e) => e.estado)).toContain('reconectando');
    expect(estados.at(-1)?.estado).toBe('siguiendo');
  });

  it('si el token no sirve (cierre 4401), avisa "sesion_vencida" y NO reintenta', async () => {
    gateway.comportamiento = 'rechazar-token';
    iniciar(randomUUID(), 'token-vencido');

    await esperarQue(() => estados.some((e) => e.estado === 'cerrado'));
    await new Promise((r) => setTimeout(r, 200));
    expect(estados.at(-1)).toEqual({ estado: 'cerrado', detalle: 'sesion_vencida' });
    expect(gateway.conexiones).toHaveLength(1);
  });

  it('si el pedido no existe o no es suyo, avisa "no_encontrado" y NO reintenta', async () => {
    gateway.comportamiento = 'no-encontrado';
    iniciar(randomUUID());

    await esperarQue(() => estados.some((e) => e.estado === 'cerrado'));
    await new Promise((r) => setTimeout(r, 200));
    expect(estados.at(-1)).toEqual({ estado: 'cerrado', detalle: 'no_encontrado' });
    expect(gateway.conexiones).toHaveLength(1);
  });

  it('cerrar() corta la conexión y no vuelve a conectarse', async () => {
    const s = iniciar(randomUUID());
    await esperarQue(() => fotos.length === 1);

    s.cerrar();

    await esperarQue(() => gateway.wss.clients.size === 0);
    await new Promise((r) => setTimeout(r, 200));
    expect(gateway.conexiones).toHaveLength(1);
  });

  it('si el gateway no está, sigue intentando (con espera creciente) hasta que aparece', async () => {
    const url = gateway.url;
    await gateway.cerrar();
    const s = seguirPedido({
      url,
      token: 't',
      pedidoId: randomUUID(),
      alSeguimiento: (f) => fotos.push(f),
      alPosicion: () => undefined,
      alEstado: (estado, detalle) => estados.push({ estado, detalle }),
      reintentoBaseMs: 20,
      reintentoMaxMs: 100,
    });
    detener = s.cerrar;

    await esperarQue(() => estados.filter((e) => e.estado === 'reconectando').length >= 2);
    expect(fotos).toHaveLength(0);
    // El servidor de mentira ya se cerró; afterEach lo vuelve a cerrar sin problema.
    gateway = new GatewayFalso();
    await gateway.listo;
  });
});

describe('esperaReintento (espera exponencial con tope)', () => {
  it('duplica la espera en cada intento y no pasa del máximo', () => {
    expect(esperaReintento(0, 500, 10_000)).toBe(500);
    expect(esperaReintento(1, 500, 10_000)).toBe(1_000);
    expect(esperaReintento(3, 500, 10_000)).toBe(4_000);
    expect(esperaReintento(10, 500, 10_000)).toBe(10_000);
  });
});
