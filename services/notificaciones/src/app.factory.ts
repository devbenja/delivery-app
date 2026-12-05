import 'reflect-metadata';
import { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { AppConfig } from './config';

/**
 * Arranca el servicio. No tiene API HTTP ni abre puertos: solo escucha RabbitMQ.
 * Por eso es un "application context" de Nest y no una app web.
 */
export async function buildApp(config: AppConfig): Promise<INestApplicationContext> {
  const app = await NestFactory.createApplicationContext(AppModule.register(config), { logger: ['log', 'error', 'warn'] });
  app.enableShutdownHooks();
  return app;
}
