# 🛵 Servicio de Despacho

Microservicio NestJS que sabe **dónde está cada repartidor**, le asigna cada pedido nuevo a la **moto libre más cercana** y publica su posición en vivo para el seguimiento.

- Contrato REST: [`contracts/api/despacho.openapi.yaml`](../../contracts/api/despacho.openapi.yaml)
- Contrato de eventos: [`contracts/events/despacho.asyncapi.yaml`](../../contracts/events/despacho.asyncapi.yaml)

## Cómo funciona

```text
Repartidor ── PUT /repartidores/me/ubicacion (cada 5 s) ──► GEOADD despacho:repartidores:geo
                                                            SET   …:activo  (vence a los 60 s)
                                                            ¿tiene pedido? → PUBLISH despacho:seguimiento:{pedido}
                                                            ¿está libre?   → intenta asignarle un pendiente

RabbitMQ  ── pedido.confirmado.v1 ──► registra el pedido (ZSET de pendientes)
                                  GEOSEARCH 5 km alrededor del retiro, del más cercano al más lejano
                                  └─► primer repartidor activo y libre: SET …:pedido NX  (gana uno solo)
                                      + pedido.asignado.v1 en la outbox, en el mismo script Lua
          ── pedido.listo.v1 ──────► habilita el retiro
          ── pedido.cancelado.v1 ──► CANCELADO y el repartidor queda libre (o una lápida si no lo conocía)

Repartidor ── PUT /pedidos/{id}/retirado ──► EN_CAMINO   ─┐ estado + evento en un solo script Lua
           ── PUT /pedidos/{id}/entregado ─► ENTREGADO   ─┘ (despacho:outbox) ──► pedido.retirado.v1 / pedido.entregado.v1

Cliente   ── GET /pedidos/{id}/seguimiento ──► posición del repartidor + ETA (OSRM o línea recta)
```

- **Todo vive en Redis** (con AOF activado en `infra/docker-compose.yml`): posiciones, asignaciones y pedidos pendientes. No hay Postgres en este servicio.
- **Asignación atómica:** el repartidor se "reserva" con `SET … NX` y el pedido con `HSETNX`. Si dos pedidos quieren la misma moto al mismo tiempo, solo uno lo consigue y el otro prueba con la siguiente.
- **"Conectado" = informó en el último minuto** (`ACTIVIDAD_MS`). Un celular sin señal deja de recibir pedidos solo.
- **Retiro:** el comercio carga su ubicación con `PUT /comercios/me/ubicacion`. Si no lo hizo, se busca repartidor alrededor de la entrega.
- **Retiro y entrega en orden:** el repartidor retira solo lo que el comercio marcó listo y entrega solo lo que retiró (si no → 409). La asignación (`pedido.asignado.v1`, Fase 19: notificaciones le avisa al repartidor) y cada paso dejan su evento en la **outbox de Redis** (`despacho:outbox`) en el mismo script Lua que cambia el estado; un trabajador lo publica en RabbitMQ y recién entonces lo saca de la lista.
- **Quién ve qué:** el seguimiento lo ve el cliente dueño, el repartidor asignado o un ADMIN; para cualquier otro, el pedido "no existe" (404).
- **ETA:** se pide a OSRM (`OSRM_URL`, ver [`infra/osrm`](../../infra/osrm/README.md)) con 800 ms de espera máxima. Si falla, se estima en línea recta a 20 km/h con un 40 % extra por las vueltas (`fuente: ESTIMADA`) y no se le vuelve a preguntar a OSRM durante 30 s.
- **Límites conocidos:** la ETA es del repartidor a la entrega (no suma el tramo hasta el comercio); un pedido que nadie toma queda pendiente hasta que se conecte un repartidor cerca.
- **Promedio del repartidor** (Fase 20, [`docs/adr/016-calificaciones-y-propinas.md`](../../docs/adr/016-calificaciones-y-propinas.md)):
  - `pedido.calificado.v1` suma las estrellas en Redis (`despacho:repartidor:{id}:calificacion`: `suma` y `cantidad`);
  - un script Lua marca el pedido como sumado (`despacho:calificado:{pedido}`, 30 días) y suma en el mismo paso, así un evento repetido no cuenta dos veces;
  - el promedio sale en el seguimiento (`calificacion_repartidor`) y en `GET /repartidores/me/calificacion`.

## Comandos (desde esta carpeta)

| Tarea | Comando |
| :--- | :--- |
| Primera vez: crear `.env` | `copy .env.example .env` |
| Requisito: claves del servicio de usuarios | `pnpm keys:generate` en `services/usuarios` |
| Desarrollo con recarga | `pnpm start:dev` |
| Tests de integración (necesita Docker) | `pnpm test` |
| Compilar y ejecutar | `pnpm build` y `pnpm start` |

Para mirar por dentro: `docker exec delivery_redis redis-cli GEOPOS despacho:repartidores:geo <repartidorId>` `docker exec delivery_redis redis-cli ZRANGE despacho:pedidos:pendientes 0 -1` y, para ver eventos que esperan publicarse, `docker exec delivery_redis redis-cli LRANGE despacho:outbox 0 -1`.

Los tests levantan **su propio** Redis y RabbitMQ con Testcontainers, y reemplazan a OSRM por un servidor falso que puede responder bien, fallar o tardar.
