import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { NestFactory } from '@nestjs/core';
import { iniciarTelemetria, LoggerJson, middlewareTraza, ProblemDetailsFilter } from '@delivery/shared';
import { AppModule } from './app.module';
import { AppConfig } from './config';

/** Construye la app sin escuchar en un puerto: la usan main.ts y los tests. */
export async function buildApp(config: AppConfig): Promise<INestApplication> {
  // Observabilidad (docs/adr/005-observabilidad.md): logs JSON con trace_id y un span por solicitud.
  iniciarTelemetria('gateway');
  const logger = new LoggerJson('gateway');
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(config), { logger });
  // Detrás de nginx: req.ip sale de X-Forwarded-For, pero SOLO si quien lo manda es un proxy de confianza.
  if (config.confiarEnProxy) app.set('trust proxy', config.confiarEnProxy);
  app.use(middlewareTraza(logger)); // antes que todo: hasta un 401 o un 404 tiene su X-Trace-Id
  app.useGlobalFilters(new ProblemDetailsFilter());
  // Lista explícita, nunca "*": un sitio cualquiera no puede usar la API desde el navegador de alguien.
  app.enableCors({
    origin: config.corsOrigenes,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['authorization', 'content-type', 'traceparent', 'idempotency-key'],
    exposedHeaders: ['location', 'retry-after', 'x-cache', 'idempotent-replayed', 'x-trace-id'],
    maxAge: 600,
  });
  app.enableShutdownHooks();
  return app;
}
