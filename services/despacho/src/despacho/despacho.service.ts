import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import type { Rol } from '@delivery/shared';
import { APP_CONFIG, AppConfig } from '../config';
import { RedisService } from '../redis/redis.service';
import { CLAVE_OUTBOX, eventoParaOutbox, OutboxRedis } from './outbox-redis';
import { Eta, Punto, RuteoService } from './ruteo.service';

/** A dónde va el pedido. `referencia` (v0.7.0): cómo llegar, escrito por el cliente; falta si no escribió nada. */
export interface Destino {
  calle: string;
  referencia?: string;
  lat: number;
  lng: number;
}

/** Lo que despacho necesita de un `pedido.confirmado.v1` (contracts/events/pedidos.asyncapi.yaml). */
export interface PedidoNuevo {
  pedido_id: string;
  cliente_id: string;
  comercio_id: string;
  direccion_entrega: Destino;
  creado_en: string;
}

/** El estado del pedido dentro de despacho (contracts/events/despacho.asyncapi.yaml v0.4.0, sección 2). */
type Estado = 'BUSCANDO_REPARTIDOR' | 'ASIGNADO' | 'EN_CAMINO' | 'ENTREGADO' | 'CANCELADO';

/** Resultado de un paso del repartidor: 'ok' y 'repetido' → 204; 'no-existe' → 404; el resto → 409. */
export type ResultadoPaso = 'ok' | 'repetido' | 'no-existe' | 'sin-listo' | 'invalido';

/** Cuánto vive la lápida de un pedido cancelado antes de que despacho lo conociera. */
const VIDA_LAPIDA_MS = 24 * 60 * 60 * 1000;

export interface Posicion {
  repartidor_id: string;
  lat: number;
  lng: number;
  actualizado_en: string;
}

export interface Seguimiento {
  pedido_id: string;
  estado: Estado;
  repartidor: Posicion | null;
  entrega: Destino;
  eta: Eta | null;
  /** (v0.6.0) El promedio del repartidor asignado; null si no hay o nadie lo calificó. */
  calificacion_repartidor: PromedioEstrellas | null;
}

export interface PromedioEstrellas {
  promedio: number;
  cantidad: number;
}

const destinoDe = (pedido: Record<string, string>): Destino => ({
  calle: pedido.calle ?? '',
  ...(pedido.referencia && { referencia: pedido.referencia }),
  lat: Number(pedido.entrega_lat ?? 0),
  lng: Number(pedido.entrega_lng ?? 0),
});

// Las claves de Redis. Todo lo de despacho empieza con "despacho:".
const GEO_REPARTIDORES = 'despacho:repartidores:geo'; // GEO: dónde está cada repartidor
const PENDIENTES = 'despacho:pedidos:pendientes'; // ZSET: pedidos sin repartidor, el más viejo primero
const clavePosicion = (id: string) => `despacho:repartidor:${id}:posicion`; // HASH lat, lng, actualizado_en
const claveActivo = (id: string) => `despacho:repartidor:${id}:activo`; // STRING con vencimiento = "conectado"
const claveOcupado = (id: string) => `despacho:repartidor:${id}:pedido`; // STRING = pedido que lleva ahora
const clavePedido = (id: string) => `despacho:pedido:${id}`; // HASH con los datos del pedido
// HASH lat, lng: dónde se retiran los pedidos del comercio. No es GEO porque se busca por id, no por cercanía
// (y GEO redondea las coordenadas unos centímetros).
const claveComercio = (id: string) => `despacho:comercio:${id}:ubicacion`;
// (Fase 20) HASH suma/cantidad: el promedio precalculado de cada repartidor.
const claveCalificacion = (id: string) => `despacho:repartidor:${id}:calificacion`;
// (Fase 20) STRING con vencimiento: la calificación de este pedido ya se sumó (un evento repetido no suma).
const claveCalificado = (pedidoId: string) => `despacho:calificado:${pedidoId}`;
/** Se recuerda 30 días: un pedido solo se califica hasta 7 días después de la entrega. */
const CALIFICADO_TTL_S = 30 * 24 * 3600;
export const canalSeguimiento = (pedidoId: string) => `despacho:seguimiento:${pedidoId}`; // Pub/Sub (contrato)

/** Cuántos candidatos se revisan en cada búsqueda (los más cercanos primero). */
const CANDIDATOS = 50;
/** Cuántos pedidos pendientes se intentan asignar cada vez que un repartidor queda disponible. */
const PENDIENTES_POR_VUELTA = 20;

// Lua: se ejecuta dentro de Redis de una sola vez, sin que otro comando se meta en el medio.
const LUA_REGISTRAR = `
if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end
redis.call('HSET', KEYS[1], unpack(ARGV, 2))
redis.call('ZADD', KEYS[2], ARGV[1], string.match(KEYS[1], '[^:]+$'))
return 1`;
const LUA_LIBERAR = `
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0`;
// Último paso de la asignación: solo si el pedido sigue buscando repartidor (pudo cancelarse en el medio).
// Si no, suelta al repartidor que se había reservado. Si sí, deja pedido.asignado.v1 en la outbox en el mismo
// paso atómico (v0.6.0): notificaciones le avisa al repartidor.
const LUA_ASIGNAR = `
local estado = redis.call('HGET', KEYS[1], 'estado')
if estado ~= 'BUSCANDO_REPARTIDOR' then
  if redis.call('GET', KEYS[3]) == ARGV[1] then redis.call('DEL', KEYS[3]) end
  if estado == 'CANCELADO' and redis.call('HGET', KEYS[1], 'repartidor_id') == ARGV[3] then redis.call('HDEL', KEYS[1], 'repartidor_id') end
  return 0
end
redis.call('HSET', KEYS[1], 'estado', 'ASIGNADO', 'asignado_en', ARGV[2])
redis.call('ZREM', KEYS[2], ARGV[1])
redis.call('RPUSH', KEYS[4], ARGV[4])
return 1`;
// pedido.listo.v1: -1 si despacho todavía no conoce el pedido (llegó antes que pedido.confirmado.v1).
const LUA_LISTO = `
local estado = redis.call('HGET', KEYS[1], 'estado')
if not estado then return -1 end
if estado == 'BUSCANDO_REPARTIDOR' or estado == 'ASIGNADO' then
  redis.call('HSET', KEYS[1], 'listo', '1')
  return 1
end
return 0`;
// Retiro: cambia el estado y deja el evento en la outbox en el mismo paso atómico.
const LUA_RETIRAR = `
local p = redis.call('HMGET', KEYS[1], 'repartidor_id', 'estado', 'listo')
if p[1] ~= ARGV[1] then return 'no-existe' end
if p[2] == 'EN_CAMINO' or p[2] == 'ENTREGADO' then return 'repetido' end
if p[2] ~= 'ASIGNADO' then return 'invalido' end
if p[3] ~= '1' then return 'sin-listo' end
redis.call('HSET', KEYS[1], 'estado', 'EN_CAMINO', 'retirado_en', ARGV[2])
redis.call('RPUSH', KEYS[2], ARGV[3])
return 'ok'`;
// Entrega: cambia el estado, libera al repartidor y deja el evento en la outbox, todo junto.
const LUA_ENTREGAR = `
local p = redis.call('HMGET', KEYS[1], 'repartidor_id', 'estado')
if p[1] ~= ARGV[1] then return 'no-existe' end
if p[2] == 'ENTREGADO' then return 'repetido' end
if p[2] ~= 'EN_CAMINO' then return 'invalido' end
redis.call('HSET', KEYS[1], 'estado', 'ENTREGADO', 'entregado_en', ARGV[2])
if redis.call('GET', KEYS[3]) == ARGV[4] then redis.call('DEL', KEYS[3]) end
redis.call('RPUSH', KEYS[2], ARGV[3])
return 'ok'`;
// Calificación (Fase 20): anota el pedido y suma, de una vez. Si el pedido ya estaba anotado, no suma nada.
const LUA_CALIFICAR = `
if not redis.call('SET', KEYS[1], '1', 'NX', 'EX', ARGV[2]) then return 0 end
redis.call('HINCRBY', KEYS[2], 'suma', ARGV[1])
redis.call('HINCRBY', KEYS[2], 'cantidad', 1)
return 1`;
// Repartidor desconectado (v0.4.0): si sigue sin conexión y el pedido sigue ASIGNADO a él (no lo retiró),
// el pedido vuelve a la fila con su lugar de siempre y el repartidor queda sin pedido. Todo de una vez:
// si justo volvió a conectarse, o retiró el pedido, no se toca nada.
const LUA_SOLTAR = `
if redis.call('GET', KEYS[3]) ~= ARGV[1] then return 0 end
if redis.call('EXISTS', KEYS[4]) == 1 then return 0 end
local p = redis.call('HMGET', KEYS[1], 'estado', 'repartidor_id')
if p[1] ~= 'ASIGNADO' or p[2] ~= ARGV[2] then return 0 end
redis.call('HSET', KEYS[1], 'estado', 'BUSCANDO_REPARTIDOR', 'repartidor_anterior', ARGV[2])
redis.call('HDEL', KEYS[1], 'repartidor_id', 'asignado_en')
redis.call('ZADD', KEYS[2], ARGV[3], ARGV[1])
redis.call('DEL', KEYS[3])
return 1`;
// pedido.cancelado.v1: si despacho no conoce el pedido deja una lápida (con vencimiento); si todavía no salió,
// lo cancela y libera al repartidor; si ya va en camino o terminó, no hace nada.
const LUA_CANCELAR = `
local estado = redis.call('HGET', KEYS[1], 'estado')
if not estado then
  redis.call('HSET', KEYS[1], 'pedido_id', ARGV[1], 'estado', 'CANCELADO', 'cancelado_en', ARGV[2])
  redis.call('PEXPIRE', KEYS[1], ARGV[3])
  return 'lapida'
end
if estado ~= 'BUSCANDO_REPARTIDOR' and estado ~= 'ASIGNADO' then return 'nada' end
redis.call('HSET', KEYS[1], 'estado', 'CANCELADO', 'cancelado_en', ARGV[2])
redis.call('ZREM', KEYS[2], ARGV[1])
local rid = redis.call('HGET', KEYS[1], 'repartidor_id')
if not rid then return 'cancelado' end
redis.call('HDEL', KEYS[1], 'repartidor_id')
redis.call('HSET', KEYS[1], 'repartidor_anterior', rid)
local ocupado = 'despacho:repartidor:' .. rid .. ':pedido'
if redis.call('GET', ocupado) == ARGV[1] then redis.call('DEL', ocupado) end
return 'liberado'`;

/**
 * El "jefe de despacho": sabe dónde está cada moto y a quién le toca cada pedido.
 *
 * La regla de oro es que un repartidor lleva un pedido a la vez y un pedido tiene un solo repartidor.
 * Las dos cosas se garantizan con escrituras atómicas de Redis (SET NX y HSETNX), no con "primero
 * miro y después escribo": entre mirar y escribir otro pedido podría ganarle de mano.
 */
@Injectable()
export class DespachoService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(DespachoService.name);
  private revision?: NodeJS.Timeout;
  private revisando = false;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly redis: RedisService,
    private readonly ruteo: RuteoService,
    private readonly outbox: OutboxRedis,
  ) {}

  private get r() {
    return this.redis.cliente;
  }

  onApplicationBootstrap() {
    this.revision = setInterval(() => void this.revisarAbandonos(), this.config.revisionAbandonosMs);
    this.revision.unref();
  }

  onModuleDestroy() {
    clearInterval(this.revision);
  }

  // ───────────────────────── Ubicaciones ─────────────────────────

  async actualizarUbicacionRepartidor(repartidorId: string, punto: Punto): Promise<void> {
    const actualizado_en = new Date().toISOString();
    await this.r
      .multi()
      .geoadd(GEO_REPARTIDORES, punto.lng, punto.lat, repartidorId)
      .hset(clavePosicion(repartidorId), { lat: punto.lat, lng: punto.lng, actualizado_en })
      .set(claveActivo(repartidorId), '1', 'PX', this.config.actividadMs)
      .exec();

    const pedidoId = await this.r.get(claveOcupado(repartidorId));
    if (pedidoId) await this.publicarPosicion(pedidoId, { repartidor_id: repartidorId, ...punto, actualizado_en });
    // Un repartidor libre que aparece puede destrabar pedidos que esperaban.
    else await this.asignarPendientes();
  }

  async actualizarUbicacionComercio(comercioId: string, punto: Punto): Promise<void> {
    await this.r.hset(claveComercio(comercioId), { lat: punto.lat, lng: punto.lng });
  }

  /** Dónde se retiran los pedidos del comercio, o `null` si nunca cargó su ubicación. */
  async ubicacionComercio(comercioId: string): Promise<Punto | null> {
    const h = await this.r.hgetall(claveComercio(comercioId));
    return h.lat === undefined || h.lng === undefined ? null : { lat: Number(h.lat), lng: Number(h.lng) };
  }

  /** Repartidores conectados dentro del radio, del más cercano al más lejano. */
  async cercanos(centro: Punto, radioM: number, limite: number): Promise<(Posicion & { distancia_m: number; ocupado: boolean })[]> {
    const conectados = await this.buscar(centro, radioM);
    const resultado = [];
    for (const c of conectados.slice(0, limite)) {
      const [posicion, ocupado] = await Promise.all([this.posicion(c.id), this.r.exists(claveOcupado(c.id))]);
      if (posicion) resultado.push({ ...posicion, distancia_m: Math.round(c.distancia), ocupado: ocupado === 1 });
    }
    return resultado;
  }

  /**
   * Todos los repartidores conectados, para el mapa del panel de administración (v0.5.0). El GEO de repartidores es
   * un ZSET: se recorre entero (son pocos: uno por moto) y quedan los que siguen "activos".
   */
  async conectados(): Promise<(Posicion & { ocupado: boolean; pedido_id: string | null })[]> {
    const ids = (await this.r.zrange(GEO_REPARTIDORES, 0, -1)).sort();
    if (ids.length === 0) return [];
    const activos = await this.r.mget(...ids.map(claveActivo));
    const resultado = [];
    for (const id of ids.filter((_, i) => activos[i] !== null)) {
      const [posicion, pedidoId] = await Promise.all([this.posicion(id), this.r.get(claveOcupado(id))]);
      if (posicion) resultado.push({ ...posicion, ocupado: pedidoId !== null, pedido_id: pedidoId });
    }
    return resultado;
  }

  // ───────────────────────── Pedidos ─────────────────────────

  /** Registra un pedido nuevo (una sola vez aunque el evento llegue repetido) e intenta asignarlo. */
  async registrarPedido(p: PedidoNuevo): Promise<void> {
    const retiro = await this.r.hgetall(claveComercio(p.comercio_id));
    const campos: (string | number)[] = [
      'pedido_id', p.pedido_id,
      'cliente_id', p.cliente_id,
      'comercio_id', p.comercio_id,
      'estado', 'BUSCANDO_REPARTIDOR',
      'calle', p.direccion_entrega.calle,
      'entrega_lat', p.direccion_entrega.lat,
      'entrega_lng', p.direccion_entrega.lng,
      'creado_en', p.creado_en,
    ];
    if (p.direccion_entrega.referencia) campos.push('referencia', p.direccion_entrega.referencia);
    if (retiro.lat) campos.push('retiro_lat', retiro.lat, 'retiro_lng', retiro.lng);

    const nuevo = await this.r.eval(LUA_REGISTRAR, 2, clavePedido(p.pedido_id), PENDIENTES, Date.parse(p.creado_en), ...campos);
    if (nuevo === 0) this.logger.log(`Pedido ${p.pedido_id} ya registrado (evento repetido, o cancelado antes de llegar)`);
    await this.asignar(p.pedido_id);
  }

  /**
   * Intenta darle el pedido al repartidor libre y conectado más cercano al punto de retiro.
   * Devuelve true si quedó asignado (ahora o antes).
   */
  async asignar(pedidoId: string): Promise<boolean> {
    const pedido = await this.r.hgetall(clavePedido(pedidoId));
    if (!pedido.pedido_id) return false;
    if (pedido.estado !== 'BUSCANDO_REPARTIDOR') return true;

    const origen = pedido.retiro_lat
      ? { lat: Number(pedido.retiro_lat), lng: Number(pedido.retiro_lng) }
      : { lat: Number(pedido.entrega_lat), lng: Number(pedido.entrega_lng) };

    for (const candidato of await this.buscar(origen, this.config.radioAsignacionM)) {
      // 1. Reservar al repartidor: solo uno gana el SET NX.
      const reservado = await this.r.set(claveOcupado(candidato.id), pedidoId, 'NX');
      if (!reservado) continue;
      // 2. Reservar el pedido: si otro repartidor ya lo tomó (asignación en paralelo), se lo suelta.
      const tomado = await this.r.hsetnx(clavePedido(pedidoId), 'repartidor_id', candidato.id);
      if (!tomado) {
        await this.r.eval(LUA_LIBERAR, 1, claveOcupado(candidato.id), pedidoId);
        return true;
      }
      const asignadoEn = new Date().toISOString();
      const evento = eventoParaOutbox('pedido.asignado.v1', pedidoId, { pedido_id: pedidoId, repartidor_id: candidato.id, asignado_en: asignadoEn });
      const asignado = await this.r.eval(
        LUA_ASIGNAR, 4, clavePedido(pedidoId), PENDIENTES, claveOcupado(candidato.id), CLAVE_OUTBOX,
        pedidoId, asignadoEn, candidato.id, evento,
      );
      if (asignado === 0) {
        this.logger.log(`Pedido ${pedidoId} se canceló mientras se asignaba: ${candidato.id} queda libre`);
        return true;
      }
      this.logger.log(`Pedido ${pedidoId} asignado a ${candidato.id} (a ${Math.round(candidato.distancia)} m)`);
      this.outbox.avisar();
      const posicion = await this.posicion(candidato.id);
      if (posicion) await this.publicarPosicion(pedidoId, posicion);
      return true;
    }
    return false;
  }

  /** Intenta asignar los pedidos que esperan, del más viejo al más nuevo. */
  async asignarPendientes(): Promise<void> {
    for (const pedidoId of await this.r.zrange(PENDIENTES, 0, PENDIENTES_POR_VUELTA - 1)) {
      await this.asignar(pedidoId);
    }
  }

  /**
   * Pedidos abandonados: el repartidor tiene un pedido ASIGNADO (sin retirar) y dejó de mandar su ubicación.
   * Se le quita y vuelve a la fila. Un pedido EN_CAMINO no se toca: la comida ya la tiene esa persona.
   * Devuelve cuántos se soltaron.
   */
  async revisarAbandonos(): Promise<number> {
    if (this.revisando) return 0;
    this.revisando = true;
    let soltados = 0;
    try {
      // Un repartidor ocupado = una clave "despacho:repartidor:<id>:pedido". Son pocas (una por moto con pedido).
      for await (const claves of this.r.scanStream({ match: claveOcupado('*'), count: 200 })) {
        for (const clave of claves as string[]) {
          const repartidorId = clave.split(':')[2];
          if (await this.r.exists(claveActivo(repartidorId))) continue;
          const pedidoId = await this.r.get(clave);
          if (!pedidoId) continue;
          const creadoEn = await this.r.hget(clavePedido(pedidoId), 'creado_en');
          const soltado = await this.r.eval(
            LUA_SOLTAR, 4, clavePedido(pedidoId), PENDIENTES, clave, claveActivo(repartidorId),
            pedidoId, repartidorId, Date.parse(creadoEn ?? '') || Date.now(),
          );
          if (soltado === 1) {
            soltados++;
            this.logger.warn(`Pedido ${pedidoId}: ${repartidorId} se desconectó sin retirarlo; vuelve a buscar repartidor`);
          }
        }
      }
      if (soltados > 0) await this.asignarPendientes();
    } catch (err) {
      this.logger.error(`No se pudieron revisar los pedidos abandonados: ${(err as Error).message}`);
    } finally {
      this.revisando = false;
    }
    return soltados;
  }

  // ───────────────────────── El viaje del pedido (v0.3.0) ─────────────────────────

  /** El comercio lo marcó listo: desde ahora el repartidor puede retirarlo. */
  async marcarListo(pedidoId: string): Promise<void> {
    const r = await this.r.eval(LUA_LISTO, 1, clavePedido(pedidoId));
    // Llegó antes que pedido.confirmado.v1 (p. ej. ese quedó en la sala de espera): que se reintente.
    if (r === -1) throw new Error(`pedido.listo.v1 de ${pedidoId} llegó antes que su pedido.confirmado.v1; se reintenta`);
    if (r === 1) this.logger.log(`Pedido ${pedidoId} listo para retirar`);
  }

  /** El repartidor retiró el pedido del comercio: ASIGNADO → EN_CAMINO y `pedido.retirado.v1`. */
  async marcarRetirado(repartidorId: string, pedidoId: string): Promise<ResultadoPaso> {
    const ahora = new Date().toISOString();
    const evento = eventoParaOutbox('pedido.retirado.v1', pedidoId, { pedido_id: pedidoId, repartidor_id: repartidorId, retirado_en: ahora });
    const resultado = (await this.r.eval(LUA_RETIRAR, 2, clavePedido(pedidoId), CLAVE_OUTBOX, repartidorId, ahora, evento)) as ResultadoPaso;
    if (resultado === 'ok') {
      this.logger.log(`Pedido ${pedidoId} retirado por ${repartidorId}: en camino`);
      this.outbox.avisar();
    }
    return resultado;
  }

  /** El repartidor lo entregó: EN_CAMINO → ENTREGADO, queda libre y `pedido.entregado.v1`. */
  async marcarEntregado(repartidorId: string, pedidoId: string): Promise<ResultadoPaso> {
    const ahora = new Date().toISOString();
    const evento = eventoParaOutbox('pedido.entregado.v1', pedidoId, { pedido_id: pedidoId, repartidor_id: repartidorId, entregado_en: ahora });
    const resultado = (await this.r.eval(
      LUA_ENTREGAR, 3, clavePedido(pedidoId), CLAVE_OUTBOX, claveOcupado(repartidorId),
      repartidorId, ahora, evento, pedidoId,
    )) as ResultadoPaso;
    if (resultado === 'ok') {
      this.logger.log(`Pedido ${pedidoId} entregado por ${repartidorId}`);
      this.outbox.avisar();
      await this.asignarPendientes();
    }
    return resultado;
  }

  /** El pedido se canceló (el comercio lo rechazó ya pagado): se libera al repartidor, si tenía. */
  async cancelarPedido(pedidoId: string): Promise<void> {
    const resultado = await this.r.eval(LUA_CANCELAR, 2, clavePedido(pedidoId), PENDIENTES, pedidoId, new Date().toISOString(), VIDA_LAPIDA_MS);
    if (resultado === 'lapida') this.logger.log(`Pedido ${pedidoId} cancelado antes de llegar a despacho: queda una lápida`);
    else if (resultado === 'nada') this.logger.log(`Pedido ${pedidoId}: cancelación ignorada (ya en camino, entregado o cancelado)`);
    else {
      this.logger.log(`Pedido ${pedidoId} cancelado${resultado === 'liberado' ? ': su repartidor queda libre' : ''}`);
      if (resultado === 'liberado') await this.asignarPendientes();
    }
  }

  async asignacionDe(repartidorId: string) {
    const pedidoId = await this.r.get(claveOcupado(repartidorId));
    const pedido = pedidoId ? await this.r.hgetall(clavePedido(pedidoId)) : {};
    if (!pedido.pedido_id || (pedido.estado !== 'ASIGNADO' && pedido.estado !== 'EN_CAMINO')) return { pedido: null };
    return {
      pedido: {
        pedido_id: pedido.pedido_id,
        estado: pedido.estado,
        listo_para_retirar: pedido.listo === '1',
        retiro: pedido.retiro_lat ? { lat: Number(pedido.retiro_lat), lng: Number(pedido.retiro_lng) } : null,
        entrega: destinoDe(pedido),
      },
    };
  }

  // ───────────────────────── Calificaciones (Fase 20) ─────────────────────────

  /** pedido.calificado.v1: suma las estrellas al promedio del repartidor, una sola vez por pedido. */
  async sumarCalificacion(p: { pedido_id: string; repartidor_id: string; estrellas_repartidor: number }): Promise<void> {
    const sumada = await this.r.eval(LUA_CALIFICAR, 2, claveCalificado(p.pedido_id), claveCalificacion(p.repartidor_id), p.estrellas_repartidor, CALIFICADO_TTL_S);
    this.logger.log(
      sumada === 1
        ? `Repartidor ${p.repartidor_id}: +${p.estrellas_repartidor}★ (pedido ${p.pedido_id})`
        : `Pedido ${p.pedido_id}: su calificación ya estaba sumada (evento repetido)`,
    );
  }

  /** El promedio de un repartidor (suma ÷ cantidad, a 1 decimal), o null si nadie lo calificó. */
  async calificacionDe(repartidorId: string): Promise<PromedioEstrellas | null> {
    const [suma, cantidad] = (await this.r.hmget(claveCalificacion(repartidorId), 'suma', 'cantidad')).map(Number);
    return cantidad > 0 ? { promedio: Math.round((suma / cantidad) * 10) / 10, cantidad } : null;
  }

  /** `undefined` si el pedido no existe o quien pregunta no puede verlo (para no revelar que existe). */
  async seguimiento(usuario: { sub: string; rol: Rol }, pedidoId: string): Promise<Seguimiento | undefined> {
    const pedido = await this.r.hgetall(clavePedido(pedidoId));
    if (!pedido.pedido_id) return undefined;
    const puedeVer =
      usuario.rol === 'ADMIN' ||
      (usuario.rol === 'CLIENTE' && pedido.cliente_id === usuario.sub) ||
      (usuario.rol === 'REPARTIDOR' && pedido.repartidor_id === usuario.sub);
    if (!puedeVer) return undefined;

    const estado = pedido.estado as Estado;
    // Una lápida (cancelado antes de llegar) no tiene dirección: solo la ve un ADMIN, y sin datos de entrega.
    const entrega = destinoDe(pedido);
    const repartidor = pedido.repartidor_id ? await this.posicion(pedido.repartidor_id) : null;
    const enViaje = estado === 'ASIGNADO' || estado === 'EN_CAMINO';
    const eta = enViaje && repartidor ? await this.ruteo.eta(repartidor, entrega) : null;
    const calificacion_repartidor = pedido.repartidor_id ? await this.calificacionDe(pedido.repartidor_id) : null;
    return { pedido_id: pedidoId, estado, repartidor, entrega, eta, calificacion_repartidor };
  }

  // ───────────────────────── Auxiliares ─────────────────────────

  /** Repartidores **conectados** dentro del radio, ordenados por distancia (no mira si están ocupados). */
  private async buscar(centro: Punto, radioM: number): Promise<{ id: string; distancia: number }[]> {
    const crudo = (await this.r.geosearch(
      GEO_REPARTIDORES,
      'FROMLONLAT', centro.lng, centro.lat,
      'BYRADIUS', radioM, 'm',
      'ASC', 'COUNT', CANDIDATOS, 'WITHDIST',
    )) as [string, string][];
    if (crudo.length === 0) return [];

    const activos = await this.r.mget(...crudo.map(([id]) => claveActivo(id)));
    return crudo.filter((_, i) => activos[i] !== null).map(([id, distancia]) => ({ id, distancia: Number(distancia) }));
  }

  private async posicion(repartidorId: string): Promise<Posicion | null> {
    const h = await this.r.hgetall(clavePosicion(repartidorId));
    if (!h.actualizado_en) return null;
    return { repartidor_id: repartidorId, lat: Number(h.lat), lng: Number(h.lng), actualizado_en: h.actualizado_en };
  }

  private async publicarPosicion(pedidoId: string, posicion: Posicion) {
    // Pub/Sub: si nadie está mirando el pedido, el mensaje se pierde, y está bien (en 5 s llega otro).
    await this.r.publish(canalSeguimiento(pedidoId), JSON.stringify({ pedido_id: pedidoId, ...posicion }));
  }
}
