import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import Redis from 'ioredis';
import { WebSocket, WebSocketServer } from 'ws';
import { contratoEventos, VERIFICADOR_JWT, VerificadorJwt, type Identidad } from '@delivery/shared';
import { APP_CONFIG, AppConfig } from './config';

const RUTA = '/api/seguimiento';
const MAX_PEDIDOS_POR_CONEXION = 5;
/** Cada cuánto se comprueba que la otra punta sigue viva (un celular que perdió señal no avisa que se fue). */
const LATIDO_MS = 30_000;
const canalDe = (pedidoId: string) => `despacho:seguimiento:${pedidoId}`;

type CodigoError = 'NO_AUTENTICADO' | 'MENSAJE_INVALIDO' | 'NO_ENCONTRADO' | 'DEMASIADOS_PEDIDOS' | 'SERVICIO_NO_DISPONIBLE';

interface Conexion {
  ws: WebSocket;
  usuario?: Identidad;
  token?: string;
  pedidos: Set<string>;
  vivo: boolean;
  timers: NodeJS.Timeout[];
}

/**
 * El "locutor" del gateway: la app abre un WebSocket, se identifica y pide seguir un pedido.
 * Despacho publica cada posición del repartidor en Redis Pub/Sub; este servicio está suscripto y
 * la reenvía al instante a las conexiones que siguen ese pedido (contracts/events/seguimiento.asyncapi.yaml).
 *
 * Quién puede seguir qué lo decide despacho: se le pregunta con el token de la persona.
 */
@Injectable()
export class SeguimientoWs implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(SeguimientoWs.name);
  private readonly contrato = contratoEventos('seguimiento.asyncapi.yaml');
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 });
  /** Canal de Redis → conexiones que lo siguen. */
  private readonly oyentes = new Map<string, Set<Conexion>>();
  /** Todas las conexiones abiertas (autenticadas o no). */
  private readonly conexiones = new Map<WebSocket, Conexion>();
  private readonly suscriptor: Redis;
  private latido?: NodeJS.Timeout;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(VERIFICADOR_JWT) private readonly jwt: VerificadorJwt,
    private readonly adaptador: HttpAdapterHost,
  ) {
    // Perezoso: se conecta a Redis recién cuando alguien sigue un pedido (las demás rutas no lo necesitan).
    this.suscriptor = new Redis(config.redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      connectTimeout: 1_000,
      retryStrategy: (intentos) => Math.min(intentos * 250, 5_000),
    });
    this.suscriptor.on('error', (err) => this.logger.warn(`Redis (seguimiento) con error: ${err.message}`));
    this.suscriptor.on('message', (canal: string, mensaje: string) => this.reenviar(canal, mensaje));
  }

  onApplicationBootstrap() {
    const servidor = this.adaptador.httpAdapter.getHttpServer();
    servidor.on('upgrade', (req: IncomingMessage, socket: Duplex, cabeza: Buffer) => {
      if (new URL(req.url ?? '/', 'http://x').pathname !== RUTA) {
        socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      this.wss.handleUpgrade(req, socket, cabeza, (ws) => this.atender(ws));
    });
    this.latido = setInterval(() => this.comprobarVivos(), LATIDO_MS);
  }

  async onApplicationShutdown() {
    clearInterval(this.latido);
    for (const ws of this.wss.clients) ws.close(1001, 'El gateway se está apagando');
    this.wss.close();
    this.suscriptor.disconnect();
  }

  private atender(ws: WebSocket) {
    const conexion: Conexion = { ws, pedidos: new Set(), vivo: true, timers: [] };
    this.conexiones.set(ws, conexion);
    conexion.timers.push(
      setTimeout(() => {
        if (!conexion.usuario) this.rechazar(conexion, 'Tiempo de autenticación agotado');
      }, this.config.wsAutenticacionMs),
    );
    ws.on('pong', () => (conexion.vivo = true));
    ws.on('message', (datos) => void this.recibir(conexion, datos.toString()));
    ws.on('close', () => this.olvidar(conexion));
    ws.on('error', () => ws.terminate());
  }

  private async recibir(conexion: Conexion, texto: string) {
    let mensaje: unknown;
    try {
      mensaje = JSON.parse(texto);
    } catch {
      return this.error(conexion, 'MENSAJE_INVALIDO', 'El mensaje no es JSON');
    }
    const v = this.contrato.validar('MensajeCliente', mensaje);
    if (!v.ok) return this.error(conexion, 'MENSAJE_INVALIDO', 'El mensaje no cumple el contrato de seguimiento');

    const m = mensaje as { tipo: 'autenticar'; token: string } | { tipo: 'seguir'; pedido_id: string };
    if (m.tipo === 'autenticar') return this.autenticar(conexion, m.token);
    return this.seguir(conexion, m.pedido_id);
  }

  private async autenticar(conexion: Conexion, token: string) {
    try {
      conexion.usuario = await this.jwt.verificarToken(token);
      conexion.token = token;
    } catch {
      return this.rechazar(conexion, 'Token inválido o vencido');
    }
    // Cuando vence el token, se corta: una conexión abierta no puede vivir más que la pulsera que la abrió.
    const vence = this.vencimiento(token);
    if (vence !== undefined) {
      conexion.timers.push(setTimeout(() => this.rechazar(conexion, 'El token venció'), Math.max(0, vence - Date.now())));
    }
    this.enviar(conexion, { tipo: 'autenticado' });
  }

  private async seguir(conexion: Conexion, pedidoId: string) {
    if (!conexion.usuario || !conexion.token) return this.rechazar(conexion, 'Primero hay que autenticarse');
    if (conexion.pedidos.has(pedidoId)) return;
    if (conexion.pedidos.size >= MAX_PEDIDOS_POR_CONEXION) {
      return this.error(conexion, 'DEMASIADOS_PEDIDOS', `Máximo ${MAX_PEDIDOS_POR_CONEXION} pedidos por conexión`, pedidoId);
    }

    let res: Response;
    try {
      res = await fetch(`${this.config.despachoUrl}/pedidos/${encodeURIComponent(pedidoId)}/seguimiento`, {
        headers: { authorization: `Bearer ${conexion.token}`, accept: 'application/json' },
        signal: AbortSignal.timeout(this.config.upstreamTimeoutMs),
      });
    } catch {
      return this.error(conexion, 'SERVICIO_NO_DISPONIBLE', 'El servicio de despacho no responde', pedidoId);
    }
    if (res.status === 401) return this.rechazar(conexion, 'Token inválido o vencido');
    if (res.status === 403 || res.status === 404) return this.error(conexion, 'NO_ENCONTRADO', `No existe el pedido ${pedidoId}`, pedidoId);
    if (!res.ok) return this.error(conexion, 'SERVICIO_NO_DISPONIBLE', `Despacho respondió ${res.status}`, pedidoId);
    const seguimiento = await res.json();

    try {
      await this.suscribir(conexion, pedidoId);
    } catch (err) {
      this.logger.warn(`No se pudo suscribir a ${canalDe(pedidoId)}: ${(err as Error).message}`);
      return this.error(conexion, 'SERVICIO_NO_DISPONIBLE', 'Las posiciones en vivo no están disponibles', pedidoId);
    }
    this.enviar(conexion, { tipo: 'siguiendo', seguimiento });
  }

  private async suscribir(conexion: Conexion, pedidoId: string) {
    const canal = canalDe(pedidoId);
    let lista = this.oyentes.get(canal);
    if (!lista) {
      lista = new Set();
      this.oyentes.set(canal, lista);
      try {
        await this.suscriptor.subscribe(canal);
      } catch (err) {
        if (lista.size === 0) this.oyentes.delete(canal);
        throw err;
      }
    }
    // Si la conexión se cerró mientras se suscribía, no se la agrega.
    if (conexion.ws.readyState !== WebSocket.OPEN) return;
    lista.add(conexion);
    conexion.pedidos.add(pedidoId);
  }

  private reenviar(canal: string, mensaje: string) {
    const lista = this.oyentes.get(canal);
    if (!lista) return;
    let posicion: object;
    try {
      posicion = JSON.parse(mensaje);
    } catch {
      return;
    }
    for (const conexion of lista) this.enviar(conexion, { tipo: 'posicion', ...posicion });
  }

  private olvidar(conexion: Conexion) {
    this.conexiones.delete(conexion.ws);
    conexion.timers.forEach(clearTimeout);
    for (const pedidoId of conexion.pedidos) {
      const canal = canalDe(pedidoId);
      const lista = this.oyentes.get(canal);
      lista?.delete(conexion);
      // El último que se va apaga la luz: sin oyentes, se deja de escuchar el canal en Redis.
      if (lista && lista.size === 0) {
        this.oyentes.delete(canal);
        void this.suscriptor.unsubscribe(canal).catch(() => undefined);
      }
    }
    conexion.pedidos.clear();
  }

  private comprobarVivos() {
    // Si no contestó el ping anterior, se la da por muerta.
    for (const conexion of this.conexiones.values()) {
      if (!conexion.vivo) {
        conexion.ws.terminate();
        continue;
      }
      conexion.vivo = false;
      conexion.ws.ping();
    }
  }

  /** `exp` del token en milisegundos (el token ya fue verificado; aquí solo se lee). */
  private vencimiento(token: string): number | undefined {
    try {
      const { exp } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()) as { exp?: number };
      return typeof exp === 'number' ? exp * 1000 : undefined;
    } catch {
      return undefined;
    }
  }

  private enviar(conexion: Conexion, mensaje: object) {
    if (conexion.ws.readyState === WebSocket.OPEN) conexion.ws.send(JSON.stringify(mensaje));
  }

  private error(conexion: Conexion, codigo: CodigoError, mensaje: string, pedidoId?: string) {
    this.enviar(conexion, { tipo: 'error', codigo, mensaje, ...(pedidoId ? { pedido_id: pedidoId } : {}) });
  }

  private rechazar(conexion: Conexion, mensaje: string) {
    this.error(conexion, 'NO_AUTENTICADO', mensaje);
    conexion.ws.close(4401, 'No autenticado');
  }
}
