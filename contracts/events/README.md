# Contratos de Eventos Asíncronos (AsyncAPI)

En esta carpeta residirán las especificaciones formales de los eventos que viajan a través de **RabbitMQ** entre los microservicios.

## Estructura Estándar de Eventos:
Todo evento publicado en el bus debe contener los metadatos base:
- `event_id`: UUID único del evento (para deduplicación en consumidores).
- `trace_id`: ID de correlación W3C para rastreo distribuido con OpenTelemetry.
- `timestamp`: Fecha/hora en formato ISO 8601 UTC.
- `event_type`: Nombre del evento (ej: `pedido.creado.v1`).
- `payload`: Datos específicos del evento.

## Rastreo (docs/adr/005-observabilidad.md)

Además del sobre, cada mensaje lleva el header AMQP **`traceparent`** (W3C Trace Context), el "número de guía" del recorrido:

- Su trace id es **el mismo** que el `trace_id` del sobre.
- Quien publica lo arma desde el span que guardó el evento en la outbox; quien consume continúa el recorrido desde ahí y lo usa al publicar los eventos que provoca.
- Si un mensaje no lo trae (mensajes viejos), el consumidor continúa desde el `trace_id` del sobre.
