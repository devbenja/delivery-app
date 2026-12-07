// Administradores (contracts/api/usuarios.openapi.yaml v0.4.0, "Administradores").
// La llave maestra no se pide en la portería: el primer ADMIN se crea con un comando local, nunca por la API.
import { INestApplication } from '@nestjs/common';
import { decodeJwt } from 'jose';
import request from 'supertest';
import { contratoApi } from '@delivery/shared';
import { AdminInvalido, crearAdministrador } from '../src/admin/crear-administrador';
import { PasswordHasher } from '../src/auth/password-hasher';
import { PrismaClient } from '../src/generated/prisma/client';
import { generarClaves, registroValido, startApp, testDb } from './support/helpers';

describe('Administradores', () => {
  let app: INestApplication;
  let db: PrismaClient;
  const claves = generarClaves();
  const contrato = contratoApi('usuarios.openapi.yaml');
  const hasher = new PasswordHasher();
  const CLAVE = 'una-clave-de-admin-larga';

  beforeAll(async () => {
    app = await startApp({ jwtPrivateKeyPem: claves.privateKey });
    db = testDb();
  });

  afterAll(async () => {
    await db?.$disconnect();
    await app?.close();
  });

  const http = () => request(app.getHttpServer());
  const emailNuevo = () => `admin.${Math.random().toString(36).slice(2, 10)}@example.com`;

  async function tokenDeAdmin() {
    const email = emailNuevo();
    await crearAdministrador(db, hasher, { email, nombre: 'Operaciones', password: CLAVE });
    const res = await http().post('/auth/login').send({ email, password: CLAVE }).expect(200);
    return res.body.access_token as string;
  }

  describe('crearAdministrador (el comando pnpm admin:crear)', () => {
    it('crea una cuenta ADMIN con la contraseña en Argon2id, y puede iniciar sesión', async () => {
      const email = emailNuevo();

      const admin = await crearAdministrador(db, hasher, { email, nombre: 'Operaciones', password: CLAVE });

      expect(contrato.validar('Usuario', admin)).toEqual({ ok: true });
      expect(admin).toMatchObject({ email, rol: 'ADMIN' });
      const guardado = await db.usuario.findUnique({ where: { email } });
      expect(guardado!.passwordHash).toMatch(/^\$argon2id\$/);
      const login = await http().post('/auth/login').send({ email, password: CLAVE }).expect(200);
      expect(decodeJwt(login.body.access_token).rol).toBe('ADMIN');
    });

    it('guarda el email normalizado', async () => {
      const email = emailNuevo();
      const admin = await crearAdministrador(db, hasher, { email: `  ${email.toUpperCase()} `, nombre: 'Operaciones', password: CLAVE });
      expect(admin.email).toBe(email);
    });

    it('si el email ya tiene cuenta, no la convierte en ADMIN', async () => {
      const datos = registroValido({ rol: 'CLIENTE' });
      await http().post('/auth/registro').send(datos).expect(201);

      await expect(crearAdministrador(db, hasher, { email: datos.email, nombre: 'Intruso', password: CLAVE })).rejects.toThrow(/ya tiene una cuenta/);

      expect((await db.usuario.findUnique({ where: { email: datos.email } }))!.rol).toBe('CLIENTE');
    });

    it.each([
      [{ email: 'no-es-un-email', nombre: 'Op', password: CLAVE }, /email/],
      [{ email: 'op@example.com', nombre: '   ', password: CLAVE }, /nombre/],
      [{ email: 'op@example.com', nombre: 'Op', password: 'corta12345' }, /12 caracteres/],
    ])('rechaza datos inválidos: %j', async (datos, mensaje) => {
      const intento = crearAdministrador(db, hasher, datos);
      await expect(intento).rejects.toBeInstanceOf(AdminInvalido);
      await expect(intento).rejects.toThrow(mensaje);
    });

    it('el registro público sigue sin aceptar el rol ADMIN', async () => {
      expect((await http().post('/auth/registro').send(registroValido({ rol: 'ADMIN' }))).status).toBe(400);
    });
  });

  describe('GET /usuarios?rol=… (solo ADMIN)', () => {
    it('lista las cuentas de ese rol por nombre, según el contrato y sin datos sensibles', async () => {
      const token = await tokenDeAdmin();
      const zoe = registroValido({ rol: 'REPARTIDOR', nombre: 'Zoe Repartidora' });
      const ana = registroValido({ rol: 'REPARTIDOR', nombre: 'Ana Repartidora' });
      await http().post('/auth/registro').send(zoe).expect(201);
      await http().post('/auth/registro').send(ana).expect(201);

      const res = await http().get('/usuarios?rol=REPARTIDOR').set('Authorization', `Bearer ${token}`).expect(200);

      expect(contrato.validar('ListaUsuarios', res.body)).toEqual({ ok: true });
      expect(res.body.usuarios.every((u: { rol: string }) => u.rol === 'REPARTIDOR')).toBe(true);
      const nombres = res.body.usuarios.map((u: { nombre: string }) => u.nombre);
      expect(nombres).toEqual([...nombres].sort((a: string, b: string) => a.localeCompare(b)));
      expect(nombres.indexOf('Ana Repartidora')).toBeLessThan(nombres.indexOf('Zoe Repartidora'));
      expect(JSON.stringify(res.body)).not.toMatch(/password|argon2/);
    });

    it('respeta el límite', async () => {
      const token = await tokenDeAdmin();
      await http().post('/auth/registro').send(registroValido({ rol: 'COMERCIO' })).expect(201);
      await http().post('/auth/registro').send(registroValido({ rol: 'COMERCIO' })).expect(201);

      const res = await http().get('/usuarios?rol=COMERCIO&limite=1').set('Authorization', `Bearer ${token}`).expect(200);

      expect(res.body.usuarios).toHaveLength(1);
    });

    it('otro rol → 403; sin token → 401; rol inexistente → 400', async () => {
      const datos = registroValido({ rol: 'COMERCIO' });
      await http().post('/auth/registro').send(datos).expect(201);
      const comercio = (await http().post('/auth/login').send({ email: datos.email, password: datos.password })).body.access_token;

      expect((await http().get('/usuarios?rol=CLIENTE').set('Authorization', `Bearer ${comercio}`)).status).toBe(403);
      expect((await http().get('/usuarios?rol=CLIENTE')).status).toBe(401);
      const token = await tokenDeAdmin();
      expect((await http().get('/usuarios?rol=JEFE').set('Authorization', `Bearer ${token}`)).status).toBe(400);
      expect((await http().get('/usuarios').set('Authorization', `Bearer ${token}`)).status).toBe(400);
    });
  });
});
