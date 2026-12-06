# 🍔 App del Cliente (Expo)

App de React Native (Expo) donde el cliente sigue su pedido en un **mapa MapLibre GL** con calles de OpenStreetMap.

```text
GET /api/pedidos/{id}/seguimiento   → estado, entrega y ETA (se vuelve a pedir cada 30 s)
WS  /api/seguimiento                → posición del repartidor en vivo (cada vez que la informa)
```

- **WebSocket** (`src/seguimiento-socket.ts`): se autentica con el token en el primer mensaje, pide seguir el pedido y reconecta solo con espera creciente (0,5 s, 1 s, 2 s… hasta 10 s). No reintenta si el token fue rechazado (4401) o el pedido no es suyo.
- **Mapa** (`src/mapa-html.ts`): una sola página con MapLibre GL que se muestra en un `iframe` (web, `Mapa.web.tsx`) o en un `WebView` (celular, `Mapa.tsx`). MapLibre se carga de jsDelivr con la versión fija y su huella SRI.
- **Tiles:** usa los servidores de OpenStreetMap, que sirven para desarrollo. En producción hay que usar un proveedor de tiles propio o pago (su política de uso no permite tráfico alto).
- Por ahora el número de pedido se escribe a mano (todavía no hay una lista "mis pedidos").

## Comandos (desde esta carpeta)

| Tarea | Comando |
| :--- | :--- |
| En el navegador | `pnpm web` (http://localhost:8082) |
| En el celular (Expo Go) | `pnpm start` y escanear el QR |
| Tests | `pnpm test` |
| Revisar tipos | `pnpm typecheck` |

Habla solo con el gateway: `EXPO_PUBLIC_API_URL` (por defecto `http://localhost:3000/api`); la URL del WebSocket sale de esa misma dirección.
