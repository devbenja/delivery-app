# 🛵 App del Repartidor (Expo)

App de React Native (Expo) para repartidores: con el botón **Conectarme** manda su posición cada 5 s a
`PUT /api/repartidores/me/ubicacion`, consulta su pedido asignado y lo marca como entregado.

- **GPS real** con `expo-location` (pide permiso al tocar "Conectarme").
- **Ubicación simulada** (pestaña Cuenta) para probar sin GPS: una moto que arranca cerca del centro de Managua y avanza 150 m por vuelta, primero al comercio (si cargó su ubicación) y después a la entrega.
- **Avisos al celular** (Fase 19, `docs/adr/015-notificaciones-push.md`):
  - avisa "te tocó un pedido", "pasa a retirarlo" y "te quitamos el pedido", aunque la app esté cerrada;
  - el celular se registra al entrar y se da de baja al salir;
  - en la tarjeta 🔔 Avisos se elige qué suena;
  - para recibirlos de verdad hacen falta una *development build* y el `projectId` de EAS, como en la app del cliente.
- **Tus ganancias** (Fase 21, `docs/adr/017-libro-contable.md`): la tarjeta 💰 lee el libro contable (`GET /api/ganancias/me`):
  - lo de hoy y el total;
  - una barra por cada uno de los últimos 7 días (hora de Managua);
  - los últimos movimientos, incluidas las correcciones en rojo.

  Debajo va el promedio de estrellas (Fase 20, `GET /api/repartidores/me/calificacion`). Se refresca cada minuto.
- La lógica sin pantallas (`src/api.ts`, `src/emisor.ts`, `src/simulador.ts`, `src/push.ts`, `src/ganancias.ts`) tiene tests en `test/` que corren en Node.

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
