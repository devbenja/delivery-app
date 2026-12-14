# 🍔 App del Cliente (Expo)

App de React Native (Expo) donde el cliente **elige un comercio, arma el carrito, paga** y sigue su pedido en un **mapa MapLibre GL** con calles de OpenStreetMap.

## Compra (saga del pedido, `docs/adr/004-saga-del-pedido.md`)

```text
GET  /api/comercios                    → dónde se puede pedir
GET  /api/productos/buscar?q=…         → (Fase 17) un plato en todos los comercios
GET  /api/comercios/{id}/productos     → menú en córdobas (C$)
POST /api/pedidos                      → CREADO: el catálogo reserva el stock
GET  /api/pedidos/{id}  (cada 1 s)     → PENDIENTE_PAGO (a pagar) o CANCELADO (con el motivo)
POST /api/pagos  + Idempotency-Key     → APROBADO → el pedido pasa a CONFIRMADO → mapa
POST /api/pedidos/{id}/cancelar        → antes de pagar; el stock vuelve al menú
```

- **Buscador** (`src/busqueda.ts`, Fase 17): desde 2 letras busca productos en todos los comercios (300 ms después de la última tecla), tolerando tildes y errores. Agrupa los resultados por comercio y, al tocar uno, abre el menú con ese producto arriba ("Lo que buscaste").
- **Fotos** (`src/fotos.ts`, Fase 18): la foto del local (de `GET /api/comercios/fotos`) en la lista y en la cabecera del menú, y la de cada producto en el menú, el carrito y la búsqueda. Miniatura en las listas, grande en las portadas. Si no hay foto **o no carga**, se ve el emoji (`ImagenConRespaldo` en `src/ui.tsx`).
- **Carrito** (`src/carrito.ts`): lógica pura e inmutable; no deja pasar del stock ni de 99 unidades por producto. Los precios igual los verifica el catálogo al reservar.
- **Pago** (`src/pedido-flujo.ts`, `IntentoDePago`): una Idempotency-Key por intento. Si no llega respuesta y se toca "Pagar" de nuevo, se manda la misma clave y no se cobra dos veces; con otra tarjeta, otra clave. Una tarjeta rechazada **no** cancela el pedido: se puede probar otra.
- **Crear cuenta** (`src/Acceso.tsx`, `src/registro.ts`, Fase 25): nombre, email y contraseña; al terminar entra sola. Siempre con rol `CLIENTE`.
- **Entrega** (`src/DireccionesPantalla.tsx`, Fase 25, `docs/adr/020-direcciones-del-cliente.md`):
  - El cliente guarda hasta 10 direcciones. La última que eligió es a donde va el próximo pedido; se cambia desde el inicio, la Cuenta o el carrito.
  - El punto se marca moviendo el mapa por debajo de un pin fijo (`src/MapaElegir.tsx`), o con el GPS. El permiso de ubicación se pide solo al tocar **Usar mi ubicación**.
  - El pedido se lleva una **copia** (`aDireccionDeEntrega`): corregir o borrar una dirección no cambia los pedidos ya hechos.
- **Cupón** (`src/cupon.ts`, Fase 22, `docs/adr/018-cupones.md`):
  - "¿Tienes un cupón?" en el carrito lo revisa con `POST /api/cupones/validar` y muestra el descuento en el resumen. El descuento sale de los productos; el envío se paga entero.
  - Si el carrito cambia, se vuelve a revisar.
  - El canje de verdad es al hacer el pedido (`codigo_cupon`). Si justo se agotó, el pedido no se crea: la app quita el cupón, dice por qué, y el cliente decide si pide igual.

## Seguimiento

```text
GET /api/pedidos/{id}/seguimiento   → estado, entrega y ETA (se vuelve a pedir cada 30 s)
WS  /api/seguimiento                → posición del repartidor en vivo (cada vez que la informa)
```

- **WebSocket** (`src/seguimiento-socket.ts`): se autentica con el token en el primer mensaje, pide seguir el pedido y reconecta solo con espera creciente (0,5 s, 1 s, 2 s… hasta 10 s). No reintenta si el token fue rechazado (4401) o el pedido no es suyo.
- **Mapa** (`src/mapa-html.ts`): una sola página con MapLibre GL que se muestra en un `iframe` (web, `Mapa.web.tsx`) o en un `WebView` (celular, `Mapa.tsx`). MapLibre se carga de jsDelivr con la versión fija y su huella SRI.
- **Tiles:** usa los servidores de OpenStreetMap, que sirven para desarrollo. En producción hay que usar un proveedor de tiles propio o pago (su política de uso no permite tráfico alto).
- Un pedido hecho en otro momento se abre desde la pestaña **Mis pedidos**. El que está en curso también aparece arriba del inicio.

## Calificar y dejar propina (Fase 20, `docs/adr/016-calificaciones-y-propinas.md`)

- **Al entregarse el pedido**, el seguimiento muestra "¿Cómo te fue?": estrellas y comentario opcional para el comercio y para el repartidor (`POST /api/pedidos/{id}/calificacion`). Se puede una sola vez y hasta 7 días después. En **Mis pedidos**, los entregados sin calificar tienen el botón **Calificar**.
- **La propina** (`src/calificar.ts`, `IntentoDePropina`): se elige C$20, C$40 o C$60 y la tarjeta. Cada intento lleva su propia `Idempotency-Key`; reintentar el mismo intento después de un error de red repite la clave, así nunca se cobra dos veces.
- **Las estrellas**: "★ 4.6 (23)" en cada comercio de la lista y en la cabecera del menú (`GET /api/comercios/calificaciones`), o "Nuevo" si nadie lo calificó. El seguimiento muestra el promedio del repartidor mientras viene en camino.
- La pantalla está en `src/CalificarPantalla.tsx`. No se llama `Calificar.tsx` porque Windows no distingue mayúsculas en los nombres de archivo y chocaría con `calificar.ts`.

## Avisos al celular (Fase 19, `docs/adr/015-notificaciones-push.md`)

- **Al entrar**, la app pide permiso, obtiene el token de Expo Push y registra el celular. Lo vuelve a registrar cada vez que se abre.
- **Al salir** (o al cerrar todas las sesiones), lo da de baja antes de cerrar la sesión.
- **Tocar un aviso** abre el seguimiento de ese pedido.
- **🔔 Avisos** (en el inicio): un interruptor por tipo de aviso. La bandeja los guarda igual.
- **Dónde está cada parte:**
  - `src/push.ts`: la lógica, probada en Node con un `Notificador` falso;
  - `src/push-expo.ts`: lo que habla con `expo-notifications`;
  - `src/push-expo.web.ts`: el navegador, sin avisos.
- **Para recibirlos de verdad** hace falta:
  - una *development build* (Expo Go en Android no recibe push);
  - `extra.eas.projectId` en `app.json`;
  - las credenciales de FCM/APNs en EAS.

  Sin eso, la app funciona igual y la pantalla de avisos explica por qué no suenan.

## Comandos (desde esta carpeta)

| Tarea | Comando |
| :--- | :--- |
| En el navegador | `pnpm web` (http://localhost:8082) |
| En el celular (Expo Go) | `pnpm start` y escanear el QR |
| Tests | `pnpm test` |
| Revisar tipos | `pnpm typecheck` |

Habla solo con el gateway: `EXPO_PUBLIC_API_URL` (por defecto `http://localhost:3000/api`); la URL del WebSocket sale de esa misma dirección.
