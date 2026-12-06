#!/usr/bin/env node
// La "pantalla de rastreo" sin instalar nada (docs/adr/005-observabilidad.md): junta los logs JSON
// de todos los servicios (.logs/, los escribe `pnpm dev`) y muestra el recorrido en orden.
//
//   pnpm traza <trace_id>     El recorrido de ese número de guía (el X-Trace-Id de una respuesta).
//   pnpm traza <pedido_id>    Los recorridos que cambiaron ese pedido (crear, pagar, cancelar…); las consultas, contadas.
//   pnpm traza                Los últimos 10 recorridos, para elegir uno.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOGS = path.join(ROOT, '.logs');
const TRACE_ID = /^[0-9a-f]{32}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function salir(mensaje) {
  console.error(`✖ ${mensaje}`);
  process.exit(1);
}

/** Todas las líneas JSON de todos los logs (las que no son JSON, como la salida de Expo, se ignoran). */
function leerLineas() {
  if (!existsSync(LOGS)) salir('No hay carpeta .logs: arranca todo con "pnpm dev" y haz algún pedido.');
  const lineas = [];
  for (const archivo of readdirSync(LOGS).filter((a) => a.endsWith('.log'))) {
    for (const texto of readFileSync(path.join(LOGS, archivo), 'utf8').split('\n')) {
      if (!texto.startsWith('{')) continue;
      try {
        const l = JSON.parse(texto);
        if (l.ts && l.servicio) lineas.push(l);
      } catch {
        // línea cortada (el proceso se apagó escribiendo): se ignora
      }
    }
  }
  return lineas.sort((a, b) => a.ts.localeCompare(b.ts));
}

const hora = (ts) => ts.slice(11, 23);
const MARCA = { error: '✖', fatal: '✖', warn: '!' };
const COLORES = { gateway: 36, pedidos: 33, catalogo: 32, pagos: 35, notificaciones: 34, despacho: 31, usuarios: 37 };
const color = (servicio, texto) => (process.stdout.isTTY ? `\x1b[${COLORES[servicio] ?? 0}m${texto}\x1b[0m` : texto);

function mostrar(traceId, lineas) {
  const delRecorrido = lineas.filter((l) => l.trace_id === traceId);
  if (delRecorrido.length === 0) return false;
  const inicio = Date.parse(delRecorrido[0].ts);
  const servicios = [...new Set(delRecorrido.map((l) => l.servicio))];
  console.log(`\nRecorrido ${traceId} · ${servicios.length} servicios · ${delRecorrido.length} líneas\n`);
  for (const l of delRecorrido) {
    const desde = `+${String(Date.parse(l.ts) - inicio).padStart(5)} ms`;
    const marca = MARCA[l.nivel] ?? ' ';
    const duracion = l.duracion_ms !== undefined ? ` (${l.duracion_ms} ms)` : '';
    console.log(`${hora(l.ts)} ${desde} ${marca} ${color(l.servicio, l.servicio.padEnd(15))} ${l.mensaje}${duracion}`);
  }
  if (process.env.OTEL_EXPORTER_OTLP_ENDPOINT) console.log(`\nEn Jaeger: http://localhost:16686/trace/${traceId}`);
  return true;
}

const buscado = (process.argv[2] ?? '').trim().toLowerCase();
const lineas = leerLineas();

if (!buscado) {
  // Los últimos recorridos que entraron por el gateway, con su primera línea.
  const vistos = new Map();
  for (const l of lineas) if (l.trace_id && !vistos.has(l.trace_id) && l.contexto === 'Http' && l.servicio === 'gateway') vistos.set(l.trace_id, l);
  const ultimos = [...vistos.values()].slice(-10);
  if (ultimos.length === 0) salir('Todavía no hay recorridos en .logs/. Haz un pedido y vuelve a probar.');
  console.log('Últimos recorridos (pnpm traza <trace_id> para ver uno):\n');
  for (const l of ultimos) console.log(`  ${l.trace_id}  ${hora(l.ts)}  ${l.servicio.padEnd(10)} ${l.mensaje}`);
} else if (TRACE_ID.test(buscado)) {
  if (!mostrar(buscado, lineas)) salir(`No hay líneas con el trace_id ${buscado} en .logs/.`);
} else if (UUID.test(buscado)) {
  const ids = [...new Set(lineas.filter((l) => l.trace_id && JSON.stringify(l).toLowerCase().includes(buscado)).map((l) => l.trace_id))];
  if (ids.length === 0) salir(`El pedido ${buscado} no aparece en .logs/.`);
  // Las apps consultan el pedido cada segundo: esos recorridos (solo líneas de acceso GET) se cuentan,
  // no se muestran, para que se vean los que cambian algo (crear, reservar, pagar, cancelar…).
  const soloLectura = (id) => lineas.filter((l) => l.trace_id === id).every((l) => l.contexto === 'Http' && l.metodo === 'GET');
  const consultas = ids.filter(soloLectura);
  for (const id of ids.filter((i) => !soloLectura(i))) mostrar(id, lineas);
  if (consultas.length > 0) console.log(`\n(+ ${consultas.length} consultas de solo lectura al pedido; pnpm traza <trace_id> para ver una)`);
} else {
  salir('Uso: pnpm traza [trace_id (32 hex) | pedido_id (UUID)]');
}
