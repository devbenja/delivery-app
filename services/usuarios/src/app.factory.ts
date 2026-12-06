import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { iniciarTelemetria, LoggerJson, middlewareTraza, ProblemDetailsFilter } from '@delivery/shared';
import { AppConfig } from './config';

/** Construye la app sin escuchar en un puerto: la usan main.ts y los tests. */
export async function buildApp(config: AppConfig): Promise<INestApplication> {
  // Observabilidad (docs/adr/005-observabilidad.md): logs JSON con trace_id y un span por solicitud.
  iniciarTelemetria('usuarios');
  const logger = new LoggerJson('usuarios');
  const app = await NestFactory.create(AppModule.register(config), { logger });
  app.use(middlewareTraza(logger)); // antes que todo: hasta un 401 o un 404 tiene su X-Trace-Id
  app.useGlobalFilters(new ProblemDetailsFilter());
  app.enableShutdownHooks();
  return app;
}
