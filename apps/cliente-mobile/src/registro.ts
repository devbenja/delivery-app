// Reglas del formulario "Crear cuenta". Sin pantalla. Los límites son los de RegistroRequest
// (contracts/api/usuarios.openapi.yaml); el servidor los vuelve a revisar.
import { ErrorApi, type DatosRegistro } from './api';

const CLAVE_MINIMA = 8;

/** Qué le falta al formulario, o `null` si se puede enviar. */
export function errorDelFormulario({ nombre, email, password }: DatosRegistro): string | null {
  if (!nombre.trim()) return 'Escribe tu nombre.';
  if (!/^\S+@\S+\.\S+$/.test(email.trim())) return 'Revisa el email: parece incompleto.';
  if (password.length < CLAVE_MINIMA) return `La contraseña necesita al menos ${CLAVE_MINIMA} caracteres.`;
  return null;
}

export function textoErrorRegistro(err: unknown): string {
  if (err instanceof ErrorApi) {
    if (err.status === 409) return 'Ya hay una cuenta con ese email. Entra con tu contraseña.';
    if (err.status === 429) return 'Demasiados intentos. Espera un minuto.';
    if (err.status === 400) return 'Revisa tus datos: el servidor no los aceptó.';
  }
  return 'No se pudo conectar con el servidor.';
}
