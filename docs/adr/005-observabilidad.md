# ADR-005: Observabilidad (seguir un pedido por todos los servicios)

- **Estado:** Aprobado
- **Fecha:** 2026-12-06
- **Decisores:** Benja (Tech Lead & Product Owner)
- **Área:** Todos los servicios, el gateway y RabbitMQ

## 1. Contexto

Desde la Fase 8, un solo pedido pasa por **seis procesos**: gateway → pedidos → catálogo → pedidos → pagos → pedidos → notificaciones y despacho. La mitad del camino va por RabbitMQ, en otro momento y en otro proceso.

Cuando algo sale mal ("pagué y el comercio nunca se enteró"), hoy hay que abrir siete archivos de log, buscar a ojo el `pedido_id` y adivinar el orden. Además:

- Los logs son texto libre: no se pueden filtrar por pedido ni por solicitud.
- El `trace_id` del sobre de los eventos ya existía, pero lo inventaba cada servicio cuando le faltaba, y no aparecía en ningún log.
- RabbitMQ no llevaba el contexto: del lado que consume no se sabía qué solicitud había causado el mensaje.

## 2. El concepto: Trace ID

**Analogía: el número de guía de un paquete.** Cuando mandas un paquete, la empresa le pega una etiqueta con un número de guía. Cada centro de distribución que lo toca lo **escanea**: "llegó a Managua 10:02", "salió en camión 10:40", "entregado 15:10". Con el número de guía ves todo el viaje en una sola pantalla, aunque lo hayan tocado diez personas distintas.

| Paquete | Sistema |
| :--- | :--- |
| Número de guía | **trace_id**: 32 caracteres hex, uno por cada recorrido (una solicitud del cliente y todo lo que provoca) |
| Cada escaneo | **span**: un tramo con nombre, servicio, inicio, duración y resultado |
| "Este escaneo viene de aquel" | `parent span id`: arma el árbol del recorrido |
| La etiqueta pegada a la caja | El header **`traceparent`** (estándar W3C), que viaja en HTTP y en los mensajes de RabbitMQ |
| La pantalla de rastreo | Jaeger (opcional) o `pnpm traza <trace_id>` sobre los logs |

## 3. Decisión

### 3.1 OpenTelemetry, con spans explícitos

Se usa **OpenTelemetry** (el estándar abierto de la industria; cualquier visor lo entiende) desde `@delivery/shared/observabilidad`. Los spans se crean **a mano en los cuatro puntos donde el pedido cruza una frontera**, en vez de usar auto-instrumentación:

| Frontera | Span | Quién |
| :--- | :--- | :--- |
| Llega una solicitud HTTP | `SERVER` — continúa el `traceparent` que trae, o empieza un recorrido nuevo | middleware en todos los servicios |
| El gateway llama a un servicio | `CLIENT` — le pasa su propio `traceparent` | gateway |
| Se publica un evento | `PRODUCER` — cuelga del span que lo guardó en la outbox | trabajadores de outbox |
| Se consume un evento | `CONSUMER` — continúa el `traceparent` del mensaje | consumidores de RabbitMQ |

¿Por qué a mano? La auto-instrumentación parchea módulos de Node por debajo y es fácil que se rompa en silencio (por ejemplo, con el orden de los `import`). Con cuatro puntos explícitos se ve exactamente dónde pasa la etiqueta de mano en mano, y los tests lo pueden verificar.

### 3.2 La outbox recuerda el `traceparent`

El evento no se publica en la solicitud: lo publica el trabajador de la outbox después, desde otro contexto. Para no perder el hilo, cada fila de `outbox_events` guarda el `traceparent` del momento en que se escribió (columna nueva `traceparent` en pedidos, catálogo y pagos). El span `PRODUCER` cuelga de ese.

Un mensaje viejo sin header `traceparent` igual se puede seguir: el consumidor usa el `trace_id` del sobre.

### 3.3 El `trace_id` del sobre es el mismo que el del recorrido

Antes, `trace_id` del sobre y `traceparent` podían no coincidir. Ahora siempre son el mismo número: si hay un span activo, se usa su trace id.

### 3.4 Logs estructurados (JSON, una línea por evento)

Todos los servicios escriben con `LoggerJson`:

```json
{"ts":"2026-12-06T15:30:00.123Z","nivel":"log","servicio":"pedidos","contexto":"Http","mensaje":"POST /pedidos 201","trace_id":"4bf92f35…","span_id":"00f067aa0ba902b7","duracion_ms":12}
```

- `trace_id` y `span_id` salen solos del span activo: nadie tiene que acordarse de ponerlos.
- Cada solicitud HTTP deja una línea con método, ruta, código y duración.
- El nivel se elige con `LOG_LEVEL` (`error`, `warn`, `log`, `debug`; por defecto `log`).

### 3.5 El número de guía, visible para el cliente

El gateway devuelve **`X-Trace-Id`** en todas las respuestas, también en los errores. Si un cliente reporta un problema, con ese número se encuentra el recorrido completo.

### 3.6 Dónde se miran los recorridos

- **Sin instalar nada:** `pnpm traza <trace_id>` lee `.logs/` y muestra la línea de tiempo de todos los servicios.
- **Con Jaeger (opcional):** si `OTEL_EXPORTER_OTLP_ENDPOINT` está definido, los spans se mandan por OTLP/HTTP. `infra/docker-compose.yml` trae Jaeger en el perfil `observabilidad`. Sin esa variable no se exporta nada y no hay costo.

## 4. Consecuencias

- ✅ Un pedido se sigue de punta a punta con un solo número, a través de HTTP y RabbitMQ.
- ✅ Los logs se pueden filtrar por pedido, por solicitud o por servicio con cualquier herramienta (`jq`, Loki, CloudWatch…).
- ✅ Estándar abierto: cambiar Jaeger por otro visor (Tempo, Honeycomb, Datadog…) es cambiar una URL.
- ⚠️ Una columna más en tres tablas de outbox (migración sin pérdida: las filas viejas quedan con `null`).
- ⚠️ Los logs en JSON son menos cómodos de leer a ojo en la terminal; para eso está `pnpm traza`.
- ⚠️ No hay spans de Postgres ni de Redis: se agregarán si algún día hace falta medir consultas.
