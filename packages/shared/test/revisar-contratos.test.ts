// El "corrector ortográfico" de los contratos: antes de que CI deje pasar un cambio, cada YAML de /contracts
// tiene que estar bien formado, apuntar a esquemas que existen y declarar esquemas JSON válidos.
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { revisarContratos } from '../src/revisar-contratos';

const OPENAPI_OK = `openapi: 3.1.0
info:
  title: Pedidos
  version: 0.4.0
paths:
  /pedidos/{id}:
    get:
      operationId: verPedido
      responses:
        '200':
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/Pedido'
components:
  schemas:
    Pedido:
      type: object
      required: [id]
      properties:
        id:
          type: string
          format: uuid
`;

const ASYNCAPI_OK = `asyncapi: 3.0.0
info:
  title: Eventos de pedidos
  version: 0.4.0
channels:
  pedidos:
    messages:
      creado:
        payload:
          $ref: '#/components/schemas/Creado'
components:
  schemas:
    Creado:
      type: object
      properties:
        pedido:
          $ref: '../api/pedidos.openapi.yaml#/components/schemas/Pedido'
`;

/** Arma una carpeta contracts/ de mentira con los archivos dados (ruta relativa → contenido). */
function carpeta(archivos: Record<string, string>): string {
  const raiz = mkdtempSync(path.join(tmpdir(), 'contratos-'));
  mkdirSync(path.join(raiz, 'api'));
  mkdirSync(path.join(raiz, 'events'));
  for (const [nombre, contenido] of Object.entries(archivos)) writeFileSync(path.join(raiz, nombre), contenido);
  return raiz;
}

const mensajes = (raiz: string) => revisarContratos(raiz).map((h) => `${h.archivo}: ${h.mensaje}`);

describe('revisarContratos', () => {
  it('contratos sanos (con referencias entre archivos) → sin hallazgos', () => {
    expect(revisarContratos(carpeta({ 'api/pedidos.openapi.yaml': OPENAPI_OK, 'events/pedidos.asyncapi.yaml': ASYNCAPI_OK }))).toEqual([]);
  });

  it('YAML roto o con claves repetidas', () => {
    const raiz = carpeta({
      'api/roto.openapi.yaml': 'openapi: 3.1.0\ninfo: [sin cerrar\n',
      'api/repetido.openapi.yaml': OPENAPI_OK.replace('  version: 0.4.0\n', '  version: 0.4.0\n  version: 0.5.0\n'),
    });
    const m = mensajes(raiz);
    expect(m.some((x) => x.startsWith('api/roto.openapi.yaml: YAML inválido'))).toBe(true);
    expect(m.some((x) => x.startsWith('api/repetido.openapi.yaml: YAML inválido') && /version/.test(x))).toBe(true);
  });

  it('un archivo roto se informa una vez: las $ref de otros archivos hacia él no suman ruido', () => {
    const raiz = carpeta({ 'api/pedidos.openapi.yaml': 'openapi: 3.1.0\ninfo: [sin cerrar\n', 'events/pedidos.asyncapi.yaml': ASYNCAPI_OK });
    expect(mensajes(raiz)).toEqual([expect.stringMatching(/^api\/pedidos\.openapi\.yaml: YAML inválido/)]);
  });

  it('versión de la especificación y del contrato', () => {
    const raiz = carpeta({
      'api/viejo.openapi.yaml': OPENAPI_OK.replace('openapi: 3.1.0', 'openapi: 3.0.3'),
      'events/sin-version.asyncapi.yaml': ASYNCAPI_OK.replace('  version: 0.4.0\n', '  version: uno\n').replace('../api/pedidos.openapi.yaml#', '#'),
    });
    expect(mensajes(raiz)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^api\/viejo\.openapi\.yaml: .*OpenAPI 3\.1/),
        expect.stringMatching(/^events\/sin-version\.asyncapi\.yaml: .*info\.version/),
      ]),
    );
  });

  it('una referencia a un esquema que no existe dice dónde está', () => {
    const raiz = carpeta({ 'api/pedidos.openapi.yaml': OPENAPI_OK.replace("'#/components/schemas/Pedido'", "'#/components/schemas/Pedidoo'") });
    const [h] = revisarContratos(raiz);
    expect(h).toMatchObject({ archivo: 'api/pedidos.openapi.yaml', ubicacion: 'paths./pedidos/{id}.get.responses.200.content.application/json.schema' });
    expect(h.mensaje).toMatch(/#\/components\/schemas\/Pedidoo/);
  });

  it('una referencia a otro archivo que no existe', () => {
    const raiz = carpeta({ 'events/pedidos.asyncapi.yaml': ASYNCAPI_OK });
    expect(mensajes(raiz)).toEqual([expect.stringMatching(/^events\/pedidos\.asyncapi\.yaml: .*\.\.\/api\/pedidos\.openapi\.yaml/)]);
  });

  it('un esquema JSON inválido (tipo mal escrito)', () => {
    const raiz = carpeta({ 'api/pedidos.openapi.yaml': OPENAPI_OK.replace('          type: string\n', '          type: strin\n') });
    expect(mensajes(raiz)).toEqual([expect.stringMatching(/^api\/pedidos\.openapi\.yaml: .*Pedido/)]);
  });

  it('operationId repetido y operación sin respuestas', () => {
    const doble = OPENAPI_OK.replace(
      '\ncomponents:',
      `
  /pedidos:
    post:
      operationId: verPedido
    get:
      operationId: listar
      responses:
        '200':
          description: ok
components:`,
    );
    const m = mensajes(carpeta({ 'api/pedidos.openapi.yaml': doble }));
    expect(m).toEqual(
      expect.arrayContaining([expect.stringMatching(/operationId "verPedido" repetido/), expect.stringMatching(/POST \/pedidos.*responses/)]),
    );
  });

  it('los contratos reales del monorepo están sanos', () => {
    expect(revisarContratos(path.resolve(__dirname, '../../../contracts'))).toEqual([]);
  });
});
