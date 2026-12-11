#!/usr/bin/env node
// Prepara y maneja la composición de producción (docs/guia-despliegue.md, docs/adr/019-despliegue.md).
//
//   node scripts/produccion.mjs preparar   → crea lo que falte en infra/produccion/ (claves y contraseñas)
//   node scripts/produccion.mjs subir      → construye las imágenes y levanta todo
//   node scripts/produccion.mjs estado     → muestra cada contenedor y su salud
//   node scripts/produccion.mjs bajar      → apaga todo (los datos quedan en los volúmenes)
//
// `preparar` NUNCA muestra una contraseña ni una clave: las escribe en archivos que git ignora
// (infra/produccion/.env.produccion y infra/produccion/secretos/). Si ya existen, no los toca:
// regenerar las claves JWT cerraría la sesión de todos los usuarios.

import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'infra', 'produccion');
const SECRETOS = path.join(DIR, 'secretos');
const ENV = path.join(DIR, '.env.produccion');
const EJEMPLO = path.join(DIR, '.env.produccion.example');
const COMPOSE = ['compose', '-f', path.join(DIR, 'docker-compose.prod.yml'), '--env-file', ENV];

/** 32 bytes aleatorios en hex: sin caracteres que haya que escapar dentro de una URL. */
const contrasena = () => randomBytes(32).toString('hex');

function parDeClaves(nombre) {
  const privada = path.join(SECRETOS, `${nombre}-private.pem`);
  const publica = path.join(SECRETOS, `${nombre}-public.pem`);
  if (existsSync(privada) && existsSync(publica)) {
    console.log(`  · ${nombre}: ya existe, no se toca`);
    return;
  }
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  writeFileSync(privada, privateKey, { mode: 0o600 });
  writeFileSync(publica, publicKey, { mode: 0o644 });
  console.log(`  ✓ ${nombre}: par de claves RS256 creado`);
}

function preparar() {
  mkdirSync(SECRETOS, { recursive: true });
  console.log('Claves (infra/produccion/secretos/):');
  parDeClaves('jwt');
  parDeClaves('cotizacion');

  console.log('Configuración (infra/produccion/.env.produccion):');
  if (existsSync(ENV)) {
    console.log('  · ya existe, no se toca');
  } else {
    // Parte del ejemplo (documentado) y reemplaza cada "__GENERAR__" por una contraseña nueva.
    const texto = readFileSync(EJEMPLO, 'utf8').replace(/__GENERAR__/g, () => contrasena());
    writeFileSync(ENV, texto, { mode: 0o600 });
    console.log('  ✓ creada con contraseñas aleatorias (no se muestran)');
  }
  try {
    chmodSync(ENV, 0o600);
  } catch {
    // En Windows los permisos POSIX no aplican: el archivo igual queda fuera de git.
  }
  console.log('\nRevisa URL_PUBLICA y los puertos en .env.produccion, y después:');
  console.log('  node scripts/produccion.mjs subir');
}

function docker(args) {
  if (!existsSync(ENV)) {
    console.error('Falta infra/produccion/.env.produccion. Corre primero: node scripts/produccion.mjs preparar');
    process.exit(1);
  }
  const r = spawnSync('docker', [...COMPOSE, ...args], { stdio: 'inherit', cwd: ROOT });
  process.exit(r.status ?? 1);
}

const comando = process.argv[2];
switch (comando) {
  case 'preparar':
    preparar();
    break;
  case 'subir':
    // --wait: no vuelve hasta que todo esté sano (o falle algo).
    docker(['up', '-d', '--build', '--wait', '--wait-timeout', '600']);
    break;
  case 'estado':
    docker(['ps', '--all', '--format', 'table {{.Service}}\t{{.Status}}\t{{.Ports}}']);
    break;
  case 'bajar':
    docker(['down']);
    break;
  default:
    console.log('Uso: node scripts/produccion.mjs preparar | subir | estado | bajar');
    process.exit(comando ? 1 : 0);
}
