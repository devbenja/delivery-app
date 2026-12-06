import { SesionVencida, type Punto } from './api';

export interface OpcionesEmisor {
  /** De dónde sale la posición: el GPS del celular o el simulador. */
  obtenerPosicion: () => Promise<Punto>;
  enviar: (punto: Punto) => Promise<void>;
  intervaloMs: number;
  alEnviar?: (punto: Punto) => void;
  alError?: (error: Error) => void;
  alVencer?: () => void;
}

/**
 * Manda la posición cada `intervaloMs` mientras el repartidor esté "conectado".
 * La próxima vuelta se agenda recién cuando termina la anterior: si la red está lenta,
 * los envíos no se amontonan. Un error de red no corta el envío (se reintenta en la próxima vuelta);
 * un 401 sí, porque sin sesión no tiene sentido seguir.
 */
export class EmisorUbicacion {
  private activo = false;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(private readonly opciones: OpcionesEmisor) {}

  get encendido() {
    return this.activo;
  }

  iniciar() {
    if (this.activo) return;
    this.activo = true;
    void this.vuelta();
  }

  detener() {
    this.activo = false;
    clearTimeout(this.timer);
  }

  private async vuelta() {
    try {
      const punto = await this.opciones.obtenerPosicion();
      if (!this.activo) return;
      await this.opciones.enviar(punto);
      this.opciones.alEnviar?.(punto);
    } catch (err) {
      if (err instanceof SesionVencida) {
        this.detener();
        this.opciones.alVencer?.();
        return;
      }
      this.opciones.alError?.(err as Error);
    }
    if (this.activo) this.timer = setTimeout(() => void this.vuelta(), this.opciones.intervaloMs);
  }
}
