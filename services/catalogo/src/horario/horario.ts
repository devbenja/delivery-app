// El horario semanal de un comercio (contracts/api/catalogo.openapi.yaml v0.2.0, "Horario semanal").
// Funciones puras: no saben de la base ni de HTTP, así se prueban con cualquier fecha.
import type { ErrorDeCampo } from '@delivery/shared';

export const ZONA_HORARIA = 'America/Managua';
export const DIAS = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'] as const;
export type Dia = (typeof DIAS)[number];
export interface Franja {
  abre: string;
  cierra: string;
}
export type Semana = Record<Dia, Franja[]>;

export const semanaVacia = (): Semana => ({ lunes: [], martes: [], miercoles: [], jueves: [], viernes: [], sabado: [], domingo: [] });

/** "08:30" → 510. "24:00" → 1440. */
const minutos = (hora: string) => Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3, 5));

const DIA_DE: Record<string, Dia> = { Mon: 'lunes', Tue: 'martes', Wed: 'miercoles', Thu: 'jueves', Fri: 'viernes', Sat: 'sabado', Sun: 'domingo' };
const RELOJ_MANAGUA = new Intl.DateTimeFormat('en-US', { timeZone: ZONA_HORARIA, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/**
 * Qué día y qué minuto es en Managua en ese instante. Se pregunta a la base de zonas horarias (Intl) en vez de
 * restar 6 horas a mano: si Nicaragua volviera a usar horario de verano, esto seguiría bien.
 */
export function horaEnManagua(instante: Date): { dia: Dia; minuto: number } {
  const partes = Object.fromEntries(RELOJ_MANAGUA.formatToParts(instante).map((p) => [p.type, p.value]));
  return { dia: DIA_DE[partes.weekday], minuto: Number(partes.hour) * 60 + Number(partes.minute) };
}

/** ¿Abierto en ese instante? Abre a las `abre` en punto; a las `cierra` en punto ya está cerrado. */
export function abiertoEn(semana: Semana, instante: Date): boolean {
  const { dia, minuto } = horaEnManagua(instante);
  return semana[dia].some((f) => minutos(f.abre) <= minuto && minuto < minutos(f.cierra));
}

/** Las franjas de cada día, ordenadas por hora de apertura. */
export function ordenada(semana: Semana): Semana {
  const resultado = semanaVacia();
  for (const dia of DIAS) resultado[dia] = [...semana[dia]].sort((a, b) => minutos(a.abre) - minutos(b.abre)).map(({ abre, cierra }) => ({ abre, cierra }));
  return resultado;
}

/**
 * Lo que el esquema del contrato no puede expresar: que cada franja cierre después de abrir, y que las
 * franjas de un día no se pisen. (El formato HH:MM y que estén los 7 días ya los revisa el contrato.)
 */
export function problemasDeLaSemana(semana: Semana): ErrorDeCampo[] {
  const problemas: ErrorDeCampo[] = [];
  for (const dia of DIAS) {
    const franjas = semana[dia];
    let todasBien = true;
    franjas.forEach((f, i) => {
      if (minutos(f.cierra) <= minutos(f.abre)) {
        todasBien = false;
        problemas.push({ campo: `semana.${dia}[${i}]`, mensaje: 'cierra debe ser después de abre (una franja no cruza la medianoche)' });
      }
    });
    if (!todasBien) continue;
    const enOrden = ordenada(semana)[dia];
    if (enOrden.some((f, i) => i > 0 && minutos(f.abre) < minutos(enOrden[i - 1].cierra))) {
      problemas.push({ campo: `semana.${dia}`, mensaje: 'las franjas se pisan entre sí' });
    }
  }
  return problemas;
}
