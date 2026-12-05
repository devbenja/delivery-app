#!/usr/bin/env node
// Servidor local mínimo (sin dependencias) para el Dashboard Pixel Art.
// Funciona igual en Windows, macOS y Linux: `pnpm dashboard` (o `node scripts/dashboard.mjs`).
//
// Solo expone dos rutas, a propósito, para no servir el resto del repositorio:
//   /                   -> apps/pixel-dashboard/index.html
//   /team-status.json   -> team-status.json (raíz del proyecto)
//
// Opciones: --no-open (no abrir el navegador) · variable DASHBOARD_PORT (por defecto 4321).

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.DASHBOARD_PORT ?? 4321);
const HOST = '127.0.0.1';

const ROUTES = {
  '/': { file: path.join(ROOT, 'apps', 'pixel-dashboard', 'index.html'), type: 'text/html; charset=utf-8' },
  '/index.html': { file: path.join(ROOT, 'apps', 'pixel-dashboard', 'index.html'), type: 'text/html; charset=utf-8' },
  '/team-status.json': { file: path.join(ROOT, 'team-status.json'), type: 'application/json; charset=utf-8' },
};

const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url ?? '/', `http://${HOST}`);
  const route = ROUTES[pathname];
  if (req.method !== 'GET' || !route) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('No encontrado');
    return;
  }
  try {
    const body = await readFile(route.file);
    res.writeHead(200, { 'Content-Type': route.type, 'Cache-Control': 'no-store' }).end(body);
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }).end(`Error leyendo ${pathname}: ${err.message}`);
  }
});

function openBrowser(url) {
  const [cmd, args] =
    process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] :
    process.platform === 'darwin' ? ['open', [url]] :
    ['xdg-open', [url]];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`El puerto ${PORT} está ocupado. Define otro con la variable DASHBOARD_PORT (PowerShell: $env:DASHBOARD_PORT=4322; pnpm dashboard).`);
  } else {
    console.error(err);
  }
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const url = `http://localhost:${PORT}/`;
  console.log(`🕹️  Pixel Dev Office en ${url}  (Ctrl+C para detener)`);
  if (!process.argv.includes('--no-open')) openBrowser(url);
});
