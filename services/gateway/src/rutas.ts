// El "directorio del edificio": qué ruta pública va a qué servicio, y quién puede usarla.
// Debe coincidir con la tabla de contracts/api/gateway.openapi.yaml.
import { ROLES, type Rol } from '@delivery/shared';

export type Servicio = 'usuarios' | 'pedidos' | 'catalogo' | 'notificaciones' | 'despacho' | 'pagos' | 'operaciones';

const TODOS: Rol[] = [...ROLES];

export interface Ruta {
  metodo: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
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
  // Sesiones (Fase 15): la credencial es el refresh token del cuerpo, no un Bearer. Renovar no cuenta para el
  // límite de intentos: el token tiene 256 bits aleatorios, no se puede adivinar.
  { metodo: 'POST', patron: /^\/api\/auth\/refresh$/, servicio: 'usuarios', destino: () => '/auth/refresh', acceso: 'publica' },
  { metodo: 'POST', patron: /^\/api\/auth\/logout$/, servicio: 'usuarios', destino: () => '/auth/logout', acceso: 'publica' },
  { metodo: 'GET', patron: /^\/api\/usuarios\/me$/, servicio: 'usuarios', destino: () => '/usuarios/me', acceso: TODOS },
  { metodo: 'DELETE', patron: /^\/api\/usuarios\/me\/sesiones$/, servicio: 'usuarios', destino: () => '/usuarios/me/sesiones', acceso: TODOS },
  // La libreta de direcciones (Fase 25): de quién es cada una lo decide usuarios (ajena → 404).
  { metodo: 'GET', patron: /^\/api\/usuarios\/me\/direcciones$/, servicio: 'usuarios', destino: () => '/usuarios/me/direcciones', acceso: ['CLIENTE'] },
  { metodo: 'POST', patron: /^\/api\/usuarios\/me\/direcciones$/, servicio: 'usuarios', destino: () => '/usuarios/me/direcciones', acceso: ['CLIENTE'] },
  {
    metodo: 'PUT',
    patron: /^\/api\/usuarios\/me\/direcciones\/([A-Za-z0-9-]+)$/,
    servicio: 'usuarios',
    destino: (m) => `/usuarios/me/direcciones/${m[1]}`,
    acceso: ['CLIENTE'],
  },
  {
    metodo: 'DELETE',
    patron: /^\/api\/usuarios\/me\/direcciones\/([A-Za-z0-9-]+)$/,
    servicio: 'usuarios',
    destino: (m) => `/usuarios/me/direcciones/${m[1]}`,
    acceso: ['CLIENTE'],
  },
  {
    metodo: 'PUT',
    patron: /^\/api\/usuarios\/me\/direcciones\/([A-Za-z0-9-]+)\/predeterminada$/,
    servicio: 'usuarios',
    destino: (m) => `/usuarios/me/direcciones/${m[1]}/predeterminada`,
    acceso: ['CLIENTE'],
  },
  // Panel de administración (Fase 16): las llaves del edificio. Estas rutas solo abren con la llave ADMIN
  // (y cada servicio lo vuelve a comprobar). El query string (?rol=...&limite=...) viaja tal cual.
  { metodo: 'GET', patron: /^\/api\/usuarios$/, servicio: 'usuarios', destino: () => '/usuarios', acceso: ['ADMIN'] },
  {
    metodo: 'POST',
    patron: /^\/api\/pedidos$/,
    servicio: 'pedidos',
    destino: () => '/pedidos',
    acceso: ['CLIENTE'],
    exigirClientePropio: true,
  },
  // Historial con paginación por cursor (Fase 13): el query string viaja tal cual y lo valida pedidos.
  // El administrador ve los de toda la plataforma (Fase 16).
  { metodo: 'GET', patron: /^\/api\/pedidos$/, servicio: 'pedidos', destino: () => '/pedidos', acceso: ['CLIENTE', 'COMERCIO', 'ADMIN'] },
  // Métricas, resumen y activos van ANTES que /api/pedidos/{id}: si no, se tomarían por un id.
  { metodo: 'GET', patron: /^\/api\/pedidos\/metricas$/, servicio: 'pedidos', destino: () => '/pedidos/metricas', acceso: ['ADMIN'] },
  { metodo: 'GET', patron: /^\/api\/pedidos\/resumen$/, servicio: 'pedidos', destino: () => '/pedidos/resumen', acceso: ['COMERCIO'] },
  { metodo: 'GET', patron: /^\/api\/pedidos\/activos$/, servicio: 'pedidos', destino: () => '/pedidos/activos', acceso: ['COMERCIO'] },
  // El id solo admite letras, números y guiones: evita que "/api/pedidos/.." salga de /pedidos en el servicio.
  // De quién es cada pedido lo decide el servicio de pedidos (uno ajeno → 404): el cliente ve los suyos y el
  // comercio los de su negocio. El repartidor ve lo suyo en despacho.
  {
    metodo: 'GET',
    patron: /^\/api\/pedidos\/([A-Za-z0-9-]+)$/,
    servicio: 'pedidos',
    destino: (m) => `/pedidos/${m[1]}`,
    acceso: ['CLIENTE', 'COMERCIO', 'ADMIN'],
  },
  // Ciclo de vida (Fase 11): el comercio acepta, rechaza o marca listo un pedido de su negocio.
  {
    metodo: 'POST',
    patron: /^\/api\/pedidos\/([A-Za-z0-9-]+)\/(aceptar|rechazar|listo)$/,
    servicio: 'pedidos',
    destino: (m) => `/pedidos/${m[1]}/${m[2]}`,
    acceso: ['COMERCIO'],
  },
  // Saga del pedido: el cliente puede cancelar su pedido antes de pagarlo (si es suyo lo decide pedidos).
  {
    metodo: 'POST',
    patron: /^\/api\/pedidos\/([A-Za-z0-9-]+)\/cancelar$/,
    servicio: 'pedidos',
    destino: (m) => `/pedidos/${m[1]}/cancelar`,
    acceso: ['CLIENTE'],
  },
  // Calificaciones (Fase 20): el cliente califica su pedido entregado; la lee él o un ADMIN (pedidos decide si es suyo).
  {
    metodo: 'POST',
    patron: /^\/api\/pedidos\/([A-Za-z0-9-]+)\/calificacion$/,
    servicio: 'pedidos',
    destino: (m) => `/pedidos/${m[1]}/calificacion`,
    acceso: ['CLIENTE'],
  },
  {
    metodo: 'GET',
    patron: /^\/api\/pedidos\/([A-Za-z0-9-]+)\/calificacion$/,
    servicio: 'pedidos',
    destino: (m) => `/pedidos/${m[1]}/calificacion`,
    acceso: ['CLIENTE', 'ADMIN'],
  },
  // Directorio público de comercios (usuarios): dónde se puede pedir.
  { metodo: 'GET', patron: /^\/api\/comercios$/, servicio: 'usuarios', destino: () => '/comercios', acceso: 'publica' },
  // Catálogo: el menú es público (con caché en el servicio); administrar productos es solo de COMERCIO,
  // y de quién es cada producto lo decide el servicio de catálogo (uno ajeno → 404).
  {
    metodo: 'GET',
    patron: /^\/api\/comercios\/([A-Za-z0-9-]+)\/productos$/,
    servicio: 'catalogo',
    destino: (m) => `/comercios/${m[1]}/productos`,
    acceso: 'publica',
  },
  // Horario semanal (Fase 14): quién está abierto es público; cada comercio carga el suyo.
  { metodo: 'GET', patron: /^\/api\/comercios\/horarios$/, servicio: 'catalogo', destino: () => '/comercios/horarios', acceso: 'publica' },
  { metodo: 'GET', patron: /^\/api\/comercios\/me\/horario$/, servicio: 'catalogo', destino: () => '/comercios/me/horario', acceso: ['COMERCIO'] },
  { metodo: 'PUT', patron: /^\/api\/comercios\/me\/horario$/, servicio: 'catalogo', destino: () => '/comercios/me/horario', acceso: ['COMERCIO'] },
  // Fotos (Fase 18): el gateway solo pasa los pedidos de pase y de confirmación; los archivos los sube la app
  // directo al almacenamiento con las URLs prefirmadas. Cuál producto es de quién lo decide catálogo (ajeno → 404).
  { metodo: 'GET', patron: /^\/api\/comercios\/fotos$/, servicio: 'catalogo', destino: () => '/comercios/fotos', acceso: 'publica' },
  // Promedio de estrellas de cada comercio (Fase 20): público, como el horario y las fotos.
  { metodo: 'GET', patron: /^\/api\/comercios\/calificaciones$/, servicio: 'catalogo', destino: () => '/comercios/calificaciones', acceso: 'publica' },
  { metodo: 'POST', patron: /^\/api\/comercios\/me\/foto\/subida$/, servicio: 'catalogo', destino: () => '/comercios/me/foto/subida', acceso: ['COMERCIO'] },
  { metodo: 'PUT', patron: /^\/api\/comercios\/me\/foto$/, servicio: 'catalogo', destino: () => '/comercios/me/foto', acceso: ['COMERCIO'] },
  { metodo: 'DELETE', patron: /^\/api\/comercios\/me\/foto$/, servicio: 'catalogo', destino: () => '/comercios/me/foto', acceso: ['COMERCIO'] },
  {
    metodo: 'POST',
    patron: /^\/api\/productos\/([A-Za-z0-9-]+)\/foto\/subida$/,
    servicio: 'catalogo',
    destino: (m) => `/productos/${m[1]}/foto/subida`,
    acceso: ['COMERCIO'],
  },
  { metodo: 'PUT', patron: /^\/api\/productos\/([A-Za-z0-9-]+)\/foto$/, servicio: 'catalogo', destino: (m) => `/productos/${m[1]}/foto`, acceso: ['COMERCIO'] },
  { metodo: 'DELETE', patron: /^\/api\/productos\/([A-Za-z0-9-]+)\/foto$/, servicio: 'catalogo', destino: (m) => `/productos/${m[1]}/foto`, acceso: ['COMERCIO'] },
  // Búsqueda en todos los comercios (Fase 17): pública. El query string (?q=...&limite=...) viaja tal cual y lo valida catálogo.
  { metodo: 'GET', patron: /^\/api\/productos\/buscar$/, servicio: 'catalogo', destino: () => '/productos/buscar', acceso: 'publica' },
  { metodo: 'POST', patron: /^\/api\/productos$/, servicio: 'catalogo', destino: () => '/productos', acceso: ['COMERCIO'] },
  {
    metodo: 'PATCH',
    patron: /^\/api\/productos\/([A-Za-z0-9-]+)$/,
    servicio: 'catalogo',
    destino: (m) => `/productos/${m[1]}`,
    acceso: ['COMERCIO'],
  },
  {
    metodo: 'DELETE',
    patron: /^\/api\/productos\/([A-Za-z0-9-]+)$/,
    servicio: 'catalogo',
    destino: (m) => `/productos/${m[1]}`,
    acceso: ['COMERCIO'],
  },
  // Notificaciones: cualquier rol lee SUS avisos; de quién es cada aviso lo decide el servicio (uno ajeno → 404).
  // El query string (?estado=...&limite=...) viaja tal cual: lo valida el servicio contra su contrato.
  { metodo: 'GET', patron: /^\/api\/notificaciones$/, servicio: 'notificaciones', destino: () => '/notificaciones', acceso: TODOS },
  {
    metodo: 'PUT',
    patron: /^\/api\/notificaciones\/([A-Za-z0-9-]+)\/leida$/,
    servicio: 'notificaciones',
    destino: (m) => `/notificaciones/${m[1]}/leida`,
    acceso: TODOS,
  },
  // Push (Fase 19): el celular de cada cliente o repartidor y qué avisos suenan. El comercio usa el panel web.
  { metodo: 'POST', patron: /^\/api\/notificaciones\/dispositivos$/, servicio: 'notificaciones', destino: () => '/notificaciones/dispositivos', acceso: ['CLIENTE', 'REPARTIDOR'] },
  {
    metodo: 'DELETE',
    // El token llega codificado para URL (ExponentPushToken%5B...%5D) y se reenvía igual: lo valida notificaciones.
    patron: /^\/api\/notificaciones\/dispositivos\/([A-Za-z0-9%_\-[\]]+)$/,
    servicio: 'notificaciones',
    destino: (m) => `/notificaciones/dispositivos/${m[1]}`,
    acceso: ['CLIENTE', 'REPARTIDOR'],
  },
  { metodo: 'GET', patron: /^\/api\/notificaciones\/preferencias$/, servicio: 'notificaciones', destino: () => '/notificaciones/preferencias', acceso: ['CLIENTE', 'REPARTIDOR'] },
  { metodo: 'PUT', patron: /^\/api\/notificaciones\/preferencias$/, servicio: 'notificaciones', destino: () => '/notificaciones/preferencias', acceso: ['CLIENTE', 'REPARTIDOR'] },
  // Despacho: ubicaciones, asignación y seguimiento. Quién puede ver cada pedido lo decide despacho (ajeno → 404).
  { metodo: 'PUT', patron: /^\/api\/repartidores\/me\/ubicacion$/, servicio: 'despacho', destino: () => '/repartidores/me/ubicacion', acceso: ['REPARTIDOR'] },
  { metodo: 'GET', patron: /^\/api\/repartidores\/me\/asignacion$/, servicio: 'despacho', destino: () => '/repartidores/me/asignacion', acceso: ['REPARTIDOR'] },
  // Su promedio de estrellas (Fase 20).
  { metodo: 'GET', patron: /^\/api\/repartidores\/me\/calificacion$/, servicio: 'despacho', destino: () => '/repartidores/me/calificacion', acceso: ['REPARTIDOR'] },
  { metodo: 'GET', patron: /^\/api\/repartidores\/cercanos$/, servicio: 'despacho', destino: () => '/repartidores/cercanos', acceso: ['ADMIN'] },
  { metodo: 'GET', patron: /^\/api\/repartidores\/conectados$/, servicio: 'despacho', destino: () => '/repartidores/conectados', acceso: ['ADMIN'] },
  { metodo: 'PUT', patron: /^\/api\/comercios\/me\/ubicacion$/, servicio: 'despacho', destino: () => '/comercios/me/ubicacion', acceso: ['COMERCIO'] },
  // Cotización de envío (Fase 14): firmada por despacho, vence en 10 minutos; pedidos la verifica.
  { metodo: 'POST', patron: /^\/api\/cotizaciones\/envio$/, servicio: 'despacho', destino: () => '/cotizaciones/envio', acceso: ['CLIENTE'] },
  {
    metodo: 'GET',
    patron: /^\/api\/pedidos\/([A-Za-z0-9-]+)\/seguimiento$/,
    servicio: 'despacho',
    destino: (m) => `/pedidos/${m[1]}/seguimiento`,
    acceso: ['CLIENTE', 'REPARTIDOR', 'ADMIN'],
  },
  // El repartidor asignado retira (solo si el comercio lo marcó listo) y después entrega: lo decide despacho.
  {
    metodo: 'PUT',
    patron: /^\/api\/pedidos\/([A-Za-z0-9-]+)\/(retirado|entregado)$/,
    servicio: 'despacho',
    destino: (m) => `/pedidos/${m[1]}/${m[2]}`,
    acceso: ['REPARTIDOR'],
  },
  // Cupones (Fase 22): el comercio y el ADMIN los gestionan (de quién es cada uno lo decide pedidos); el cliente
  // solo ve cuánto descuenta uno en su carrito. "validar" va antes de /{id}/desactivar, aunque no choquen.
  { metodo: 'GET', patron: /^\/api\/cupones$/, servicio: 'pedidos', destino: () => '/cupones', acceso: ['COMERCIO', 'ADMIN'] },
  { metodo: 'POST', patron: /^\/api\/cupones$/, servicio: 'pedidos', destino: () => '/cupones', acceso: ['COMERCIO', 'ADMIN'] },
  { metodo: 'POST', patron: /^\/api\/cupones\/validar$/, servicio: 'pedidos', destino: () => '/cupones/validar', acceso: ['CLIENTE'] },
  {
    metodo: 'POST',
    patron: /^\/api\/cupones\/([A-Za-z0-9-]+)\/desactivar$/,
    servicio: 'pedidos',
    destino: (m) => `/cupones/${m[1]}/desactivar`,
    acceso: ['COMERCIO', 'ADMIN'],
  },
  // Pagos: solo el cliente paga (con Idempotency-Key, que el proxy reenvía). De quién es cada pago lo decide pagos.
  { metodo: 'POST', patron: /^\/api\/pagos$/, servicio: 'pagos', destino: () => '/pagos', acceso: ['CLIENTE'] },
  // Propinas (Fase 20): el cliente la deja (con Idempotency-Key); el repartidor ve las suyas.
  // Van antes de /api/pagos/{id} para que "propinas" no se tome por un id.
  { metodo: 'POST', patron: /^\/api\/pagos\/propinas$/, servicio: 'pagos', destino: () => '/pagos/propinas', acceso: ['CLIENTE'] },
  { metodo: 'GET', patron: /^\/api\/pagos\/propinas\/recibidas$/, servicio: 'pagos', destino: () => '/pagos/propinas/recibidas', acceso: ['REPARTIDOR'] },
  // Libro contable (Fase 21): el repartidor ve sus ganancias; el ADMIN, el reporte y las reversas.
  // El query string (?dias=, ?desde=&hasta=) viaja tal cual y lo valida pagos.
  { metodo: 'GET', patron: /^\/api\/ganancias\/me$/, servicio: 'pagos', destino: () => '/ganancias/me', acceso: ['REPARTIDOR'] },
  { metodo: 'GET', patron: /^\/api\/ganancias\/reporte$/, servicio: 'pagos', destino: () => '/ganancias/reporte', acceso: ['ADMIN'] },
  {
    metodo: 'POST',
    patron: /^\/api\/ganancias\/asientos\/([A-Za-z0-9-]+)\/reversa$/,
    servicio: 'pagos',
    destino: (m) => `/ganancias/asientos/${m[1]}/reversa`,
    acceso: ['ADMIN'],
  },
  {
    metodo: 'GET',
    patron: /^\/api\/pagos\/([A-Za-z0-9-]+)$/,
    servicio: 'pagos',
    destino: (m) => `/pagos/${m[1]}`,
    acceso: ['CLIENTE', 'ADMIN'],
  },
  // Torre de control (Fase 16): mensajes fallidos de las DLQ y auditoría. Solo ADMIN.
  { metodo: 'GET', patron: /^\/api\/operaciones\/mensajes-fallidos$/, servicio: 'operaciones', destino: () => '/operaciones/mensajes-fallidos', acceso: ['ADMIN'] },
  {
    metodo: 'GET',
    patron: /^\/api\/operaciones\/mensajes-fallidos\/([A-Za-z0-9-]+)$/,
    servicio: 'operaciones',
    destino: (m) => `/operaciones/mensajes-fallidos/${m[1]}`,
    acceso: ['ADMIN'],
  },
  {
    metodo: 'POST',
    patron: /^\/api\/operaciones\/mensajes-fallidos\/([A-Za-z0-9-]+)\/(reprocesar|descartar)$/,
    servicio: 'operaciones',
    destino: (m) => `/operaciones/mensajes-fallidos/${m[1]}/${m[2]}`,
    acceso: ['ADMIN'],
  },
  { metodo: 'GET', patron: /^\/api\/operaciones\/auditoria$/, servicio: 'operaciones', destino: () => '/operaciones/auditoria', acceso: ['ADMIN'] },
];

export function buscarRuta(metodo: string, path: string): { ruta: Ruta; captura: RegExpMatchArray } | undefined {
  for (const ruta of RUTAS) {
    if (ruta.metodo !== metodo) continue;
    const captura = path.match(ruta.patron);
    if (captura) return { ruta, captura };
  }
  return undefined;
}
