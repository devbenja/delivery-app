import { createSign, generateKeyPairSync, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import Redis from 'ioredis';
import request from 'supertest';
import { inject } from 'vitest';
import { ConsumidorEventos, JWT_AUDIENCE, JWT_ISSUER, type Rol } from '@delivery/shared';
import { PrismaClient } from '../../src/generated/prisma/client';
import { buildApp } from '../../src/app.factory';
import { AppConfig } from '../../src/config';
import { MINIO_CLAVE, MINIO_USUARIO } from './minio';

/** Par de claves "del servicio de usuarios" para los tests: catálogo solo recibe la pública. */
const claves = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

/** Un puerto donde no escucha nadie: simula Redis caído. */
export const REDIS_CAIDO = 'redis://127.0.0.1:1';

export function testConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    databaseUrl: inject('databaseUrl'),
    redisUrl: inject('redisUrl'),
    rabbitmqUrl: inject('rabbitmqUrl'),
    outboxPollMs: 100,
    port: 0,
    host: '127.0.0.1',
    jwtPublicKeyPem: claves.publicKey,
    menuTtlSegundos: 60,
    s3: {
      endpoint: inject('s3Url'),
      endpointPublico: inject('s3Url'),
      region: 'us-east-1',
      bucket: 'fotos-pruebas',
      accessKey: MINIO_USUARIO,
      secretKey: MINIO_CLAVE,
    },
    // En los tests el barrido se llama a mano (barrer()): nunca corre solo.
    fotosBarridoMs: 0,
    ...overrides,
  };
}

export async function startApp(overrides: Partial<AppConfig> = {}): Promise<INestApplication> {
  const app = await buildApp(testConfig(overrides));
  await app.init();
  // Hasta que la cola esté declarada y enlazada, RabbitMQ descartaría lo que publique un test.
  await app.get(ConsumidorEventos).listo();
  return app;
}

/** Cliente Prisma independiente de la app, para inspeccionar (o tocar) la base "desde afuera". */
export function testDb(): PrismaClient {
  return new PrismaClient({ datasourceUrl: inject('databaseUrl') });
}

/** Cliente Redis independiente de la app, para inspeccionar la caché "desde afuera". */
export function testRedis(): Redis {
  return new Redis(inject('redisUrl'));
}

const base64url = (valor: object) => Buffer.from(JSON.stringify(valor)).toString('base64url');

/** Valor del header Authorization para `sub` con `rol`, firmado como lo haría el servicio de usuarios. */
export function bearer(sub: string, rol: Rol = 'COMERCIO'): string {
  const ahora = Math.floor(Date.now() / 1000);
  const encabezado = base64url({ alg: 'RS256', typ: 'JWT' });
  const carga = base64url({ sub, rol, iss: JWT_ISSUER, aud: JWT_AUDIENCE, iat: ahora - 10, exp: ahora + 3600 });
  const firma = createSign('RSA-SHA256').update(`${encabezado}.${carga}`).sign(claves.privateKey, 'base64url');
  return `Bearer ${encabezado}.${carga}.${firma}`;
}

export function productoValido(overrides: Record<string, unknown> = {}) {
  return {
    nombre: 'Pizza muzzarella',
    descripcion: 'Salsa de tomate, muzzarella y orégano',
    precio_centavos: 1250,
    moneda: 'ARS',
    stock: 20,
    ...overrides,
  };
}

/** POST /productos como el comercio `comercioId`. */
export function crearProducto(app: INestApplication, comercioId: string, body: object = productoValido()) {
  return request(app.getHttpServer()).post('/productos').set('Authorization', bearer(comercioId)).send(body);
}

/** Una semana con las mismas franjas todos los días (contracts/api/catalogo.openapi.yaml v0.2.0, `Semana`). */
export const todaLaSemana = (franjas: { abre: string; cierra: string }[]) => ({
  lunes: franjas,
  martes: franjas,
  miercoles: franjas,
  jueves: franjas,
  viernes: franjas,
  sabado: franjas,
  domingo: franjas,
});
export const SIEMPRE_ABIERTO = todaLaSemana([{ abre: '00:00', cierra: '24:00' }]);
export const SIEMPRE_CERRADO = todaLaSemana([]);

/** PUT /comercios/me/horario como el comercio `comercioId`. */
export function guardarHorario(app: INestApplication, comercioId: string, semana: object, rol: Rol = 'COMERCIO') {
  return request(app.getHttpServer()).put('/comercios/me/horario').set('Authorization', bearer(comercioId, rol)).send({ semana });
}

export const nuevoComercio = () => randomUUID();
export const claveMenu = (comercioId: string) => `catalogo:menu:${comercioId}`;
export const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
