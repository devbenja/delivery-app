// Crear un administrador (contracts/api/usuarios.openapi.yaml v0.4.0, "Administradores").
// No hay endpoint para esto: lo usa el comando local `pnpm admin:crear` (src/cli/crear-admin.ts).
// Es la llave maestra del edificio: la entrega el dueño en persona, no se pide en la portería.
import { randomUUID } from 'node:crypto';
import type { PasswordHasher } from '../auth/password-hasher';
import type { PrismaClient } from '../generated/prisma/client';
import { aUsuarioDto, UsuarioDto } from '../usuarios/usuario.mapper';

export interface DatosAdmin {
  email: string;
  nombre: string;
  password: string;
}

/** Datos que no sirven para crear un administrador. El mensaje dice qué corregir. */
export class AdminInvalido extends Error {}

/** Más larga que la de las cuentas comunes (8): esta llave abre todo. */
export const MINIMO_CLAVE_ADMIN = 12;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function crearAdministrador(
  prisma: Pick<PrismaClient, 'usuario'>,
  hasher: Pick<PasswordHasher, 'hashear'>,
  datos: DatosAdmin,
): Promise<UsuarioDto> {
  const email = datos.email.trim().toLowerCase();
  const nombre = datos.nombre.trim();
  if (!EMAIL.test(email) || email.length > 254) throw new AdminInvalido('El email no es válido');
  if (!nombre || nombre.length > 100) throw new AdminInvalido('El nombre debe tener entre 1 y 100 caracteres');
  if (datos.password.length < MINIMO_CLAVE_ADMIN || datos.password.length > 128) {
    throw new AdminInvalido(`La contraseña debe tener al menos ${MINIMO_CLAVE_ADMIN} caracteres (y como mucho 128)`);
  }

  const passwordHash = await hasher.hashear(datos.password);
  try {
    const usuario = await prisma.usuario.create({ data: { id: randomUUID(), email, passwordHash, nombre, rol: 'ADMIN' } });
    return aUsuarioDto(usuario);
  } catch (err) {
    // Una cuenta existente NO se asciende a ADMIN: así nadie gana la llave maestra registrándose antes con ese email.
    if ((err as { code?: string }).code === 'P2002') throw new AdminInvalido('Ese email ya tiene una cuenta: usa otro para el administrador');
    throw err;
  }
}
