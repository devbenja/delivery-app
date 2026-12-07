import { Injectable } from '@nestjs/common';
import type { MensajeFallido } from '../generated/prisma/client';
import { RecolectorDlq } from '../recolector/recolector-dlq';

/**
 * Devuelve una carta a su cola de origen (contracts/events/operaciones.asyncapi.yaml, MensajeReprocesado):
 * el cuerpo byte por byte, por el exchange por defecto, sin x-intentos (empieza con intentos nuevos) y con
 * el traceparent original. Espera la confirmación de RabbitMQ: si no la da, lanza.
 */
@Injectable()
export class PublicadorReprocesos {
  constructor(private readonly recolector: RecolectorDlq) {}

  async publicar(m: MensajeFallido, actorId: string): Promise<void> {
    const canal = this.recolector.canalPublicacion;
    if (!canal) throw new Error('Sin conexión con RabbitMQ');
    const headers: Record<string, string> = { 'x-reprocesado-por': actorId };
    if (m.traceparent) headers.traceparent = m.traceparent;
    canal.publish('', m.colaOrigen, Buffer.from(m.contenido), {
      persistent: true,
      mandatory: true,
      contentType: m.contentType ?? undefined,
      messageId: m.messageId ?? undefined,
      type: m.tipo ?? undefined,
      headers,
    });
    await canal.waitForConfirms();
  }
}
