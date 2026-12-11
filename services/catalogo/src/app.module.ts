import { DynamicModule, Module } from '@nestjs/common';
import { chequeoPostgres, chequeoRabbit, chequeoRedis, proveedoresSalud, SaludController } from '@delivery/shared';
import {
  ConsumidorEventos,
  contratoEventos,
  JwtAuthGuard,
  PublicadorEventos,
  TrabajadorOutbox,
  VERIFICADOR_JWT,
  VerificadorJwt,
} from '@delivery/shared';
import { MenuCache } from './cache/menu-cache';
import { CalificacionesController } from './calificaciones/calificaciones.controller';
import { CalificacionesService } from './calificaciones/calificaciones.service';
import { BusquedaController } from './busqueda/busqueda.controller';
import { BusquedaService } from './busqueda/busqueda.service';
import { APP_CONFIG, AppConfig } from './config';
import { FotosController } from './fotos/fotos.controller';
import { FotosService } from './fotos/fotos.service';
import { HorarioController } from './horario/horario.controller';
import { HorarioService } from './horario/horario.service';
import { PrismaService } from './prisma/prisma.service';
import { ProductosController } from './productos/productos.controller';
import { ProductosService } from './productos/productos.service';
import { StockService } from './stock/stock.service';

const pedidos = contratoEventos('pedidos.asyncapi.yaml');

@Module({})
export class AppModule {
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      controllers: [SaludController, ProductosController, BusquedaController, HorarioController, FotosController, CalificacionesController],
      providers: [
        { provide: APP_CONFIG, useValue: config },
        // Chequeos de salud para Docker (contracts/api/salud.openapi.yaml).
        ...proveedoresSalud({ servicio: 'catalogo', inject: [PrismaService], chequeos: (prisma: PrismaService) => [chequeoPostgres(prisma), chequeoRedis(config.redisUrl), chequeoRabbit(config.rabbitmqUrl)] }),
        PrismaService,
        MenuCache,
        ProductosService,
        BusquedaService,
        FotosService,
        HorarioService,
        StockService,
        CalificacionesService,
        JwtAuthGuard,
        // Solo la clave pública: catálogo puede verificar pulseras, nunca fabricarlas.
        { provide: VERIFICADOR_JWT, useFactory: () => new VerificadorJwt(config.jwtPublicKeyPem) },
        // Saga del pedido: outbox para responder y consumidor de la cola catalogo.pedidos (antes catalogo.stock).
        { provide: PublicadorEventos, useFactory: () => new PublicadorEventos(config.rabbitmqUrl, 'catalogo') },
        {
          provide: TrabajadorOutbox,
          inject: [PrismaService, PublicadorEventos, StockService],
          useFactory: (prisma: PrismaService, publicador: PublicadorEventos, stock: StockService) => {
            const trabajador = new TrabajadorOutbox(prisma, publicador, config.outboxPollMs);
            stock.usarTrabajador(trabajador);
            return trabajador;
          },
        },
        {
          provide: ConsumidorEventos,
          inject: [StockService, CalificacionesService],
          useFactory: (stock: StockService, calificaciones: CalificacionesService) =>
            new ConsumidorEventos({
              nombre: 'catalogo',
              rabbitmqUrl: config.rabbitmqUrl,
              cola: 'catalogo.pedidos',
              // v0.5.0: la cola se llamaba catalogo.stock; ahora también recibe las calificaciones.
              colasViejas: ['catalogo.stock', 'catalogo.stock.reintento', 'catalogo.stock.dlq'],
              eventos: {
                'pedido.calificado.v1': { validar: (e) => pedidos.validar('PedidoCalificadoEvento', e), manejar: (e) => calificaciones.sumar(e) },
                'pedido.creado.v1': { validar: (e) => pedidos.validar('PedidoCreadoEvento', e), manejar: (e) => stock.reservar(e) },
                'pedido.cancelado.v1': { validar: (e) => pedidos.validar('PedidoCanceladoEvento', e), manejar: (e) => stock.liberar(e) },
              },
            }),
        },
      ],
    };
  }
}
