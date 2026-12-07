#!/usr/bin/env node
// Levanta TODO el sistema en local para probarlo en el navegador: `pnpm dev`
//
// 1. Infraestructura en Docker (Postgres, RabbitMQ, Redis) y espera a que esté sana.
// 2. Prepara lo que falte: .env de cada servicio (copiado del .env.example), claves JWT, migraciones.
// 3. Compila y arranca los 8 microservicios.
// 4. Arranca las 4 interfaces web: panel del comercio, panel de administración, app del repartidor y app del cliente.
//
// Los registros de cada proceso van a .logs/<nombre>.log (ignorado por git). Ctrl+C apaga todo.
// Opciones: --sin-build (no recompilar los servicios) · --solo-servicios (sin las interfaces).

import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, createWriteStream, existsSync, mkdirSync } from 'node:fs';
import { connect } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOGS = path.join(ROOT, '.logs');
const args = new Set(process.argv.slice(2));
const esWindows = process.platform === 'win32';

const SERVICIOS = [
  { nombre: 'usuarios', puerto: 3002, prisma: true },
  { nombre: 'pedidos', puerto: 3001, prisma: true },
  { nombre: 'catalogo', puerto: 3003, prisma: true },
  { nombre: 'notificaciones', puerto: 3004, prisma: true },
  { nombre: 'despacho', puerto: 3005, prisma: false },
  { nombre: 'pagos', puerto: 3006, prisma: true },
  { nombre: 'operaciones', puerto: 3007, prisma: true },
  // El gateway al final: es la puerta de entrada a todos los demás.
  { nombre: 'gateway', puerto: 3000, prisma: false },
];

const INTERFACES = [
  { nombre: 'comercio-web', puerto: 5173, cwd: 'apps/comercio-web', comando: 'pnpm exec vite --port 5173 --strictPort', url: 'http://localhost:5173', que: 'Panel del comercio' },
  { nombre: 'admin-web', puerto: 5174, cwd: 'apps/admin-web', comando: 'pnpm exec vite --port 5174 --strictPort', url: 'http://localhost:5174', que: 'Panel de administración' },
  { nombre: 'repartidor-mobile', puerto: 8081, cwd: 'apps/repartidor-mobile', comando: 'pnpm exec expo start --web --port 8081', url: 'http://localhost:8081', que: 'App del repartidor' },
  { nombre: 'cliente-mobile', puerto: 8082, cwd: 'apps/cliente-mobile', comando: 'pnpm exec expo start --web --port 8082', url: 'http://localhost:8082', que: 'App del cliente' },
];

const procesos = [];
const verde = (t) => `\x1b[32m${t}\x1b[0m`;
const rojo = (t) => `\x1b[31m${t}\x1b[0m`;
const gris = (t) => `\x1b[90m${t}\x1b[0m`;
const paso = (t) => console.log(`\n▶ ${t}`);

function fallar(mensaje) {
  console.error(rojo(`\n✖ ${mensaje}`));
  apagar(1);
}

/** Corre un comando y espera a que termine; si falla, muestra su salida y corta. */
function correr(comando, cwd = ROOT, { silencioso = true } = {}) {
  const r = spawnSync(comando, { cwd, shell: true, encoding: 'utf8', stdio: silencioso ? 'pipe' : 'inherit' });
  if (r.status !== 0) {
    if (silencioso) console.error(gris((r.stdout ?? '') + (r.stderr ?? '')));
    fallar(`Falló: ${comando} (en ${path.relative(ROOT, cwd) || '.'})`);
  }
  return r.stdout ?? '';
}

function puertoAbiertoEn(puerto, host) {
  return new Promise((resolve) => {
    const s = connect({ port: puerto, host });
    s.once('connect', () => (s.destroy(), resolve(true)));
    s.once('error', () => resolve(false));
  });
}

/** Mira IPv4 e IPv6: Vite y Expo pueden escuchar solo en "localhost" = ::1. */
async function puertoAbierto(puerto) {
  return (await puertoAbiertoEn(puerto, '127.0.0.1')) || (await puertoAbiertoEn(puerto, '::1'));
}

async function esperarPuerto(puerto, nombre, segundos) {
  const limite = Date.now() + segundos * 1000;
  while (Date.now() < limite) {
    if (await puertoAbierto(puerto)) return;
    const p = procesos.find((x) => x.nombre === nombre);
    if (p?.terminado) fallar(`${nombre} se cerró al arrancar. Mira .logs/${nombre}.log`);
    await new Promise((r) => setTimeout(r, 500));
  }
  fallar(`${nombre} no abrió el puerto ${puerto} en ${segundos} s. Mira .logs/${nombre}.log`);
}

function arrancar(nombre, comando, cwd) {
  const log = createWriteStream(path.join(LOGS, `${nombre}.log`));
  // CI=1 evita preguntas interactivas, pero en Expo además apaga la recarga al guardar: ahí no se pone.
  // (Expo corre sin terminal, así que igual no pregunta nada.)
  const ci = comando.includes('expo') ? {} : { CI: '1' };
  const hijo = spawn(comando, { cwd, shell: true, env: { ...process.env, FORCE_COLOR: '0', ...ci } });
  const p = { nombre, hijo, terminado: false };
  hijo.stdout.pipe(log);
  hijo.stderr.pipe(log);
  hijo.on('exit', () => (p.terminado = true));
  procesos.push(p);
}

function apagar(codigo = 0) {
  for (const { hijo, terminado } of procesos) {
    if (terminado || !hijo.pid) continue;
    // En Windows hay que matar el árbol entero (shell → pnpm → node); si no, quedan procesos huérfanos.
    if (esWindows) spawnSync('taskkill', ['/PID', String(hijo.pid), '/T', '/F'], { stdio: 'ignore' });
    else hijo.kill('SIGTERM');
  }
  process.exit(codigo);
}
process.on('SIGINT', () => {
  console.log('\nApagando todo...');
  apagar(0);
});

// ── 0. Nada ocupando los puertos ─────────────────────────────────────────────
const ocupados = [];
const aUsar = args.has('--solo-servicios') ? SERVICIOS : [...SERVICIOS, ...INTERFACES];
for (const { nombre, puerto } of aUsar) if (await puertoAbierto(puerto)) ocupados.push(`${nombre} (:${puerto})`);
if (ocupados.length) fallar(`Estos puertos ya están en uso: ${ocupados.join(', ')}. ¿Quedó otro "pnpm dev" abierto?`);

// ── 1. Infraestructura ───────────────────────────────────────────────────────
paso('Infraestructura en Docker (Postgres, RabbitMQ, Redis)');
if (spawnSync('docker info', { shell: true, stdio: 'ignore' }).status !== 0) fallar('Docker no está corriendo. Abre Docker Desktop y vuelve a intentar.');
correr('docker compose -f infra/docker-compose.yml up -d --wait');
console.log(verde('  ✓ Postgres, RabbitMQ y Redis listos'));

// ── 2. Preparación ───────────────────────────────────────────────────────────
paso('Preparando servicios (.env, claves, migraciones)');
mkdirSync(LOGS, { recursive: true });
for (const { nombre } of SERVICIOS) {
  const dir = path.join(ROOT, 'services', nombre);
  if (!existsSync(path.join(dir, '.env'))) {
    copyFileSync(path.join(dir, '.env.example'), path.join(dir, '.env'));
    console.log(`  + services/${nombre}/.env creado desde .env.example`);
  }
}
if (!existsSync(path.join(ROOT, 'services/usuarios/keys/jwt-public.pem'))) {
  correr('pnpm keys:generate', path.join(ROOT, 'services/usuarios'));
  console.log('  + claves JWT generadas en services/usuarios/keys');
}
if (!existsSync(path.join(ROOT, 'services/despacho/keys/cotizacion-public.pem'))) {
  correr('pnpm keys:generate', path.join(ROOT, 'services/despacho'));
  console.log('  + claves de las cotizaciones de envío generadas en services/despacho/keys');
}
for (const { nombre, prisma } of SERVICIOS) {
  if (prisma) correr('pnpm exec prisma migrate deploy', path.join(ROOT, 'services', nombre));
}
console.log(verde('  ✓ Base de datos al día'));

if (!args.has('--sin-build')) {
  paso('Compilando los microservicios');
  for (const { nombre } of SERVICIOS) {
    correr('pnpm exec nest build', path.join(ROOT, 'services', nombre));
    console.log(gris(`  ✓ ${nombre}`));
  }
}

// ── 3. Microservicios ────────────────────────────────────────────────────────
paso('Arrancando los microservicios');
for (const { nombre } of SERVICIOS) {
  arrancar(nombre, 'node --env-file=.env dist/src/main.js', path.join(ROOT, 'services', nombre));
}
for (const { nombre, puerto } of SERVICIOS) {
  await esperarPuerto(puerto, nombre, 60);
  console.log(verde(`  ✓ ${nombre.padEnd(15)} :${puerto}`));
}

// ── 4. Interfaces web ────────────────────────────────────────────────────────
if (!args.has('--solo-servicios')) {
  paso('Arrancando las interfaces web (Expo tarda un poco la primera vez)');
  for (const { nombre, cwd, comando } of INTERFACES) arrancar(nombre, comando, path.join(ROOT, cwd));
  for (const { nombre, puerto } of INTERFACES) {
    await esperarPuerto(puerto, nombre, 180);
    console.log(verde(`  ✓ ${nombre.padEnd(18)} :${puerto}`));
  }
}

const soloServicios = args.has('--solo-servicios');
console.log(soloServicios ? `
${verde('Microservicios listos.')} Gateway en http://localhost:3000/api · Registros en .logs/ (pnpm traza para seguir un pedido). Ctrl+C apaga todo.` : `
${verde('Todo listo.')} Abre en el navegador:

  ${INTERFACES.map((i) => `${i.que.padEnd(20)} ${i.url}`).join('\n  ')}
  ${'Tablero del equipo'.padEnd(20)} pnpm dashboard (en otra terminal)

¿Primera vez? En otra terminal:  pnpm demo:preparar   (cuentas y menú de prueba en Managua)
Para pedir: desde la app del cliente, o  pnpm demo:pedido  y después  pnpm demo:pagar

Registros de cada proceso en .logs/. Para ver el recorrido de un pedido por todos los servicios: pnpm traza <número de pedido>
Ctrl+C apaga todo.`);

// Si un proceso se cae mientras se usa el sistema, se avisa.
setInterval(() => {
  for (const p of procesos) {
    if (p.terminado && !p.avisado) {
      p.avisado = true;
      console.error(rojo(`\n✖ ${p.nombre} se detuvo. Mira .logs/${p.nombre}.log`));
    }
  }
}, 1000);
