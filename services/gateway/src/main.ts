import { buildApp } from './app.factory';
import { loadConfig } from './config';

async function main() {
  const config = loadConfig();
  const app = await buildApp(config);
  await app.listen(config.port);
  console.log(`🚪 API Gateway escuchando en http://localhost:${config.port}/api`);
}

void main();
