// Para los tests de integración: publica eventos en `delivery.events` como lo haría otro servicio
// y escucha los que publica el servicio bajo prueba. No se usa en código de producción.
import { randomBytes, randomUUID } from 'node:crypto';
import amqp, { ChannelModel, ConfirmChannel } from 'amqplib';
import { EXCHANGE_EVENTOS } from './consumidor';
import type { Sobre } from './outbox';

export class BusDePrueba {
  /** Todo lo que llegó a las colas de escucha, en orden. */
  readonly recibidos: Sobre<any>[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  /** Los headers AMQP de cada evento recibido, por event_id (para ver el `traceparent`). */
  private readonly headers = new Map<string, Record<string, unknown>>();

  private constructor(
    private readonly conexion: ChannelModel,
    private readonly canal: ConfirmChannel,
  ) {}

  static async abrir(rabbitmqUrl: string): Promise<BusDePrueba> {
    const conexion = await amqp.connect(rabbitmqUrl);
    const canal = await conexion.createConfirmChannel();
    await canal.assertExchange(EXCHANGE_EVENTOS, 'topic', { durable: true });
    return new BusDePrueba(conexion, canal);
  }

  /** Empieza a juntar los eventos con estas routing keys (cola exclusiva, se borra al cerrar). */
  async escuchar(...routingKeys: string[]): Promise<void> {
    const { queue } = await this.canal.assertQueue('', { exclusive: true, autoDelete: true });
    for (const rk of routingKeys) await this.canal.bindQueue(queue, EXCHANGE_EVENTOS, rk);
    await this.canal.consume(queue, (msg) => {
      if (!msg) return;
      const sobre = JSON.parse(msg.content.toString('utf8'));
      this.headers.set(sobre.event_id, { ...(msg.properties.headers ?? {}) });
      this.recibidos.push(sobre);
      this.canal.ack(msg);
    });
  }

  /** Publica un evento con el sobre estándar. Devuelve el sobre (para reenviarlo igual si hace falta). */
  async publicar<T>(eventType: string, payload: T, sobre: Partial<Sobre<T>> = {}, headers: Record<string, string> = {}): Promise<Sobre<T>> {
    const completo: Sobre<T> = {
      event_id: randomUUID(),
      trace_id: randomBytes(16).toString('hex'),
      timestamp: new Date().toISOString(),
      event_type: eventType,
      payload,
      ...sobre,
    };
    await this.publicarCrudo(eventType, completo, completo.event_id, headers);
    return completo;
  }

  /** Publica cualquier contenido (p. ej. un mensaje roto, para probar la DLQ). */
  async publicarCrudo(routingKey: string, contenido: unknown, messageId: string = randomUUID(), headers: Record<string, string> = {}): Promise<void> {
    const cuerpo = typeof contenido === 'string' ? Buffer.from(contenido) : Buffer.from(JSON.stringify(contenido));
    this.canal.publish(EXCHANGE_EVENTOS, routingKey, cuerpo, { persistent: true, messageId, type: routingKey, contentType: 'application/json', headers });
    await this.canal.waitForConfirms();
  }

  /** Espera a que llegue un evento que cumpla `condicion`; falla si no llega en `ms`. */
  async esperar<T = any>(condicion: (e: Sobre<any>) => boolean, ms = 10_000): Promise<Sobre<T>> { // eslint-disable-line @typescript-eslint/no-explicit-any
    const limite = Date.now() + ms;
    for (;;) {
      const encontrado = this.recibidos.find(condicion);
      if (encontrado) return encontrado as Sobre<T>;
      if (Date.now() > limite) throw new Error(`No llegó el evento esperado en ${ms} ms. Llegaron: ${this.recibidos.map((e) => e.event_type).join(', ') || 'ninguno'}`);
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  /** Los eventos recibidos de un pedido (para verificar que NO llegó algo, después de esperar). */
  delPedido(pedidoId: string): Sobre<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
    return this.recibidos.filter((e) => e.payload?.pedido_id === pedidoId);
  }

  /** Los headers AMQP con los que llegó un evento recibido. */
  headersDe(sobre: Sobre<unknown>): Record<string, unknown> {
    return this.headers.get(sobre.event_id) ?? {};
  }

  /** Cuántos mensajes hay en una cola (p. ej. la DLQ). */
  async mensajesEn(cola: string): Promise<number> {
    return (await this.canal.checkQueue(cola)).messageCount;
  }

  async cerrar(): Promise<void> {
    await this.conexion.close().catch(() => undefined);
  }
}

/** Espera hasta que `condicion` sea verdadera (para estados en la base de datos). */
export async function esperarQue(condicion: () => Promise<boolean> | boolean, ms = 10_000, que = 'la condición'): Promise<void> {
  const limite = Date.now() + ms;
  while (!(await condicion())) {
    if (Date.now() > limite) throw new Error(`No se cumplió ${que} en ${ms} ms`);
    await new Promise((r) => setTimeout(r, 50));
  }
}
