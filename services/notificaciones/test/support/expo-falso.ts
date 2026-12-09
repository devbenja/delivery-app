// Un Expo Push de mentira (Fase 19): responde como el de verdad (https://docs.expo.dev/push-notifications/sending-notifications/)
// y deja programar fallas por token. Así se prueban reintentos, recibos y tokens inválidos sin un celular.
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface MensajePush {
  to: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  sound?: string;
  priority?: string;
  channelId?: string;
}

type ErrorExpo = 'DeviceNotRegistered' | 'MessageRateExceeded' | 'MessageTooBig' | 'InvalidCredentials';

export interface ExpoFalso {
  /** La base que va en EXPO_PUSH_URL. */
  url: string;
  /** Cada POST /send recibido, en orden (una tanda por elemento). */
  tandas: MensajePush[][];
  /** Todos los mensajes recibidos, aplanados. */
  readonly mensajes: MensajePush[];
  /** Cada POST /getReceipts recibido (los ids pedidos). */
  pedidosDeRecibos: string[][];
  /** Las cabeceras de la última solicitud. */
  ultimasCabeceras: IncomingMessage['headers'];
  /** Las próximas `veces` solicitudes a /send responden este HTTP (500, 429, 400…). */
  fallarSend(status: number, veces?: number): void;
  /** Los tickets de este token salen con este error. */
  ticketConError(token: string, error: ErrorExpo): void;
  /** El recibo de los mensajes a este token sale con este error. */
  reciboConError(token: string, error: ErrorExpo): void;
  /** Los recibos de este token "todavía no están" (Expo no los devuelve). */
  reciboPendiente(token: string): void;
  limpiar(): void;
  cerrar(): Promise<void>;
}

export async function iniciarExpoFalso(): Promise<ExpoFalso> {
  let fallas: { status: number; veces: number } | null = null;
  const erroresTicket = new Map<string, ErrorExpo>();
  const erroresRecibo = new Map<string, ErrorExpo>();
  const recibosPendientes = new Set<string>();
  const tokenDeTicket = new Map<string, string>();

  const falso: Omit<ExpoFalso, 'url' | 'mensajes' | 'cerrar'> & { url: string } = {
    url: '',
    tandas: [],
    pedidosDeRecibos: [],
    ultimasCabeceras: {},
    fallarSend: (status, veces = 1) => (fallas = { status, veces }),
    ticketConError: (token, error) => erroresTicket.set(token, error),
    reciboConError: (token, error) => erroresRecibo.set(token, error),
    reciboPendiente: (token) => recibosPendientes.add(token),
    limpiar: () => {
      falso.tandas.length = 0;
      falso.pedidosDeRecibos.length = 0;
      fallas = null;
      erroresTicket.clear();
      erroresRecibo.clear();
      recibosPendientes.clear();
    },
  };

  const responder = (res: import('node:http').ServerResponse, status: number, cuerpo: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(cuerpo));
  };

  const servidor: Server = createServer(async (req, res) => {
    const partes: Buffer[] = [];
    for await (const p of req) partes.push(p as Buffer);
    const cuerpo = JSON.parse(Buffer.concat(partes).toString('utf8') || 'null');
    falso.ultimasCabeceras = req.headers;

    if (req.method === 'POST' && req.url?.endsWith('/send')) {
      if (fallas && fallas.veces > 0) {
        fallas.veces--;
        return responder(res, fallas.status, { errors: [{ code: 'FALLA_DE_PRUEBA', message: 'falla programada' }] });
      }
      const tanda = (Array.isArray(cuerpo) ? cuerpo : [cuerpo]) as MensajePush[];
      falso.tandas.push(tanda);
      const data = tanda.map((m) => {
        const error = erroresTicket.get(m.to);
        if (error) return { status: 'error', message: `"${m.to}" falló`, details: { error } };
        const id = randomUUID();
        tokenDeTicket.set(id, m.to);
        return { status: 'ok', id };
      });
      return responder(res, 200, { data });
    }

    if (req.method === 'POST' && req.url?.endsWith('/getReceipts')) {
      const ids = (cuerpo?.ids ?? []) as string[];
      falso.pedidosDeRecibos.push(ids);
      const data: Record<string, unknown> = {};
      for (const id of ids) {
        const token = tokenDeTicket.get(id);
        if (!token || recibosPendientes.has(token)) continue;
        const error = erroresRecibo.get(token);
        data[id] = error ? { status: 'error', message: 'falló', details: { error } } : { status: 'ok' };
      }
      return responder(res, 200, { data });
    }

    responder(res, 404, { errors: [{ code: 'NOT_FOUND' }] });
  });

  await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
  const { port } = servidor.address() as AddressInfo;
  falso.url = `http://127.0.0.1:${port}/--/api/v2/push`;

  // defineProperty y no Object.assign: assign copiaría el valor del getter una sola vez (una lista vacía).
  Object.defineProperty(falso, 'mensajes', { get: () => falso.tandas.flat() });
  return Object.assign(falso, { cerrar: () => new Promise<void>((r) => servidor.close(() => r())) }) as unknown as ExpoFalso;
}
