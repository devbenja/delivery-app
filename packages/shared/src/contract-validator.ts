// Valida datos contra los esquemas de /contracts: el YAML aprobado es la única fuente de verdad.
// Lo usan las APIs (para validar lo que entra) y los tests (para verificar que lo que sale cumple el contrato).
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import Ajv2020, { ErrorObject, ValidateFunction } from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import { parse } from 'yaml';

export interface ErrorDeCampo {
  campo: string;
  mensaje: string;
}

export type ResultadoValidacion = { ok: true } | { ok: false; errores: ErrorDeCampo[] };

/** Busca la carpeta `contracts` del monorepo subiendo desde este archivo. */
function encontrarContratos(): string {
  let dir = __dirname;
  for (;;) {
    const candidato = path.join(dir, 'contracts');
    if (existsSync(path.join(candidato, 'api')) && existsSync(path.join(candidato, 'events'))) return candidato;
    const padre = path.dirname(dir);
    if (padre === dir) throw new Error('No se encontró la carpeta /contracts del monorepo');
    dir = padre;
  }
}

/** `/items/0/cantidad` → `items[0].cantidad` */
function rutaLegible(instancePath: string, extra?: string): string {
  const partes = instancePath.split('/').filter(Boolean);
  if (extra) partes.push(extra);
  return partes.reduce((acc, p) => (/^\d+$/.test(p) ? `${acc}[${p}]` : acc ? `${acc}.${p}` : p), '');
}

function aErrorDeCampo(e: ErrorObject): ErrorDeCampo {
  if (e.keyword === 'required') {
    const falta = (e.params as { missingProperty: string }).missingProperty;
    return { campo: rutaLegible(e.instancePath, falta), mensaje: 'es obligatorio' };
  }
  if (e.keyword === 'additionalProperties') {
    const sobra = (e.params as { additionalProperty: string }).additionalProperty;
    return { campo: rutaLegible(e.instancePath, sobra), mensaje: 'no está permitido por el contrato' };
  }
  return { campo: rutaLegible(e.instancePath) || '(cuerpo)', mensaje: e.message ?? 'inválido' };
}

export class ContractValidator {
  private readonly ajv: Ajv2020;
  private readonly cache = new Map<string, ValidateFunction>();

  constructor(private readonly schemaId: string, components: unknown) {
    // strict: false porque los YAML incluyen palabras de documentación (example, description...) que no son de validación.
    this.ajv = new Ajv2020({ allErrors: true, strict: false });
    addFormats(this.ajv);
    this.ajv.addSchema({ $id: schemaId, components });
  }

  /** Valida `datos` contra `components.schemas.<nombre>` del contrato. */
  validar(nombre: string, datos: unknown): ResultadoValidacion {
    let fn = this.cache.get(nombre);
    if (!fn) {
      fn = this.ajv.compile({ $ref: `${this.schemaId}#/components/schemas/${nombre}` });
      this.cache.set(nombre, fn);
    }
    return fn(datos) ? { ok: true } : { ok: false, errores: (fn.errors ?? []).map(aErrorDeCampo) };
  }

  /**
   * Valida un valor suelto contra un esquema ad hoc (p. ej. un parámetro de ruta).
   * Pasa siempre el MISMO objeto `schema` (una constante): Ajv cachea por referencia.
   */
  validarValor(schema: object, datos: unknown, campo: string): ResultadoValidacion {
    const fn = this.ajv.compile(schema);
    if (fn(datos)) return { ok: true };
    return { ok: false, errores: (fn.errors ?? []).map((e) => ({ campo, mensaje: e.message ?? 'inválido' })) };
  }
}

const validadores = new Map<string, ContractValidator>();

function cargar(carpeta: 'api' | 'events', archivo: string, soloSchemas: boolean): ContractValidator {
  const clave = `${carpeta}/${archivo}`;
  let validador = validadores.get(clave);
  if (!validador) {
    const doc = parse(readFileSync(path.join(encontrarContratos(), carpeta, archivo), 'utf8'));
    validador = new ContractValidator(clave, soloSchemas ? { schemas: doc.components.schemas } : doc.components);
    validadores.set(clave, validador);
  }
  return validador;
}

/** Validador de un contrato OpenAPI de `contracts/api/` (p. ej. `pedidos.openapi.yaml`). */
export function contratoApi(archivo: string): ContractValidator {
  return cargar('api', archivo, false);
}

/** Validador de un contrato AsyncAPI de `contracts/events/` (p. ej. `pedidos.asyncapi.yaml`). */
export function contratoEventos(archivo: string): ContractValidator {
  return cargar('events', archivo, true);
}
