# 🗼 Servicio de Operaciones (la torre de control)

Microservicio NestJS de la Fase 16 ([`docs/adr/012-torre-de-control.md`](../../docs/adr/012-torre-de-control.md)). Tiene dos entradas:

- **Recolector de las Dead Letter Queues:** vacía las DLQ de todos los consumidores y archiva cada mensaje fallido con el motivo.
- **API HTTP** (`127.0.0.1:3007`), **solo para `ADMIN`**: ver los mensajes, reprocesarlos o descartarlos, y leer la auditoría.

Contratos:

- Eventos: [`contracts/events/operaciones.asyncapi.yaml`](../../contracts/events/operaciones.asyncapi.yaml) (los headers con que llega cada mensaje y cómo se reprocesa).
- API: [`contracts/api/operaciones.openapi.yaml`](../../contracts/api/operaciones.openapi.yaml) (desde el panel se usa por el gateway: `/api/operaciones/...`).

## Cómo funciona

```text
consumidor ──falla──► <cola>.dlq  (con x-motivo, x-error, x-intentos…)
                          │
                          ▼
                     operaciones ──guarda──► operaciones.mensajes_fallidos ──ack──► (sale de RabbitMQ)
                          │
     admin: reprocesar ───┴──► <cola> (cuerpo intacto, sin x-intentos)  +  operaciones.auditoria
```

| Situación | Qué hace |
| :--- | :--- |
| Llega un mensaje a una DLQ | Lo guarda (cuerpo byte por byte) y recién después hace `ack` |
| RabbitMQ reentrega uno ya guardado | No lo duplica (SHA-256 de cola + cuerpo + `x-fallo-en`) |
| Llega sin nota (camino viejo, por `nack`) | Lo guarda con motivo `DESCONOCIDO` |
| La base no está | Lo devuelve a la DLQ (`nack` con requeue) y vuelve a probar después |
| Reprocesar | Publica en la cola de origen con confirmación, en la misma transacción que el cambio de estado y la auditoría. Si RabbitMQ no lo acepta → 503 y no cambia nada |
| Dos administradores a la vez | Uno gana; el otro recibe 409 |
| Descartar | Exige una nota (3 a 500 caracteres) |

**La auditoría es de solo agregar:** un trigger de Postgres rechaza `UPDATE`, `DELETE` y `TRUNCATE` sobre `operaciones.auditoria`.

**DLQ que escucha** (`COLAS_DLQ`, separadas por coma): por defecto, `catalogo.stock.dlq`, `pedidos.saga.dlq`, `pagos.pedido-cancelado.dlq`, `notificaciones.pedido-confirmado.dlq` y `despacho.pedidos.dlq`. La cola de origen sale del nombre de la DLQ (sin `.dlq`), así que reprocesar solo publica en esas colas.

## Comandos (desde esta carpeta)

| Tarea | Comando |
| :--- | :--- |
| Primera vez: crear `.env` | `copy .env.example .env` |
| Crear/actualizar tablas en el Postgres local | `pnpm db:migrate` |
| Desarrollo con recarga | `pnpm start:dev` |
| Tests de integración (necesita Docker) | `pnpm test` |
| Compilar y ejecutar | `pnpm build` y `pnpm start` |

Los tests usan su propio Postgres y RabbitMQ desechables (Testcontainers).
