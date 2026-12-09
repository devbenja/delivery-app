// Un API Gateway de mentira que reemplaza a `fetch`: responde como dicen los contratos de las rutas del panel
// (usuarios v0.4.0, pedidos v0.7.0, despacho v0.5.0, catalogo v0.2.0, operaciones v0.1.0) y anota cada llamada.

import type { Cupon } from '../../src/cupones';
export interface Llamada {
  metodo: string;
  url: string;
  body?: unknown;
  authorization?: string | null;
}

export const ADMIN = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  email: 'torre@example.com',
  nombre: 'Ana Operaciones',
  rol: 'ADMIN',
  creado_en: '2026-12-01T10:00:00.000Z',
};

const TOKEN = 'token-de-prueba';
export const REFRESH = 'r'.repeat(43);
let secuencia = 0;
export const nuevoId = () => `00000000-0000-4000-8000-${String(++secuencia).padStart(12, '0')}`;

export function comercio(nombre: string) {
  return { id: nuevoId(), email: `${nombre.toLowerCase().replace(/\W+/g, '-')}@example.com`, nombre, rol: 'COMERCIO', creado_en: '2026-12-01T10:00:00.000Z' };
}

export function pedido(comercioId: string, estado = 'CONFIRMADO', { calle = 'Altamira, de la Vicky 2c al lago', total = 30000, haceMin = 5 } = {}) {
  const creado = new Date(Date.now() - haceMin * 60_000).toISOString();
  return {
    id: nuevoId(),
    cliente_id: nuevoId(),
    comercio_id: comercioId,
    estado,
    items: [{ producto_id: nuevoId(), nombre: 'Nacatamal', cantidad: 2, precio_unitario_centavos: 12000 }],
    subtotal_centavos: total - 6000,
    costo_envio_centavos: 6000,
    total_centavos: total,
    moneda: 'NIO',
    direccion_entrega: { calle, lat: 12.12, lng: -86.25 },
    notas: null,
    motivo_cancelacion: null,
    vence_pago_en: creado,
    creado_en: creado,
    actualizado_en: creado,
  };
}

export function mensaje(cola: string, { motivo = 'REINTENTOS_AGOTADOS', eventType = 'pago.aprobado.v1' as string | null, error = 'connect ECONNREFUSED 127.0.0.1:5432', contenido = '{"event_type":"pago.aprobado.v1"}' } = {}) {
  const ahora = new Date().toISOString();
  return {
    id: nuevoId(),
    cola_origen: cola,
    event_type: eventType,
    event_id: null as string | null,
    motivo,
    error,
    intentos: 3,
    contenido,
    fallo_en: ahora,
    recibido_en: ahora,
    estado: 'PENDIENTE' as 'PENDIENTE' | 'REPROCESADO' | 'DESCARTADO',
    resuelto_en: null as string | null,
    resuelto_por: null as string | null,
  };
}

export const METRICAS = {
  fecha: '2026-12-07',
  zona_horaria: 'America/Managua',
  moneda: 'NIO',
  creados: 42,
  esperando_pago: 3,
  en_curso: 7,
  entregados: 29,
  cancelados: 3,
  cancelados_por_motivo: { SIN_STOCK: 2, PAGO_VENCIDO: 1 },
  facturado_centavos: 1_234_500,
  envio_centavos: 174_000,
  ticket_promedio_centavos: 42_569,
};

const json = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': status >= 400 ? 'application/problem+json' : 'application/json' },
  });

const problema = (status: number, title: string, detail?: string) => json(status, { type: 'about:blank', title, status, detail });

export function gatewayFalso({ rol = 'ADMIN' }: { rol?: string } = {}) {
  const estado = {
    metricas: { ...METRICAS },
    pedidos: [] as ReturnType<typeof pedido>[],
    comercios: [] as ReturnType<typeof comercio>[],
    abiertos: new Set<string>(),
    conectados: [] as { repartidor_id: string; lat: number; lng: number; actualizado_en: string; ocupado: boolean; pedido_id: string | null }[],
    mensajes: [] as ReturnType<typeof mensaje>[],
    auditoria: [] as { id: string; actor_id: string; accion: string; objetivo: string; nota: string | null; trace_id: string | null; creado_en: string }[],
    /** (Fase 22) Todos los cupones (pedidos v0.9.0). */
    cupones: [] as Cupon[],
    /** (Fase 21) Lo que responde GET /api/ganancias/reporte. */
    reporte: reporteVacio(),
    /** Si es true, revertir responde 409 (ya se revirtió). */
    yaRevertido: false,
    /** Si es true, reprocesar responde 503 (RabbitMQ no aceptó el mensaje). */
    rabbitCaido: false,
    llamadas: [] as Llamada[],
    tokenVencido: false,
    refreshVigente: REFRESH,
    sesionCerrada: false,
    renovaciones: 0,
  };
  const renovados = new Set<string>();

  const fetchFalso = vi.fn(async (entrada: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(entrada);
    const metodo = (init.method ?? 'GET').toUpperCase();
    const headers = new Headers(init.headers);
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    estado.llamadas.push({ metodo, url, body, authorization: headers.get('authorization') });
    const ruta = new URL(url, 'http://gw');
    const q = ruta.searchParams;

    if (metodo === 'POST' && url === '/api/auth/login') {
      if (body.password !== 'secreto-de-admin') return problema(401, 'Credenciales inválidas');
      return json(200, { access_token: TOKEN, token_type: 'Bearer', expires_in: 900, refresh_token: REFRESH, refresh_expires_in: 2592000, usuario: { ...ADMIN, rol } });
    }
    if (metodo === 'POST' && url === '/api/auth/refresh') {
      if (estado.sesionCerrada || body.refresh_token !== estado.refreshVigente) return problema(401, 'No autenticado');
      const n = ++estado.renovaciones;
      const access = `token-renovado-${n}`;
      renovados.add(access);
      estado.refreshVigente = String(n).padStart(43, 'n');
      return json(200, { access_token: access, token_type: 'Bearer', expires_in: 900, refresh_token: estado.refreshVigente, refresh_expires_in: 2592000, usuario: { ...ADMIN, rol } });
    }
    if (metodo === 'POST' && url === '/api/auth/logout') {
      if (body.refresh_token === estado.refreshVigente) estado.sesionCerrada = true;
      return json(204);
    }
    if (metodo === 'GET' && url === '/api/comercios/horarios') {
      return json(200, {
        zona_horaria: 'America/Managua',
        ahora: new Date().toISOString(),
        comercios: estado.comercios.filter((c) => estado.abiertos.has(c.id) || c.nombre.includes('(cerrado)')).map((c) => ({ comercio_id: c.id, abierto_ahora: estado.abiertos.has(c.id), semana: {} })),
      });
    }

    const bearer = (headers.get('authorization') ?? '').replace(/^Bearer /, '');
    const conToken = (bearer === TOKEN && !estado.tokenVencido) || renovados.has(bearer);
    if (!conToken) return problema(401, 'No autenticado');
    if (rol !== 'ADMIN') return problema(403, 'Prohibido');

    if (metodo === 'DELETE' && url === '/api/usuarios/me/sesiones') {
      estado.sesionCerrada = true;
      return json(204);
    }
    if (metodo === 'GET' && ruta.pathname === '/api/pedidos/metricas') return json(200, estado.metricas);
    if (metodo === 'GET' && ruta.pathname === '/api/pedidos') {
      const estados = q.get('estado')?.split(',');
      const lista = estado.pedidos.filter((p) => !estados || estados.includes(p.estado)).sort((a, b) => b.creado_en.localeCompare(a.creado_en));
      return json(200, { pedidos: lista.slice(0, Number(q.get('limite') ?? 20)), siguiente_cursor: null });
    }
    if (metodo === 'GET' && ruta.pathname === '/api/usuarios') {
      return json(200, { usuarios: [...estado.comercios].filter((u) => !q.get('rol') || u.rol === q.get('rol')).sort((a, b) => a.nombre.localeCompare(b.nombre)) });
    }
    if (metodo === 'GET' && url === '/api/repartidores/conectados') return json(200, { repartidores: estado.conectados });

    if (metodo === 'GET' && ruta.pathname === '/api/operaciones/mensajes-fallidos') {
      const filtro = q.get('estado') ?? 'PENDIENTE';
      const cola = q.get('cola');
      const lista = [...estado.mensajes].reverse().filter((m) => m.estado === filtro && (!cola || m.cola_origen === cola));
      const pendientes: Record<string, number> = {};
      for (const m of estado.mensajes) if (m.estado === 'PENDIENTE') pendientes[m.cola_origen] = (pendientes[m.cola_origen] ?? 0) + 1;
      const resumen = lista.map(({ id, cola_origen, event_type, motivo, error, fallo_en, estado: e }) => ({ id, cola_origen, event_type, motivo, error, fallo_en, estado: e }));
      return json(200, { mensajes: resumen, siguiente_cursor: null, pendientes_por_cola: pendientes });
    }
    const unMensaje = ruta.pathname.match(/^\/api\/operaciones\/mensajes-fallidos\/([^/]+)(?:\/(reprocesar|descartar))?$/);
    if (unMensaje) {
      const m = estado.mensajes.find((x) => x.id === unMensaje[1]);
      if (!m) return problema(404, 'No encontrado');
      if (metodo === 'GET' && !unMensaje[2]) return json(200, m);
      if (metodo === 'POST') {
        const accion = unMensaje[2];
        if (accion === 'descartar' && (typeof body?.nota !== 'string' || body.nota.length < 3)) {
          return json(400, { type: 'about:blank', title: 'Datos inválidos', status: 400, detail: 'La solicitud no cumple el contrato', errores: [{ campo: 'nota', mensaje: 'debe tener al menos 3 caracteres' }] });
        }
        if (m.estado !== 'PENDIENTE') return problema(409, 'Ya resuelto', `El mensaje ya está ${m.estado}`);
        if (accion === 'reprocesar' && estado.rabbitCaido) return problema(503, 'Servicio no disponible', 'RabbitMQ no aceptó el mensaje. No cambió nada: vuelve a intentarlo en un momento.');
        Object.assign(m, { estado: accion === 'reprocesar' ? 'REPROCESADO' : 'DESCARTADO', resuelto_en: new Date().toISOString(), resuelto_por: ADMIN.id });
        estado.auditoria.push({ id: nuevoId(), actor_id: ADMIN.id, accion: accion === 'reprocesar' ? 'MENSAJE_REPROCESADO' : 'MENSAJE_DESCARTADO', objetivo: `mensaje-fallido:${m.id}`, nota: body?.nota ?? null, trace_id: 'f'.repeat(32), creado_en: new Date().toISOString() });
        return json(200, m);
      }
    }
    if (ruta.pathname === '/api/cupones' && metodo === 'GET') return json(200, { cupones: estado.cupones });
    if (ruta.pathname === '/api/cupones' && metodo === 'POST') {
      if (estado.cupones.some((c) => c.codigo === body.codigo)) return problema(409, 'Conflicto', `Ya existe un cupón con el código ${body.codigo}`);
      const nuevo = cuponFalso(body.codigo, { ...body, comercio_id: body.comercio_id ?? null, tope_centavos: body.tope_centavos ?? null, minimo_compra_centavos: body.minimo_compra_centavos ?? 0, vigente_desde: body.vigente_desde ?? new Date().toISOString() });
      estado.cupones.unshift(nuevo);
      return json(201, nuevo);
    }
    const desactivar = ruta.pathname.match(/^\/api\/cupones\/([^/]+)\/desactivar$/);
    if (metodo === 'POST' && desactivar) {
      const c = estado.cupones.find((x) => x.id === desactivar[1]);
      if (!c) return problema(404, 'No encontrado');
      c.activo = false;
      return json(200, c);
    }
    if (metodo === 'GET' && ruta.pathname === '/api/ganancias/reporte') {
      return json(200, { ...estado.reporte, desde: q.get('desde') ?? estado.reporte.desde, hasta: q.get('hasta') ?? estado.reporte.hasta });
    }
    const reversa = ruta.pathname.match(/^\/api\/ganancias\/asientos\/([^/]+)\/reversa$/);
    if (metodo === 'POST' && reversa) {
      const original = estado.reporte.asientos.find((a) => a.id === reversa[1]);
      if (!original) return problema(404, 'No encontrado');
      if (typeof body?.motivo !== 'string' || body.motivo.length < 5) {
        return json(400, { type: 'about:blank', title: 'Datos inválidos', status: 400, detail: 'La solicitud no cumple el contrato', errores: [{ campo: 'motivo', mensaje: 'debe tener al menos 5 caracteres' }] });
      }
      if (estado.yaRevertido || original.revierte_a || estado.reporte.asientos.some((a) => a.revierte_a === original.id)) {
        return problema(409, 'Conflicto', `El asiento ${original.id} ya se revirtió`);
      }
      const nueva = { ...original, id: nuevoId(), revierte_a: original.id, motivo: body.motivo, creado_en: new Date().toISOString(), movimientos: original.movimientos.map((m) => ({ ...m, monto_centavos: -m.monto_centavos })) };
      estado.reporte.asientos.unshift(nueva);
      return json(201, nueva);
    }
    if (metodo === 'GET' && ruta.pathname === '/api/operaciones/auditoria') {
      return json(200, { entradas: [...estado.auditoria].reverse(), siguiente_cursor: null });
    }
    return problema(404, `Ruta no simulada: ${metodo} ${url}`);
  });

  vi.stubGlobal('fetch', fetchFalso);
  return {
    estado,
    llamadasA: (metodo: string, prefijo: string) => estado.llamadas.filter((l) => l.metodo === metodo && l.url.startsWith(prefijo)),
  };
}

/** (Fase 22) Un cupón activo de 20 % y 100 usos; por defecto, de la plataforma. */
export function cuponFalso(codigo: string, cambios: Partial<Cupon> = {}): Cupon {
  return {
    id: nuevoId(),
    codigo,
    descripcion: '20 % en tu pedido',
    comercio_id: null,
    tipo: 'PORCENTAJE',
    valor: 20,
    tope_centavos: null,
    minimo_compra_centavos: 0,
    vigente_desde: '2026-12-01T06:00:00.000Z',
    vigente_hasta: '2099-12-31T06:00:00.000Z',
    limite_usos: 100,
    limite_por_cliente: 1,
    usos: 0,
    activo: true,
    creado_en: '2026-12-01T06:00:00.000Z',
    ...cambios,
  };
}

/** (Fase 21) Un asiento del libro: por defecto, la entrega de un envío de C$30 (C$24 al repartidor, C$6 de comisión). */
export function asiento(repartidorId: string, { tipo = 'ENTREGA' as 'ENTREGA' | 'PROPINA', envio = 3000, revierteA = null as string | null } = {}) {
  const movimientos =
    tipo === 'ENTREGA'
      ? [
          { cuenta: 'PLATAFORMA:ENVIOS', monto_centavos: -envio },
          { cuenta: `REPARTIDOR:${repartidorId}`, monto_centavos: envio - Math.ceil(envio / 5) },
          { cuenta: 'PLATAFORMA:COMISIONES', monto_centavos: Math.ceil(envio / 5) },
        ]
      : [
          { cuenta: 'PLATAFORMA:PROPINAS', monto_centavos: -envio },
          { cuenta: `REPARTIDOR:${repartidorId}`, monto_centavos: envio },
        ];
  return { id: nuevoId(), tipo, pedido_id: nuevoId(), repartidor_id: repartidorId, moneda: 'NIO', revierte_a: revierteA, motivo: revierteA ? 'Corrección' : null, creado_en: new Date().toISOString(), movimientos };
}

export function reporteVacio() {
  return {
    moneda: 'NIO',
    zona_horaria: 'America/Managua',
    desde: '2026-12-03',
    hasta: '2026-12-09',
    cuadra: true,
    totales: { envios_centavos: 0, comisiones_centavos: 0, propinas_centavos: 0, a_repartidores_centavos: 0 },
    repartidores: [] as { repartidor_id: string; entregas: number; envios_centavos: number; propinas_centavos: number; total_centavos: number }[],
    asientos: [] as ReturnType<typeof asiento>[],
  };
}

/** Deja al administrador ya logueado en esta pestaña. */
export function sesionIniciada({ venceEn = Date.now() + 15 * 60_000 }: { venceEn?: number } = {}) {
  sessionStorage.setItem('admin-web:sesion', JSON.stringify({ token: TOKEN, refreshToken: REFRESH, venceEn, usuario: ADMIN }));
}
