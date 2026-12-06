#!/usr/bin/env node
// Datos de prueba para usar las interfaces en el navegador (necesita `pnpm dev` corriendo).
//
//   pnpm demo:preparar   Crea (o reutiliza) un comercio, una clienta y un repartidor en Managua,
//                        con la ubicación del comercio y un menú en córdobas.
//   pnpm demo:pedido     La clienta hace un pedido nuevo al comercio (muestra el número de pedido).
//   pnpm demo:pagar      La clienta paga su último pedido con una tarjeta de prueba (con Idempotency-Key).
//   pnpm demo:entregar   El repartidor marca entregado el pedido que lleva (como el botón de su app).
//
// Las cuentas y su contraseña quedan en .demo/cuentas.json (ignorado por git): son solo para tu máquina.
// Todo pasa por el API Gateway, igual que las apps.

import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARCHIVO = path.join(ROOT, '.demo', 'cuentas.json');
const GW = process.env.GATEWAY_URL ?? 'http://127.0.0.1:3000/api';

/** Metrocentro, Managua: donde está la fritanga de prueba. */
const COMERCIO_UBICACION = { lat: 12.1281, lng: -86.2653 };
/** Direcciones de entrega de prueba, a 1–3 km del comercio (dentro del radio de asignación de 5 km). */
const ENTREGAS = [
  { calle: 'Centro de Managua', lat: 12.1364, lng: -86.2514 },
  { calle: 'Altamira, Managua', lat: 12.1205, lng: -86.2560 },
  { calle: 'Bolonia, Managua', lat: 12.1420, lng: -86.2740 },
];
const MENU = [
  { nombre: 'Vigorón', descripcion: 'Yuca, chicharrón y ensalada de repollo', precio_centavos: 12000, stock: 40 },
  { nombre: 'Nacatamal', descripcion: 'Masa de maíz con cerdo, envuelto en hoja de plátano', precio_centavos: 9000, stock: 30 },
  { nombre: 'Gallo pinto con carne asada', descripcion: 'Arroz con frijoles, carne asada y maduro', precio_centavos: 15000, stock: 25 },
  { nombre: 'Quesillo', descripcion: 'Tortilla, queso, cebolla encurtida y crema', precio_centavos: 8000, stock: 35 },
  { nombre: 'Tiste', descripcion: 'Bebida de maíz y cacao', precio_centavos: 4000, stock: 50 },
];

const fmt = new Intl.NumberFormat('es-NI', { style: 'currency', currency: 'NIO' });
const dinero = (centavos) => fmt.format(centavos / 100);

async function llamar(metodo, ruta, { token, body, clave } = {}) {
  let r;
  try {
    r = await fetch(GW + ruta, {
      method: metodo,
      headers: {
        ...(body && { 'content-type': 'application/json' }),
        ...(token && { authorization: `Bearer ${token}` }),
        ...(clave && { 'idempotency-key': clave }),
      },
      body: body && JSON.stringify(body),
    });
  } catch {
    salir(`No se pudo conectar con el gateway en ${GW}. ¿Está corriendo "pnpm dev"?`);
  }
  const texto = await r.text();
  // El gateway limita login y registro (10 por minuto por IP, contra fuerza bruta): se espera lo que pide y se reintenta.
  if (r.status === 429) {
    const segundos = Number(r.headers.get('retry-after') ?? 60);
    console.log(`  … límite de intentos de login del gateway: espero ${segundos} s`);
    await new Promise((res) => setTimeout(res, segundos * 1000));
    return llamar(metodo, ruta, { token, body, clave });
  }
  return { status: r.status, body: texto ? JSON.parse(texto) : undefined };
}

function salir(mensaje) {
  console.error(`✖ ${mensaje}`);
  process.exit(1);
}

function esperado(res, status, que) {
  if (res.status !== status) salir(`${que}: respondió ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

const leerEstado = () => (existsSync(ARCHIVO) ? JSON.parse(readFileSync(ARCHIVO, 'utf8')) : null);
function guardarEstado(estado) {
  mkdirSync(path.dirname(ARCHIVO), { recursive: true });
  writeFileSync(ARCHIVO, JSON.stringify(estado, null, 2));
}

/** Segundos hasta que vence un JWT (sin verificarlo: solo para saber si conviene reutilizarlo). */
function segundosRestantes(token) {
  try {
    const { exp } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
    return exp - Date.now() / 1000;
  } catch {
    return 0;
  }
}

/**
 * Devuelve { id, token } de la cuenta. Reutiliza el token guardado mientras le queden más de 5 minutos
 * (así no se gasta el límite de logins del gateway); si no, inicia sesión, y si la cuenta no existe, la crea.
 */
async function cuenta(datos, estado) {
  const guardada = estado.sesiones?.[datos.email];
  if (guardada && segundosRestantes(guardada.token) > 300) return guardada;
  const sesion = await iniciarSesion(datos, estado.password);
  estado.sesiones = { ...estado.sesiones, [datos.email]: sesion };
  guardarEstado(estado);
  return sesion;
}

async function iniciarSesion({ email, nombre, rol }, password) {
  let login = await llamar('POST', '/auth/login', { body: { email, password } });
  if (login.status === 401) {
    esperado(await llamar('POST', '/auth/registro', { body: { email, password, nombre, rol } }), 201, `Registro de ${email}`);
    login = await llamar('POST', '/auth/login', { body: { email, password } });
  }
  const cuerpo = esperado(login, 200, `Login de ${email}`);
  return { id: cuerpo.usuario.id, token: cuerpo.access_token };
}

function estadoOFallar() {
  const estado = leerEstado();
  if (!estado) salir('Primero corre: pnpm demo:preparar');
  return estado;
}

async function sesiones(estado) {
  return {
    comercio: await cuenta(estado.cuentas.comercio, estado),
    cliente: await cuenta(estado.cuentas.cliente, estado),
  };
}

async function preparar() {
  const estado = leerEstado() ?? {
    password: `Demo-${randomBytes(6).toString('base64url')}`,
    cuentas: {
      comercio: { email: 'fritanga.demo@example.com', nombre: 'Fritanga Doña Tere', rol: 'COMERCIO' },
      cliente: { email: 'ana.demo@example.com', nombre: 'Ana', rol: 'CLIENTE' },
      repartidor: { email: 'mateo.demo@example.com', nombre: 'Mateo', rol: 'REPARTIDOR' },
    },
  };
  guardarEstado(estado);
  const comercio = await cuenta(estado.cuentas.comercio, estado);
  await cuenta(estado.cuentas.cliente, estado);
  await cuenta(estado.cuentas.repartidor, estado);

  esperado(await llamar('PUT', '/comercios/me/ubicacion', { token: comercio.token, body: COMERCIO_UBICACION }), 204, 'Ubicación del comercio');

  const menu = esperado(await llamar('GET', `/comercios/${comercio.id}/productos`), 200, 'Menú del comercio');
  const existentes = new Set(menu.productos.map((p) => p.nombre));
  for (const producto of MENU.filter((p) => !existentes.has(p.nombre))) {
    esperado(await llamar('POST', '/productos', { token: comercio.token, body: { ...producto, moneda: 'NIO' } }), 201, `Producto ${producto.nombre}`);
  }

  console.log(`✓ Datos de prueba listos (Managua, en córdobas). Contraseña de las tres cuentas en ${path.relative(ROOT, ARCHIVO)}

  Panel del comercio  http://localhost:5173   ${estado.cuentas.comercio.email}
  App del repartidor  http://localhost:8081   ${estado.cuentas.repartidor.email}
  App del cliente     http://localhost:8082   ${estado.cuentas.cliente.email}

Contraseña: ${estado.password}

Siguiente paso: en la app del repartidor activa "Ubicación simulada" y "Conectado", y después corre  pnpm demo:pedido`);
}

async function pedido() {
  const estado = estadoOFallar();
  const { comercio, cliente } = await sesiones(estado);
  const { productos } = esperado(await llamar('GET', `/comercios/${comercio.id}/productos`), 200, 'Menú del comercio');
  const disponibles = productos.filter((p) => p.disponible);
  if (disponibles.length === 0) salir('El comercio no tiene productos con stock. Corre pnpm demo:preparar o súmale stock desde el panel.');

  // Dos productos al azar del menú y una dirección de entrega al azar.
  const elegidos = [...disponibles].sort(() => Math.random() - 0.5).slice(0, 2);
  const entrega = ENTREGAS[Math.floor(Math.random() * ENTREGAS.length)];
  const creado = esperado(
    await llamar('POST', '/pedidos', {
      token: cliente.token,
      body: {
        cliente_id: cliente.id,
        comercio_id: comercio.id,
        moneda: 'NIO',
        items: elegidos.map((p, i) => ({ producto_id: p.id, nombre: p.nombre, cantidad: i + 1, precio_unitario_centavos: p.precio_centavos })),
        direccion_entrega: entrega,
      },
    }),
    201,
    'Crear pedido',
  );
  estado.ultimoPedido = creado.id;
  guardarEstado(estado);
  const asignacion = await esperarAsignacion(estado, creado.id, cliente.token);

  console.log(`✓ Pedido nuevo de ${estado.cuentas.cliente.nombre}: ${creado.items.map((i) => `${i.cantidad} × ${i.nombre}`).join(', ')}
  Total: ${dinero(creado.total_centavos)} · Entrega en ${entrega.calle}

  Número de pedido (pégalo en la app del cliente, http://localhost:8082):
  ${creado.id}

  · El panel del comercio suena con el aviso en unos segundos.
  · ${asignacion}
  · Para cobrarlo: pnpm demo:pagar`);
}

/**
 * Espera unos segundos a que despacho asigne el pedido y explica qué pasó.
 * Con un solo repartidor de prueba, un pedido espera si Mateo todavía lleva otro: un repartidor lleva uno a la vez.
 */
async function esperarAsignacion(estado, pedidoId, tokenCliente) {
  const nombre = estado.cuentas.repartidor.nombre;
  for (let i = 0; i < 8; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    const s = await llamar('GET', `/pedidos/${pedidoId}/seguimiento`, { token: tokenCliente });
    if (s.status === 200 && s.body.estado !== 'BUSCANDO_REPARTIDOR') return `Despacho ya se lo asignó a ${nombre}: míralo en vivo en la app del cliente.`;
  }
  const lleva = await pedidoQueLleva(estado);
  if (lleva) {
    return `Todavía no tiene repartidor: ${nombre} está llevando otro pedido (${lleva.pedido_id}, a ${lleva.entrega.calle}).
    Un repartidor lleva un pedido a la vez. Cuando lo marque Entregado en su app (o corras pnpm demo:entregar),
    despacho le asigna el siguiente de la fila (del más viejo al más nuevo).`;
  }
  return `Todavía no tiene repartidor: ${nombre} no está conectado (o está a más de 5 km de la fritanga).
    En su app (http://localhost:8081) activa "Ubicación simulada" y "Conectado": despacho se lo asigna enseguida.`;
}

/** El pedido que lleva ahora el repartidor de prueba, o null. */
async function pedidoQueLleva(estado) {
  const repartidor = await cuenta(estado.cuentas.repartidor, estado);
  return esperado(await llamar('GET', '/repartidores/me/asignacion', { token: repartidor.token }), 200, 'Asignación del repartidor').pedido;
}

/** El repartidor entrega el pedido que lleva: es lo mismo que el botón "Entregado" de su app. */
async function entregar() {
  const estado = estadoOFallar();
  const nombre = estado.cuentas.repartidor.nombre;
  const lleva = await pedidoQueLleva(estado);
  if (!lleva) salir(`${nombre} no lleva ningún pedido ahora.`);
  const repartidor = await cuenta(estado.cuentas.repartidor, estado);
  esperado(await llamar('PUT', `/pedidos/${lleva.pedido_id}/entregado`, { token: repartidor.token }), 204, 'Marcar entregado');
  console.log(`✓ ${nombre} entregó el pedido ${lleva.pedido_id} (${lleva.entrega.calle}).`);
  const siguiente = await pedidoQueLleva(estado);
  console.log(
    siguiente
      ? `  Despacho ya le asignó el siguiente de la fila: ${siguiente.pedido_id} (${siguiente.entrega.calle}).`
      : '  Queda libre: el próximo pedido se le asigna apenas llegue (si está conectado).',
  );
}

async function pagar() {
  const estado = estadoOFallar();
  if (!estado.ultimoPedido) salir('Todavía no hay pedidos. Corre primero: pnpm demo:pedido');
  const { cliente } = await sesiones(estado);
  const token = process.argv[3] ?? 'tok_visa_aprobada';
  const clave = randomUUID();
  const cuerpo = { pedido_id: estado.ultimoPedido, token_tarjeta: token };

  const res = await llamar('POST', '/pagos', { token: cliente.token, body: cuerpo, clave });
  if (res.status === 409) salir('Ese pedido ya está pagado (o tiene un pago en curso): un pedido se cobra una sola vez. Haz otro con pnpm demo:pedido');
  if (res.status !== 201) salir(`El pago respondió ${res.status}: ${res.body?.detail ?? JSON.stringify(res.body)}`);
  const pago = res.body;
  const tarjeta = pago.tarjeta ? `${pago.tarjeta.marca} ****${pago.tarjeta.ultimos4}` : 'tarjeta desconocida';
  console.log(`✓ Pago ${pago.estado} de ${dinero(pago.monto_centavos)} con ${tarjeta}${pago.motivo_rechazo ? ` (${pago.motivo_rechazo})` : ''}`);

  // Se repite la MISMA solicitud con la MISMA clave, como haría una app con mala señal.
  const repetida = await llamar('POST', '/pagos', { token: cliente.token, body: cuerpo, clave });
  console.log(`  Reintento con la misma Idempotency-Key → mismo pago: ${repetida.body?.id === pago.id ? 'sí' : 'NO'} (no se cobró dos veces)`);
  if (pago.estado === 'RECHAZADO') console.log('  Prueba otra tarjeta: pnpm demo:pagar tok_mastercard_aprobada');
}

const acciones = { preparar, pedido, pagar, entregar };
const accion = acciones[process.argv[2]];
if (!accion) salir('Uso: node scripts/demo.mjs preparar | pedido | pagar [token_tarjeta] | entregar');
await accion();
