import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { SignJWT, importPKCS8 } from 'jose';

export const ISSUER = 'delivery-app/usuarios';
export const AUDIENCE = 'delivery-app';

export function generarClaves() {
  return generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
}

/** Emite un token como lo haría el servicio de usuarios (o uno manipulado, según las opciones). */
export async function emitirToken(
  clavePrivadaPem: string,
  { sub = randomUUID(), rol = 'CLIENTE', exp, aud = AUDIENCE }: { sub?: string; rol?: string; exp?: number; aud?: string } = {},
) {
  const ahora = Math.floor(Date.now() / 1000);
  const token = await new SignJWT({ rol })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setSubject(sub)
    .setIssuer(ISSUER)
    .setAudience(aud)
    .setIssuedAt(ahora - 10)
    .setExpirationTime(exp ?? ahora + 3600)
    .sign(await importPKCS8(clavePrivadaPem, 'RS256'));
  return { token, sub };
}
