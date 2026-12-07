# 📨 Servicio de Notificaciones

Microservicio NestJS con dos entradas: **escucha eventos** de RabbitMQ y genera los avisos, y una **API HTTP** (`127.0.0.1:3004`) para que cada persona lea los suyos y los marque como leídos.

- Contrato de eventos: [`contracts/events/notificaciones.asyncapi.yaml`](../../contracts/events/notificaciones.asyncapi.yaml)
- Contrato de la API: [`contracts/api/notificaciones.openapi.yaml`](../../contracts/api/notificaciones.openapi.yaml) (desde las apps se usa por el gateway: `/api/notificaciones`)
- Evento que consume: `pedido.confirmado.v1`: el pedido ya está pagado, así que la cocina nunca prepara algo que no se cobró (saga, [`docs/adr/004-saga-del-pedido.md`](../../docs/adr/004-saga-del-pedido.md)) ([`contracts/events/pedidos.asyncapi.yaml`](../../contracts/events/pedidos.asyncapi.yaml))

## Cómo funciona

```text
pedidos ──publica──► delivery.events ──pedido.confirmado.v1──► notificaciones.pedido-confirmado ──► consumidor
                                                                  │  ▲                              │
                                       copia con su motivo │  │ vence la espera (5 s)        │ falla transitoria
                                                                  ▼  │                              ▼
                                         notificaciones.pedido-confirmado.dlq            notificaciones.pedido-confirmado.reintento
```

Por cada pedido nuevo guarda dos avisos en `notificaciones.notificaciones`: **"Recibimos tu pedido"** al cliente y **"Tienes un pedido nuevo"** al comercio. En esta fase el envío es simulado: se escribe en el log (`📨 [simulado] ...`).

| Situación | Qué hace |
| :--- | :--- |
| Procesado bien | `ack` |
| Evento repetido (mismo `event_id`) | `ack` sin repetir el aviso (índice único `event_id + destinatario_id`) |
| JSON roto o fuera de contrato | directo a la **DLQ**, con `x-motivo` = `JSON_INVALIDO` o `FUERA_DE_CONTRATO` |
| Falla transitoria (p. ej. Postgres caído) | espera 5 s en `.reintento` y vuelve a probar; al 3.er fallo, a la **DLQ** con `REINTENTOS_AGOTADOS` |
| RabbitMQ caído o conexión cortada | reintenta conectarse cada 2 s, solo |

- **Si el servicio está apagado** los eventos esperan en la cola durable y se procesan al volver. Pero la cola la crea este servicio: tiene que haber arrancado **al menos una vez**; antes de eso, RabbitMQ descarta lo que pedidos publica.
- **La DLQ la vacía el servicio `operaciones`** (Fase 16, [`docs/adr/012-torre-de-control.md`](../../docs/adr/012-torre-de-control.md)): cada mensaje llega con una nota (`x-motivo`, `x-error`, `x-intentos`…), se archiva, y un administrador lo reprocesa o lo descarta desde el panel de administración (`http://localhost:5174`). Si la copia con la nota no se puede publicar, el mensaje llega igual por `nack`, sin motivo.
- `REINTENTO_MS` es un argumento de la cola `.reintento`: si lo cambias, borra esa cola en el panel para que se cree de nuevo (RabbitMQ no deja redeclarar una cola con otros argumentos).

## API de lectura

| Operación | Qué hace |
| :--- | :--- |
| `GET /notificaciones?estado=no_leidas&limite=50` (`estado`: `no_leidas` o `todas`; `limite`: 1 a 100) | Avisos **propios** (`sub` del token), del más nuevo al más viejo, y el total `no_leidas` |
| `PUT /notificaciones/{id}/leida` | Marca un aviso propio como leído. Idempotente: repetirlo no cambia la fecha. Uno ajeno → 404 |

El panel del comercio ([`apps/comercio-web`](../../apps/comercio-web)) consulta `GET` cada 5 s (*polling*). El servicio verifica el token por su cuenta con la **clave pública** del servicio de usuarios (`JWT_PUBLIC_KEY_FILE`).

## Comandos (desde esta carpeta)

| Tarea | Comando |
| :--- | :--- |
| Primera vez: crear `.env` | `copy .env.example .env` |
| Crear/actualizar tablas en el Postgres local | `pnpm db:migrate` |
| Desarrollo con recarga | `pnpm start:dev` |
| Tests de integración (necesita Docker) | `pnpm test` |
| Compilar y ejecutar | `pnpm build` y `pnpm start` |

Los tests usan un RabbitMQ y un Postgres **reales** y desechables (Testcontainers): comprueban la topología de colas, los reintentos, la DLQ, la deduplicación, la reconexión, que los eventos esperan mientras el servicio está apagado y la API de lectura (solo avisos propios, filtros, validación e idempotencia).
