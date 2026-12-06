import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { iniciarTelemetria, LoggerJson, middlewareTraza, ProblemDetailsFilter } from '@delivery/shared';
import { AppModule } from './app.module';
import { AppConfig } from './config';

/**
 * Construye el servicio sin escuchar en un puerto: lo usan main.ts y los tests.
 * Tiene dos entradas: el consumidor de RabbitMQ (genera los avisos) y la API HTTP (los lee).
 */
export async function buildApp(config: AppConfig): Promise<INestApplication> {
  // Observabilidad (docs/adr/005-observabilidad.md): logs JSON con trace_id y un span por solicitud.
  iniciarTelemetria('notificaciones');
  const logger = new LoggerJson('notificaciones');
  const app = await NestFactory.create(AppModule.register(config), { logger });
  app.use(middlewareTraza(logger)); // antes que todo: hasta un 401 o un 404 tiene su X-Trace-Id
  app.useGlobalFilters(new ProblemDetailsFilter());
  app.enableShutdownHooks();
  return app;
}
