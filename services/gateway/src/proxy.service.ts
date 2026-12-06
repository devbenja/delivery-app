import { BadGatewayException, GatewayTimeoutException, Inject, Injectable, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { APP_CONFIG, AppConfig } from './config';
import type { Servicio } from './rutas';

/** Headers de la app que sí viajan al servicio. El resto (cookies, etc.) se queda en la puerta. */
// idempotency-key: sin ella, pagos no podría reconocer que un reintento es el mismo intento de pago.
const HEADERS_REENVIADOS = ['authorization', 'accept', 'accept-language', 'traceparent', 'idempotency-key'];

/** Headers de la respuesta que no se copian: los maneja cada conexión por su cuenta. */
const HEADERS_DE_CONEXION = new Set(['connection', 'keep-alive', 'transfer-encoding', 'content-length', 'content-encoding']);

const METODOS_CON_CUERPO = new Set(['POST', 'PUT', 'PATCH']);

/** Lleva la solicitud al servicio interno y devuelve su respuesta tal cual a la app. */
@Injectable()
export class ProxyService {
  private readonly logger = new Logger(ProxyService.name);

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  async reenviar(servicio: Servicio, rutaInterna: string, req: Request, res: Response): Promise<void> {
    // Mapa explícito: un servicio nuevo sin URL no compila (en vez de caer en otro servicio por descarte).
    const urls: Record<Servicio, string> = {
      usuarios: this.config.usuariosUrl,
      pedidos: this.config.pedidosUrl,
      catalogo: this.config.catalogoUrl,
      notificaciones: this.config.notificacionesUrl,
      despacho: this.config.despachoUrl,
      pagos: this.config.pagosUrl,
    };
    const base = urls[servicio];
    // La ruta se arma con lo capturado por la tabla; el query string (?estado=todas) se copia tal cual.
    const inicioQuery = req.originalUrl.indexOf('?');
    const query = inicioQuery === -1 ? '' : req.originalUrl.slice(inicioQuery);

    const headers: Record<string, string> = {};
    for (const nombre of HEADERS_REENVIADOS) {
      const valor = req.headers[nombre];
      if (typeof valor === 'string') headers[nombre] = valor;
    }
    if (req.ip) headers['x-forwarded-for'] = req.ip;

    let body: string | undefined;
    if (METODOS_CON_CUERPO.has(req.method)) {
      body = JSON.stringify(req.body ?? {});
      headers['content-type'] = 'application/json';
    }

    let respuesta: globalThis.Response;
    let contenido: Buffer;
    try {
      respuesta = await fetch(`${base}${rutaInterna}${query}`, {
        method: req.method,
        headers,
        body,
        redirect: 'manual',
        signal: AbortSignal.timeout(this.config.upstreamTimeoutMs),
      });
      contenido = Buffer.from(await respuesta.arrayBuffer());
    } catch (err) {
      if ((err as Error).name === 'TimeoutError') {
        this.logger.warn(`${servicio} no respondió en ${this.config.upstreamTimeoutMs} ms (${req.method} ${rutaInterna})`);
        throw new GatewayTimeoutException(`El servicio de ${servicio} no respondió a tiempo`);
      }
      this.logger.warn(`${servicio} no disponible (${req.method} ${rutaInterna}): ${(err as Error).message}`);
      throw new BadGatewayException(`El servicio de ${servicio} no está disponible`);
    }

    respuesta.headers.forEach((valor, nombre) => {
      if (HEADERS_DE_CONEXION.has(nombre)) return;
      // Las URLs internas (/pedidos/123) se traducen a públicas (/api/pedidos/123).
      res.setHeader(nombre, nombre === 'location' && valor.startsWith('/') ? `/api${valor}` : valor);
    });
    res.status(respuesta.status).end(contenido);
  }
}
