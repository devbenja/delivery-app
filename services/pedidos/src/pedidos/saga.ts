// Las piezas de la saga que no son HTTP: el consumidor de la cola pedidos.saga y el barrido de plazos vencidos.
import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy, Provider } from '@nestjs/common';
import { ConsumidorEventos, contratoEventos } from '@delivery/shared';
import { APP_CONFIG, AppConfig } from '../config';
import { PedidosService } from './pedidos.service';

const catalogo = contratoEventos('catalogo.asyncapi.yaml');
const pagos = contratoEventos('pagos.asyncapi.yaml');
const despacho = contratoEventos('despacho.asyncapi.yaml');

/** Cola `pedidos.saga` (contracts/events/pedidos.asyncapi.yaml): lo que responden catálogo, pagos y despacho. */
export const consumidorSaga: Provider = {
  provide: ConsumidorEventos,
  inject: [APP_CONFIG, PedidosService],
  useFactory: (config: AppConfig, pedidos: PedidosService) =>
    new ConsumidorEventos({
      nombre: 'pedidos',
      rabbitmqUrl: config.rabbitmqUrl,
      cola: 'pedidos.saga',
      eventos: {
        'stock.reservado.v1': { validar: (e) => catalogo.validar('StockReservadoEvento', e), manejar: (e) => pedidos.stockReservado(e) },
        'stock.rechazado.v1': { validar: (e) => catalogo.validar('StockRechazadoEvento', e), manejar: (e) => pedidos.stockRechazado(e) },
        'pago.aprobado.v1': { validar: (e) => pagos.validar('PagoAprobadoEvento', e), manejar: (e) => pedidos.pagoAprobado(e) },
        // v0.4.0: el resto del viaje lo cuenta despacho.
        'pedido.retirado.v1': { validar: (e) => despacho.validar('PedidoRetiradoEvento', e), manejar: (e) => pedidos.pedidoRetirado(e) },
        'pedido.entregado.v1': { validar: (e) => despacho.validar('PedidoEntregadoEvento', e), manejar: (e) => pedidos.pedidoEntregado(e) },
      },
    }),
};

/**
 * El "reloj de la caja": cada `barridoMs` cancela los pedidos que no se pagaron a tiempo, para que su stock
 * reservado vuelva al menú (la compensación la hace catálogo al ver `pedido.cancelado.v1`).
 */
@Injectable()
export class BarridoVencimientos implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(BarridoVencimientos.name);
  private timer?: NodeJS.Timeout;
  private enCurso?: Promise<unknown>;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly pedidos: PedidosService,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => {
      if (this.enCurso) return;
      this.enCurso = this.pedidos
        .cancelarVencidos()
        .catch((err: Error) => this.logger.warn(`No se pudieron cancelar los pedidos vencidos: ${err.message}`))
        .finally(() => (this.enCurso = undefined));
    }, this.config.barridoMs);
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.enCurso;
  }
}
