import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { iniciarTelemetria, LoggerJson, middlewareTraza, ProblemDetailsFilter } from '@delivery/shared';
import { AppModule } from './app.module';
import { AppConfig } from './config';

/**
 * Construye el servicio sin escuchar en un puerto: lo usan main.ts y los tests.
 * Tiene dos entradas: el recolector de las DLQ y la API HTTP de la torre de control (solo ADMIN).
 */
export async function buildApp(config: AppConfig): Promise<INestApplication> {
  // Observabilidad (docs/adr/005-observabilidad.md): logs JSON con trace_id y un span por solicitud.
  iniciarTelemetria('operaciones');
  const logger = new LoggerJson('operaciones');
  const app = await NestFactory.create(AppModule.register(config), { logger });
  app.use(middlewareTraza(logger)); // antes que todo: hasta un 401 o un 404 tiene su X-Trace-Id
  app.useGlobalFilters(new ProblemDetailsFilter());
  app.enableShutdownHooks();
  return app;
}
