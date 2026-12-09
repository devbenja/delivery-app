// Pregunta al servicio de pedidos por un pedido, CON EL TOKEN DE LA PERSONA:
// así es pedidos quien decide si el pedido es suyo (ajeno → 404), igual que si lo pidiera la app.
import { BadGatewayException, Inject, Injectable } from '@nestjs/common';
import { enSpan, traceparentActual } from '@delivery/shared';
import { APP_CONFIG, AppConfig } from '../config';

export interface PedidoParaCobrar {
  id: string;
  cliente_id: string;
  estado: string;
  total_centavos: number;
  /** El costo del envío (Pedido.costo_envio_centavos en pedidos.openapi.yaml), incluido en el total. Pagos lo guarda para anotar la ganancia de la entrega. */
  costo_envio_centavos?: number;
  moneda: string;
  /** (pedidos v0.8.0) Quién lo entregó y cuándo; null hasta ENTREGADO. */
  repartidor_id?: string | null;
  entregado_en?: string | null;
}

@Injectable()
export class PedidosClient {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  /** El pedido, o `null` si no existe o no es de quien pregunta. */
  async obtener(pedidoId: string, authorization: string): Promise<PedidoParaCobrar | null> {
    let res: Response;
    try {
      // Span CLIENT: pedidos recibe el traceparent de este tramo y su log queda en el mismo recorrido.
      res = await enSpan('GET pedidos/pedidos/{id}', { tipo: 'cliente' }, async (span) => {
        const traceparent = traceparentActual();
        const r = await fetch(`${this.config.pedidosUrl}/pedidos/${encodeURIComponent(pedidoId)}`, {
          headers: { authorization, accept: 'application/json', ...(traceparent ? { traceparent } : {}) },
          signal: AbortSignal.timeout(this.config.pedidosTimeoutMs),
        });
        span.setAttribute('http.response.status_code', r.status);
        return r;
      });
    } catch {
      throw new BadGatewayException('El servicio de pedidos no responde. Reintenta con la misma Idempotency-Key.');
    }
    if (res.status === 404 || res.status === 403) return null;
    if (!res.ok) throw new BadGatewayException(`El servicio de pedidos respondió ${res.status}`);
    return (await res.json()) as PedidoParaCobrar;
  }
}
