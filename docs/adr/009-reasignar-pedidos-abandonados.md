# ADR-009: Reasignar el pedido de un repartidor que se desconecta

- **Estado:** Aprobado
- **Fecha:** 2026-12-06
- **Decisores:** Benja (Tech Lead & Product Owner)
- **Área:** `services/despacho`, `contracts/events/despacho.asyncapi.yaml` (v0.4.0), `contracts/api/despacho.openapi.yaml` (v0.3.0)

## 1. Contexto

Despacho le asigna un pedido al repartidor libre y conectado más cercano. Pero si ese repartidor se desconecta antes de retirarlo (se le apaga el teléfono, se queda sin señal, cierra la app), el pedido queda **suyo para siempre**:

- El comercio lo ve "Listo" en el tablero y nadie pasa a buscarlo.
- Los demás repartidores no lo reciben, porque ya tiene dueño.

Pasó en el entorno local: dos pedidos de la fritanga de prueba quedaron asignados a repartidores de pruebas anteriores que ya no existían. Mientras tanto, el repartidor de la demo recibía pedidos de otro comercio.

## 2. El concepto: una reserva con vencimiento

**Analogía: la mesa reservada en un restaurante.** Si a los 15 minutos no llegaste, la mesa se le da al siguiente de la fila. Si ya estás sentado comiendo, nadie te la quita.

| Restaurante | Despacho |
| :--- | :--- |
| La reserva | La asignación (`despacho:repartidor:<id>:pedido`) |
| "Ya llegué" | El repartidor manda su ubicación (renueva `...:activo`, que vence a los 60 s) |
| No llegó a tiempo | `...:activo` venció y el pedido sigue `ASIGNADO` |
| Ya está comiendo | El pedido está `EN_CAMINO`: la comida la tiene él, no se reasigna |

## 3. Decisión

- Cada 15 s (`REVISION_ABANDONOS_MS`) despacho recorre a los repartidores ocupados con `SCAN`. Son pocos: uno por moto con pedido.
- Para cada repartidor sin `activo`, un script Lua hace todo de una vez:
  1. Comprueba que sigue sin conexión, que el pedido sigue `ASIGNADO` y que sigue siendo suyo.
  2. Devuelve el pedido a `BUSCANDO_REPARTIDOR` y lo pone en la fila con su fecha original (no pierde el turno), conservando la marca de "listo".
  3. Libera al repartidor y anota quién lo tenía (`repartidor_anterior`).
- Después se asignan los pendientes, como cuando un repartidor queda libre.
- Si vuelve el repartidor que se desconectó, `GET /repartidores/me/asignacion` responde sin pedido y `PUT .../retirado` responde 404.
- No se publica ningún evento: para `pedidos` y para el comercio nada cambia (sigue "Listo"), solo cambia quién lo va a buscar.

## 4. Alternativas descartadas

| Alternativa | Por qué no |
| :--- | :--- |
| Vencimiento con notificaciones de Redis (keyspace events) | No son confiables: si despacho está caído cuando vence la clave, el aviso se pierde. El barrido no se pierde nada. |
| Reasignar también los `EN_CAMINO` | La comida ya salió con esa persona: otro repartidor no puede entregarla. Eso es un incidente para soporte, no una reasignación. |
| Que el comercio "libere" al repartidor a mano | El comercio no sabe si el repartidor se desconectó o solo viene en camino. |

## 5. Consecuencias

- Un pedido abandonado se reasigna en 60–75 s (los 60 s del vencimiento más, como mucho, 15 s hasta el próximo barrido).
- **Verificación:** `services/despacho/test/abandono.spec.ts`, con 4 casos:
  - se pasa al siguiente repartidor conectado;
  - si no hay nadie, espera en la fila;
  - un pedido `EN_CAMINO` no se toca;
  - un repartidor conectado no pierde su pedido.
