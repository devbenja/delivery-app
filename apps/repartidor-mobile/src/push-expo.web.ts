// En el navegador no hay avisos push de Expo: la app sigue igual, sin ellos (Fase 19).
import type { ApiDeAvisos, EstadoAvisos } from './push';

export function useAvisos(_api: ApiDeAvisos, _alTocar: (pedidoId: string) => void): EstadoAvisos | null {
  return { estado: 'no-disponible' };
}
