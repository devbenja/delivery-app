// La outbox de despacho (contracts/events/despacho.asyncapi.yaml v0.3.0, sección 3).
//
// Analogía: la bandeja de "cartas por enviar" de una oficina. Quien atiende no corre al correo cada vez:
// anota el trámite en la carpeta del cliente y deja la carta en la bandeja, las dos cosas en el mismo gesto.
// Un cadete pasa cada tanto, lleva las cartas al correo y recién al volver con el sello las saca de la bandeja.
// Si el cadete se enferma, las cartas esperan en la bandeja: no se pierden.
//
// En pedidos esa bandeja es una tabla de Postgres. Despacho guarda todo en Redis, así que la bandeja es una
// lista de Redis (`despacho:outbox`), y el "mismo gesto" es un script Lua: Redis lo ejecuta entero sin que
// otro comando se meta en el medio, igual que una transacción.
import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { filaOutbox, PublicadorEventos } from '@delivery/shared';
import { APP_CONFIG, AppConfig } from '../config';
import { RedisService } from '../redis/redis.service';

export const CLAVE_OUTBOX = 'despacho:outbox'; // LIST de eventos pendientes, el más viejo primero
const CLAVE_CANDADO = 'despacho:outbox:candado'; // STRING con vencimiento: quién está publicando ahora
const VIDA_CANDADO_MS = 30_000;

const LUA_SOLTAR_CANDADO = `
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0`;

interface EventoPendiente {
  id: string;
  event_type: string;
  payload: unknown;
  traceparent: string | null;
}

/** El evento listo para dejar en la lista (se pasa como argumento del script Lua que cambia el estado). */
export function eventoParaOutbox(eventType: string, pedidoId: string, payload: object): string {
  const fila = filaOutbox({ eventType, aggregateType: 'pedido', aggregateId: pedidoId, payload });
  const pendiente: EventoPendiente = { id: fila.id, event_type: fila.eventType, payload: fila.payload, traceparent: fila.traceparent };
  return JSON.stringify(pendiente);
}

/**
 * El "cadete": publica la lista en orden, con *publisher confirms*, y saca cada evento recién cuando RabbitMQ
 * confirmó que lo guardó. Garantía: al menos una vez.
 *
 * Con varias instancias de despacho, un candado (SET NX con vencimiento) hace que publique una sola a la vez:
 * si dos sacaran de la misma lista podrían sacar un evento que todavía nadie publicó.
 */
@Injectable()
export class OutboxRedis implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(OutboxRedis.name);
  private timer?: NodeJS.Timeout;
  private enCurso?: Promise<void>;
  private pendiente = false;
  private detenido = false;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly redis: RedisService,
    private readonly publicador: PublicadorEventos,
  ) {}

  onApplicationBootstrap() {
    if (this.config.outboxHabilitada) this.programar(0);
  }

  async onModuleDestroy() {
    this.detenido = true;
    clearTimeout(this.timer);
    await this.enCurso;
  }

  /** Publica ya, sin esperar al próximo ciclo (lo llama el servicio después de dejar un evento). */
  avisar() {
    if (!this.config.outboxHabilitada || this.detenido) return;
    if (this.enCurso) {
      this.pendiente = true;
      return;
    }
    clearTimeout(this.timer);
    this.programar(0);
  }

  private programar(ms: number) {
    if (this.detenido) return;
    this.timer = setTimeout(() => {
      this.enCurso = this.publicarPendientes()
        .then(() => undefined)
        .catch((err: Error) => this.logger.warn(`No se pudo publicar la outbox, se reintenta: ${err.message}`))
        .finally(() => {
          this.enCurso = undefined;
          const otraVez = this.pendiente;
          this.pendiente = false;
          this.programar(otraVez ? 0 : this.config.outboxPollMs);
        });
    }, ms);
  }

  /** Publica todo lo pendiente. Devuelve cuántos eventos publicó. */
  async publicarPendientes(): Promise<number> {
    const r = this.redis.cliente;
    const token = randomUUID();
    if (!(await r.set(CLAVE_CANDADO, token, 'PX', VIDA_CANDADO_MS, 'NX'))) return 0;
    let publicados = 0;
    try {
      while (!this.detenido) {
        const [crudo] = await r.lrange(CLAVE_OUTBOX, 0, 0);
        if (!crudo) break;
        const evento = JSON.parse(crudo) as EventoPendiente;
        await this.publicador.publicar(evento.event_type, evento.payload, evento.id, evento.traceparent);
        // Recién con la confirmación de RabbitMQ se saca de la lista. Si nos caemos justo antes, se republica.
        await r.lpop(CLAVE_OUTBOX);
        publicados++;
        await r.pexpire(CLAVE_CANDADO, VIDA_CANDADO_MS);
      }
    } finally {
      await r.eval(LUA_SOLTAR_CANDADO, 1, CLAVE_CANDADO, token);
    }
    return publicados;
  }
}
