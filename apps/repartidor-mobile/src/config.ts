// Dónde está el API Gateway. Expo copia al código las variables EXPO_PUBLIC_* al compilar.
// En un celular de verdad, "localhost" es el propio celular: hay que poner la IP de la compu,
// por ejemplo EXPO_PUBLIC_API_URL=http://192.168.0.10:3000/api
export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:3000/api';

/** Cada cuánto el repartidor informa su posición (el servicio lo da por desconectado a los 60 s). */
export const INTERVALO_UBICACION_MS = 5_000;
