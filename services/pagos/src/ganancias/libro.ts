// Las reglas del libro contable (docs/adr/017-libro-contable.md), sin base de datos: qué movimientos lleva cada
// asiento. Cada lista suma cero; la base lo vuelve a comprobar al confirmar (trigger "libro_cuadra").

export const CUENTA = {
  ENVIOS: 'PLATAFORMA:ENVIOS',
  COMISIONES: 'PLATAFORMA:COMISIONES',
  PROPINAS: 'PLATAFORMA:PROPINAS',
  repartidor: (id: string) => `REPARTIDOR:${id}`,
} as const;

export interface MovimientoNuevo {
  cuenta: string;
  montoCentavos: number;
}

/** La comisión de la plataforma sobre un envío, redondeada hacia arriba: el centavo del redondeo es de la plataforma. */
export function comisionDe(envioCentavos: number, pct: number): number {
  return Math.ceil((envioCentavos * pct) / 100);
}

/** ENTREGA: lo cobrado por el envío se reparte entre el repartidor y la comisión. Los movimientos en cero no se anotan. */
export function movimientosDeEntrega(envioCentavos: number, pct: number, repartidorId: string): MovimientoNuevo[] {
  const comision = comisionDe(envioCentavos, pct);
  return [
    { cuenta: CUENTA.ENVIOS, montoCentavos: -envioCentavos },
    { cuenta: CUENTA.repartidor(repartidorId), montoCentavos: envioCentavos - comision },
    { cuenta: CUENTA.COMISIONES, montoCentavos: comision },
  ].filter((m) => m.montoCentavos !== 0);
}

/** PROPINA: va completa al repartidor. */
export function movimientosDePropina(montoCentavos: number, repartidorId: string): MovimientoNuevo[] {
  return [
    { cuenta: CUENTA.PROPINAS, montoCentavos: -montoCentavos },
    { cuenta: CUENTA.repartidor(repartidorId), montoCentavos },
  ];
}

/** REVERSA: los mismos movimientos con el signo al revés. */
export function movimientosDeReversa(originales: MovimientoNuevo[]): MovimientoNuevo[] {
  return originales.map((m) => ({ cuenta: m.cuenta, montoCentavos: -m.montoCentavos }));
}

const ZONA = 'America/Managua';
const formatoDia = new Intl.DateTimeFormat('en-CA', { timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit' });

/** El día (YYYY-MM-DD) de un instante en la hora de Managua. */
export function diaEnManagua(d: Date): string {
  return formatoDia.format(d);
}

/** El día `n` días antes de `dia` (YYYY-MM-DD), contando en el calendario (sin horas). */
export function diasAntes(dia: string, n: number): string {
  const d = new Date(`${dia}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

/** ¿Es una fecha YYYY-MM-DD que existe? (2026-02-30 no.) */
export function esDiaValido(dia: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) return false;
  const d = new Date(`${dia}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === dia;
}

/** Cuántos días hay de `desde` a `hasta`, inclusive. */
export function diasEntre(desde: string, hasta: string): number {
  return Math.round((Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86_400_000) + 1;
}

export const ZONA_HORARIA = ZONA;
