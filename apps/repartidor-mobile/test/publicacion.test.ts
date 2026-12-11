// La configuración de los builds con EAS (docs/guia-despliegue.md): que un cambio no rompa el APK de prueba.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const leer = (archivo: string) => JSON.parse(readFileSync(path.join(__dirname, '..', archivo), 'utf8'));
const app = leer('app.json').expo;
const eas = leer('eas.json');

describe('publicación con EAS', () => {
  it('tiene un identificador fijo en Android e iOS (cambiarlo después es publicar otra app)', () => {
    expect(app.android.package).toBe('com.antojo.repartidor');
    expect(app.ios.bundleIdentifier).toBe('com.antojo.repartidor');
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
