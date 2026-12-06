import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ProblemDetailsFilter } from '@delivery/shared';
import { AppModule } from './app.module';
import { AppConfig } from './config';

/** Construye la app sin escuchar en un puerto: la usan main.ts y los tests. */
export async function buildApp(config: AppConfig): Promise<INestApplication> {
  const app = await NestFactory.create(AppModule.register(config), { logger: ['error', 'warn'] });
  app.useGlobalFilters(new ProblemDetailsFilter());
  // Lista explícita, nunca "*": un sitio cualquiera no puede usar la API desde el navegador de alguien.
  app.enableCors({
    origin: config.corsOrigenes,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['authorization', 'content-type', 'traceparent', 'idempotency-key'],
    exposedHeaders: ['location', 'retry-after', 'x-cache', 'idempotent-replayed'],
    maxAge: 600,
  });
  app.enableShutdownHooks();
  return app;
}
