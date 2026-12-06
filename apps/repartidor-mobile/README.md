# 🛵 App del Repartidor (Expo)

App de React Native (Expo) para repartidores: con el interruptor **Conectado** manda su posición cada 5 s a
`PUT /api/repartidores/me/ubicacion`, consulta su pedido asignado y lo marca como entregado.

- **GPS real** con `expo-location` (pide permiso al activar "Conectado").
- **Ubicación simulada** para probar sin GPS: una moto que arranca cerca del centro de Managua y avanza 150 m por vuelta, primero al comercio (si cargó su ubicación) y después a la entrega.
- La lógica sin pantallas (`src/api.ts`, `src/emisor.ts`, `src/simulador.ts`) tiene tests en `test/` que corren en Node.

## Comandos (desde esta carpeta)

| Tarea | Comando |
| :--- | :--- |
| En el navegador | `pnpm web` (http://localhost:8081) |
| En el celular (Expo Go) | `pnpm start` y escanear el QR |
| Tests | `pnpm test` |
| Revisar tipos | `pnpm typecheck` |

Habla solo con el gateway: `EXPO_PUBLIC_API_URL` (por defecto `http://localhost:3000/api`). En un celular de verdad
`localhost` es el propio celular: usa la IP de la compu, por ejemplo `EXPO_PUBLIC_API_URL=http://192.168.0.10:3000/api`
(y agrega ese origen a `CORS_ORIGENES` del gateway solo si usas la versión web desde otra máquina).
