// Logs estructurados (docs/adr/005-observabilidad.md): una línea JSON por evento, con el trace_id
// y el span_id del span activo. Así se pueden filtrar por recorrido con cualquier herramienta
// (`pnpm traza <trace_id>`, jq, Loki…), en vez de buscar a ojo en texto libre.
import type { LoggerService } from '@nestjs/common';
import { trazaActual } from './telemetria';

const NIVELES = ['fatal', 'error', 'warn', 'log', 'debug', 'verbose'] as const;
type Nivel = (typeof NIVELES)[number];

export interface OpcionesLogger {
  /** Hasta qué nivel se escribe: `error`, `warn`, `log` (por defecto), `debug` o `verbose`. */
  nivel?: string;
  /** Dónde escribir cada línea (ya con su salto de línea). Por defecto stdout, y stderr para errores. */
  escribir?: (linea: string, esError: boolean) => void;
}

const escribirEnConsola = (linea: string, esError: boolean) => (esError ? process.stderr : process.stdout).write(linea);

export class LoggerJson implements LoggerService {
  private readonly maximo: number;
  private readonly escribir: (linea: string, esError: boolean) => void;

  constructor(
    private readonly servicio: string,
    opciones: OpcionesLogger = {},
  ) {
    const pedido = (opciones.nivel ?? process.env.LOG_LEVEL ?? 'log').toLowerCase() as Nivel;
    this.maximo = NIVELES.includes(pedido) ? NIVELES.indexOf(pedido) : NIVELES.indexOf('log');
    this.escribir = opciones.escribir ?? escribirEnConsola;
  }

  log(mensaje: unknown, ...resto: unknown[]) {
    this.escribirLinea('log', mensaje, resto);
  }
  warn(mensaje: unknown, ...resto: unknown[]) {
    this.escribirLinea('warn', mensaje, resto);
  }
  debug(mensaje: unknown, ...resto: unknown[]) {
    this.escribirLinea('debug', mensaje, resto);
  }
  verbose(mensaje: unknown, ...resto: unknown[]) {
    this.escribirLinea('verbose', mensaje, resto);
  }
  fatal(mensaje: unknown, ...resto: unknown[]) {
    this.escribirLinea('fatal', mensaje, resto);
  }
  /** Nest llama `error(mensaje, stack?, contexto?)`. */
  error(mensaje: unknown, ...resto: unknown[]) {
    this.escribirLinea('error', mensaje, resto);
  }

  private escribirLinea(nivel: Nivel, mensaje: unknown, resto: unknown[]) {
    if (NIVELES.indexOf(nivel) > this.maximo) return;

    // Nest pasa el contexto (nombre de la clase) como último argumento de texto.
    const params = [...resto];
    const contexto = params.length && typeof params[params.length - 1] === 'string' ? (params.pop() as string) : undefined;

    const linea: Record<string, unknown> = { ts: new Date().toISOString(), nivel, servicio: this.servicio };
    if (contexto) linea.contexto = contexto;

    if (mensaje instanceof Error) {
      linea.mensaje = mensaje.message;
      linea.stack = mensaje.stack;
    } else if (mensaje && typeof mensaje === 'object') {
      Object.assign(linea, mensaje);
    } else {
      linea.mensaje = String(mensaje);
    }
    // En error(), lo que queda es el stack.
    const stack = params.find((p) => typeof p === 'string');
    if (nivel === 'error' && stack && !linea.stack) linea.stack = stack;

    const traza = trazaActual();
    if (traza) Object.assign(linea, traza);

    this.escribir(`${JSON.stringify(linea)}\n`, nivel === 'error' || nivel === 'fatal');
  }
}
