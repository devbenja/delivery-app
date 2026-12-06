// Dónde está el API Gateway. Expo copia al código las variables EXPO_PUBLIC_* al compilar.
// En un celular de verdad, "localhost" es el propio celular: hay que poner la IP de la compu,
// por ejemplo EXPO_PUBLIC_API_URL=http://192.168.0.10:3000/api
export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:3000/api';

/** Cada cuánto se pide de nuevo la foto completa (estado y ETA); las posiciones llegan por WebSocket al instante. */
export const INTERVALO_ETA_MS = 30_000;
