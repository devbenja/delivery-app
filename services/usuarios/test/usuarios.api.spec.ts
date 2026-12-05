// Tests de integración del servicio de usuarios contra contracts/api/usuarios.openapi.yaml
import { INestApplication } from '@nestjs/common';
import { SignJWT, decodeJwt, decodeProtectedHeader, importPKCS8, importSPKI, jwtVerify } from 'jose';
import request from 'supertest';
import { contratoApi } from '@delivery/shared';
import { PrismaClient } from '../src/generated/prisma/client';
import { generarClaves, registroValido, startApp, testDb } from './support/helpers';

const ISSUER = 'delivery-app/usuarios';
const AUDIENCE = 'delivery-app';

describe('Servicio de usuarios', () => {
  let app: INestApplication;
  let db: PrismaClient;
  const claves = generarClaves();
  const contrato = contratoApi('usuarios.openapi.yaml');

  beforeAll(async () => {
    app = await startApp({ jwtPrivateKeyPem: claves.privateKey });
    db = testDb();
  });

  afterAll(async () => {
    await db?.$disconnect();
    await app?.close();
  });

  const http = () => request(app.getHttpServer());

  async function registrar(overrides: Record<string, unknown> = {}) {
    const datos = registroValido(overrides);
    const res = await http().post('/auth/registro').send(datos);
    expect(res.status).toBe(201);
    return { datos, usuario: res.body };
  }

  async function login(email: string, password: string) {
    return http().post('/auth/login').send({ email, password });
  }

  /** Firma un token a mano con la clave indicada: sirve para fabricar tokens vencidos o falsificados. */
  async function firmarToken(clavePrivadaPem: string, claims: Record<string, unknown>, opciones: { exp?: number; aud?: string } = {}) {
    const clave = await importPKCS8(clavePrivadaPem, 'RS256');
    const ahora = Math.floor(Date.now() / 1000);
    return new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
      .setIssuer(ISSUER)
      .setAudience(opciones.aud ?? AUDIENCE)
      .setIssuedAt(ahora - 10)
      .setExpirationTime(opciones.exp ?? ahora + 3600)
      .sign(clave);
  }

  const esperar401 = (res: request.Response) => {
    expect(res.status).toBe(401);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.headers['www-authenticate']).toMatch(/^Bearer/);
    expect(contrato.validar('Problema', res.body)).toEqual({ ok: true });
  };

  describe('POST /auth/registro', () => {
    it('crea el usuario, responde 201 según el contrato y nunca devuelve la contraseña', async () => {
      const datos = registroValido({ rol: 'REPARTIDOR' });

      const res = await http().post('/auth/registro').send(datos);

      expect(res.status).toBe(201);
      expect(contrato.validar('Usuario', res.body)).toEqual({ ok: true });
      expect(res.body).toMatchObject({ email: datos.email, nombre: 'Benja', rol: 'REPARTIDOR' });
      expect(Object.keys(res.body).sort()).toEqual(['creado_en', 'email', 'id', 'nombre', 'rol']);
      expect(JSON.stringify(res.body)).not.toContain(datos.password);
      // El contrato no define GET /usuarios/{id}: no se anuncia una URL que no existe.
      expect(res.headers.location).toBeUndefined();
    });

    it('guarda el email normalizado en minúsculas', async () => {
      const email = `Benja.${Date.now()}@Example.COM`;

      const res = await http().post('/auth/registro').send(registroValido({ email }));

      expect(res.status).toBe(201);
      expect(res.body.email).toBe(email.toLowerCase());
    });

    it('guarda la contraseña como hash Argon2id, nunca en texto plano', async () => {
      const { datos, usuario } = await registrar();

      const fila = await db.usuario.findUniqueOrThrow({ where: { id: usuario.id } });

      expect(fila.passwordHash).toMatch(/^\$argon2id\$/);
      expect(fila.passwordHash).not.toContain(datos.password);
    });

    it('usa una sal distinta por usuario: la misma contraseña produce hashes diferentes', async () => {
      const a = await registrar({ password: 'misma-clave-123' });
      const b = await registrar({ password: 'misma-clave-123' });

      const [filaA, filaB] = await Promise.all([
        db.usuario.findUniqueOrThrow({ where: { id: a.usuario.id } }),
        db.usuario.findUniqueOrThrow({ where: { id: b.usuario.id } }),
      ]);

      expect(filaA.passwordHash).not.toBe(filaB.passwordHash);
    });

    it('responde 409 si el email ya está registrado, sin importar mayúsculas', async () => {
      const { datos } = await registrar();

      const res = await http().post('/auth/registro').send(registroValido({ email: datos.email.toUpperCase() }));

      expect(res.status).toBe(409);
      expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
      expect(contrato.validar('Problema', res.body)).toEqual({ ok: true });
    });

    it('no permite auto-asignarse el rol ADMIN', async () => {
      const datos = registroValido({ rol: 'ADMIN' });

      const res = await http().post('/auth/registro').send(datos);

      expect(res.status).toBe(400);
      expect(res.body.errores).toEqual(expect.arrayContaining([expect.objectContaining({ campo: 'rol' })]));
      expect(await db.usuario.count({ where: { email: datos.email } })).toBe(0);
    });

    it.each([
      ['password', { password: 'corta' }],
      ['email', { email: 'no-es-un-email' }],
      ['nombre', { nombre: '' }],
      ['es_admin', { es_admin: true }],
    ])('rechaza con 400 un valor inválido en %s', async (campo, overrides) => {
      const res = await http().post('/auth/registro').send(registroValido(overrides));

      expect(res.status).toBe(400);
      expect(contrato.validar('Problema', res.body)).toEqual({ ok: true });
      expect(res.body.errores).toEqual(expect.arrayContaining([expect.objectContaining({ campo })]));
    });
  });

  describe('POST /auth/login', () => {
    it('con credenciales correctas devuelve un JWT según el contrato', async () => {
      const { datos, usuario } = await registrar({ rol: 'COMERCIO' });

      const res = await login(datos.email, datos.password);

      expect(res.status).toBe(200);
      expect(contrato.validar('LoginResponse', res.body)).toEqual({ ok: true });
      expect(res.body).toMatchObject({ token_type: 'Bearer', expires_in: 3600, usuario });
    });

    it('el JWT está firmado con RS256 y lleva quién eres, tu rol y cuándo vence', async () => {
      const { datos, usuario } = await registrar({ rol: 'COMERCIO' });

      const { access_token } = (await login(datos.email, datos.password)).body;

      expect(decodeProtectedHeader(access_token).alg).toBe('RS256');
      const claims = decodeJwt(access_token);
      expect(contrato.validar('ClaimsJWT', claims)).toEqual({ ok: true });
      expect(claims).toMatchObject({ sub: usuario.id, rol: 'COMERCIO', iss: ISSUER, aud: AUDIENCE });
      expect(claims.exp! - claims.iat!).toBe(3600);
      expect(JSON.stringify(claims)).not.toContain(datos.password);
    });

    it('cualquiera con la clave pública puede verificar la firma (sin consultar la base)', async () => {
      const { datos } = await registrar();
      const { access_token } = (await login(datos.email, datos.password)).body;

      const clavePublica = await importSPKI(claves.publicKey, 'RS256');
      const { payload } = await jwtVerify(access_token, clavePublica, { issuer: ISSUER, audience: AUDIENCE });

      expect(payload.rol).toBe('CLIENTE');
    });

    it('acepta el email sin importar mayúsculas', async () => {
      const { datos } = await registrar();

      const res = await login(datos.email.toUpperCase(), datos.password);

      expect(res.status).toBe(200);
    });

    it('responde exactamente el mismo 401 con contraseña incorrecta que con email inexistente', async () => {
      const { datos } = await registrar();

      const claveMala = await login(datos.email, 'otra-clave-incorrecta');
      const emailInexistente = await login(`nadie.${Date.now()}@example.com`, datos.password);

      esperar401(claveMala);
      esperar401(emailInexistente);
      expect(claveMala.body).toEqual(emailInexistente.body);
    });

    it('rechaza con 400 un login sin contraseña', async () => {
      const res = await http().post('/auth/login').send({ email: 'benja@example.com' });

      expect(res.status).toBe(400);
      expect(res.body.errores).toEqual(expect.arrayContaining([expect.objectContaining({ campo: 'password' })]));
    });
  });

  describe('GET /usuarios/me (ruta protegida)', () => {
    it('con un token válido devuelve al dueño del token', async () => {
      const { datos, usuario } = await registrar();
      const { access_token } = (await login(datos.email, datos.password)).body;

      const res = await http().get('/usuarios/me').set('Authorization', `Bearer ${access_token}`);

      expect(res.status).toBe(200);
      expect(contrato.validar('Usuario', res.body)).toEqual({ ok: true });
      expect(res.body).toEqual(usuario);
    });

    it('sin header Authorization responde 401', async () => {
      esperar401(await http().get('/usuarios/me'));
    });

    it('con un token mal formado responde 401', async () => {
      esperar401(await http().get('/usuarios/me').set('Authorization', 'Bearer esto.no.es-un-jwt'));
    });

    it('rechaza un token vencido', async () => {
      const { usuario } = await registrar();
      const vencido = await firmarToken(claves.privateKey, { sub: usuario.id, rol: 'CLIENTE' }, { exp: Math.floor(Date.now() / 1000) - 60 });

      esperar401(await http().get('/usuarios/me').set('Authorization', `Bearer ${vencido}`));
    });

    it('rechaza una pulsera falsificada: token con rol ADMIN firmado con otra clave', async () => {
      const { usuario } = await registrar();
      const otraClave = generarClaves();
      const falso = await firmarToken(otraClave.privateKey, { sub: usuario.id, rol: 'ADMIN' });

      esperar401(await http().get('/usuarios/me').set('Authorization', `Bearer ${falso}`));
    });

    it('rechaza un token manipulado: cambiar el rol en el payload rompe la firma', async () => {
      const { datos } = await registrar();
      const { access_token } = (await login(datos.email, datos.password)).body;
      const [cabecera, payload, firma] = access_token.split('.');
      const alterado = Buffer.from(
        JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url').toString()), rol: 'ADMIN' }),
      ).toString('base64url');

      esperar401(await http().get('/usuarios/me').set('Authorization', `Bearer ${cabecera}.${alterado}.${firma}`));
    });

    it('rechaza un token emitido para otra audiencia', async () => {
      const { usuario } = await registrar();
      const otraAudiencia = await firmarToken(claves.privateKey, { sub: usuario.id, rol: 'CLIENTE' }, { aud: 'otra-app' });

      esperar401(await http().get('/usuarios/me').set('Authorization', `Bearer ${otraAudiencia}`));
    });

    it('rechaza un token sin firma (alg "none")', async () => {
      const { usuario } = await registrar();
      const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
      const ahora = Math.floor(Date.now() / 1000);
      const sinFirma = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: usuario.id, rol: 'ADMIN', iss: ISSUER, aud: AUDIENCE, iat: ahora, exp: ahora + 3600 })}.`;

      esperar401(await http().get('/usuarios/me').set('Authorization', `Bearer ${sinFirma}`));
    });
  });
});
