import { useCallback, useEffect, useRef, useState } from 'react';
import { SesionVencida } from './api';

/**
 * Carga datos del gateway al montar, cada `cadaMs` (si se pide) y cuando cambia `version`.
 * Si la sesión venció, avisa con `alVencer`; cualquier otro error queda en `error` (y se conservan los datos viejos).
 */
export function useCarga<T>(cargar: () => Promise<T>, alVencer: () => void, { cadaMs, version = 0 }: { cadaMs?: number; version?: number } = {}) {
  const [datos, setDatos] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cargarRef = useRef(cargar);
  cargarRef.current = cargar;
  const vencerRef = useRef(alVencer);
  vencerRef.current = alVencer;

  const recargar = useCallback(async () => {
    try {
      const nuevos = await cargarRef.current();
      setDatos(nuevos);
      setError(null);
    } catch (err) {
      if (err instanceof SesionVencida) return vencerRef.current();
      setError('No se pudo cargar. Se vuelve a intentar sola.');
    }
  }, []);

  useEffect(() => {
    void recargar();
    if (!cadaMs) return;
    const timer = setInterval(() => void recargar(), cadaMs);
    return () => clearInterval(timer);
  }, [recargar, cadaMs, version]);

  return { datos, error, recargar };
}
