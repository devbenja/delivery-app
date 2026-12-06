// Un API Gateway de mentira que reemplaza a `fetch`: responde como dicen los contratos
// (usuarios, catalogo, notificaciones) y anota cada llamada para que el test la revise.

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

export const COMERCIO = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'pizzeria@example.com',
  nombre: 'Pizzería Don Benja',
  rol: 'COMERCIO',
  creado_en: '2026-12-01T10:00:00.000Z',
};

const TOKEN = 'token-de-prueba';
let secuencia = 0;
const nuevoId = () => `00000000-0000-4000-8000-${String(++secuencia).padStart(12, '0')}`;

export function producto(nombre: string, precio_centavos: number, stock: number): ProductoFalso {
  return {
    id: nuevoId(),
    comercio_id: COMERCIO.id,
    nombre,
    descripcion: null,
    precio_centavos,
    moneda: 'ARS',
    stock,
    disponible: stock > 0,
    creado_en: '2026-12-01T10:00:00.000Z',
    actualizado_en: '2026-12-01T10:00:00.000Z',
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

const json = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': status >= 400 ? 'application/problem+json' : 'application/json' },
  });

const problema = (status: number, title: string) => json(status, { type: 'about:blank', title, status });

export function gatewayFalso({ rol = 'COMERCIO' }: { rol?: string } = {}) {
  const estado = {
    productos: [] as ProductoFalso[],
    avisos: [] as AvisoFalso[],
    llamadas: [] as Llamada[],
    /** Si es true, todo lo que pide token responde 401 (sesión vencida). */
    tokenVencido: false,
  };

  const fetchFalso = vi.fn(async (entrada: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(entrada);
    const metodo = (init.method ?? 'GET').toUpperCase();
    const headers = new Headers(init.headers);
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    estado.llamadas.push({ metodo, url, body, authorization: headers.get('authorization') });

    if (metodo === 'POST' && url === '/api/auth/login') {
      if (body.password !== 'secreto123') return problema(401, 'Credenciales inválidas');
      return json(200, { access_token: TOKEN, token_type: 'Bearer', expires_in: 3600, usuario: { ...COMERCIO, rol } });
    }

    const conToken = headers.get('authorization') === `Bearer ${TOKEN}` && !estado.tokenVencido;
    const menu = url.match(/^\/api\/comercios\/([^/]+)\/productos$/);
    if (metodo === 'GET' && menu) {
      return json(200, { comercio_id: menu[1], productos: [...estado.productos].sort((a, b) => a.nombre.localeCompare(b.nombre)) });
    }
    if (!conToken) return problema(401, 'No autenticado');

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

/** Deja al comercio ya logueado, como si hubiera entrado antes en esta pestaña. */
export function sesionIniciada() {
  sessionStorage.setItem('comercio-web:sesion', JSON.stringify({ token: TOKEN, usuario: COMERCIO }));
}
