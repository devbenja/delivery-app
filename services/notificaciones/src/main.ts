import { buildApp } from './app.factory';
import { loadConfig } from './config';

async function main() {
  const config = loadConfig();
  const app = await buildApp(config);
  await app.listen(config.port, config.host);
  console.log(`📨 Servicio de notificaciones: escucha RabbitMQ y su API en http://${config.host}:${config.port}`);
}

void main();
