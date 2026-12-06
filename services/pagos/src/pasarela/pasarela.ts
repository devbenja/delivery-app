// La pasarela de pagos (el "banco" que de verdad mueve la plata). En esta versión es simulada.
// La interfaz es la misma que tendría una real: cobrar con un token y una REFERENCIA única por pago.
import { randomBytes } from 'node:crypto';

export const PASARELA = Symbol('PASARELA');

export type MarcaTarjeta = 'VISA' | 'MASTERCARD';
export type MotivoRechazo = 'FONDOS_INSUFICIENTES' | 'TARJETA_VENCIDA' | 'TARJETA_RECHAZADA';

export interface SolicitudCobro {
  /** Identifica el cobro ante la pasarela: con la misma referencia, la pasarela no cobra dos veces. */
  referencia: string;
  token: string;
  montoCentavos: number;
  moneda: string;
}

export type ResultadoCobro =
  | { estado: 'APROBADO'; tarjeta: { marca: MarcaTarjeta; ultimos4: string }; autorizacion: string }
  | { estado: 'RECHAZADO'; tarjeta: { marca: MarcaTarjeta; ultimos4: string } | null; motivo: MotivoRechazo };

/** La pasarela no respondió o falló: no sabemos si cobró (por eso se reintenta con la misma referencia). */
export class ErrorPasarela extends Error {}

export interface Pasarela {
  cobrar(solicitud: SolicitudCobro): Promise<ResultadoCobro>;
  /** Devuelve el dinero de un cobro aprobado. Idempotente: con la misma referencia, devuelve una sola vez. */
  reembolsar(referencia: string): Promise<void>;
}

type Tarjeta = { marca: MarcaTarjeta; ultimos4: string };
/** Tokens de prueba (los mismos que documenta contracts/api/pagos.openapi.yaml). */
const APROBADAS: Record<string, Tarjeta> = {
  tok_visa_aprobada: { marca: 'VISA', ultimos4: '4242' },
  tok_mastercard_aprobada: { marca: 'MASTERCARD', ultimos4: '4444' },
  tok_timeout_tras_cobrar: { marca: 'VISA', ultimos4: '1881' },
};
const RECHAZADAS: Record<string, { tarjeta: Tarjeta; motivo: MotivoRechazo }> = {
  tok_fondos_insuficientes: { tarjeta: { marca: 'VISA', ultimos4: '0002' }, motivo: 'FONDOS_INSUFICIENTES' },
  tok_tarjeta_vencida: { tarjeta: { marca: 'MASTERCARD', ultimos4: '0069' }, motivo: 'TARJETA_VENCIDA' },
};

/**
 * Pasarela de mentira, pero que se comporta como una de verdad en lo importante:
 * es idempotente por referencia (un reintento devuelve el resultado del primer cobro sin cobrar otra vez).
 */
export class PasarelaSimulada implements Pasarela {
  /** Cargos reales (aprobados): lo que "salió de la cuenta" del cliente. Los tests cuentan esto. */
  readonly cargos: (SolicitudCobro & { autorizacion: string })[] = [];
  /** Referencias de los cargos devueltos (reembolsos). Los tests cuentan esto. */
  readonly reembolsos: string[] = [];
  /** Cuántas veces se la llamó (aunque devuelva un resultado ya conocido). */
  llamadas = 0;
  private readonly resultados = new Map<string, ResultadoCobro>();
  private readonly respuestasPerdidas = new Set<string>();

  constructor(private readonly latenciaMs: number) {}

  async cobrar(solicitud: SolicitudCobro): Promise<ResultadoCobro> {
    this.llamadas += 1;
    if (this.latenciaMs > 0) await new Promise((r) => setTimeout(r, this.latenciaMs));

    const conocido = this.resultados.get(solicitud.referencia);
    if (conocido) return conocido;

    if (solicitud.token === 'tok_error_pasarela') throw new ErrorPasarela('La pasarela no está disponible');

    const resultado = this.decidir(solicitud.token);
    this.resultados.set(solicitud.referencia, resultado);
    if (resultado.estado === 'APROBADO') this.cargos.push({ ...solicitud, autorizacion: resultado.autorizacion });

    // Cobró, pero la respuesta "se pierde en el camino" la primera vez: el peor caso para un cobro doble.
    if (solicitud.token === 'tok_timeout_tras_cobrar' && !this.respuestasPerdidas.has(solicitud.referencia)) {
      this.respuestasPerdidas.add(solicitud.referencia);
      throw new ErrorPasarela('Tiempo de espera agotado con la pasarela');
    }
    return resultado;
  }

  async reembolsar(referencia: string): Promise<void> {
    if (this.latenciaMs > 0) await new Promise((r) => setTimeout(r, this.latenciaMs));
    // Solo se devuelve lo que de verdad se cobró, y una sola vez.
    if (!this.cargos.some((c) => c.referencia === referencia) || this.reembolsos.includes(referencia)) return;
    this.reembolsos.push(referencia);
  }

  private decidir(token: string): ResultadoCobro {
    const aprobada = APROBADAS[token];
    if (aprobada) return { estado: 'APROBADO', tarjeta: aprobada, autorizacion: randomBytes(4).toString('hex').slice(0, 6).toUpperCase() };
    const rechazada = RECHAZADAS[token];
    if (rechazada) return { estado: 'RECHAZADO', tarjeta: rechazada.tarjeta, motivo: rechazada.motivo };
    return { estado: 'RECHAZADO', tarjeta: null, motivo: 'TARJETA_RECHAZADA' };
  }
}
