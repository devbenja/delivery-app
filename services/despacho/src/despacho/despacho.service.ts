import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Rol } from '@delivery/shared';
import { APP_CONFIG, AppConfig } from '../config';
import { RedisService } from '../redis/redis.service';
import { Eta, Punto, RuteoService } from './ruteo.service';

/** Lo que despacho necesita de un `pedido.confirmado.v1` (contracts/events/pedidos.asyncapi.yaml). */
export interface PedidoNuevo {
  pedido_id: string;
  cliente_id: string;
  comercio_id: string;
  direccion_entrega: { calle: string; lat: number; lng: number };
  creado_en: string;
}

type Estado = 'BUSCANDO_REPARTIDOR' | 'ASIGNADO' | 'ENTREGADO';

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
  entrega: { calle: string; lat: number; lng: number };
  eta: Eta | null;
}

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

/**
 * El "jefe de despacho": sabe dónde está cada moto y a quién le toca cada pedido.
 *
 * La regla de oro es que un repartidor lleva un pedido a la vez y un pedido tiene un solo repartidor.
 * Las dos cosas se garantizan con escrituras atómicas de Redis (SET NX y HSETNX), no con "primero
 * miro y después escribo": entre mirar y escribir otro pedido podría ganarle de mano.
 */
@Injectable()
export class DespachoService {
  private readonly logger = new Logger(DespachoService.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly redis: RedisService,
    private readonly ruteo: RuteoService,
  ) {}

  private get r() {
    return this.redis.cliente;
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
    if (retiro.lat) campos.push('retiro_lat', retiro.lat, 'retiro_lng', retiro.lng);

    const nuevo = await this.r.eval(LUA_REGISTRAR, 2, clavePedido(p.pedido_id), PENDIENTES, Date.parse(p.creado_en), ...campos);
    if (nuevo === 0) this.logger.log(`Pedido ${p.pedido_id} ya registrado (evento repetido)`);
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
      await this.r
        .multi()
        .hset(clavePedido(pedidoId), { estado: 'ASIGNADO', asignado_en: new Date().toISOString() })
        .zrem(PENDIENTES, pedidoId)
        .exec();
      this.logger.log(`Pedido ${pedidoId} asignado a ${candidato.id} (a ${Math.round(candidato.distancia)} m)`);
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

  /** Devuelve false si el pedido no es de este repartidor. Repetirlo no cambia nada. */
  async marcarEntregado(repartidorId: string, pedidoId: string): Promise<boolean> {
    const pedido = await this.r.hgetall(clavePedido(pedidoId));
    if (pedido.repartidor_id !== repartidorId) return false;
    if (pedido.estado !== 'ENTREGADO') {
      await this.r.hset(clavePedido(pedidoId), { estado: 'ENTREGADO', entregado_en: new Date().toISOString() });
      await this.r.eval(LUA_LIBERAR, 1, claveOcupado(repartidorId), pedidoId);
      this.logger.log(`Pedido ${pedidoId} entregado por ${repartidorId}`);
      await this.asignarPendientes();
    }
    return true;
  }

  async asignacionDe(repartidorId: string) {
    const pedidoId = await this.r.get(claveOcupado(repartidorId));
    const pedido = pedidoId ? await this.r.hgetall(clavePedido(pedidoId)) : {};
    if (!pedido.pedido_id) return { pedido: null };
    return {
      pedido: {
        pedido_id: pedido.pedido_id,
        retiro: pedido.retiro_lat ? { lat: Number(pedido.retiro_lat), lng: Number(pedido.retiro_lng) } : null,
        entrega: { calle: pedido.calle, lat: Number(pedido.entrega_lat), lng: Number(pedido.entrega_lng) },
      },
    };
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
    const entrega = { calle: pedido.calle, lat: Number(pedido.entrega_lat), lng: Number(pedido.entrega_lng) };
    const repartidor = pedido.repartidor_id ? await this.posicion(pedido.repartidor_id) : null;
    const eta = estado === 'ASIGNADO' && repartidor ? await this.ruteo.eta(repartidor, entrega) : null;
    return { pedido_id: pedidoId, estado, repartidor, entrega, eta };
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
