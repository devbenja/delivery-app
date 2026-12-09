# 📨 Servicio de Notificaciones

Microservicio NestJS con tres partes:

- **Escucha los eventos del pedido** en RabbitMQ y genera los avisos.
- **Los manda al celular** con Expo Push (Fase 19, [`docs/adr/015-notificaciones-push.md`](../../docs/adr/015-notificaciones-push.md)).
- **Tiene una API HTTP** (`127.0.0.1:3004`) para leer los avisos y marcarlos como leídos, y para registrar los celulares y elegir qué avisos suenan.

- Contrato de eventos: [`contracts/events/notificaciones.asyncapi.yaml`](../../contracts/events/notificaciones.asyncapi.yaml)
- Contrato de la API: [`contracts/api/notificaciones.openapi.yaml`](../../contracts/api/notificaciones.openapi.yaml) (desde las apps se usa por el gateway: `/api/notificaciones`)
- **Eventos que consume:**
  - `pedido.confirmado.v1`: el pedido ya está pagado, así que la cocina nunca prepara algo que no se cobró (saga, [`docs/adr/004-saga-del-pedido.md`](../../docs/adr/004-saga-del-pedido.md));
  - `pedido.cancelado.v1`;
  - `pedido.listo.v1`;
  - `pedido.asignado.v1`;
  - `pedido.retirado.v1`;
  - `pedido.entregado.v1`.

## Cómo funciona

```text
pedidos/despacho ──► delivery.events ──pedido.*.v1 (6)──► notificaciones.pedidos ──► consumidor
                                                                  │  ▲                              │
                                       copia con su motivo │  │ vence la espera (5 s)        │ falla transitoria
                                                                  ▼  │                              ▼
                                         notificaciones.pedidos.dlq                      notificaciones.pedidos.reintento
```

Con `pedido.confirmado` crea la **ficha** del pedido (`notificaciones.pedidos`: cliente, comercio, dirección; después, el repartidor). Con ella cada evento sabe a quién avisar (la tabla completa está en el contrato).

En **una transacción**:

1. se guardan los avisos en la bandeja (`notificaciones.notificaciones`);
2. por cada celular del destinatario, si su preferencia lo permite, se guarda un **envío** (`notificaciones.envios`).

El **enviador** (`src/push/enviador.ts`) los manda a Expo en tandas de 100. Después pide los **recibos**:

- reintenta con espera creciente si Expo falla (429, 5xx o sin conexión);
- borra los celulares que Expo da por desinstalados (`DeviceNotRegistered`);
- limpia cada hora los envíos viejos y los celulares sin uso.

El log muestra cada aviso (`📨 PEDIDO_EN_CAMINO → CLIENTE …: … (1 celular)`).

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

## API

| Operación | Qué hace |
| :--- | :--- |
| `GET /notificaciones?estado=no_leidas&limite=50` (`estado`: `no_leidas` o `todas`; `limite`: 1 a 100) | Avisos **propios** (`sub` del token), del más nuevo al más viejo, y el total `no_leidas` |
| `PUT /notificaciones/{id}/leida` | Marca un aviso propio como leído. Idempotente: repetirlo no cambia la fecha. Uno ajeno → 404 |
| `POST /notificaciones/dispositivos` (`token`, `plataforma`) | Registra el celular (solo CLIENTE y REPARTIDOR). Si ya existe, actualiza `visto_en` y su dueño. Máximo 10 por persona |
| `DELETE /notificaciones/dispositivos/{token}` | Lo da de baja (al salir). Idempotente |
| `GET` / `PUT /notificaciones/preferencias` | Qué avisos de su rol suenan en el celular (la bandeja los guarda igual) |

El panel del comercio ([`apps/comercio-web`](../../apps/comercio-web)) consulta `GET` cada 5 s (*polling*). El servicio verifica el token por su cuenta con la **clave pública** del servicio de usuarios (`JWT_PUBLIC_KEY_FILE`).

## Comandos (desde esta carpeta)

| Tarea | Comando |
| :--- | :--- |
| Primera vez: crear `.env` | `copy .env.example .env` |
| Crear/actualizar tablas en el Postgres local | `pnpm db:migrate` |
| Desarrollo con recarga | `pnpm start:dev` |
| Tests de integración (necesita Docker) | `pnpm test` |
| Compilar y ejecutar | `pnpm build` y `pnpm start` |

### Avisos al celular (Expo Push)

| Variable | Para qué |
| :--- | :--- |
| `EXPO_PUSH_URL` | Por defecto, Expo de verdad. En local se puede apuntar a un Expo falso para ver los avisos sin celular |
| `EXPO_ACCESS_TOKEN` | Opcional (si el proyecto de EAS exige token). **Secreto: solo en `.env`** |
| `PUSH_INTERVALO_MS`, `PUSH_TANDA`, `PUSH_MAX_INTENTOS`, `PUSH_REINTENTO_BASE_MS`, `PUSH_RECIBOS_MS`, `PUSH_RESERVA_MS` | Ritmo del enviador (ver `.env.example`) |

Para que un celular reciba avisos de verdad hace falta una *development build* con el `projectId` de EAS. El detalle está en el ADR-015.

Los tests usan un RabbitMQ y un Postgres **reales** y desechables (Testcontainers): comprueban la topología de colas, los reintentos, la DLQ, la deduplicación, la reconexión, que los eventos esperan mientras el servicio está apagado y la API de lectura (solo avisos propios, filtros, validación e idempotencia).

También prueban los avisos al celular (`test/push.spec.ts`), con un Expo falso:

- el fan-out por persona y por celular;
- las preferencias;
- las tandas;
- `SKIP LOCKED`;
- los reintentos;
- tickets y recibos;
- la limpieza de celulares inválidos.
