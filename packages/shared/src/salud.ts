// Chequeos de salud comunes a los 8 servicios (contracts/api/salud.openapi.yaml, docs/adr/019-despliegue.md).
//   GET /salud/vivo  → el proceso responde (nunca toca dependencias)
//   GET /salud/listo → sus dependencias responden (200) o alguna no (503)
import { Controller, Get, Inject, Logger, Provider, Res } from '@nestjs/common';
import type { Response } from 'express';
import { connect } from 'amqplib';
import Redis from 'ioredis';

/** Una dependencia que el servicio necesita para atender: se considera sana si `probar` termina sin error. */
export interface Chequeo {
  nombre: string;
  probar(): Promise<unknown>;
}

export type EstadoSalud = 'OK' | 'FALLA';

export interface EstadoListo {
  estado: EstadoSalud;
  servicio: string;
  dependencias: Record<string, { estado: EstadoSalud; ms: number }>;
}

export interface OpcionesSalud {
  /** Cuánto se espera a cada dependencia antes de darla por caída. */
  plazoMs?: number;
  /** Dónde va el detalle del error (al log). La respuesta HTTP nunca lo incluye. */
  alFallar?: (nombre: string, error: unknown) => void;
}

const PLAZO_POR_DEFECTO_MS = 2000;

function conPlazo<T>(promesa: Promise<T>, ms: number): Promise<T> {
  let temporizador: NodeJS.Timeout | undefined;
  const limite = new Promise<never>((_, rechazar) => {
    temporizador = setTimeout(() => rechazar(new Error(`sin respuesta en ${ms} ms`)), ms);
  });
  return Promise.race([promesa, limite]).finally(() => clearTimeout(temporizador));
}

/** Prueba todas las dependencias en paralelo, cada una con su plazo. */
export async function revisarSalud(servicio: string, chequeos: Chequeo[], opciones: OpcionesSalud = {}): Promise<EstadoListo> {
  const plazoMs = opciones.plazoMs ?? PLAZO_POR_DEFECTO_MS;
  const resultados = await Promise.all(
    chequeos.map(async (c) => {
      const inicio = Date.now();
      try {
        await conPlazo(Promise.resolve().then(() => c.probar()), plazoMs);
        return [c.nombre, { estado: 'OK' as const, ms: Date.now() - inicio }] as const;
      } catch (e) {
        opciones.alFallar?.(c.nombre, e);
        return [c.nombre, { estado: 'FALLA' as const, ms: Date.now() - inicio }] as const;
      }
    }),
  );
  const dependencias = Object.fromEntries(resultados);
  const estado: EstadoSalud = resultados.every(([, r]) => r.estado === 'OK') ? 'OK' : 'FALLA';
  return { estado, servicio, dependencias };
}

// ---------------------------------------------------------------------------------------------
// Chequeos listos para usar
// ---------------------------------------------------------------------------------------------

/** Postgres a través del cliente Prisma del servicio (reutiliza su pool de conexiones). */
export function chequeoPostgres(prisma: { $queryRawUnsafe(sql: string): Promise<unknown> }): Chequeo {
  return { nombre: 'postgres', probar: () => prisma.$queryRawUnsafe('SELECT 1') };
}

/** RabbitMQ: abre una conexión corta y la cierra. */
export function chequeoRabbit(url: string): Chequeo {
  return {
    nombre: 'rabbitmq',
    probar: async () => {
      const conexion = await connect(url, { timeout: PLAZO_POR_DEFECTO_MS });
      await conexion.close();
    },
  };
}

/** Redis: conexión corta que responde PING. */
export function chequeoRedis(url: string): Chequeo {
  return {
    nombre: 'redis',
    probar: async () => {
      const cliente = new Redis(url, {
        lazyConnect: true,
        maxRetriesPerRequest: 0,
        enableOfflineQueue: false,
        connectTimeout: PLAZO_POR_DEFECTO_MS,
        retryStrategy: () => null,
      });
      cliente.on('error', () => undefined); // el error ya llega por la promesa de connect/ping
      try {
        await cliente.connect();
        await cliente.ping();
      } finally {
        cliente.disconnect();
      }
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Controlador de Nest
// ---------------------------------------------------------------------------------------------

export const CHEQUEOS_SALUD = Symbol('CHEQUEOS_SALUD');
export const NOMBRE_SERVICIO_SALUD = Symbol('NOMBRE_SERVICIO_SALUD');

@Controller('salud')
export class SaludController {
  private readonly logger = new Logger('Salud');

  constructor(
    @Inject(NOMBRE_SERVICIO_SALUD) private readonly servicio: string,
    @Inject(CHEQUEOS_SALUD) private readonly chequeos: Chequeo[],
  ) {}

  @Get('vivo')
  vivo() {
    return { estado: 'OK', servicio: this.servicio };
  }

  @Get('listo')
  async listo(@Res({ passthrough: true }) res: Response): Promise<EstadoListo> {
    const resultado = await revisarSalud(this.servicio, this.chequeos, {
      alFallar: (nombre, e) => this.logger.warn(`${nombre} no responde: ${e instanceof Error ? e.message : String(e)}`),
    });
    res.status(resultado.estado === 'OK' ? 200 : 503);
    return resultado;
  }
}

export interface OpcionesModuloSalud {
  servicio: string;
  /** Proveedores que se inyectan en `chequeos` (p. ej. el PrismaService del servicio). */
  inject?: unknown[];
  chequeos: (...dependencias: any[]) => Chequeo[];
}

/**
 * Proveedores para registrar junto a `SaludController` en el AppModule del servicio:
 *   controllers: [SaludController, ...], providers: [...proveedoresSalud({ servicio, inject, chequeos })]
 * Van en el mismo módulo para poder inyectar sus propios proveedores (PrismaService, config...).
 */
export function proveedoresSalud(opciones: OpcionesModuloSalud): Provider[] {
  return [
    { provide: NOMBRE_SERVICIO_SALUD, useValue: opciones.servicio },
    { provide: CHEQUEOS_SALUD, inject: (opciones.inject ?? []) as never[], useFactory: opciones.chequeos },
  ];
}
