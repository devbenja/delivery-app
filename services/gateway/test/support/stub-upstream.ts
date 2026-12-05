// Un "servicio falso": registra cada solicitud que recibe y responde lo que el test le indique.
// Sirve para comprobar QUÉ le llega al servicio de atrás (o que no le llegó nada).
import { createServer, IncomingHttpHeaders, Server } from 'node:http';
import { AddressInfo } from 'node:net';

export interface SolicitudRecibida {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: unknown;
}

export interface RespuestaStub {
  status: number;
  headers?: Record<string, string>;
  body?: unknown;
  /** Demora antes de responder (para simular un servicio lento). */
  demoraMs?: number;
}

export class StubUpstream {
  readonly recibidas: SolicitudRecibida[] = [];
  private respuesta: RespuestaStub = { status: 200, body: { ok: true } };
  private server!: Server;
  url = '';

  async iniciar(): Promise<this> {
    this.server = createServer((req, res) => {
      const partes: Buffer[] = [];
      req.on('data', (c: Buffer) => partes.push(c));
      req.on('end', () => {
        const texto = Buffer.concat(partes).toString();
        this.recibidas.push({ method: req.method!, url: req.url!, headers: req.headers, body: texto ? JSON.parse(texto) : undefined });
        const { status, headers = {}, body, demoraMs = 0 } = this.respuesta;
        setTimeout(() => {
          if (res.destroyed) return;
          res.writeHead(status, { 'content-type': 'application/json', ...headers });
          res.end(body === undefined ? undefined : JSON.stringify(body));
        }, demoraMs);
      });
    });
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }

  responder(respuesta: RespuestaStub) {
    this.respuesta = respuesta;
  }

  reiniciar() {
    this.recibidas.length = 0;
    this.respuesta = { status: 200, body: { ok: true } };
  }

  async detener() {
    this.server.closeAllConnections();
    await new Promise<void>((r) => this.server.close(() => r()));
  }
}
