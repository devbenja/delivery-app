// Revisa que los contratos de /contracts estén sanos antes de que CI deje pasar un cambio.
// Es el "corrector ortográfico" de los YAML: no prueba que el código los cumpla (eso lo hacen los tests de cada
// servicio), sino que el contrato en sí no tenga errores que nadie vería hasta que algo falle en producción.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import { parseDocument } from 'yaml';

export interface Hallazgo {
  /** Ruta relativa a la carpeta de contratos, con `/` (p. ej. `api/pedidos.openapi.yaml`). */
  archivo: string;
  /** Dónde dentro del YAML, con puntos (p. ej. `paths./pedidos.get.responses.200`). Vacío si es del archivo entero. */
  ubicacion: string;
  mensaje: string;
}

const SEMVER = /^\d+\.\d+\.\d+$/;
const METODOS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'] as const;
/** Base ficticia para que Ajv resuelva `./otro.yaml#/...` como resuelve un navegador una URL relativa. */
const BASE = 'https://contratos.local/';

type Doc = Record<string, unknown>;

/** Lee `contracts/<carpeta>/<archivo>` ya parseado. Para tests que comparan el código con el contrato. */
export function documentoContrato(carpeta: 'api' | 'events', archivo: string, raiz = buscarRaiz()): unknown {
  return parseDocument(readFileSync(path.join(raiz, carpeta, archivo), 'utf8')).toJS();
}

function buscarRaiz(): string {
  let dir = __dirname;
  for (;;) {
    const candidato = path.join(dir, 'contracts');
    try {
      readdirSync(path.join(candidato, 'api'));
      return candidato;
    } catch {
      const padre = path.dirname(dir);
      if (padre === dir) throw new Error('No se encontró la carpeta /contracts del monorepo');
      dir = padre;
    }
  }
}

/** Revisa todos los `*.yaml` de `<raiz>/api` y `<raiz>/events`. Devuelve la lista de problemas (vacía = todo sano). */
export function revisarContratos(raiz: string): Hallazgo[] {
  const hallazgos: Hallazgo[] = [];
  const docs = new Map<string, Doc>();
  /** Los que no se pudieron leer: ya se informaron, y las $ref hacia ellos no se cuentan de nuevo. */
  const rotos = new Set<string>();

  // 1. Que cada archivo sea YAML válido (sin claves repetidas, que el parser normal pisaría en silencio).
  for (const carpeta of ['api', 'events']) {
    for (const nombre of readdirSync(path.join(raiz, carpeta)).filter((n) => n.endsWith('.yaml')).sort()) {
      const archivo = `${carpeta}/${nombre}`;
      const texto = readFileSync(path.join(raiz, archivo), 'utf8');
      const doc = parseDocument(texto, { uniqueKeys: true });
      if (doc.errors.length) {
        for (const e of doc.errors) {
          // Se agrega la línea culpable tal cual, para entenderlo sin abrir el archivo (p. ej. qué clave se repite).
          const linea = e.linePos?.[0].line;
          const codigo = linea ? texto.split(/\r?\n/)[linea - 1]?.trim() : undefined;
          const donde = linea ? ` (línea ${linea}${codigo ? `: "${codigo}"` : ''})` : '';
          const motivo = e.message.split('\n')[0].replace(/ at line \d+, column \d+:?$/, '');
          hallazgos.push({ archivo, ubicacion: '', mensaje: `YAML inválido${donde}: ${motivo}` });
        }
        rotos.add(archivo);
        continue;
      }
      docs.set(archivo, (doc.toJS() ?? {}) as Doc);
    }
  }

  for (const [archivo, doc] of docs) {
    const agregar = (ubicacion: string, mensaje: string) => hallazgos.push({ archivo, ubicacion, mensaje });
    revisarEncabezado(archivo, doc, agregar);
    revisarReferencias(archivo, doc, docs, rotos, agregar);
    if (archivo.endsWith('.openapi.yaml')) revisarOperaciones(doc, agregar);
  }

  // 3. Que cada esquema sea JSON Schema válido (un `type: strin` pasa desapercibido hasta que valida mal).
  revisarEsquemas(docs, hallazgos);
  return hallazgos;
}

function revisarEncabezado(archivo: string, doc: Doc, agregar: (u: string, m: string) => void) {
  if (archivo.endsWith('.openapi.yaml') && !/^3\.1\.\d+$/.test(String(doc.openapi))) {
    agregar('openapi', `se esperaba OpenAPI 3.1 (dice ${JSON.stringify(doc.openapi)})`);
  }
  if (archivo.endsWith('.asyncapi.yaml') && !/^3\.0\.\d+$/.test(String(doc.asyncapi))) {
    agregar('asyncapi', `se esperaba AsyncAPI 3.0 (dice ${JSON.stringify(doc.asyncapi)})`);
  }
  const info = (doc.info ?? {}) as Doc;
  if (!info.title) agregar('info', 'falta info.title');
  if (!SEMVER.test(String(info.version))) agregar('info.version', `info.version debe ser x.y.z (dice ${JSON.stringify(info.version)})`);
}

/** 2. Que cada `$ref` apunte a algo que existe, en el mismo archivo o en otro. */
function revisarReferencias(archivo: string, doc: Doc, docs: Map<string, Doc>, rotos: Set<string>, agregar: (u: string, m: string) => void) {
  recorrer(doc, [], (ref, ubicacion) => {
    const [archivoRef, puntero = ''] = ref.split('#');
    const destino = archivoRef ? path.posix.normalize(path.posix.join(path.posix.dirname(archivo), archivoRef)) : archivo;
    if (rotos.has(destino)) return;
    const docDestino = docs.get(destino);
    if (!docDestino) return agregar(ubicacion, `$ref a un archivo que no existe: ${ref}`);
    if (resolver(docDestino, puntero) === undefined) agregar(ubicacion, `$ref a algo que no existe: ${ref}`);
  });
}

function recorrer(nodo: unknown, camino: string[], alRef: (ref: string, ubicacion: string) => void) {
  if (Array.isArray(nodo)) return nodo.forEach((n, i) => recorrer(n, [...camino, String(i)], alRef));
  if (!nodo || typeof nodo !== 'object') return;
  for (const [clave, valor] of Object.entries(nodo)) {
    if (clave === '$ref' && typeof valor === 'string') alRef(valor, camino.join('.'));
    else recorrer(valor, [...camino, clave], alRef);
  }
}

/** Puntero JSON (`/components/schemas/Pedido`) → el nodo, o `undefined`. */
function resolver(doc: unknown, puntero: string): unknown {
  let actual = doc;
  for (const parte of puntero.split('/').filter(Boolean)) {
    const clave = decodeURIComponent(parte).replace(/~1/g, '/').replace(/~0/g, '~');
    if (!actual || typeof actual !== 'object' || !(clave in actual)) return undefined;
    actual = (actual as Record<string, unknown>)[clave];
  }
  return actual;
}

function revisarOperaciones(doc: Doc, agregar: (u: string, m: string) => void) {
  const ids = new Set<string>();
  for (const [ruta, item] of Object.entries((doc.paths ?? {}) as Record<string, Doc>)) {
    for (const metodo of METODOS) {
      const op = item?.[metodo] as Doc | undefined;
      if (!op) continue;
      const donde = `paths.${ruta}.${metodo}`;
      if (!op.responses || Object.keys(op.responses as object).length === 0) {
        agregar(donde, `${metodo.toUpperCase()} ${ruta} no declara responses`);
      }
      if (typeof op.operationId === 'string') {
        if (ids.has(op.operationId)) agregar(`${donde}.operationId`, `operationId "${op.operationId}" repetido`);
        ids.add(op.operationId);
      }
    }
  }
}

function revisarEsquemas(docs: Map<string, Doc>, hallazgos: Hallazgo[]) {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  const conComponentes = [...docs].filter(([, d]) => d.components && typeof d.components === 'object');
  // Primero se registran todos (pueden referirse entre sí); después se compila cada esquema por separado.
  const registrados = new Set<string>();
  for (const [archivo, doc] of conComponentes) {
    try {
      ajv.addSchema({ $id: BASE + archivo, components: doc.components });
      registrados.add(archivo);
    } catch (e) {
      hallazgos.push({ archivo, ubicacion: 'components', mensaje: `esquemas inválidos: ${(e as Error).message}` });
    }
  }
  for (const [archivo, doc] of conComponentes) {
    if (!registrados.has(archivo)) continue;
    for (const nombre of Object.keys(((doc.components as Doc).schemas ?? {}) as Doc)) {
      try {
        ajv.compile({ $ref: `${BASE}${archivo}#/components/schemas/${nombre}` });
      } catch (e) {
        // Una $ref rota ya se informó arriba; acá solo interesa lo que es un esquema mal escrito.
        if (!/can't resolve reference/i.test((e as Error).message)) {
          hallazgos.push({ archivo, ubicacion: `components.schemas.${nombre}`, mensaje: `el esquema ${nombre} no es JSON Schema válido: ${(e as Error).message}` });
        }
      }
    }
  }
}
