// Sesiones con refresh token (contracts/api/usuarios.openapi.yaml v0.3.0, "Sesiones").
// La pulsera del hotel: la de acceso dura 15 minutos y se cambia en recepción con el comprobante (refresh token).
import { createHash } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { decodeJwt } from 'jose';
import request from 'supertest';
import { contratoApi } from '@delivery/shared';
import { PrismaClient } from '../src/generated/prisma/client';
import { generarClaves, registroValido, startApp, testDb } from './support/helpers';

const sha256 = (texto: string) => createHash('sha256').update(texto).digest('hex');

describe('Sesiones (refresh tokens)', () => {
  let app: INestApplication;
  let db: PrismaClient;
  const claves = generarClaves();
  const contrato = contratoApi('usuarios.openapi.yaml');

  beforeAll(async () => {
    app = await startApp({ jwtPrivateKeyPem: claves.privateKey, jwtTtlSeconds: 900, refreshTtlSeconds: 30 * 24 * 3600 });
    db = testDb();
  });

  afterAll(async () => {
    await db?.$disconnect();
    await app?.close();
  });

  const http = () => request(app.getHttpServer());

  /** Una cuenta nueva y su primer login. */
  async function cuentaConSesion() {
    const datos = registroValido();
    await http().post('/auth/registro').send(datos).expect(201);
    const res = await http().post('/auth/login').send({ email: datos.email, password: datos.password }).expect(200);
    return { datos, login: res.body as { access_token: string; refresh_token: string; usuario: { id: string } } };
  }

  /** Un login más de la misma cuenta (otro dispositivo). */
  const otroLogin = async (datos: { email: string; password: string }) =>
    (await http().post('/auth/login').send({ email: datos.email, password: datos.password }).expect(200)).body as { refresh_token: string };

  const renovar = (refreshToken: string) => http().post('/auth/refresh').send({ refresh_token: refreshToken });
  const salir = (refreshToken: string) => http().post('/auth/logout').send({ refresh_token: refreshToken });
  const cerrarTodas = (accessToken: string) => http().delete('/usuarios/me/sesiones').set('Authorization', `Bearer ${accessToken}`);

  const esperar401 = (res: request.Response) => {
    expect(res.status).toBe(401);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(contrato.validar('Problema', res.body)).toEqual({ ok: true });
  };

  describe('POST /auth/login', () => {
    it('entrega un access token de 15 minutos y un refresh token opaco de 30 días', async () => {
      const { login } = await cuentaConSesion();

      expect(contrato.validar('LoginResponse', login)).toEqual({ ok: true });
      expect(login).toMatchObject({ expires_in: 900, refresh_expires_in: 30 * 24 * 3600 });
      const { iat, exp } = decodeJwt(login.access_token);
      expect(exp! - iat!).toBe(900);
      // Opaco: 32 bytes aleatorios, no un JWT con datos adentro.
      expect(login.refresh_token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    });

    it('guarda solo el hash SHA-256 del refresh token, nunca el token', async () => {
      const { login } = await cuentaConSesion();

      const guardado = await db.refreshToken.findUnique({ where: { hash: sha256(login.refresh_token) } });
      expect(guardado).not.toBeNull();
      const todo = JSON.stringify(await db.refreshToken.findMany({ where: { sesionId: guardado!.sesionId } }));
      expect(todo).not.toContain(login.refresh_token);
    });

    it('cada login abre una sesión distinta (un dispositivo = una sesión)', async () => {
      const { datos, login } = await cuentaConSesion();
      const segundo = await otroLogin(datos);

      const a = await db.refreshToken.findUnique({ where: { hash: sha256(login.refresh_token) } });
      const b = await db.refreshToken.findUnique({ where: { hash: sha256(segundo.refresh_token) } });
      expect(a!.sesionId).not.toBe(b!.sesionId);
    });
  });

  describe('POST /auth/refresh', () => {
    it('cambia el refresh token por un par nuevo según el contrato (rotación)', async () => {
      const { login } = await cuentaConSesion();

      const res = await renovar(login.refresh_token).expect(200);

      expect(contrato.validar('LoginResponse', res.body)).toEqual({ ok: true });
      expect(res.body.refresh_token).not.toBe(login.refresh_token);
      expect(res.body.usuario).toEqual(login.usuario);
      expect(decodeJwt(res.body.access_token).sub).toBe(login.usuario.id);
      // El nuevo pertenece a la misma sesión.
      const viejo = await db.refreshToken.findUnique({ where: { hash: sha256(login.refresh_token) } });
      const nuevo = await db.refreshToken.findUnique({ where: { hash: sha256(res.body.refresh_token) } });
      expect(nuevo!.sesionId).toBe(viejo!.sesionId);
      expect(viejo!.usadoEn).not.toBeNull();
    });

    it('el token nuevo también se puede renovar: la sesión sigue mientras se use', async () => {
      const { login } = await cuentaConSesion();

      const r1 = await renovar(login.refresh_token).expect(200);
      const r2 = await renovar(r1.body.refresh_token).expect(200);
      await renovar(r2.body.refresh_token).expect(200);
    });

    it('reutilizar un refresh token ya gastado revoca TODA la sesión: también el token nuevo deja de servir', async () => {
      const { login } = await cuentaConSesion();
      const legitimo = await renovar(login.refresh_token).expect(200);

      // Alguien (un ladrón con una copia, o el dueño con un token viejo) usa el gastado.
      const reuso = await renovar(login.refresh_token);

      esperar401(reuso);
      expect(reuso.body.detail).toMatch(/seguridad/);
      // El que había recibido el par nuevo tampoco puede seguir: hay que volver a iniciar sesión.
      esperar401(await renovar(legitimo.body.refresh_token));
      const sesion = await db.sesion.findFirst({ where: { tokens: { some: { hash: sha256(login.refresh_token) } } } });
      expect(sesion).toMatchObject({ motivoRevocacion: 'REUTILIZACION' });
      expect(sesion!.revocadaEn).not.toBeNull();
    });

    it('la reutilización solo revoca esa sesión: los otros dispositivos siguen', async () => {
      const { datos, login } = await cuentaConSesion();
      const otro = await otroLogin(datos);
      await renovar(login.refresh_token).expect(200);

      esperar401(await renovar(login.refresh_token));

      await renovar(otro.refresh_token).expect(200);
    });

    it('dos renovaciones simultáneas con el mismo token: solo una gana', async () => {
      const { login } = await cuentaConSesion();

      const [a, b] = await Promise.all([renovar(login.refresh_token), renovar(login.refresh_token)]);

      expect([a.status, b.status].sort()).toEqual([200, 401]);
    });

    it('un refresh token vencido → 401', async () => {
      const { login } = await cuentaConSesion();
      await db.refreshToken.update({ where: { hash: sha256(login.refresh_token) }, data: { venceEn: new Date(Date.now() - 1000) } });

      esperar401(await renovar(login.refresh_token));
    });

    it('un refresh token que no existe → 401', async () => {
      esperar401(await renovar('q3Jx9c0nVbL8yP2mT5wR7eK1uA4sD6fG0hJ3kZ8xC2v'));
    });

    it('un refresh token mal formado → 400', async () => {
      const res = await renovar('no-es-un-token');
      expect(res.status).toBe(400);
      expect(res.body.errores.map((e: { campo: string }) => e.campo)).toContain('refresh_token');
    });
  });

  describe('POST /auth/logout', () => {
    it('cierra la sesión: su refresh token ya no se puede renovar', async () => {
      const { login } = await cuentaConSesion();

      await salir(login.refresh_token).expect(204);

      esperar401(await renovar(login.refresh_token));
      const sesion = await db.sesion.findFirst({ where: { tokens: { some: { hash: sha256(login.refresh_token) } } } });
      expect(sesion).toMatchObject({ motivoRevocacion: 'LOGOUT' });
    });

    it('cerrar con un token viejo de la sesión también la cierra entera', async () => {
      const { login } = await cuentaConSesion();
      const nuevo = await renovar(login.refresh_token).expect(200);

      await salir(login.refresh_token).expect(204);

      esperar401(await renovar(nuevo.body.refresh_token));
    });

    it('solo cierra esa sesión: el otro dispositivo sigue', async () => {
      const { datos, login } = await cuentaConSesion();
      const otro = await otroLogin(datos);

      await salir(login.refresh_token).expect(204);

      await renovar(otro.refresh_token).expect(200);
    });

    it('es idempotente: cerrar dos veces, o con un token desconocido, también responde 204', async () => {
      const { login } = await cuentaConSesion();
      await salir(login.refresh_token).expect(204);
      await salir(login.refresh_token).expect(204);
      await salir('q3Jx9c0nVbL8yP2mT5wR7eK1uA4sD6fG0hJ3kZ8xC2v').expect(204);
    });

    it('sin refresh token → 400', async () => {
      expect((await http().post('/auth/logout').send({})).status).toBe(400);
    });
  });

  describe('DELETE /usuarios/me/sesiones', () => {
    it('cierra todas las sesiones del usuario, en todos sus dispositivos', async () => {
      const { datos, login } = await cuentaConSesion();
      const otro = await otroLogin(datos);

      await cerrarTodas(login.access_token).expect(204);

      esperar401(await renovar(login.refresh_token));
      esperar401(await renovar(otro.refresh_token));
      const sesiones = await db.sesion.findMany({ where: { usuarioId: login.usuario.id } });
      expect(sesiones.map((s) => s.motivoRevocacion)).toEqual(['CERRAR_TODAS', 'CERRAR_TODAS']);
    });

    it('no toca las sesiones de otros usuarios', async () => {
      const yo = await cuentaConSesion();
      const otraPersona = await cuentaConSesion();

      await cerrarTodas(yo.login.access_token).expect(204);

      await renovar(otraPersona.login.refresh_token).expect(200);
    });

    it('una sesión ya cerrada conserva su motivo original', async () => {
      const { datos, login } = await cuentaConSesion();
      const otro = await otroLogin(datos);
      await salir(otro.refresh_token).expect(204);

      await cerrarTodas(login.access_token).expect(204);

      const motivos = (await db.sesion.findMany({ where: { usuarioId: login.usuario.id } })).map((s) => s.motivoRevocacion).sort();
      expect(motivos).toEqual(['CERRAR_TODAS', 'LOGOUT']);
    });

    it('sin token → 401', async () => {
      expect((await http().delete('/usuarios/me/sesiones')).status).toBe(401);
    });

    it('después se puede volver a iniciar sesión normalmente', async () => {
      const { datos, login } = await cuentaConSesion();
      await cerrarTodas(login.access_token).expect(204);

      const nuevo = await otroLogin(datos);

      await renovar(nuevo.refresh_token).expect(200);
    });
  });
});
