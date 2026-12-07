// Abierto / Cerrado y la cotización de envío (Fase 14, docs/adr/010-cotizacion-de-envio.md).
// Lógica pura: se prueba con cualquier fecha, sin red.

/** Lo mismo que `Semana` en contracts/api/catalogo.openapi.yaml v0.2.0: horas de Managua, HH:MM. */
export type Dia = 'lunes' | 'martes' | 'miercoles' | 'jueves' | 'viernes' | 'sabado' | 'domingo';
export type Semana = Record<Dia, { abre: string; cierra: string }[]>;

const DIAS: Dia[] = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'];
const DIA_DE: Record<string, Dia> = { Mon: 'lunes', Tue: 'martes', Wed: 'miercoles', Thu: 'jueves', Fri: 'viernes', Sat: 'sabado', Sun: 'domingo' };
const NOMBRE: Record<Dia, string> = { lunes: 'lunes', martes: 'martes', miercoles: 'miércoles', jueves: 'jueves', viernes: 'viernes', sabado: 'sábado', domingo: 'domingo' };
const RELOJ = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Managua', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

const minutos = (hora: string) => Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3, 5));

/** Qué día y minuto es en Managua (el reloj del teléfono puede estar en otra zona horaria). */
function enManagua(instante: Date): { dia: number; minuto: number } {
  const p = Object.fromEntries(RELOJ.formatToParts(instante).map((x) => [x.type, x.value]));
  return { dia: DIAS.indexOf(DIA_DE[p.weekday]), minuto: Number(p.hour) * 60 + Number(p.minute) };
}

export interface Apertura {
  abierto: boolean;
  texto: string;
}

/** "Abierto · cierra a las 22:00", "Cerrado · abre mañana a las 08:00"… El backend decide igual al recibir el pedido. */
export function estadoDeApertura(semana: Semana | undefined, ahora = new Date()): Apertura {
  if (!semana) return { abierto: false, texto: 'Cerrado' };
  const { dia, minuto } = enManagua(ahora);
  const hoy = semana[DIAS[dia]];

  const actual = hoy.find((f) => minutos(f.abre) <= minuto && minuto < minutos(f.cierra));
  if (actual) {
    if (DIAS.every((d) => semana[d].some((f) => f.abre === '00:00' && f.cierra === '24:00'))) return { abierto: true, texto: 'Abierto las 24 horas' };
    return { abierto: true, texto: actual.cierra === '24:00' ? 'Abierto · cierra a la medianoche' : `Abierto · cierra a las ${actual.cierra}` };
  }

  const masTarde = [...hoy].sort((a, b) => minutos(a.abre) - minutos(b.abre)).find((f) => minutos(f.abre) > minuto);
  if (masTarde) return { abierto: false, texto: `Cerrado · abre hoy a las ${masTarde.abre}` };
  for (let dias = 1; dias <= 7; dias++) {
    const otro = DIAS[(dia + dias) % 7];
    const primera = [...semana[otro]].sort((a, b) => minutos(a.abre) - minutos(b.abre))[0];
    if (primera) return { abierto: false, texto: `Cerrado · abre ${dias === 1 ? 'mañana' : `el ${NOMBRE[otro]}`} a las ${primera.abre}` };
  }
  return { abierto: false, texto: 'Cerrado' };
}

/** Margen para que la cotización no venza mientras el pedido viaja al servidor. */
const MARGEN_MS = 30_000;

/** ¿Sirve todavía esta cotización? Si no, se pide otra antes de mandar el pedido. */
export const cotizacionVigente = (c: { vence_en: string }, ahora = new Date()): boolean => Date.parse(c.vence_en) - ahora.getTime() > MARGEN_MS;
