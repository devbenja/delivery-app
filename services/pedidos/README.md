# 📦 Servicio de Pedidos

Microservicio NestJS que crea pedidos y avisa al resto del sistema con el **patrón Outbox**.

- Contrato REST: [`contracts/api/pedidos.openapi.yaml`](../../contracts/api/pedidos.openapi.yaml)
- Contrato de eventos: [`contracts/events/pedidos.asyncapi.yaml`](../../contracts/events/pedidos.asyncapi.yaml)

## Cómo funciona

```text
POST /pedidos ──► PedidosService ──► UNA transacción en Postgres
                                       ├─ INSERT pedidos (+ pedido_items)
                                       └─ INSERT outbox_events   ← "la bandeja de salida"

OutboxWorker (cada OUTBOX_POLL_MS) ──► lee outbox_events pendientes
                                     ──► publica en RabbitMQ (exchange delivery.events, con confirmación)
                                     ──► marca published_at
```

- El cuerpo de las solicitudes se valida **directamente contra el YAML del contrato** con el paquete compartido [`@delivery/shared`](../../packages/shared): si el contrato cambia, la validación cambia con él.
- Si RabbitMQ está caído, los pedidos se siguen creando; los eventos esperan en la outbox (`attempts`, `last_error`) y salen cuando vuelve.
- Entrega **al menos una vez**: un evento puede llegar repetido; los consumidores deduplican por `event_id`.

## Comandos (desde esta carpeta)

| Tarea | Comando |
| :--- | :--- |
| Primera vez: crear `.env` | `copy .env.example .env` |
| Regenerar el cliente Prisma (también corre solo en `pnpm install`) | `pnpm prisma:generate` |
| Crear/actualizar tablas en el Postgres local | `pnpm db:migrate` |
| Desarrollo con recarga | `pnpm start:dev` |
| Tests de integración (necesita Docker) | `pnpm test` |
| Compilar y ejecutar | `pnpm build` y `pnpm start` |

Los tests levantan **su propio** Postgres y RabbitMQ desechables con Testcontainers: no tocan la base de datos de `infra/docker-compose.yml`.
