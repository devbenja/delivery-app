// El enviador de push (Fase 19, docs/adr/015-notificaciones-push.md; contracts/events/notificaciones.asyncapi.yaml v0.5.0, sección 4).
//
// Analogía: el locutor del altavoz. Los avisos ya están escritos en su lista (la tabla `envios`, uno por celular);
// él los lee por tandas en el micrófono de Expo, que los hace sonar en cada celular. Si el micrófono no anda
// (Expo caído), espera un rato cada vez más largo y vuelve a probar. Después revisa el acuse de recibo: si un
// celular ya no existe (la app se desinstaló), lo tacha de la lista para no volver a llamarlo.
import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config';
import { PrismaService } from '../prisma/prisma.service';

const DIA_MS = 86_400_000;
/** Expo guarda los recibos 24 h: sin recibo después de eso, ya no va a llegar. */
const VIDA_RECIBOS_MS = DIA_MS;
const RECIBOS_POR_PEDIDO = 300; // Expo acepta hasta 1000 ids por solicitud
const LIMPIEZA_CADA_MS = 60 * 60_000;
const DIAS_ENVIOS_TERMINADOS = 7;
const DIAS_SIN_REGISTRARSE = 60;
const ESPERA_EXPO_MS = 15_000;

/** Errores de Expo que se arreglan solos esperando (el resto, reintentar no los arregla). */
const ERRORES_PASAJEROS = new Set(['MessageRateExceeded']);

interface EnvioReservado {
  id: string;
  token: string;
  intentos: number;
  titulo: string;
  mensaje: string;
  tipo: string;
  pedido_id: string;
  notificacion_id: string;
}

interface Ticket {
  status: 'ok' | 'error';
  id?: string;
  message?: string;
  details?: { error?: string };
}

class FallaPasajera extends Error {}

@Injectable()
export class EnviadorPush implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(EnviadorPush.name);
  private timer?: NodeJS.Timeout;
  private enCurso?: Promise<void>;
  private otraVuelta = false;
  private detenido = false;
  private ultimaLimpieza = 0;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
  ) {}

  onApplicationBootstrap() {
    if (this.config.pushIntervaloMs > 0) this.programar(0);
  }

  async onModuleDestroy() {
    this.detenido = true;
    clearTimeout(this.timer);
    await this.enCurso?.catch(() => undefined);
  }

  /** Hay envíos nuevos: dar una vuelta ya, sin esperar al intervalo. */
  despertar() {
    if (this.config.pushIntervaloMs <= 0 || this.detenido) return;
    if (this.enCurso) this.otraVuelta = true;
    else this.programar(0);
  }

  private programar(ms: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.ciclo(), ms);
  }

  private async ciclo() {
    if (this.detenido) return;
    try {
      await this.vuelta();
      if (Date.now() - this.ultimaLimpieza > LIMPIEZA_CADA_MS) {
        this.ultimaLimpieza = Date.now();
        await this.limpiar();
      }
    } catch (err) {
      this.logger.warn(`Vuelta del enviador con error: ${(err as Error).message}`);
    }
    if (this.detenido) return;
    if (this.otraVuelta) {
      this.otraVuelta = false;
      this.programar(0);
    } else {
      this.programar(this.config.pushIntervaloMs);
    }
  }

  /** Una vuelta: primero los recibos que ya tocan, después los envíos pendientes (por tandas). */
  vuelta(): Promise<void> {
    const tarea = (async () => {
      await this.revisarRecibos();
      for (let i = 0; i < 10; i++) {
        const reservados = await this.reservar();
        if (reservados.length === 0) break;
        await this.enviar(reservados);
        if (reservados.length < this.config.pushTanda) break;
      }
    })();
    this.enCurso = tarea;
    void tarea
      .finally(() => {
        if (this.enCurso === tarea) this.enCurso = undefined;
      })
      .catch(() => undefined);
    return tarea;
  }

  /**
   * Toma una tanda de envíos que ya tocan y la reserva por `pushReservaMs` (corre su próximo intento hacia
   * adelante). FOR UPDATE SKIP LOCKED: si otro enviador está tomando filas en el mismo momento, se las salta en
   * vez de esperar, así dos enviadores nunca toman el mismo envío. Si este se cae antes de anotar el resultado,
   * la reserva vence y otro lo retoma (al menos una vez).
   */
  private reservar(): Promise<EnvioReservado[]> {
    const ahora = new Date();
    const hasta = new Date(ahora.getTime() + this.config.pushReservaMs);
    return this.prisma.$queryRaw<EnvioReservado[]>`
      UPDATE envios e SET proximo_intento_en = ${hasta}, actualizado_en = ${ahora}
      FROM notificaciones n
      WHERE n.id = e.notificacion_id
        AND e.id IN (
          SELECT id FROM envios
          WHERE estado = 'PENDIENTE' AND proximo_intento_en <= ${ahora}
          ORDER BY proximo_intento_en
          LIMIT ${this.config.pushTanda}
          FOR UPDATE SKIP LOCKED)
      RETURNING e.id, e.token, e.intentos, n.titulo, n.mensaje, n.tipo::text AS tipo, n.pedido_id::text AS pedido_id, n.id::text AS notificacion_id`;
  }

  private async enviar(envios: EnvioReservado[]) {
    const mensajes = envios.map((e) => ({
      to: e.token,
      title: e.titulo,
      body: e.mensaje,
      data: { pedido_id: e.pedido_id, tipo: e.tipo, notificacion_id: e.notificacion_id },
      sound: 'default',
      priority: 'high',
      channelId: 'pedidos', // Android: el canal "Pedidos" que crean las apps
    }));

    let tickets: Ticket[];
    try {
      tickets = (await this.pedirAExpo('/send', mensajes)) as Ticket[];
    } catch (err) {
      const pasajera = err instanceof FallaPasajera;
      this.logger.warn(`Expo no aceptó una tanda de ${envios.length} (${(err as Error).message})${pasajera ? '; se reintenta' : ''}`);
      for (const e of envios) await (pasajera ? this.reintentar(e.id, e.intentos, (err as Error).message) : this.fallar(e.id, e.intentos + 1, (err as Error).message));
      return;
    }

    const ahora = new Date();
    for (const [i, e] of envios.entries()) {
      const t = tickets[i];
      if (t?.status === 'ok' && t.id) {
        await this.prisma.envio.update({
          where: { id: e.id },
          data: { estado: 'ENVIADO', intentos: e.intentos + 1, ticketId: t.id, enviadoEn: ahora, error: null, actualizadoEn: ahora, proximoIntentoEn: new Date(ahora.getTime() + this.config.pushRecibosMs) },
        });
        continue;
      }
      const error = t?.details?.error ?? t?.message ?? 'SIN_TICKET';
      if (ERRORES_PASAJEROS.has(error)) await this.reintentar(e.id, e.intentos, error);
      else await this.fallar(e.id, e.intentos + 1, error, e.token);
    }
    const ok = tickets.filter((t) => t?.status === 'ok').length;
    this.logger.log(`Push: ${ok} de ${envios.length} aceptados por Expo`);
  }

  /** Pregunta por los recibos de los envíos que ya tocan: ahí se sabe si Apple o Google lo aceptaron. */
  private async revisarRecibos() {
    const ahora = new Date();
    const hasta = new Date(ahora.getTime() + this.config.pushReservaMs);
    const pendientes = await this.prisma.$queryRaw<{ id: string; ticket_id: string; token: string; intentos: number; enviado_en: Date }[]>`
      UPDATE envios SET proximo_intento_en = ${hasta}
      WHERE id IN (
        SELECT id FROM envios
        WHERE estado = 'ENVIADO' AND proximo_intento_en <= ${ahora}
        ORDER BY proximo_intento_en
        LIMIT ${RECIBOS_POR_PEDIDO}
        FOR UPDATE SKIP LOCKED)
      RETURNING id, ticket_id, token, intentos, enviado_en`;
    if (pendientes.length === 0) return;

    let recibos: Record<string, Ticket>;
    try {
      recibos = (await this.pedirAExpo('/getReceipts', { ids: pendientes.map((p) => p.ticket_id) })) as Record<string, Ticket>;
    } catch (err) {
      this.logger.warn(`No se pudieron pedir los recibos (${(err as Error).message}); se vuelve a probar`);
      return; // la reserva vence y se vuelven a pedir
    }

    for (const p of pendientes) {
      const r = recibos[p.ticket_id];
      if (!r) {
        // Todavía no está. A las 24 h Expo ya no lo tiene: no va a llegar.
        if (Date.now() - p.enviado_en.getTime() > VIDA_RECIBOS_MS) await this.fallar(p.id, p.intentos, 'SIN_RECIBO');
        else await this.prisma.envio.update({ where: { id: p.id }, data: { proximoIntentoEn: new Date(Date.now() + this.config.pushRecibosMs) } });
      } else if (r.status === 'ok') {
        await this.prisma.envio.update({ where: { id: p.id }, data: { estado: 'ENTREGADO', actualizadoEn: new Date() } });
      } else {
        const error = r.details?.error ?? r.message ?? 'ERROR_EN_RECIBO';
        if (ERRORES_PASAJEROS.has(error)) await this.reintentar(p.id, p.intentos, error);
        else await this.fallar(p.id, p.intentos, error, p.token);
      }
    }
  }

  /** Una falla que pasa sola: vuelve a PENDIENTE con espera exponencial (10 s, 20 s, 40 s…), o FALLIDO al último intento. */
  private async reintentar(id: string, intentosAntes: number, error: string) {
    const intentos = intentosAntes + 1;
    if (intentos >= this.config.pushMaxIntentos) return this.fallar(id, intentos, error);
    const ahora = new Date();
    const espera = this.config.pushReintentoBaseMs * 2 ** (intentos - 1);
    await this.prisma.envio.update({
      where: { id },
      data: { estado: 'PENDIENTE', intentos, error, actualizadoEn: ahora, proximoIntentoEn: new Date(ahora.getTime() + espera) },
    });
  }

  /** No se manda más. Si el celular ya no existe (DeviceNotRegistered), se da de baja. */
  private async fallar(id: string, intentos: number, error: string, token?: string) {
    await this.prisma.envio.update({ where: { id }, data: { estado: 'FALLIDO', intentos, error, actualizadoEn: new Date() } });
    if (token && error === 'DeviceNotRegistered') {
      const { count } = await this.prisma.dispositivo.deleteMany({ where: { token } });
      if (count) this.logger.log(`Celular dado de baja: Expo dice que ya no está registrado (${token.slice(0, 24)}…)`);
    }
  }

  private async pedirAExpo(ruta: '/send' | '/getReceipts', cuerpo: unknown): Promise<unknown> {
    const cabeceras: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json' };
    if (this.config.expoAccessToken) cabeceras.authorization = `Bearer ${this.config.expoAccessToken}`;
    let res: Response;
    try {
      res = await fetch(`${this.config.expoPushUrl}${ruta}`, { method: 'POST', headers: cabeceras, body: JSON.stringify(cuerpo), signal: AbortSignal.timeout(ESPERA_EXPO_MS) });
    } catch (err) {
      throw new FallaPasajera(`sin conexión con Expo: ${(err as Error).message}`);
    }
    if (res.status === 429 || res.status >= 500) throw new FallaPasajera(`HTTP ${res.status}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const json = (await res.json()) as { data?: unknown };
    return json.data;
  }

  /** Borra envíos terminados de más de 7 días y celulares que no se registran hace 60 días. */
  async limpiar() {
    const ahora = Date.now();
    const envios = await this.prisma.envio.deleteMany({
      where: { estado: { in: ['ENTREGADO', 'FALLIDO'] }, actualizadoEn: { lt: new Date(ahora - DIAS_ENVIOS_TERMINADOS * DIA_MS) } },
    });
    const celulares = await this.prisma.dispositivo.deleteMany({ where: { vistoEn: { lt: new Date(ahora - DIAS_SIN_REGISTRARSE * DIA_MS) } } });
    if (envios.count || celulares.count) this.logger.log(`Limpieza: ${envios.count} envíos viejos y ${celulares.count} celulares sin uso`);
  }
}

