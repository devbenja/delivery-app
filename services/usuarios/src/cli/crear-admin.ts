// Comando local para crear un administrador: pnpm --filter @delivery/usuarios admin:crear
// Corre en la máquina del servicio, con acceso directo a la base (DATABASE_URL del .env).
//
// Pide los datos por la terminal (la contraseña sin mostrarla). Para automatizarlo se pueden pasar
// ADMIN_EMAIL, ADMIN_NOMBRE y ADMIN_PASSWORD como variables de entorno.
import { createInterface } from 'node:readline/promises';
import { PasswordHasher } from '../auth/password-hasher';
import { PrismaClient } from '../generated/prisma/client';
import { AdminInvalido, crearAdministrador, MINIMO_CLAVE_ADMIN } from '../admin/crear-administrador';

async function preguntar(texto: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question(texto);
  } finally {
    rl.close();
  }
}

/** Lee una línea sin mostrar lo que se escribe (para la contraseña). */
function preguntarOculto(texto: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const entrada = process.stdin;
    if (!entrada.isTTY) return reject(new Error('Sin terminal interactiva: usa ADMIN_PASSWORD'));
    process.stdout.write(texto);
    let valor = '';
    entrada.setRawMode(true);
    entrada.resume();
    entrada.setEncoding('utf8');
    const alTeclear = (tecla: string) => {
      for (const c of tecla) {
        if (c === '\r' || c === '\n') {
          entrada.setRawMode(false);
          entrada.pause();
          entrada.off('data', alTeclear);
          process.stdout.write('\n');
          return resolve(valor);
        }
        if (c === '\u0003') {
          entrada.setRawMode(false);
          process.exit(130); // Ctrl+C
        }
        if (c === '\u007f' || c === '\b') valor = valor.slice(0, -1);
        else valor += c;
      }
    };
    entrada.on('data', alTeclear);
  });
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('Falta DATABASE_URL (copia .env.example como .env)');
  console.log('Crear un administrador del panel de operaciones.\n');
  const email = process.env.ADMIN_EMAIL ?? (await preguntar('Email: '));
  const nombre = process.env.ADMIN_NOMBRE ?? (await preguntar('Nombre: '));
  let password = process.env.ADMIN_PASSWORD;
  if (!password) {
    password = await preguntarOculto(`Contraseña (mínimo ${MINIMO_CLAVE_ADMIN} caracteres): `);
    if ((await preguntarOculto('Repítela: ')) !== password) throw new AdminInvalido('Las contraseñas no coinciden');
  }

  const prisma = new PrismaClient();
  try {
    const admin = await crearAdministrador(prisma, new PasswordHasher(), { email, nombre, password });
    console.log(`\n✓ Administrador creado: ${admin.nombre} <${admin.email}>. Ya puede entrar al panel de administración.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(`\n✖ ${err instanceof AdminInvalido ? err.message : (err as Error).message}`);
  process.exit(1);
});
