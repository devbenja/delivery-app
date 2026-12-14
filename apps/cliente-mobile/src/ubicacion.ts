// El GPS, solo cuando la persona toca "Usar mi ubicación" (docs/adr/020-direcciones-del-cliente.md).
import * as Location from 'expo-location';
import type { Punto } from './seguimiento-socket';

const ESPERA_MS = 15_000;

export type Ubicacion = { ok: true; punto: Punto } | { ok: false; mensaje: string };

export async function miUbicacion(): Promise<Ubicacion> {
  let reloj: ReturnType<typeof setTimeout> | undefined;
  try {
    const { granted } = await Location.requestForegroundPermissionsAsync();
    if (!granted) return { ok: false, mensaje: 'No tenemos permiso para ver tu ubicación. Puedes mover el mapa hasta tu puerta.' };
    // Bajo techo el GPS puede no responder nunca: pasado un rato se sigue a mano.
    const limite = new Promise<never>((_, rechazar) => {
      reloj = setTimeout(() => rechazar(new Error('sin señal')), ESPERA_MS);
    });
    const { coords } = await Promise.race([Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }), limite]);
    return { ok: true, punto: { lat: coords.latitude, lng: coords.longitude } };
  } catch {
    return { ok: false, mensaje: 'No pudimos encontrarte. Revisa que la ubicación esté encendida, o mueve el mapa hasta tu puerta.' };
  } finally {
    clearTimeout(reloj);
  }
}
