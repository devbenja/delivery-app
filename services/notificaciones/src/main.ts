import { buildApp } from './app.factory';
import { loadConfig } from './config';

async function main() {
  await buildApp(loadConfig());
  console.log('📨 Servicio de notificaciones iniciado (escucha RabbitMQ; no abre puertos HTTP)');
}

void main();
