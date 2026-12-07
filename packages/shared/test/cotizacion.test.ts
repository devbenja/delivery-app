// La cotización de envío firmada (contracts/api/despacho.openapi.yaml v0.4.0, `ClaimsCotizacion`):
// despacho la firma con su clave privada y pedidos la verifica con la pública, sin llamar a despacho.
import { createSign, generateKeyPairSync, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  COTIZACION_AUDIENCE,
  COTIZACION_ISSUER,
  CotizacionRechazada,
  firmarCotizacion,
  VerificadorCotizacion,
  VIGENCIA_COTIZACION_S,
} from '../src/cotizacion';
import { JWT_AUDIENCE, JWT_ISSUER } from '../src/jwt';

const claves = () =>
  generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
const despacho = claves();
const otro = claves();
const verificador = new VerificadorCotizacion(despacho.publicKey);

const datos = () => ({
  sub: randomUUID(),
  comercio_id: randomUUID(),
  destino: { lat: 12.1328, lng: -86.2504 },
  distancia_m: 4300,
  costo_envio_centavos: 6000,
  moneda: 'NIO' as const,
});

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
function firmarAMano(cuerpo: object, privada = despacho.privateKey, alg = 'RS256') {
  const sinFirma = `${b64({ alg, typ: 'JWT' })}.${b64(cuerpo)}`;
  return `${sinFirma}.${createSign('RSA-SHA256').update(sinFirma).sign(privada, 'base64url')}`;
}

describe('cotización de envío firmada', () => {
  it('lo que firma despacho, pedidos lo lee igual: mismos datos, emisor y audiencia, y vence a los 10 minutos', async () => {
    const d = datos();
    const { token, claims } = await firmarCotizacion(despacho.privateKey, d);

    const leida = await verificador.verificar(token);

    expect(leida).toEqual(claims);
    expect(leida).toMatchObject({ ...d, iss: COTIZACION_ISSUER, aud: COTIZACION_AUDIENCE });
    expect(leida.exp - leida.iat).toBe(VIGENCIA_COTIZACION_S);
    expect(VIGENCIA_COTIZACION_S).toBe(600);
    expect(leida.jti).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('una cotización vencida se rechaza como vencida (la app pide otra)', async () => {
    const hace11Minutos = Date.now() - 11 * 60_000;
    const { token } = await firmarCotizacion(despacho.privateKey, datos(), hace11Minutos);

    const error = await verificador.verificar(token).catch((e) => e);

    expect(error).toBeInstanceOf(CotizacionRechazada);
    expect(error.vencida).toBe(true);
  });

  it('cambiar el precio rompe la firma', async () => {
    const { token } = await firmarCotizacion(despacho.privateKey, datos());
    const [cabecera, cuerpo, firma] = token.split('.');
    const claims = JSON.parse(Buffer.from(cuerpo, 'base64url').toString());
    const trucho = `${cabecera}.${b64({ ...claims, costo_envio_centavos: 1 })}.${firma}`;

    const error = await verificador.verificar(trucho).catch((e) => e);

    expect(error).toBeInstanceOf(CotizacionRechazada);
    expect(error.vencida).toBe(false);
  });

  it('rechaza una cotización firmada con otra clave', async () => {
    const { token } = await firmarCotizacion(otro.privateKey, datos());
    await expect(verificador.verificar(token)).rejects.toBeInstanceOf(CotizacionRechazada);
  });

  it('rechaza un token de sesión de usuarios aunque la firma sea válida: otro emisor y otra audiencia', async () => {
    const ahora = Math.floor(Date.now() / 1000);
    const token = firmarAMano({ ...datos(), iss: JWT_ISSUER, aud: JWT_AUDIENCE, iat: ahora, exp: ahora + 600, jti: randomUUID() });
    await expect(verificador.verificar(token)).rejects.toBeInstanceOf(CotizacionRechazada);
  });

  it('rechaza una cotización sin los datos del contrato (falta el costo)', async () => {
    const ahora = Math.floor(Date.now() / 1000);
    const { costo_envio_centavos: _sinCosto, ...resto } = datos();
    const token = firmarAMano({ ...resto, iss: COTIZACION_ISSUER, aud: COTIZACION_AUDIENCE, iat: ahora, exp: ahora + 600, jti: randomUUID() });
    await expect(verificador.verificar(token)).rejects.toBeInstanceOf(CotizacionRechazada);
  });

  it('rechaza algo que no es un token', async () => {
    await expect(verificador.verificar('no-es-un-token')).rejects.toBeInstanceOf(CotizacionRechazada);
  });
});
