// Cliente del WebSocket de seguimiento del gateway (contracts/events/seguimiento.asyncapi.yaml).
// Flujo: conectar → {autenticar} → "autenticado" → {seguir} → "siguiendo" (foto inicial) → "posicion" en vivo.
// Si la conexión se corta (túnel, cambio de wifi a 4G), reconecta solo con espera creciente.
// No reintenta cuando reintentar no arreglaría nada: token rechazado (4401) o pedido que no existe/no es suyo.
import { SesionVencida } from './api';

export interface Punto {
  lat: number;
  lng: number;
}

export interface PosicionRepartidor extends Punto {
  repartidor_id: string;
  actualizado_en: string;
}

export interface SeguimientoInicial {
  pedido_id: string;
  /** contracts/events/seguimiento.asyncapi.yaml v0.2.0: EN_CAMINO (ya lo retiró) y CANCELADO se suman en la Fase 11. */
  estado: 'BUSCANDO_REPARTIDOR' | 'ASIGNADO' | 'EN_CAMINO' | 'ENTREGADO' | 'CANCELADO';
  repartidor: PosicionRepartidor | null;
  entrega: Punto & { calle: string; referencia?: string };
  eta: { distancia_m: number; duracion_s: number; fuente: 'OSRM' | 'ESTIMADA' } | null;
  /** (despacho v0.6.0) El promedio de estrellas del repartidor asignado; null si no hay o nadie lo calificó. */
  calificacion_repartidor?: { promedio: number; cantidad: number } | null;
}

export interface PosicionEnVivo extends PosicionRepartidor {
  pedido_id: string;
}

export type EstadoSeguimiento = 'conectando' | 'siguiendo' | 'reconectando' | 'cerrado';
export type MotivoCierre = 'sesion_vencida' | 'no_encontrado';

/** Lo mínimo de un WebSocket que se usa (el del navegador, el de React Native y el de Node lo cumplen). */
export interface SocketMinimo {
  readyState: number;
  send(datos: string): void;
  close(codigo?: number, razon?: string): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code: number }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}

export interface OpcionesSeguimiento {
  url: string;
  /** El access token, o cómo conseguir uno vigente: se pide en cada conexión (la sesión se renueva sola). */
  token: string | (() => Promise<string>);
  pedidoId: string;
  alSeguimiento: (foto: SeguimientoInicial) => void;
  alPosicion: (posicion: PosicionEnVivo) => void;
  alEstado: (estado: EstadoSeguimiento, detalle?: MotivoCierre | string) => void;
  crearSocket?: (url: string) => SocketMinimo;
  reintentoBaseMs?: number;
  reintentoMaxMs?: number;
}

/** 500 ms, 1 s, 2 s, 4 s... hasta el tope: no martillar al servidor si está caído. */
export function esperaReintento(intento: number, baseMs: number, maxMs: number): number {
  return Math.min(baseMs * 2 ** intento, maxMs);
}

const CIERRE_NO_AUTENTICADO = 4401;

export function seguirPedido(op: OpcionesSeguimiento): { cerrar: () => void } {
  const crear = op.crearSocket ?? ((url: string) => new WebSocket(url) as unknown as SocketMinimo);
  const base = op.reintentoBaseMs ?? 500;
  const max = op.reintentoMaxMs ?? 10_000;

  let socket: SocketMinimo | undefined;
  let intento = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let terminado = false;

  function terminar(motivo?: MotivoCierre) {
    if (terminado) return;
    terminado = true;
    clearTimeout(timer);
    const s = socket;
    socket = undefined;
    if (s) {
      s.onclose = null;
      s.close(1000);
    }
    if (motivo) op.alEstado('cerrado', motivo);
  }

  function conectar() {
    op.alEstado(intento === 0 ? 'conectando' : 'reconectando');
    const s = crear(op.url);
    socket = s;

    s.onopen = async () => {
      let token: string;
      try {
        token = typeof op.token === 'string' ? op.token : await op.token();
      } catch (err) {
        // Sin sesión no tiene sentido reintentar; si fue la red, se cierra y el reintento normal vuelve a probar.
        if (err instanceof SesionVencida) return terminar('sesion_vencida');
        return s.close(1000);
      }
      if (socket === s) s.send(JSON.stringify({ tipo: 'autenticar', token }));
    };

    s.onmessage = (ev) => {
      let m: { tipo?: string; [k: string]: unknown };
      try {
        m = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      switch (m.tipo) {
        case 'autenticado':
          s.send(JSON.stringify({ tipo: 'seguir', pedido_id: op.pedidoId }));
          break;
        case 'siguiendo':
          intento = 0;
          op.alEstado('siguiendo');
          op.alSeguimiento(m.seguimiento as SeguimientoInicial);
          break;
        case 'posicion': {
          const { tipo: _tipo, ...posicion } = m;
          if (posicion.pedido_id === op.pedidoId) op.alPosicion(posicion as unknown as PosicionEnVivo);
          break;
        }
        case 'error':
          if (m.codigo === 'NO_ENCONTRADO') terminar('no_encontrado');
          else if (m.codigo === 'SERVICIO_NO_DISPONIBLE') s.close(4000); // se reintenta en onclose
          break;
      }
    };

    // Un error siempre viene seguido de un close: la decisión de reintentar se toma ahí.
    s.onerror = () => undefined;

    s.onclose = (ev) => {
      if (terminado || socket !== s) return;
      socket = undefined;
      if (ev.code === CIERRE_NO_AUTENTICADO) return terminar('sesion_vencida');
      const espera = esperaReintento(intento, base, max);
      intento += 1;
      op.alEstado('reconectando');
      timer = setTimeout(conectar, espera);
    };
  }

  conectar();
  return { cerrar: () => terminar() };
}
