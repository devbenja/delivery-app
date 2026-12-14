// La configuración de los builds con EAS (docs/guia-despliegue.md): que un cambio no rompa el APK de prueba.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const leer = (archivo: string) => JSON.parse(readFileSync(path.join(__dirname, '..', archivo), 'utf8'));
const app = leer('app.json').expo;
const eas = leer('eas.json');

describe('publicación con EAS', () => {
  it('tiene un identificador fijo en Android e iOS (cambiarlo después es publicar otra app)', () => {
    expect(app.android.package).toBe('com.antojo.cliente');
    expect(app.ios.bundleIdentifier).toBe('com.antojo.cliente');
  });

  it('el perfil preview genera un APK instalable a mano, sin tienda', () => {
    expect(eas.build.preview.distribution).toBe('internal');
    expect(eas.build.preview.android.buildType).toBe('apk');
  });

  it('el perfil production genera el paquete de Play Store (AAB)', () => {
    expect(eas.build.production.android.buildType).toBe('app-bundle');
  });

  it('la URL de la API no está escrita en eas.json: viene del entorno de EAS de cada perfil', () => {
    expect(JSON.stringify(eas)).not.toMatch(/EXPO_PUBLIC_API_URL|https?:\/\//);
    expect(eas.build.preview.environment).toBe('preview');
    expect(eas.build.production.environment).toBe('production');
  });
});

it('pide la ubicación explicando para qué, y solo con la app abierta', () => {
  const [, opciones] = app.plugins.find((p: unknown) => Array.isArray(p) && p[0] === 'expo-location');
  expect(opciones.locationWhenInUsePermission).toMatch(/dirección/);
  expect(opciones.isAndroidBackgroundLocationEnabled).not.toBe(true);
});

describe('APK de prueba en la red local (docs/guia-despliegue.md)', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const configurar = require('../app.config.js') as (c: { config: Record<string, unknown> }) => { plugins: unknown[] };
  const plugins = () => configurar({ config: structuredClone(app) }).plugins;
  const anterior = process.env.PERMITIR_HTTP_LOCAL;
  afterEach(() => {
    if (anterior === undefined) delete process.env.PERMITIR_HTTP_LOCAL;
    else process.env.PERMITIR_HTTP_LOCAL = anterior;
  });

  it('por defecto (Play Store, EAS) Android sigue bloqueando HTTP sin cifrar', () => {
    delete process.env.PERMITIR_HTTP_LOCAL;
    expect(plugins()).toEqual(app.plugins);
  });

  it('con PERMITIR_HTTP_LOCAL=1 permite HTTP, para hablar con la PC por el Wi-Fi', () => {
    process.env.PERMITIR_HTTP_LOCAL = '1';
    expect(plugins()).toEqual([...app.plugins, './plugins/http-en-red-local']);
  });
});
