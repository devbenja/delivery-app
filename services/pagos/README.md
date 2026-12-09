# 💳 Servicio de Pagos

Microservicio NestJS que cobra un pedido con una tarjeta **tokenizada** y garantiza, con **claves de idempotencia**, que un mismo intento de pago nunca se cobre dos veces.

- Contrato REST: [`contracts/api/pagos.openapi.yaml`](../../contracts/api/pagos.openapi.yaml) (incluye los tokens de prueba de la pasarela simulada)

## Cómo funciona

```text
POST /pagos  (Idempotency-Key: <uuid>, { pedido_id, token_tarjeta })
   1. ¿La clave ya existe para este cliente?
        ├─ terminada, misma solicitud  → devuelve la respuesta guardada  (Idempotent-Replayed: true)
        ├─ terminada, OTRA solicitud   → 422
        ├─ en proceso                  → 409 + Retry-After: 1
        └─ nueva                       → la reserva (clave primaria en Postgres: gana una sola)
   2. GET pedidos/{id} con el token de la persona → monto y moneda (nunca del cuerpo)
   3. Crea el pago PENDIENTE  (índice único parcial: un solo pago PENDIENTE/APROBADO por pedido)
   4. Pasarela.cobrar(referencia = id del pago)  ← también idempotente: un reintento no cobra otra vez
   5. Guarda APROBADO/RECHAZADO en el pago y la respuesta en la clave → 201
```

- **Dos redes de seguridad:** la clave de idempotencia frena los reintentos del mismo intento; el índice único parcial en `pagos(pedido_id)` frena un segundo pago del mismo pedido aunque llegue con otra clave.
- **Si la pasarela no responde** (`502`), el pago queda `PENDIENTE` y la clave se suelta: reintentar **con la misma clave** retoma ese pago, y como la pasarela recibe la misma referencia, no hay cargo doble.
- **Si el proceso se cae** a mitad de camino, la reserva de la clave vence sola a los 30 s (`CLAVE_BLOQUEO_MS`) y el próximo reintento la retoma.
- **Errores antes de cobrar** (pedido ajeno → 404, pedido que no está `PENDIENTE_PAGO` → 409, pedidos caído → 502) borran la clave: no pasó nada, se puede reintentar con la misma.
- Las claves se recuerdan **24 h** (`CLAVE_VIDA_MS`); una limpieza cada hora borra las vencidas.
- **Datos de tarjeta:** solo llega el token; se guarda la marca y los últimos 4 dígitos. El cuerpo rechaza cualquier campo extra.
- **Límite conocido:** si la pasarela se cae para siempre después de cobrar y el cliente nunca reintenta, el pago queda `PENDIENTE`. Con una pasarela real haría falta una tarea de conciliación que le pregunte por esos pagos.

## Propinas (Fase 20, [`docs/adr/016-calificaciones-y-propinas.md`](../../docs/adr/016-calificaciones-y-propinas.md))

```text
POST /pagos/propinas  (Idempotency-Key: <uuid>, { pedido_id, monto_centavos, token_tarjeta })
   1-5. El mismo camino idempotente que POST /pagos, con estas diferencias:
        · el pedido tiene que estar ENTREGADO, hace 7 días o menos (si no → 409)
        · el monto lo elige el cliente: de C$10 a C$1,000
        · el repartidor sale de pedidos (quien lo entregó), nunca del cuerpo
        · el pago se guarda con concepto PROPINA y repartidor_id
        · aprobada, NO publica pago.aprobado.v1: la saga del pedido no se entera
```

- **Una propina por pedido:** el índice único parcial es ahora por `(pedido_id, concepto)`. Un pedido pagado admite su propina, pero otra propina con otra clave → 409. Una rechazada no cuenta.
- **La huella de la clave** incluye `PROPINA` y el monto: la misma clave con otro monto, o la clave de un pago del pedido, → 422.
- **Los reembolsos** (saga) solo devuelven pagos con concepto `PEDIDO`.
- `GET /pagos/propinas/recibidas` (solo REPARTIDOR): el total, la cantidad y las 50 propinas aprobadas más nuevas.

## Libro contable de las ganancias (Fase 21, [`docs/adr/017-libro-contable.md`](../../docs/adr/017-libro-contable.md))

```text
pedido.entregado.v1 (cola pagos.pedidos) ──► asiento ENTREGA   ENVIOS −envío · REPARTIDOR +(envío − comisión) · COMISIONES +comisión
propina APROBADA (misma transacción)      ──► asiento PROPINA   PROPINAS −monto · REPARTIDOR +monto
POST /ganancias/asientos/{id}/reversa     ──► el mismo asiento con el signo al revés (solo ADMIN, con motivo)
```

- **Doble entrada:** los movimientos de cada asiento suman cero. Postgres lo comprueba al confirmar la transacción (trigger diferido `libro_cuadra`).
- **Inmutable:** triggers impiden `UPDATE`, `DELETE` y `TRUNCATE` en `asientos` y `movimientos`. Un error se compensa con una reversa; un asiento se revierte una sola vez.
- **Una vez por hecho:** cada asiento tiene un `origen` único (`ENTREGA:{pedido}`, `PROPINA:{pago}`, `REVERSA:{asiento}`). Un evento repetido no anota nada.
- **El costo del envío** se guarda en el pago del pedido al cobrarlo (`costo_envio_centavos`, leído de pedidos). Una entrega cuyo pago no lo tiene (de antes de la Fase 21) no se anota; queda un aviso en el log.
- **Comisión:** `COMISION_ENVIO_PCT` (20 por defecto), redondeada hacia arriba. El centavo del redondeo es de la plataforma.
- `GET /ganancias/me` (REPARTIDOR, `?dias=1..31`): saldo, hoy, cada día (hora de Managua) y los últimos 50 movimientos.
- `GET /ganancias/reporte` (ADMIN, `?desde=&hasta=`, hasta 92 días): totales, cada repartidor, si el libro cuadra y los últimos 100 asientos.
- La cola se llama ahora `pagos.pedidos` (antes `pagos.pedido-cancelado`; las viejas se borran al arrancar).

## Comandos (desde esta carpeta)

| Tarea | Comando |
| :--- | :--- |
| Primera vez: crear `.env` | `copy .env.example .env` |
| Requisito: claves del servicio de usuarios | `pnpm keys:generate` en `services/usuarios` |
| Crear/actualizar tablas en el Postgres local | `pnpm db:migrate` |
| Desarrollo con recarga | `pnpm start:dev` |
| Tests de integración (necesita Docker) | `pnpm test` |
| Compilar y ejecutar | `pnpm build` y `pnpm start` |

Necesita el servicio de **pedidos** corriendo (`PEDIDOS_URL`): de ahí sale el monto.

Los tests levantan **su propio** Postgres desechable con Testcontainers y reemplazan a pedidos por un servidor falso. Incluyen ráfagas de 5 solicitudes simultáneas con la misma clave y una pasarela que "pierde" su respuesta después de cobrar.
