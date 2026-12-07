// El "marcapáginas" del historial (contracts/api/pedidos.openapi.yaml v0.5.0, GET /pedidos).
// Guarda dónde terminó la página: la hora y el id del último pedido entregado. La página siguiente empieza
// justo después de ese par, así que los pedidos nuevos que lleguen mientras tanto no corren nada.
// Para la app es opaco: lo recibe y lo devuelve, sin armarlo ni leerlo.

export interface Marcapaginas {
  creadoEn: Date;
  id: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function codificarCursor({ creadoEn, id }: Marcapaginas): string {
  return Buffer.from(JSON.stringify({ c: creadoEn.toISOString(), i: id })).toString('base64url');
}

/** El cursor que mandó la app, o `null` si no es uno que hayamos emitido (roto, inventado o con datos falsos). */
export function decodificarCursor(cursor: string): Marcapaginas | null {
  try {
    const { c, i } = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { c?: unknown; i?: unknown };
    if (typeof c !== 'string' || typeof i !== 'string' || !UUID.test(i)) return null;
    const creadoEn = new Date(c);
    // Tiene que ser exactamente una fecha ISO como las que emitimos (no "ayer", no "2026").
    if (Number.isNaN(creadoEn.getTime()) || creadoEn.toISOString() !== c) return null;
    return { creadoEn, id: i };
  } catch {
    return null;
  }
}
