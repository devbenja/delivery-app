// La cotización de envío firmada (contracts/api/despacho.openapi.yaml v0.4.0, `ClaimsCotizacion`).
// Un solo lugar para las reglas: despacho la firma con su clave PRIVADA y pedidos la verifica con la PÚBLICA.
//
// Es como el precio de un pasaje que te da la aerolínea: vale por unos minutos y lleva un sello. Quien lo
// recibe no necesita llamar a la aerolínea para creerle; le basta revisar el sello y la hora de vencimiento.
import { createPrivateKey, createPublicKey, KeyObject, randomUUID } from 'node:crypto';
import { errors, jwtVerify, SignJWT } from 'jose';

export const COTIZACION_ISSUER = 'delivery-app/despacho';
export const COTIZACION_AUDIENCE = 'delivery-app/pedidos';
/** 10 minutos: suficiente para revisar el carrito y pagar, poco para que la tarifa quede vieja. */
export const VIGENCIA_COTIZACION_S = 600;

export interface Punto {
  lat: number;
  lng: number;
}

/** Lo que va firmado dentro de la cotización. */
export interface ClaimsCotizacion {
  iss: typeof COTIZACION_ISSUER;
  aud: typeof COTIZACION_AUDIENCE;
  /** El cliente que la pidió: solo él puede usarla. */
  sub: string;
  jti: string;
  iat: number;
  exp: number;
  comercio_id: string;
  destino: Punto;
  distancia_m: number;
  costo_envio_centavos: number;
  moneda: 'NIO';
}

export type DatosCotizacion = Pick<ClaimsCotizacion, 'sub' | 'comercio_id' | 'destino' | 'distancia_m' | 'costo_envio_centavos' | 'moneda'>;

/** La cotización no sirve. `vencida` distingue "pide otra" de "esto no es una cotización nuestra". */
export class CotizacionRechazada extends Error {
  constructor(
    message: string,
    readonly vencida = false,
  ) {
    super(message);
  }
}

/** Firma una cotización. `ahoraMs` existe para los tests (una cotización "de hace 11 minutos"). */
export async function firmarCotizacion(
  clavePrivadaPem: string | KeyObject,
  datos: DatosCotizacion,
  ahoraMs = Date.now(),
): Promise<{ token: string; claims: ClaimsCotizacion }> {
  const clave = typeof clavePrivadaPem === 'string' ? createPrivateKey(clavePrivadaPem) : clavePrivadaPem;
  const iat = Math.floor(ahoraMs / 1000);
  const claims: ClaimsCotizacion = {
    iss: COTIZACION_ISSUER,
    aud: COTIZACION_AUDIENCE,
    sub: datos.sub,
    jti: randomUUID(),
    iat,
    exp: iat + VIGENCIA_COTIZACION_S,
    comercio_id: datos.comercio_id,
    destino: { lat: datos.destino.lat, lng: datos.destino.lng },
    distancia_m: datos.distancia_m,
    costo_envio_centavos: datos.costo_envio_centavos,
    moneda: datos.moneda,
  };
  const token = await new SignJWT({ ...claims }).setProtectedHeader({ alg: 'RS256', typ: 'JWT' }).sign(clave);
  return { token, claims };
}

const esEntero = (v: unknown, minimo = 0) => Number.isInteger(v) && (v as number) >= minimo;
const esNumero = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

/** Verifica cotizaciones con la clave PÚBLICA de despacho: puede leerlas, nunca fabricarlas. */
export class VerificadorCotizacion {
  private readonly clavePublica: KeyObject;

  constructor(clavePem: string) {
    this.clavePublica = createPublicKey(clavePem);
  }

  async verificar(token: string): Promise<ClaimsCotizacion> {
    let payload: Record<string, unknown>;
    try {
      ({ payload } = await jwtVerify(token, this.clavePublica, {
        issuer: COTIZACION_ISSUER,
        audience: COTIZACION_AUDIENCE,
        algorithms: ['RS256'],
        requiredClaims: ['sub', 'jti', 'iat', 'exp'],
        clockTolerance: 0,
      }));
    } catch (e) {
      if (e instanceof errors.JWTExpired) throw new CotizacionRechazada('La cotización de envío venció: pide una nueva', true);
      throw new CotizacionRechazada('La cotización de envío no es válida');
    }
    const destino = payload.destino as Partial<Punto> | undefined;
    const completa =
      typeof payload.comercio_id === 'string' &&
      esNumero(destino?.lat) &&
      esNumero(destino?.lng) &&
      esEntero(payload.distancia_m) &&
      esEntero(payload.costo_envio_centavos) &&
      payload.moneda === 'NIO';
    if (!completa) throw new CotizacionRechazada('La cotización de envío no tiene los datos del contrato');
    return payload as unknown as ClaimsCotizacion;
  }
}
