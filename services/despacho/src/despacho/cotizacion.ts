// Cotización de envío (contracts/api/despacho.openapi.yaml v0.4.0, docs/adr/010-cotizacion-de-envio.md).
import { Inject, Injectable, Logger } from '@nestjs/common';
import { firmarCotizacion, NoProcesable } from '@delivery/shared';
import { APP_CONFIG, AppConfig } from '../config';
import { DespachoService } from './despacho.service';
import { FACTOR_CALLES, Punto, RuteoService } from './ruteo.service';

// La tarifa, en centavos de córdoba. Es parte del contrato: cambiarla es una versión nueva del contrato.
const BASE_CENTAVOS = 3_000; // C$30
const KM_INCLUIDOS = 2;
const POR_KM_CENTAVOS = 1_000; // C$10 por cada km (o fracción) después de los 2 km
const COBERTURA_MAX_M = 15_000;

/** Precio del envío por la distancia de ruta, o `null` si está fuera de cobertura. */
export function tarifaEnvio(distanciaM: number): number | null {
  if (distanciaM > COBERTURA_MAX_M) return null;
  const kmExtra = Math.max(0, Math.ceil((distanciaM - KM_INCLUIDOS * 1_000) / 1_000));
  return BASE_CENTAVOS + kmExtra * POR_KM_CENTAVOS;
}

export interface CotizacionEnvioDto {
  comercio_id: string;
  destino: Punto;
  distancia_m: number;
  fuente: 'OSRM' | 'ESTIMADA';
  costo_envio_centavos: number;
  moneda: 'NIO';
  emitida_en: string;
  vence_en: string;
  cotizacion: string;
}

@Injectable()
export class CotizacionService {
  private readonly logger = new Logger(CotizacionService.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly despacho: DespachoService,
    private readonly ruteo: RuteoService,
  ) {}

  async cotizar(clienteId: string, comercioId: string, destino: Punto): Promise<CotizacionEnvioDto> {
    const origen = await this.despacho.ubicacionComercio(comercioId);
    if (!origen) throw new NoProcesable('No se puede cotizar', 'El comercio todavía no cargó su ubicación: no se sabe de dónde sale el pedido');

    // La ETA ya sabe preguntarle a OSRM (y estimar si no responde). Para cobrar se usa la distancia de RUTA:
    // si es estimada, la línea recta se alarga por las vueltas de las calles.
    const eta = await this.ruteo.eta(origen, destino);
    const distanciaM = eta.fuente === 'OSRM' ? eta.distancia_m : Math.round(eta.distancia_m * FACTOR_CALLES);
    const costo = tarifaEnvio(distanciaM);
    if (costo === null) {
      throw new NoProcesable('No se puede cotizar', `El destino está a ${(distanciaM / 1_000).toFixed(1)} km de ruta: fuera de cobertura (máximo 15 km)`);
    }

    const { token, claims } = await firmarCotizacion(this.config.cotizacionPrivateKeyPem, {
      sub: clienteId,
      comercio_id: comercioId,
      destino,
      distancia_m: distanciaM,
      costo_envio_centavos: costo,
      moneda: 'NIO',
    });
    this.logger.log(`Cotización ${claims.jti}: ${distanciaM} m (${eta.fuente}) → ${costo} centavos`);
    return {
      comercio_id: comercioId,
      destino: claims.destino,
      distancia_m: distanciaM,
      fuente: eta.fuente,
      costo_envio_centavos: costo,
      moneda: 'NIO',
      emitida_en: new Date(claims.iat * 1000).toISOString(),
      vence_en: new Date(claims.exp * 1000).toISOString(),
      cotizacion: token,
    };
  }
}
