// La lógica del tablero "Pedidos en curso", sin pantalla: qué columnas hay, en qué orden y qué va en cada una.
// El orden es el de la máquina de estados (contracts/api/pedidos.openapi.yaml v0.4.0): como un semáforo,
// un pedido solo avanza de una columna a la siguiente.

export const ETAPAS = [
  { estado: 'CONFIRMADO', titulo: 'Nuevos', detalle: 'Pagados, esperan tu OK' },
  { estado: 'EN_PREPARACION', titulo: 'En preparación', detalle: 'Los estás cocinando' },
  { estado: 'LISTO_PARA_RETIRO', titulo: 'Listos', detalle: 'Esperan al repartidor' },
  { estado: 'EN_CAMINO', titulo: 'En camino', detalle: 'El repartidor ya lo lleva' },
] as const;

export type EstadoEnCurso = (typeof ETAPAS)[number]['estado'];

/** Reparte los pedidos en las cuatro columnas, respetando el orden en que llegan. Lo que no está en curso queda afuera. */
export function agruparPorEtapa<P extends { estado: string }>(pedidos: P[]): Record<EstadoEnCurso, P[]> {
  const grupos = Object.fromEntries(ETAPAS.map((e) => [e.estado, [] as P[]])) as Record<EstadoEnCurso, P[]>;
  for (const p of pedidos) {
    if (p.estado in grupos) grupos[p.estado as EstadoEnCurso].push(p);
  }
  return grupos;
}

/** "recién", "hace 7 min", "hace 1 h 15 min", "hace 2 h": cuánto hace que entró el pedido. */
export function haceCuanto(iso: string, ahora = Date.now()): string {
  const minutos = Math.floor((ahora - Date.parse(iso)) / 60_000);
  if (minutos < 1) return 'recién';
  if (minutos < 60) return `hace ${minutos} min`;
  const horas = Math.floor(minutos / 60);
  const resto = minutos % 60;
  return resto ? `hace ${horas} h ${resto} min` : `hace ${horas} h`;
}
