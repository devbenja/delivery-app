# ADR-006: Ciclo de vida del pedido (máquina de estados y outbox en despacho)

- **Estado:** Aprobado
- **Fecha:** 2026-12-06
- **Decisores:** Benja (Tech Lead & Product Owner)
- **Área:** pedidos, despacho, gateway, panel del comercio, apps del cliente y del repartidor

## 1. Contexto

Hasta la Fase 10, un pedido llegaba a `CONFIRMADO` (pagado) y ahí se quedaba. Los estados `EN_PREPARACION`, `LISTO_PARA_RETIRO`, `EN_CAMINO` y `ENTREGADO` existían en el enum, pero nadie los usaba:

- El comercio solo recibía un aviso ("Tienes un pedido nuevo"). No podía aceptarlo, rechazarlo ni decir que estaba listo.
- El repartidor marcaba "entregado" directamente, aunque la cocina no lo hubiera terminado. La app deducía por su cuenta si ya lo había retirado: miraba si la moto había llegado al comercio.
- `pedidos` nunca se enteraba de la entrega: para él, todos los pedidos seguían `CONFIRMADO` para siempre.

## 2. El concepto: máquina de estados

**Analogía: un semáforo.** Pasa de verde a amarillo y de amarillo a rojo, siempre en ese orden. Nunca salta de verde a rojo, y nadie puede ponerlo en "violeta". Una máquina de estados es eso: una lista cerrada de estados y una tabla de **qué paso está permitido desde cada uno**. Todo lo que no está en la tabla se rechaza.

| Desde | Puede pasar a |
| :--- | :--- |
| `CREADO` | `PENDIENTE_PAGO`, `CANCELADO` |
| `PENDIENTE_PAGO` | `CONFIRMADO`, `CANCELADO` |
| `CONFIRMADO` | `EN_PREPARACION` (aceptar), `CANCELADO` (rechazar) |
| `EN_PREPARACION` | `LISTO_PARA_RETIRO` |
| `LISTO_PARA_RETIRO` | `EN_CAMINO` (el repartidor lo retiró) |
| `EN_CAMINO` | `ENTREGADO` |
| `ENTREGADO`, `CANCELADO` | — (finales) |

## 3. Decisión

### 3.1 La tabla vive en un solo lugar

`services/pedidos/src/pedidos/maquina-estados.ts` exporta `TRANSICIONES` y `puedePasar(desde, a)`. Un test la compara con el enum de Prisma y con el contrato `pedidos.openapi.yaml` v0.4.0, para que no se desincronicen.

Cada cambio de estado pasa por `pasar()`:

1. valida el paso con la tabla;
2. hace un `UPDATE … WHERE estado = <desde>` condicional. Si dos pestañas del comercio tocan "Aceptar" a la vez, solo una gana.

### 3.2 Quién mueve cada paso

| Paso | Quién | Cómo |
| :--- | :--- | :--- |
| Aceptar / rechazar / listo | Comercio | `POST /pedidos/{id}/aceptar\|rechazar\|listo` (solo los de su negocio; ajeno → 404) |
| Retirado | Repartidor asignado | `PUT /pedidos/{id}/retirado` en despacho; 409 si el comercio no lo marcó listo |
| Entregado | Repartidor asignado | `PUT /pedidos/{id}/entregado` en despacho; 409 si no lo retiró |

- **Repetir el mismo paso** devuelve 200/204 sin hacer nada: es idempotente, porque con mala señal la app reintenta.
- **Un paso que no corresponde** devuelve **409** con el estado actual, y el panel lo muestra y se refresca.

### 3.3 El rechazo reutiliza la compensación de la saga

Rechazar = `CANCELADO` con motivo `RECHAZADO_POR_COMERCIO`, y se publica el mismo `pedido.cancelado.v1` de la Fase 8. No hubo que escribir compensaciones nuevas:

- `pagos` reembolsa (`REEMBOLSADO`);
- `catalogo` devuelve el stock;
- `despacho` libera al repartidor.

### 3.4 Despacho avisa con un outbox en Redis

`despacho` no tiene base relacional (vive en Redis), así que el outbox de las otras fases (una tabla en Postgres) no aplica.

**Analogía: la bandeja de salida de una oficina.** Quien firma una carta no corre al correo: la deja en la bandeja, en el mismo movimiento en que la archiva. El cartero pasa, se lleva lo que hay y solo lo saca de la bandeja cuando el correo le firmó el recibo.

- Un **script Lua** (atómico en Redis) hace a la vez tres cosas: valida el paso, cambia el estado y hace `RPUSH` del evento a `despacho:outbox`. Nunca queda un estado cambiado sin su evento, ni un evento sin su estado.
- El worker `OutboxRedis` publica con *publisher confirms* y recién después hace `LPOP`. Si se cae en el medio, el evento se vuelve a mandar; los consumidores ya son idempotentes.
- Un candado (`SET NX PX` en `despacho:outbox:candado`) hace que, con varias instancias, solo una vacíe la bandeja a la vez y el orden se mantenga.

### 3.5 Eventos que llegan antes de tiempo

RabbitMQ no garantiza que `pedido.entregado.v1` llegue después de `pedido.retirado.v1`.

- Si `pedidos` recibe "entregado" cuando todavía está `LISTO_PARA_RETIRO`, lanza `EventoAdelantado`. El consumidor compartido lo manda a la **sala de espera** (la cola de reintento con demora, de la Fase 8) y lo vuelve a intentar cuando ya llegó el anterior.
- En `despacho`, una cancelación que llega antes que la confirmación deja una **lápida** (con vencimiento de 24 h) para que la confirmación tardía no reviva el pedido.

### 3.6 Las apps muestran lo que dice el servidor

- **Panel del comercio:** tablero "Pedidos en curso" con 4 columnas (`GET /pedidos/activos`, polling cada 5 s). "Por atender" cuenta los `CONFIRMADO`.
- **Repartidor:** usa `estado` y `listo_para_retirar` de su asignación. Muestra "Marcar retirado" solo cuando el comercio lo terminó, y la app ya no lleva la cuenta por su lado.
- **Cliente:** junta el estado de `pedidos` (la cocina) con el de `despacho` (la moto) y muestra el más avanzado. Si el comercio lo rechaza, le dice que se le devolvió el dinero.

## 4. Consecuencias

**A favor**
- Ningún pedido queda "colgado" en `CONFIRMADO`; los reportes y el historial (Fase 13) tienen estados reales.
- Las reglas están en una tabla testeada, no repartidas en `if` por todo el código.
- El rechazo con reembolso no necesitó código nuevo en pagos ni catálogo.

**En contra / pendiente**
- Si el comercio nunca acepta, el pedido espera para siempre. Un vencimiento automático (como el de 15 min para pagar) queda para otra fase.
- Un repartidor queda asignado desde que se confirma el pedido, aunque la cocina tarde. Asignar recién cerca de "listo" es una optimización futura.
- El cliente sigue el estado de la cocina con polling cada 5 s, no por WebSocket.
