// Errores en formato Problem Details (RFC 9457), tal como lo define el contrato OpenAPI.
import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Response } from 'express';
import type { ErrorDeCampo } from '../contracts/contract-validator';

/** La solicitud no cumple el contrato: se responde 400 con el detalle por campo. */
export class ValidacionFallida extends Error {
  constructor(readonly errores: ErrorDeCampo[]) {
    super('La solicitud no cumple el contrato');
  }
}

interface Problema {
  type: string;
  title: string;
  status: number;
  detail?: string;
  errores?: ErrorDeCampo[];
}

@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemDetailsFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const problema = this.aProblema(exception);
    res.status(problema.status).type('application/problem+json').json(problema);
  }

  private aProblema(exception: unknown): Problema {
    if (exception instanceof ValidacionFallida) {
      return { type: 'about:blank', title: 'Datos inválidos', status: 400, detail: exception.message, errores: exception.errores };
    }
    if (exception instanceof HttpException) {
      return { type: 'about:blank', title: exception.name, status: exception.getStatus(), detail: exception.message };
    }
    // Error inesperado: se registra completo en el log, pero al cliente no se le filtran detalles internos.
    this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    return { type: 'about:blank', title: 'Error interno', status: 500, detail: 'Ocurrió un error inesperado. Intenta de nuevo.' };
  }
}
