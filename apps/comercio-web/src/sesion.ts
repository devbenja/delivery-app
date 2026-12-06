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
  token: string;
  usuario: Usuario;
}

const CLAVE = 'comercio-web:sesion';

export function leerSesion(): Sesion | null {
  try {
    const guardada = sessionStorage.getItem(CLAVE);
    return guardada ? (JSON.parse(guardada) as Sesion) : null;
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
