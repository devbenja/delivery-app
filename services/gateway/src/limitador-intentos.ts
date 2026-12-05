import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from './config';

interface Ventana {
  inicio: number;
  usados: number;
}

/** Por encima de esta cantidad de IPs anotadas se barren las ventanas vencidas (evita que la memoria crezca sin fin). */
const LIMPIAR_DESDE = 10_000;

/**
 * El "portero con libreta": anota cuántas veces intentó entrar cada IP en la ventana actual.
 * Ventana fija y en memoria: alcanza para una sola instancia del gateway. Con varias instancias
 * cada una llevaría su propia libreta; ahí el contador tendría que vivir en Redis.
 */
@Injectable()
export class LimitadorIntentos {
  private readonly ventanas = new Map<string, Ventana>();

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  /** Registra un intento de `clave`. Devuelve `undefined` si se permite, o los segundos que debe esperar. */
  intentar(clave: string, ahora = Date.now()): number | undefined {
    const { maximo, ventanaMs } = this.config.limiteAuth;

    let ventana = this.ventanas.get(clave);
    if (!ventana || ahora - ventana.inicio >= ventanaMs) {
      if (this.ventanas.size >= LIMPIAR_DESDE) this.limpiarVencidas(ahora, ventanaMs);
      ventana = { inicio: ahora, usados: 0 };
      this.ventanas.set(clave, ventana);
    }

    if (ventana.usados >= maximo) {
      return Math.max(1, Math.ceil((ventana.inicio + ventanaMs - ahora) / 1000));
    }
    ventana.usados++;
    return undefined;
  }

  private limpiarVencidas(ahora: number, ventanaMs: number) {
    for (const [clave, ventana] of this.ventanas) {
      if (ahora - ventana.inicio >= ventanaMs) this.ventanas.delete(clave);
    }
  }
}
