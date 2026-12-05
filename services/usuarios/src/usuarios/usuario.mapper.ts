import type { Usuario } from '../generated/prisma/client';

/** Respuesta `Usuario` del contrato. Nunca incluye el hash de la contraseña. */
export type UsuarioDto = {
  id: string;
  email: string;
  nombre: string;
  rol: string;
  creado_en: string;
};

export function aUsuarioDto(u: Usuario): UsuarioDto {
  return { id: u.id, email: u.email, nombre: u.nombre, rol: u.rol, creado_en: u.creadoEn.toISOString() };
}
