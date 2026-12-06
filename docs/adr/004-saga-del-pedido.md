# ADR-004: La saga del pedido (stock, pago y compensaciones)

- **Estado:** Aprobado
- **Fecha:** 2026-12-06
- **Decisores:** Benja (Tech Lead & Product Owner)
- **Área:** Pedidos, catálogo, pagos, despacho y notificaciones

## 1. Contexto

Hasta la Fase 7 cada servicio funcionaba por su cuenta:

- Un pedido nuevo le avisaba al comercio y le asignaba un repartidor **antes de pagarse**.
- El stock del catálogo **no bajaba** con los pedidos.
- El precio de cada producto lo mandaba la app, y nadie lo comparaba con el del catálogo. Una app modificada podía pedir un vigorón a C$0.01 y pagar eso.

Para juntar todo en la app del cliente se necesita una sola historia coherente: reservar el stock, cobrar, cocinar y entregar. Si algo falla en el medio, hay que **deshacer lo que ya se hizo**.

Esos pasos viven en servicios distintos, cada uno con su propia base de datos. Por eso no existe una transacción que los abarque a todos.

## 2. El patrón: Saga

> **Analogía:** organizar un viaje. Reservas el vuelo, después el hotel, después el auto. Si el auto no está disponible, no "desreservas" mágicamente todo: llamas al hotel y cancelas, y pides la devolución del vuelo.
>
> Cada paso tiene su **paso inverso** (una *compensación*), y alguien lleva la lista de qué se hizo para saber qué deshacer.

Una **saga** es una transacción larga partida en pasos locales. Cada paso es una transacción normal en **un** servicio y publica un evento. Si un paso falla, se ejecutan las compensaciones de los pasos anteriores.

En este proyecto, el que "lleva la lista" es el **servicio de pedidos**: el estado del pedido **es** el estado de la saga. Los demás servicios hacen su parte y avisan con eventos. A esto se lo llama una saga **orquestada por estado**: el que decide el siguiente paso es uno solo, y es fácil de seguir.

## 3. Decisión

### 3.1 Los estados del pedido

```text
              stock.reservado.v1             pago.aprobado.v1
   CREADO ───────────────────────► PENDIENTE_PAGO ───────────────────► CONFIRMADO ──► (despacho, cocina)
     │                                   │
     │ stock.rechazado.v1                │ el cliente cancela, o vence el plazo de pago
     ▼                                   ▼
  CANCELADO  ◄───────────────────────────┘        → pedido.cancelado.v1 → compensaciones
```

| Paso | Servicio | Qué hace | Compensación (si después se cancela) |
| :--- | :--- | :--- | :--- |
| 1. Crear el pedido | pedidos | Guarda el pedido `CREADO` + `pedido.creado.v1` (outbox) | Marcarlo `CANCELADO` |
| 2. Reservar el stock | catálogo | Resta el stock **de todos los productos o de ninguno**, verifica el precio → `stock.reservado.v1` / `stock.rechazado.v1` | **Devolver el stock** |
| 3. Cobrar | pagos | Cobra con la Idempotency-Key de la Fase 7 → `pago.aprobado.v1` | **Reembolsar** |
| 4. Confirmar | pedidos | `CONFIRMADO` + `pedido.confirmado.v1` → la cocina recibe el aviso y despacho busca repartidor | — |

### 3.2 Reglas

1. **La cocina y la moto solo se enteran de pedidos pagados.** Notificaciones y despacho escuchan `pedido.confirmado.v1`, ya no `pedido.creado.v1`. Así nunca hay que "avisarle a la cocina que no prepare": prevenir un paso es más barato que compensarlo.
2. **Tarjeta rechazada ≠ pedido cancelado.** Se mantiene la decisión de la Fase 7: el cliente puede reintentar con otra tarjeta. El pedido sigue en `PENDIENTE_PAGO` hasta que:
   - el pago se aprueba → `CONFIRMADO`;
   - el cliente lo cancela (`POST /pedidos/{id}/cancelar`) → `CANCELADO` (`CANCELADO_POR_CLIENTE`);
   - vence el plazo de pago (`vence_pago_en`, 15 minutos) → `CANCELADO` (`PAGO_VENCIDO`). Así el stock reservado no queda tomado para siempre.
3. **Catálogo decide el precio.** Al reservar, compara el precio de cada ítem con el del catálogo. Si no coincide, o el producto no es de ese comercio, rechaza la reserva y el pedido se cancela antes de poder pagarse.
4. **Pagos solo cobra pedidos `PENDIENTE_PAGO`.** Antes de que haya stock reservado no se puede pagar.
5. **Carrera entre cancelar y pagar.** El cliente toca "Cancelar" justo mientras su pago se aprueba, o el plazo vence en ese segundo. Pedidos ya lo canceló cuando llega `pago.aprobado.v1`, y **lo deja cancelado**. Pagos escucha `pedido.cancelado.v1` y **reembolsa** cualquier pago aprobado de ese pedido, aunque la aprobación llegue después de la cancelación. Para eso guarda la lista de pedidos cancelados y la revisa también cuando termina un cobro.

### 3.3 Cómo se garantiza cada mensaje

- **Outbox en todos los que publican** (pedidos ya la tenía; ahora también catálogo y pagos): el cambio de estado y su evento se guardan en la misma transacción.
- **Consumidores idempotentes:**
  - catálogo: una reserva por pedido (clave primaria `pedido_id`);
  - pedidos: las transiciones solo ocurren desde el estado esperado, así que repetir un evento no cambia nada;
  - pagos: un pedido cancelado se guarda una sola vez y el reembolso usa la misma referencia ante la pasarela.
- **Eventos fuera de orden:** si un pedido se cancela antes de que catálogo procese su `pedido.creado.v1`, catálogo guarda una "lápida" (reserva `CANCELADA`) y nunca resta ese stock.
- Las colas nuevas usan la misma topología de la Fase 4: cola principal, cola de reintento con TTL y DLQ. La lógica de consumo, la outbox y el publicador viven ahora en `@delivery/shared` para no copiarlos en cada servicio.

## 4. Consecuencias

- `pedido.creado.v1` no cambia. Despacho y notificaciones cambian a `pedido.confirmado.v1`, con colas nuevas. Las colas viejas (`*.pedido-creado`) se borran al arrancar para que no acumulen mensajes sin consumidor.
- El comercio recibe el aviso "pedido nuevo" recién cuando el cliente pagó.
- Un pedido sin pagar retiene su stock como mucho 15 minutos (`PLAZO_PAGO_MS`).
- El reembolso de la pasarela es simulado, igual que el cobro.
- Lo que la app del cliente muestra mientras espera son estados del servidor: "Reservando tus productos…", "Paga tu pedido", "¡Confirmado!", "Se canceló: …".
