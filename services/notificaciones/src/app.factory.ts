import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ProblemDetailsFilter } from '@delivery/shared';
import { AppModule } from './app.module';
import { AppConfig } from './config';

/**
 * Construye el servicio sin escuchar en un puerto: lo usan main.ts y los tests.
 * Tiene dos entradas: el consumidor de RabbitMQ (genera los avisos) y la API HTTP (los lee).
 */
export async function buildApp(config: AppConfig): Promise<INestApplication> {
  const app = await NestFactory.create(AppModule.register(config), { logger: ['log', 'error', 'warn'] });
  app.useGlobalFilters(new ProblemDetailsFilter());
  app.enableShutdownHooks();
  return app;
}
