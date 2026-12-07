// Genera el par de claves RS256 con que despacho firma (privada) las cotizaciones de envío y pedidos las verifica (pública).
// Uso: pnpm keys:generate   ·   Los .pem están en .gitignore: nunca se suben al repositorio.
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'keys');
const privada = path.join(dir, 'cotizacion-private.pem');

if (existsSync(privada) && !process.argv.includes('--force')) {
  console.log(`Ya existe ${privada}. Usa --force para reemplazarla (invalida las cotizaciones vigentes).`);
  process.exit(0);
}

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

mkdirSync(dir, { recursive: true });
writeFileSync(privada, privateKey, { mode: 0o600 });
writeFileSync(path.join(dir, 'cotizacion-public.pem'), publicKey);
console.log(`🔑 Claves generadas en ${dir}`);
