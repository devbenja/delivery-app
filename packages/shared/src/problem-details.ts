// Errores en formato Problem Details (RFC 9457), el formato de error común a todos los contratos.
import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Response } from 'express';
import type { ErrorDeCampo } from './contract-validator';

/** La solicitud no cumple el contrato: se responde 400 con el detalle por campo. */
export class ValidacionFallida extends Error {
  constructor(readonly errores: ErrorDeCampo[]) {
    super('La solicitud no cumple el contrato');
  }
}

/** 401: credenciales inválidas o token ausente/inválido. El detalle es siempre genérico a propósito. */
export class NoAutenticado extends Error {
  constructor(
    message: string,
    /** Valor del header WWW-Authenticate (RFC 6750). */
    readonly desafio = 'Bearer',
  ) {
    super(message);
  }
}

/** 429: demasiadas solicitudes en poco tiempo. */
export class DemasiadosIntentos extends Error {
  constructor(
    /** Segundos hasta que se vuelve a aceptar solicitudes (header Retry-After). */
    readonly reintentarEnSegundos: number,
  ) {
    super(`Demasiados intentos. Vuelve a intentar en ${reintentarEnSegundos} s.`);
  }
}

/**
 * 422: la solicitud cumple el contrato, pero no se puede procesar (p. ej. una cotización vencida).
 * El `titulo` llega tal cual a la app, que puede decidir qué hacer según él.
 */
export class NoProcesable extends Error {
  constructor(
    readonly titulo: string,
    message: string,
  ) {
    super(message);
  }
}

export interface Problema {
  type: string;
  title: string;
  status: number;
  detail?: string;
  errores?: ErrorDeCampo[];
}

/**
 * Reconoce las excepciones HTTP de NestJS por su forma y no con `instanceof`:
 * así funciona aunque el servicio y este paquete carguen copias distintas de @nestjs/common.
 */
function esHttpException(e: unknown): e is HttpException {
  return e instanceof Error && typeof (e as Partial<HttpException>).getStatus === 'function';
}

@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemDetailsFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (exception instanceof NoAutenticado) res.setHeader('WWW-Authenticate', exception.desafio);
    if (exception instanceof DemasiadosIntentos) res.setHeader('Retry-After', String(exception.reintentarEnSegundos));
    const problema = this.aProblema(exception);
    res.status(problema.status).type('application/problem+json').json(problema);
  }

  private aProblema(exception: unknown): Problema {
    if (exception instanceof ValidacionFallida) {
      return { type: 'about:blank', title: 'Datos inválidos', status: 400, detail: exception.message, errores: exception.errores };
    }
    if (exception instanceof NoAutenticado) {
      return { type: 'about:blank', title: 'No autenticado', status: 401, detail: exception.message };
    }
    if (exception instanceof DemasiadosIntentos) {
      return { type: 'about:blank', title: 'Demasiados intentos', status: 429, detail: exception.message };
    }
    if (exception instanceof NoProcesable) {
      return { type: 'about:blank', title: exception.titulo, status: 422, detail: exception.message };
    }
    if (esHttpException(exception)) {
      return { type: 'about:blank', title: exception.name, status: exception.getStatus(), detail: exception.message };
    }
    // Error inesperado: se registra completo en el log, pero al cliente no se le filtran detalles internos.
    this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    return { type: 'about:blank', title: 'Error interno', status: 500, detail: 'Ocurrió un error inesperado. Intenta de nuevo.' };
  }
}
