// El directorio del edificio (src/rutas.ts) y su plano (contracts/api/gateway.openapi.yaml) tienen que decir lo mismo:
// cada operación del contrato existe en el gateway con los mismos roles, y el gateway no expone nada fuera del contrato.
// Si alguien agrega una ruta y se olvida del contrato (o al revés), CI lo frena acá.
import { documentoContrato } from '@delivery/shared';
import { RUTAS, buscarRuta, type Ruta } from '../src/rutas';

const METODOS = ['get', 'post', 'put', 'patch', 'delete'] as const;
const ID_DE_EJEMPLO = '0b7a5c3e-1f2d-4c8b-9a6e-5d4c3b2a1f0e';

interface Operacion {
  metodo: string;
  ruta: string;
  roles: string[] | 'publica';
}

const contrato = documentoContrato('api', 'gateway.openapi.yaml') as { paths: object };
const operaciones: Operacion[] = Object.entries(contrato.paths as Record<string, Record<string, { 'x-roles'?: string[] }>>).flatMap(
  ([ruta, item]) =>
    METODOS.filter((m) => item[m]).map((m) => ({ metodo: m.toUpperCase(), ruta, roles: item[m]['x-roles'] ?? ('publica' as const) })),
);

/** `/api/pedidos/{pedidoId}/aceptar` → `/api/pedidos/<uuid>/aceptar`: una ruta concreta para probar el directorio. */
const concreta = (ruta: string) => ruta.replace(/\{[^}]+\}/g, ID_DE_EJEMPLO);
const ordenados = (acceso: Ruta['acceso']) => (acceso === 'publica' ? acceso : [...acceso].sort());

describe('rutas del gateway vs contracts/api/gateway.openapi.yaml', () => {
  it('el contrato tiene operaciones', () => {
    expect(operaciones.length).toBeGreaterThan(20);
  });

  it.each(operaciones.map((o) => [`${o.metodo} ${o.ruta}`, o] as const))('%s existe con los mismos roles', (_nombre, o) => {
    const encontrada = buscarRuta(o.metodo, concreta(o.ruta));
    expect(encontrada, `el gateway no tiene ${o.metodo} ${o.ruta}`).toBeDefined();
    expect(ordenados(encontrada!.ruta.acceso)).toEqual(o.roles === 'publica' ? 'publica' : [...o.roles].sort());
  });

  it('el gateway no expone rutas que no estén en el contrato', () => {
    const usadas = new Set(operaciones.map((o) => buscarRuta(o.metodo, concreta(o.ruta))?.ruta));
    const sobrantes = RUTAS.filter((r) => !usadas.has(r)).map((r) => `${r.metodo} ${r.patron}`);
    expect(sobrantes).toEqual([]);
  });
});
