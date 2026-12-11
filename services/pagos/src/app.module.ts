import { DynamicModule, Module } from '@nestjs/common';
import { chequeoPostgres, chequeoRabbit, proveedoresSalud, SaludController } from '@delivery/shared';
import {
  ConsumidorEventos,
  contratoEventos,
  JwtAuthGuard,
  PublicadorEventos,
  TrabajadorOutbox,
  VERIFICADOR_JWT,
  VerificadorJwt,
} from '@delivery/shared';
import { APP_CONFIG, AppConfig } from './config';
import { IdempotenciaService } from './pagos/idempotencia.service';
import { PagosController } from './pagos/pagos.controller';
import { PagosService } from './pagos/pagos.service';
import { ReembolsosService } from './pagos/reembolsos.service';
import { PASARELA, PasarelaSimulada } from './pasarela/pasarela';
import { PedidosClient } from './pedidos/pedidos.client';
import { PrismaService } from './prisma/prisma.service';
import { GananciasController } from './ganancias/ganancias.controller';
import { GananciasService } from './ganancias/ganancias.service';

const pedidos = contratoEventos('pedidos.asyncapi.yaml');
const despacho = contratoEventos('despacho.asyncapi.yaml');

@Module({})
export class AppModule {
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      controllers: [SaludController, PagosController, GananciasController],
      providers: [
        { provide: APP_CONFIG, useValue: config },
        // Chequeos de salud para Docker (contracts/api/salud.openapi.yaml).
        ...proveedoresSalud({ servicio: 'pagos', inject: [PrismaService], chequeos: (prisma: PrismaService) => [chequeoPostgres(prisma), chequeoRabbit(config.rabbitmqUrl)] }),
        PrismaService,
        IdempotenciaService,
        PedidosClient,
        PagosService,
        ReembolsosService,
        GananciasService,
        // Para cambiar a una pasarela real alcanza con otra clase que cumpla la interfaz `Pasarela`.
        { provide: PASARELA, useFactory: () => new PasarelaSimulada(config.pasarelaLatenciaMs) },
        JwtAuthGuard,
        // Solo la clave pública: pagos puede verificar pulseras, nunca fabricarlas.
        { provide: VERIFICADOR_JWT, useFactory: () => new VerificadorJwt(config.jwtPublicKeyPem) },
        // Saga del pedido: outbox para `pago.aprobado.v1` y consumidor de `pedido.cancelado.v1` (reembolsos).
        { provide: PublicadorEventos, useFactory: () => new PublicadorEventos(config.rabbitmqUrl, 'pagos') },
        {
          provide: TrabajadorOutbox,
          inject: [PrismaService, PublicadorEventos, PagosService],
          useFactory: (prisma: PrismaService, publicador: PublicadorEventos, pagos: PagosService) => {
            const trabajador = new TrabajadorOutbox(prisma, publicador, config.outboxPollMs);
            pagos.usarTrabajador(trabajador);
            return trabajador;
          },
        },
        {
          provide: ConsumidorEventos,
          inject: [ReembolsosService, GananciasService],
          useFactory: (reembolsos: ReembolsosService, ganancias: GananciasService) =>
            new ConsumidorEventos({
              nombre: 'pagos',
              rabbitmqUrl: config.rabbitmqUrl,
              // v0.4.0: antes "pagos.pedido-cancelado"; ahora también recibe las entregas (libro contable).
              cola: 'pagos.pedidos',
              colasViejas: ['pagos.pedido-cancelado', 'pagos.pedido-cancelado.reintento', 'pagos.pedido-cancelado.dlq'],
              eventos: {
                'pedido.cancelado.v1': { validar: (e) => pedidos.validar('PedidoCanceladoEvento', e), manejar: (e) => reembolsos.registrarCancelacion(e) },
                'pedido.entregado.v1': { validar: (e) => despacho.validar('PedidoEntregadoEvento', e), manejar: (e) => ganancias.anotarEntrega(e) },
              },
            }),
        },
      ],
    };
  }
}
