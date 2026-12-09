// Un API Gateway de mentira que reemplaza a `fetch`: responde como dicen los contratos
// (usuarios v0.3.0, catalogo v0.2.0, notificaciones, pedidos v0.6.0) y anota cada llamada para que el test la revise.

import type { Cupon } from '../../src/cupones';

export interface Llamada {
  metodo: string;
  url: string;
  body?: unknown;
  authorization?: string | null;
}

export interface ProductoFalso {
  id: string;
  comercio_id: string;
  nombre: string;
  descripcion: string | null;
  precio_centavos: number;
  moneda: string;
  stock: number;
  disponible: boolean;
  /** (catálogo v0.4.0) */
  foto: { url: string; miniatura_url: string } | null;
  creado_en: string;
  actualizado_en: string;
}

export interface AvisoFalso {
  id: string;
  tipo: 'PEDIDO_NUEVO' | 'PEDIDO_RECIBIDO';
  titulo: string;
  mensaje: string;
  pedido_id: string;
  creado_en: string;
  leida_en: string | null;
}

export type EstadoPedido = 'CONFIRMADO' | 'EN_PREPARACION' | 'LISTO_PARA_RETIRO' | 'EN_CAMINO' | 'ENTREGADO' | 'CANCELADO';

export interface PedidoFalso {
  id: string;
  cliente_id: string;
  comercio_id: string;
  estado: EstadoPedido;
  items: { producto_id: string; nombre: string; cantidad: number; precio_unitario_centavos: number }[];
  subtotal_centavos: number;
  costo_envio_centavos: number;
  total_centavos: number;
  moneda: string;
  direccion_entrega: { calle: string; referencia?: string; lat: number; lng: number };
  notas: string | null;
  motivo_cancelacion: string | null;
  vence_pago_en: string;
  creado_en: string;
  actualizado_en: string;
}

export const COMERCIO = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'pizzeria@example.com',
  nombre: 'Pizzería Don Benja',
  rol: 'COMERCIO',
  creado_en: '2026-12-01T10:00:00.000Z',
};

const TOKEN = 'token-de-prueba';
/** El refresh token del login (opaco, 43 caracteres como dice el contrato). */
export const REFRESH = 'r'.repeat(43);
let secuencia = 0;
const nuevoId = () => `00000000-0000-4000-8000-${String(++secuencia).padStart(12, '0')}`;

export function producto(nombre: string, precio_centavos: number, stock: number): ProductoFalso {
  return {
    id: nuevoId(),
    comercio_id: COMERCIO.id,
    nombre,
    descripcion: null,
    precio_centavos,
    moneda: 'NIO',
    stock,
    disponible: stock > 0,
    foto: null,
    creado_en: '2026-12-01T10:00:00.000Z',
    actualizado_en: '2026-12-01T10:00:00.000Z',
  };
}

/** (Fase 22) Un cupón del comercio, activo, de 20 % y 100 usos, vigente todo diciembre de 2026 y más. */
export function cuponFalso(codigo: string, cambios: Partial<Cupon> = {}): Cupon {
  return {
    id: nuevoId(),
    codigo,
    descripcion: '20 % en tu pedido',
    comercio_id: COMERCIO.id,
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

export function aviso(mensaje: string): AvisoFalso {
  return {
    id: nuevoId(),
    tipo: 'PEDIDO_NUEVO',
    titulo: 'Tienes un pedido nuevo',
    mensaje,
    pedido_id: nuevoId(),
    creado_en: new Date().toISOString(),
    leida_en: null,
  };
}

/** Un pedido pagado (CONFIRMADO) del comercio, con ítems `[nombre, cantidad, precio]`. */
export function pedido(
  items: [string, number, number][],
  {
    calle = 'Altamira, de la Vicky 2c al lago',
    notas = null as string | null,
    haceMin = 3,
    estado = 'CONFIRMADO' as EstadoPedido,
    motivo = null as string | null,
    envio = 0,
  } = {},
): PedidoFalso {
  const creado = new Date(Date.now() - haceMin * 60_000).toISOString();
  const subtotal = items.reduce((s, [, c, p]) => s + c * p, 0);
  return {
    id: nuevoId(),
    cliente_id: nuevoId(),
    comercio_id: COMERCIO.id,
    estado,
    items: items.map(([nombre, cantidad, precio]) => ({ producto_id: nuevoId(), nombre, cantidad, precio_unitario_centavos: precio })),
    subtotal_centavos: subtotal,
    costo_envio_centavos: envio,
    total_centavos: subtotal + envio,
    moneda: 'NIO',
    direccion_entrega: { calle, lat: 12.12, lng: -86.25 },
    notas,
    motivo_cancelacion: motivo,
    vence_pago_en: creado,
    creado_en: creado,
    actualizado_en: creado,
  };
}

/** La máquina de estados de contracts/api/pedidos.openapi.yaml v0.4.0, para las acciones del comercio. */
const ACCIONES: Record<string, { desde: EstadoPedido; a: EstadoPedido; motivo?: string }> = {
  aceptar: { desde: 'CONFIRMADO', a: 'EN_PREPARACION' },
  rechazar: { desde: 'CONFIRMADO', a: 'CANCELADO', motivo: 'RECHAZADO_POR_COMERCIO' },
  listo: { desde: 'EN_PREPARACION', a: 'LISTO_PARA_RETIRO' },
};

const json = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': status >= 400 ? 'application/problem+json' : 'application/json' },
  });

const problema = (status: number, title: string) => json(status, { type: 'about:blank', title, status });

/** Lo que ve el comercio en su historial: lo que se llegó a pagar (v0.5.0). */
const visibleParaComercio = (p: PedidoFalso) =>
  ['CONFIRMADO', 'EN_PREPARACION', 'LISTO_PARA_RETIRO', 'EN_CAMINO', 'ENTREGADO'].includes(p.estado) ||
  (p.estado === 'CANCELADO' && p.motivo_cancelacion === 'RECHAZADO_POR_COMERCIO');

export function gatewayFalso({ rol = 'COMERCIO' }: { rol?: string } = {}) {
  const estado = {
    productos: [] as ProductoFalso[],
    avisos: [] as AvisoFalso[],
    pedidos: [] as PedidoFalso[],
    /** El horario semanal del comercio (catálogo v0.2.0); null = nunca lo cargó. */
    horario: null as null | { semana: Record<string, { abre: string; cierra: string }[]>; actualizado_en: string },
    /** Lo que responde `abierto_ahora` (el falso no calcula la hora de Managua). */
    abiertoAhora: false,
    /** La foto del local (catálogo v0.4.0); null = no tiene. */
    fotoLocal: null as null | { url: string; miniatura_url: string },
    /** (Fase 22) Los cupones del comercio (pedidos v0.9.0). */
    cupones: [] as Cupon[],
    llamadas: [] as Llamada[],
    /** Si es true, el access token del login responde 401 (venció); los que entrega la renovación sirven. */
    tokenVencido: false,
    /** El único refresh token que sirve ahora (rota con cada renovación). */
    refreshVigente: REFRESH,
    /** La sesión se cerró en el servidor (logout, "cerrar todas" o reutilización): renovar responde 401. */
    sesionCerrada: false,
    renovaciones: 0,
  };
  /** Los access tokens que entregó la renovación. */
  const renovados = new Set<string>();

  const fetchFalso = vi.fn(async (entrada: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(entrada);
    const metodo = (init.method ?? 'GET').toUpperCase();
    const headers = new Headers(init.headers);
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    estado.llamadas.push({ metodo, url, body, authorization: headers.get('authorization') });

    if (metodo === 'POST' && url === '/api/auth/login') {
      if (body.password !== 'secreto123') return problema(401, 'Credenciales inválidas');
      return json(200, { access_token: TOKEN, token_type: 'Bearer', expires_in: 900, refresh_token: REFRESH, refresh_expires_in: 2592000, usuario: { ...COMERCIO, rol } });
    }
    if (metodo === 'POST' && url === '/api/auth/refresh') {
      if (estado.sesionCerrada || body.refresh_token !== estado.refreshVigente) return problema(401, 'No autenticado');
      const n = ++estado.renovaciones;
      const access = `token-renovado-${n}`;
      renovados.add(access);
      estado.refreshVigente = String(n).padStart(43, 'n');
      return json(200, { access_token: access, token_type: 'Bearer', expires_in: 900, refresh_token: estado.refreshVigente, refresh_expires_in: 2592000, usuario: { ...COMERCIO, rol } });
    }
    if (metodo === 'POST' && url === '/api/auth/logout') {
      if (body.refresh_token === estado.refreshVigente) estado.sesionCerrada = true;
      return json(204);
    }

    const bearer = (headers.get('authorization') ?? '').replace(/^Bearer /, '');
    const conToken = (bearer === TOKEN && !estado.tokenVencido) || renovados.has(bearer);
    const menu = url.match(/^\/api\/comercios\/([^/]+)\/productos$/);
    if (metodo === 'GET' && menu) {
      return json(200, { comercio_id: menu[1], productos: [...estado.productos].sort((a, b) => a.nombre.localeCompare(b.nombre)) });
    }
    if (!conToken) return problema(401, 'No autenticado');

    if (metodo === 'DELETE' && url === '/api/usuarios/me/sesiones') {
      estado.sesionCerrada = true;
      return json(204);
    }

    // Fotos (catálogo v0.4.0). Las subidas en sí las prueba test/fotos.test.ts; acá alcanza con quitar y leer.
    if (metodo === 'GET' && url === '/api/comercios/fotos') {
      return json(200, { comercios: estado.fotoLocal ? [{ comercio_id: COMERCIO.id, foto: estado.fotoLocal }] : [] });
    }
    if (metodo === 'DELETE' && url === '/api/comercios/me/foto') {
      estado.fotoLocal = null;
      return json(204);
    }
    const fotoDe = url.match(/^\/api\/productos\/([^/]+)\/foto$/);
    if (metodo === 'DELETE' && fotoDe) {
      const p = estado.productos.find((x) => x.id === fotoDe[1]);
      if (!p) return problema(404, 'No encontrado');
      p.foto = null;
      return json(204);
    }

    if (metodo === 'POST' && url === '/api/productos') {
      const nuevo = { ...producto(body.nombre, body.precio_centavos, body.stock), descripcion: body.descripcion ?? null };
      estado.productos.push(nuevo);
      return json(201, nuevo);
    }
    const unProducto = url.match(/^\/api\/productos\/([^/]+)$/);
    if (unProducto) {
      const p = estado.productos.find((x) => x.id === unProducto[1]);
      if (!p) return problema(404, 'No encontrado');
      if (metodo === 'PATCH') {
        Object.assign(p, body, { disponible: (body.stock ?? p.stock) > 0 });
        return json(200, p);
      }
      if (metodo === 'DELETE') {
        estado.productos = estado.productos.filter((x) => x !== p);
        return json(204);
      }
    }
    // Historial con cursor (v0.5.0). El cursor de mentira es el id del último pedido, en base64: igual de opaco.
    if (metodo === 'GET' && (url === '/api/pedidos' || url.startsWith('/api/pedidos?'))) {
      const q = new URL(url, 'http://gw').searchParams;
      const estados = q.get('estado')?.split(',');
      const limite = Number(q.get('limite') ?? 20);
      const orden = estado.pedidos
        .filter(visibleParaComercio)
        .filter((p) => !estados || estados.includes(p.estado))
        .sort((a, b) => b.creado_en.localeCompare(a.creado_en) || b.id.localeCompare(a.id));
      const cursor = q.get('cursor');
      const desde = cursor ? orden.findIndex((p) => p.id === atob(cursor)) + 1 : 0;
      const pagina = orden.slice(desde, desde + limite);
      const hayMas = desde + limite < orden.length;
      return json(200, { pedidos: pagina, siguiente_cursor: hayMas ? btoa(pagina[pagina.length - 1].id) : null });
    }
    if (metodo === 'GET' && url.startsWith('/api/pedidos/resumen')) {
      const entregados = estado.pedidos.filter((p) => p.estado === 'ENTREGADO');
      return json(200, {
        fecha: '2026-12-06',
        zona_horaria: 'America/Managua',
        moneda: 'NIO',
        entregados: entregados.length,
        total_vendido_centavos: entregados.reduce((s, p) => s + p.subtotal_centavos, 0),
        en_curso: estado.pedidos.filter((p) => ['CONFIRMADO', 'EN_PREPARACION', 'LISTO_PARA_RETIRO', 'EN_CAMINO'].includes(p.estado)).length,
        rechazados: estado.pedidos.filter((p) => p.motivo_cancelacion === 'RECHAZADO_POR_COMERCIO').length,
      });
    }
    if (metodo === 'GET' && url === '/api/pedidos/activos') {
      const activos = estado.pedidos.filter((p) => ['CONFIRMADO', 'EN_PREPARACION', 'LISTO_PARA_RETIRO', 'EN_CAMINO'].includes(p.estado));
      return json(200, { pedidos: [...activos].sort((a, b) => a.creado_en.localeCompare(b.creado_en)) });
    }
    const accion = url.match(/^\/api\/pedidos\/([^/]+)\/(aceptar|rechazar|listo)$/);
    if (metodo === 'POST' && accion) {
      const p = estado.pedidos.find((x) => x.id === accion[1]);
      if (!p) return problema(404, 'No encontrado');
      const regla = ACCIONES[accion[2]];
      const yaEstaba = p.estado === regla.a && (regla.motivo === undefined || p.motivo_cancelacion === regla.motivo);
      if (!yaEstaba && p.estado !== regla.desde) return problema(409, `El pedido está ${p.estado}`);
      Object.assign(p, { estado: regla.a, motivo_cancelacion: regla.motivo ?? p.motivo_cancelacion, actualizado_en: new Date().toISOString() });
      return json(200, p);
    }
    if (url === '/api/comercios/me/horario') {
      const vacia = { lunes: [], martes: [], miercoles: [], jueves: [], viernes: [], sabado: [], domingo: [] };
      if (metodo === 'PUT') {
        // Lo que el esquema no expresa (catálogo v0.2.0): cierra después de abrir.
        const errores = Object.entries(body.semana as Record<string, { abre: string; cierra: string }[]>).flatMap(([dia, franjas]) =>
          franjas.flatMap((f, i) => (f.cierra <= f.abre ? [{ campo: `semana.${dia}[${i}]`, mensaje: 'cierra debe ser después de abre' }] : [])),
        );
        if (errores.length) return json(400, { type: 'about:blank', title: 'Datos inválidos', status: 400, detail: 'La solicitud no cumple el contrato', errores });
        estado.horario = { semana: body.semana, actualizado_en: new Date().toISOString() };
      }
      return json(200, {
        comercio_id: COMERCIO.id,
        zona_horaria: 'America/Managua',
        configurado: estado.horario !== null,
        abierto_ahora: estado.horario !== null && estado.abiertoAhora,
        semana: estado.horario?.semana ?? vacia,
        actualizado_en: estado.horario?.actualizado_en ?? null,
      });
    }
    if (url === '/api/cupones' && metodo === 'GET') return json(200, { cupones: estado.cupones });
    if (url === '/api/cupones' && metodo === 'POST') {
      if (estado.cupones.some((c) => c.codigo === body.codigo)) return json(409, { type: 'about:blank', title: 'Conflicto', status: 409, detail: `Ya existe un cupón con el código ${body.codigo}` });
      if (body.vigente_hasta < '2026-01-01') return json(400, { type: 'about:blank', title: 'Datos inválidos', status: 400, detail: 'La solicitud no cumple el contrato', errores: [{ campo: 'vigente_hasta', mensaje: 'ya pasó' }] });
      const nuevo = cuponFalso(body.codigo, { ...body, tope_centavos: body.tope_centavos ?? null, minimo_compra_centavos: body.minimo_compra_centavos ?? 0, vigente_desde: body.vigente_desde ?? new Date().toISOString() });
      estado.cupones.unshift(nuevo);
      return json(201, nuevo);
    }
    const desactivar = url.match(/^\/api\/cupones\/([^/]+)\/desactivar$/);
    if (metodo === 'POST' && desactivar) {
      const c = estado.cupones.find((x) => x.id === desactivar[1]);
      if (!c) return problema(404, 'No encontrado');
      c.activo = false;
      return json(200, c);
    }
    if (metodo === 'GET' && url.startsWith('/api/notificaciones?')) {
      const noLeidas = estado.avisos.filter((a) => a.leida_en === null);
      return json(200, { notificaciones: [...noLeidas].reverse(), no_leidas: noLeidas.length });
    }
    const leida = url.match(/^\/api\/notificaciones\/([^/]+)\/leida$/);
    if (metodo === 'PUT' && leida) {
      const a = estado.avisos.find((x) => x.id === leida[1]);
      if (!a) return problema(404, 'No encontrado');
      a.leida_en ??= new Date().toISOString();
      return json(204);
    }
    return problema(404, `Ruta no simulada: ${metodo} ${url}`);
  });

  vi.stubGlobal('fetch', fetchFalso);
  return {
    estado,
    llamadasA: (metodo: string, prefijo: string) => estado.llamadas.filter((l) => l.metodo === metodo && l.url.startsWith(prefijo)),
  };
}

/** Deja al comercio ya logueado, como si hubiera entrado antes en esta pestaña. `venceEn`: cuándo vence el access token. */
export function sesionIniciada({ venceEn = Date.now() + 15 * 60_000 }: { venceEn?: number } = {}) {
  sessionStorage.setItem('comercio-web:sesion', JSON.stringify({ token: TOKEN, refreshToken: REFRESH, venceEn, usuario: COMERCIO }));
}
