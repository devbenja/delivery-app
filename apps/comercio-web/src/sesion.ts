// La sesión vive en sessionStorage: dura lo que dura la pestaña y no se comparte con otras.
// (Es más simple que una cookie httpOnly, pero un script inyectado en la página podría leerlo:
// por eso el panel no usa HTML de terceros ni dangerouslySetInnerHTML.)
export interface Usuario {
  id: string;
  email: string;
  nombre: string;
  rol: string;
}

export interface Sesion {
  /** El access token (JWT): dura 15 minutos. */
  token: string;
  /** El refresh token: con él se pide un access token nuevo. Cambia en cada renovación. */
  refreshToken: string;
  /** Cuándo vence el access token (milisegundos desde 1970). */
  venceEn: number;
  usuario: Usuario;
}

const CLAVE = 'comercio-web:sesion';

export function leerSesion(): Sesion | null {
  try {
    const guardada = sessionStorage.getItem(CLAVE);
    const sesion = guardada ? (JSON.parse(guardada) as Partial<Sesion>) : null;
    // Una sesión guardada antes de la Fase 15 no tiene refresh token: no se puede renovar, hay que entrar de nuevo.
    return sesion?.token && sesion.refreshToken && typeof sesion.venceEn === 'number' && sesion.usuario ? (sesion as Sesion) : null;
  } catch {
    return null;
  }
}

export function guardarSesion(sesion: Sesion): void {
  sessionStorage.setItem(CLAVE, JSON.stringify(sesion));
}

export function borrarSesion(): void {
  sessionStorage.removeItem(CLAVE);
}
