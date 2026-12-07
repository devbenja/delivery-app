import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config';

export interface Punto {
  lat: number;
  lng: number;
}

export interface Eta {
  distancia_m: number;
  duracion_s: number;
  fuente: 'OSRM' | 'ESTIMADA';
}

/** Velocidad de una moto en ciudad (20 km/h) y cuánto más larga es la ruta por calles que la línea recta. */
const VELOCIDAD_M_S = 20_000 / 3_600;
export const FACTOR_CALLES = 1.4;
const RADIO_TIERRA_M = 6_371_000;

/** Distancia en línea recta sobre la superficie de la Tierra (fórmula de haversine), en metros. */
export function distanciaLineaRecta(a: Punto, b: Punto): number {
  const rad = (g: number) => (g * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * RADIO_TIERRA_M * Math.asin(Math.sqrt(h));
}

/**
 * Calcula cuánto tarda el repartidor en llegar.
 *
 * Plan A: OSRM (ruta real por calles de OpenStreetMap).
 * Plan B: línea recta, con un factor por las vueltas de las calles.
 *
 * Si OSRM falla o tarda, se pasa al plan B y no se lo vuelve a consultar durante `osrmPausaMs`
 * (un "Circuit Breaker" simple): así un OSRM caído no demora cada respuesta esperando su timeout.
 */
@Injectable()
export class RuteoService {
  private readonly logger = new Logger(RuteoService.name);
  private pausadoHasta = 0;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  async eta(origen: Punto, destino: Punto): Promise<Eta> {
    if (Date.now() >= this.pausadoHasta) {
      try {
        return await this.consultarOsrm(origen, destino);
      } catch (err) {
        this.pausadoHasta = Date.now() + this.config.osrmPausaMs;
        this.logger.warn(`OSRM no disponible (${(err as Error).message}); ETA estimada por ${this.config.osrmPausaMs} ms`);
      }
    }
    return this.estimar(origen, destino);
  }

  private async consultarOsrm(origen: Punto, destino: Punto): Promise<Eta> {
    // OSRM pide las coordenadas al revés que la costumbre: primero longitud, después latitud.
    const coordenadas = `${origen.lng},${origen.lat};${destino.lng},${destino.lat}`;
    const res = await fetch(`${this.config.osrmUrl}/route/v1/driving/${coordenadas}?overview=false`, {
      signal: AbortSignal.timeout(this.config.osrmTimeoutMs),
    });
    if (!res.ok) throw new Error(`respondió ${res.status}`);
    const cuerpo = (await res.json()) as { code?: string; routes?: { distance: number; duration: number }[] };
    const ruta = cuerpo.routes?.[0];
    if (cuerpo.code !== 'Ok' || !ruta) throw new Error(`sin ruta (${cuerpo.code ?? 'respuesta inesperada'})`);
    return { distancia_m: Math.round(ruta.distance), duracion_s: Math.round(ruta.duration), fuente: 'OSRM' };
  }

  private estimar(origen: Punto, destino: Punto): Eta {
    const distancia = distanciaLineaRecta(origen, destino);
    return {
      distancia_m: Math.round(distancia),
      duracion_s: Math.round((distancia * FACTOR_CALLES) / VELOCIDAD_M_S),
      fuente: 'ESTIMADA',
    };
  }
}
