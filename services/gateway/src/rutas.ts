// El "directorio del edificio": qué ruta pública va a qué servicio, y quién puede usarla.
// Debe coincidir con la tabla de contracts/api/gateway.openapi.yaml.
import { ROLES, type Rol } from '@delivery/shared';

export type Servicio = 'usuarios' | 'pedidos';

const TODOS: Rol[] = [...ROLES];

export interface Ruta {
  metodo: 'GET' | 'POST';
  /** Ruta pública (lo que llama la app). */
  patron: RegExp;
  servicio: Servicio;
  /** Ruta interna en el servicio, construida a partir de lo capturado en `patron`. */
  destino: (captura: RegExpMatchArray) => string;
  /** `publica` = sin token; si no, los roles que pueden usarla. */
  acceso: 'publica' | Rol[];
  /** Si el cuerpo trae `cliente_id`, debe ser el dueño del token. */
  exigirClientePropio?: boolean;
  /** Cuenta para el límite de intentos por IP (login y registro comparten el contador). */
  limitada?: boolean;
}

export const RUTAS: Ruta[] = [
  { metodo: 'POST', patron: /^\/api\/auth\/registro$/, servicio: 'usuarios', destino: () => '/auth/registro', acceso: 'publica', limitada: true },
  { metodo: 'POST', patron: /^\/api\/auth\/login$/, servicio: 'usuarios', destino: () => '/auth/login', acceso: 'publica', limitada: true },
  { metodo: 'GET', patron: /^\/api\/usuarios\/me$/, servicio: 'usuarios', destino: () => '/usuarios/me', acceso: TODOS },
  {
    metodo: 'POST',
    patron: /^\/api\/pedidos$/,
    servicio: 'pedidos',
    destino: () => '/pedidos',
    acceso: ['CLIENTE'],
    exigirClientePropio: true,
  },
  // El id solo admite letras, números y guiones: evita que "/api/pedidos/.." salga de /pedidos en el servicio.
  // De quién es cada pedido lo decide el servicio de pedidos (un pedido ajeno → 404).
  {
    metodo: 'GET',
    patron: /^\/api\/pedidos\/([A-Za-z0-9-]+)$/,
    servicio: 'pedidos',
    destino: (m) => `/pedidos/${m[1]}`,
    acceso: ['CLIENTE', 'ADMIN'],
  },
];

export function buscarRuta(metodo: string, path: string): { ruta: Ruta; captura: RegExpMatchArray } | undefined {
  for (const ruta of RUTAS) {
    if (ruta.metodo !== metodo) continue;
    const captura = path.match(ruta.patron);
    if (captura) return { ruta, captura };
  }
  return undefined;
}
