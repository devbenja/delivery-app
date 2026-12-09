// Un cliente S3 mínimo (Fase 18, docs/adr/014-fotos.md): firma AWS Signature Version 4 con node:crypto.
// Sirve con MinIO, con AWS S3 y con cualquier almacenamiento compatible (R2, Garage…). Solo lo que usa catálogo:
// crear el bucket, firmar subidas (URL prefirmada) y mirar, leer el comienzo o borrar un objeto.
import { createHash, createHmac } from 'node:crypto';

export interface ConfigS3 {
  /** Dónde lo llama el servicio (red interna). */
  endpoint: string;
  /** Dónde lo llaman las apps: las URLs prefirmadas y las de las fotos se arman con esta. */
  endpointPublico: string;
  region: string;
  bucket: string;
  accessKey: string;
  secretKey: string;
}

/** Error de S3 con el código HTTP y el cuerpo (XML) de la respuesta. */
export class ErrorS3 extends Error {
  readonly status: number;
  readonly detalle: string;

  constructor(status: number, detalle: string) {
    super(`S3 respondió ${status}: ${detalle.slice(0, 300)}`);
    this.status = status;
    this.detalle = detalle;
  }
}

const sha256 = (dato: string | Buffer) => createHash('sha256').update(dato).digest('hex');
const hmac = (clave: string | Buffer, dato: string) => createHmac('sha256', clave).update(dato).digest();

/** Codificación de URI de SigV4 (RFC 3986): solo letras, números y `-_.~` quedan tal cual. */
const codificar = (texto: string) => encodeURIComponent(texto).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** 20261207T153000Z y 20261207 (el "día" de la credencial). */
function marcas(ahora: Date) {
  const amz = ahora.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  return { amz, dia: amz.slice(0, 8) };
}

export class ClienteS3 {
  private readonly c: ConfigS3;

  constructor(config: ConfigS3) {
    this.c = config;
  }

  /** La URL pública (de lectura) de un objeto. */
  urlPublica(clave: string): string {
    return `${this.c.endpointPublico.replace(/\/$/, '')}/${this.c.bucket}/${this.ruta(clave)}`;
  }

  /**
   * Una URL prefirmada para subir UN objeto con PUT: el pase temporal para la bodega.
   * Las cabeceras firmadas (`content-type`, `content-length`, `cache-control`) son parte del pase: si la app manda
   * otro tipo u otro tamaño, S3 rechaza la subida. Vence en `segundos`.
   */
  prefirmarSubida(
    clave: string,
    cabeceras: { tipo: string; bytes: number; cacheControl: string },
    segundos: number,
    ahora = new Date(),
  ): { url: string; cabeceras: Record<string, string> } {
    const base = new URL(this.c.endpointPublico);
    const { amz, dia } = marcas(ahora);
    const alcance = `${dia}/${this.c.region}/s3/aws4_request`;
    const firmadas: Record<string, string> = {
      'cache-control': cabeceras.cacheControl,
      'content-length': String(cabeceras.bytes),
      'content-type': cabeceras.tipo,
      host: base.host,
    };
    const nombres = Object.keys(firmadas).sort().join(';');
    const query: Record<string, string> = {
      'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
      'X-Amz-Credential': `${this.c.accessKey}/${alcance}`,
      'X-Amz-Date': amz,
      'X-Amz-Expires': String(segundos),
      'X-Amz-SignedHeaders': nombres,
    };
    const path = `/${this.c.bucket}/${this.ruta(clave)}`;
    const firma = this.firmar('PUT', path, query, firmadas, 'UNSIGNED-PAYLOAD', amz, alcance);
    const qs = this.query({ ...query, 'X-Amz-Signature': firma });
    // `host` y `content-length` los pone el navegador solo; las otras dos las manda la app tal cual.
    return { url: `${base.origin}${path}?${qs}`, cabeceras: { 'content-type': cabeceras.tipo, 'cache-control': cabeceras.cacheControl } };
  }

  /** Tamaño y tipo de un objeto, o null si no existe. */
  async mirar(clave: string): Promise<{ bytes: number; tipo: string | null; cacheControl: string | null } | null> {
    const res = await this.pedir('HEAD', `/${this.c.bucket}/${this.ruta(clave)}`);
    if (res.status === 404) return null;
    await this.exigirOk(res);
    return { bytes: Number(res.headers.get('content-length')), tipo: res.headers.get('content-type'), cacheControl: res.headers.get('cache-control') };
  }

  /** Los primeros `n` bytes de un objeto (para revisar su "firma" de formato), o null si no existe. */
  async leerInicio(clave: string, n: number): Promise<Buffer | null> {
    const res = await this.pedir('GET', `/${this.c.bucket}/${this.ruta(clave)}`, {}, { range: `bytes=0-${n - 1}` });
    if (res.status === 404) return null;
    await this.exigirOk(res);
    return Buffer.from(await res.arrayBuffer());
  }

  /** Borra un objeto. Borrar uno que no existe no es error (S3 responde 204 igual). */
  async borrar(clave: string): Promise<void> {
    await this.exigirOk(await this.pedir('DELETE', `/${this.c.bucket}/${this.ruta(clave)}`));
  }

  /**
   * Crea el bucket si no existe y deja que cualquiera LEA sus objetos (las fotos son públicas, como el menú).
   * Nadie puede listar el bucket ni escribir sin un pase firmado.
   */
  async prepararBucket(): Promise<void> {
    const raiz = `/${this.c.bucket}`;
    const existe = await this.pedir('HEAD', raiz);
    if (existe.status === 404) await this.exigirOk(await this.pedir('PUT', raiz));
    else await this.exigirOk(existe);

    const politica = JSON.stringify({
      Version: '2012-10-17',
      Statement: [{ Effect: 'Allow', Principal: { AWS: ['*'] }, Action: ['s3:GetObject'], Resource: [`arn:aws:s3:::${this.c.bucket}/*`] }],
    });
    await this.exigirOk(await this.pedir('PUT', raiz, { policy: '' }, { 'content-type': 'application/json' }, politica));
  }

  // ───────────── firma SigV4 ─────────────

  private ruta(clave: string) {
    return clave.split('/').map(codificar).join('/');
  }

  private query(params: Record<string, string>) {
    return Object.keys(params)
      .sort()
      .map((k) => `${codificar(k)}=${codificar(params[k])}`)
      .join('&');
  }

  private firmar(metodo: string, path: string, query: Record<string, string>, cabeceras: Record<string, string>, hashCuerpo: string, amz: string, alcance: string) {
    const nombres = Object.keys(cabeceras).sort();
    const pedido = [
      metodo,
      path,
      this.query(query),
      nombres.map((n) => `${n}:${cabeceras[n].trim()}\n`).join(''),
      nombres.join(';'),
      hashCuerpo,
    ].join('\n');
    const aFirmar = ['AWS4-HMAC-SHA256', amz, alcance, sha256(pedido)].join('\n');
    const [dia] = alcance.split('/');
    const clave = hmac(hmac(hmac(hmac(`AWS4${this.c.secretKey}`, dia), this.c.region), 's3'), 'aws4_request');
    return createHmac('sha256', clave).update(aFirmar).digest('hex');
  }

  /** Un pedido firmado en la cabecera Authorization (lo que hace el servicio, no las apps). */
  private async pedir(metodo: string, path: string, query: Record<string, string> = {}, extra: Record<string, string> = {}, cuerpo?: string): Promise<Response> {
    const base = new URL(this.c.endpoint);
    const { amz, dia } = marcas(new Date());
    const alcance = `${dia}/${this.c.region}/s3/aws4_request`;
    const hashCuerpo = sha256(cuerpo ?? '');
    const cabeceras: Record<string, string> = { ...extra, host: base.host, 'x-amz-content-sha256': hashCuerpo, 'x-amz-date': amz };
    const firma = this.firmar(metodo, path, query, cabeceras, hashCuerpo, amz, alcance);
    const nombres = Object.keys(cabeceras).sort().join(';');
    const qs = this.query(query);
    const { host: _host, ...enviar } = cabeceras; // `host` lo pone fetch, igual al de la URL
    return fetch(`${base.origin}${path}${qs ? `?${qs}` : ''}`, {
      method: metodo,
      headers: { ...enviar, authorization: `AWS4-HMAC-SHA256 Credential=${this.c.accessKey}/${alcance}, SignedHeaders=${nombres}, Signature=${firma}` },
      ...(cuerpo !== undefined ? { body: cuerpo } : {}),
    });
  }

  private async exigirOk(res: Response) {
    if (!res.ok) throw new ErrorS3(res.status, res.status === 404 && !res.body ? '' : await res.text());
  }
}
