# ADR-012: La torre de control: roles, mensajes fallidos y auditoría

- **Estado:** Aprobado
- **Fecha:** 2026-12-07
- **Decisores:** Benja (Tech Lead & Product Owner)
- **Área:** `services/operaciones` (nuevo), `services/usuarios`, `services/pedidos`, `services/despacho`, `services/gateway`, `packages/shared` (consumidor de eventos), `services/notificaciones`, `apps/admin-web` (nuevo). Contratos: `operaciones.openapi.yaml` v0.1.0, `operaciones.asyncapi.yaml` v0.1.0, `usuarios` v0.4.0, `pedidos` v0.7.0, `despacho` v0.5.0, `gateway` v0.13.0 y los AsyncAPI de cada consumidor.

## 1. Contexto

Hasta la Fase 15, el rol `ADMIN` existía en los tokens, pero no había nada que un administrador pudiera usar:

- **Nadie veía la plataforma completa.** Cada comercio ve sus pedidos; nadie veía todos los pedidos en curso, ni cuántos repartidores había conectados, ni cuánto se vendió hoy.
- **Los mensajes fallidos se acumulaban a ciegas.** Cada consumidor tiene su Dead Letter Queue (`<cola>.dlq`). Un mensaje llegaba ahí sin decir por qué falló, y la única forma de verlo era el panel de RabbitMQ.
- **No había forma segura de crear el primer administrador.** El registro público solo acepta `CLIENTE`, `COMERCIO` y `REPARTIDOR`, y así debe seguir.

## 2. El concepto: las llaves de un edificio

**Analogía: las llaves de un edificio de oficinas.** El portero no te pregunta tu nombre en cada puerta: mira qué llave tienes. La llave de cliente abre el lobby, la de un comercio abre su local, la del repartidor abre el depósito. La del administrador abre la sala de control. Las llaves no se piden en la recepción pública: la de la sala de control la entrega el dueño del edificio, en persona.

| Edificio | Delivery |
| :--- | :--- |
| La llave | El `rol` dentro del JWT. |
| El portero de la entrada | El gateway: cada ruta dice qué roles la abren (`x-roles` en el contrato). |
| La cerradura de cada puerta | Cada servicio vuelve a mirar el rol: no confía en que lo llamen bien. |
| La recepción pública | `POST /auth/registro`: nunca entrega la llave `ADMIN`. |
| El dueño entregando la llave en persona | `pnpm --filter @delivery/usuarios admin:crear`, desde la terminal del servidor. |
| El libro de visitas de la sala de control | La auditoría: quién entró y qué tocó. No se le arrancan hojas. |

A esto se le llama **RBAC** (control de acceso basado en roles): los permisos se dan al rol, no a cada persona.

## 3. Decisión

### Primer administrador

- **Comando local:** `admin:crear` pide email, nombre y contraseña (oculta, mínimo 12 caracteres). También los toma de `ADMIN_EMAIL`, `ADMIN_NOMBRE` y `ADMIN_PASSWORD` para automatizarlo.
- **Nunca convierte una cuenta existente en ADMIN:** si el email ya existe, falla. Así no se le puede dar la llave por error a una cuenta de cliente.
- No hay ninguna ruta HTTP que cree administradores.

### Lectura de toda la plataforma (solo `ADMIN`)

| Ruta | Servicio | Qué da |
| :--- | :--- | :--- |
| `GET /api/usuarios?rol=COMERCIO` | usuarios | El directorio de cuentas. |
| `GET /api/pedidos?estado=…` | pedidos | Los pedidos de todos los comercios (antes, solo CLIENTE y COMERCIO). |
| `GET /api/pedidos/metricas?fecha=…` | pedidos | Las métricas del día en hora de Managua: creados, en curso, entregados, cancelados por motivo, facturado y ticket promedio. |
| `GET /api/repartidores/conectados` | despacho | Quién está conectado, dónde y si lleva un pedido. |

### Mensajes fallidos: la nota del cartero

**Analogía: la oficina de cartas sin destino del correo.** Antes, la carta llegaba a esa oficina sin nota. Ahora el cartero pega una nota con el motivo, y alguien de la oficina las ordena en un archivo y decide si cada una se reenvía o se descarta.

- **Cada consumidor** (el compartido `ConsumidorEventos` y el de notificaciones), en vez de `nack`, **publica una copia** en `<cola>.dlq` con headers que dicen por qué: `x-motivo` (`JSON_INVALIDO`, `EVENTO_DESCONOCIDO`, `FUERA_DE_CONTRATO`, `REINTENTOS_AGOTADOS`), `x-error`, `x-cola-origen`, `x-fallo-en` e `x-intentos`. Espera la confirmación de RabbitMQ y recién después hace `ack` del original.
  - Si la copia no se puede publicar, cae al camino de antes: `nack` sin requeue. El mensaje llega a la DLQ igual, pero sin nota.
- **El servicio nuevo `operaciones`** (puerto 3007, schema `operaciones`) escucha las cinco DLQ. Guarda cada mensaje en `mensajes_fallidos`, con el cuerpo **byte por byte** (`BYTEA`), y recién después hace `ack`.
  - **Deduplicación:** si RabbitMQ reentrega un mensaje ya guardado, no se duplica. La clave es el SHA-256 de la cola, el cuerpo y `x-fallo-en`.
  - **La cola de origen sale del nombre de la DLQ**, no del header. Así, reprocesar solo puede publicar en una cola cuya DLQ escuchamos.
- **Reprocesar** devuelve el cuerpo intacto a la cola de origen, sin `x-intentos` (empieza con intentos nuevos) y con el `traceparent` original. Los consumidores son idempotentes: si el evento ya se había aplicado, no pasa nada dos veces.
- **Descartar** exige una nota, que queda en la auditoría.

### Acciones de mayor privilegio, protegidas

- **Una sola vez:** reprocesar y descartar hacen un UPDATE condicional (`estado = PENDIENTE`) en una transacción. Si dos administradores tocan el botón a la vez, uno gana y el otro recibe 409: el mensaje no se reenvía dos veces.
- **Todo o nada:** el cambio de estado, la línea de auditoría y (al reprocesar) la publicación con confirmación van en la misma transacción. Si RabbitMQ no acepta el mensaje, se deshace todo y se responde 503: no queda un "reprocesado" que nunca se envió.

### Auditoría: el libro de actas

- La tabla `auditoria` guarda quién (`actor_id`, el `sub` del token), qué (`accion`), sobre qué (`objetivo`), por qué (`nota`), el número de guía (`trace_id`, para buscarlo con `pnpm traza`) y cuándo.
- **Es de solo agregar, y lo hace cumplir la base:** un trigger rechaza `UPDATE`, `DELETE` y `TRUNCATE`. Ni un bug del servicio ni alguien con acceso a la aplicación pueden reescribir lo que hizo un administrador.
- `GET /api/operaciones/auditoria` la lista, de la más nueva a la más vieja, paginada por cursor.

### `apps/admin-web` (puerto 5174)

- Un solo tablero con seis secciones: métricas del día, pedidos en curso, repartidores en el mapa, comercios (abierto, cerrado o sin horario), mensajes fallidos y auditoría.
- El login solo deja entrar a `ADMIN`. Si entra otra llave, cierra esa sesión en el servidor y avisa.
- Usa el manejador de sesión de la Fase 15 (renovación automática y "cerrar en todos los dispositivos").
- **El mapa** es el mismo de la app del cliente: MapLibre fijado con su huella (SRI) dentro de un iframe, que recibe los puntos por `postMessage`. Nunca ve el token.
- **El contenido de un mensaje fallido se muestra como texto**, nunca como HTML: viene de afuera y puede ser cualquier cosa.

## 4. Alternativas descartadas

- **Usar el panel de administración de RabbitMQ para las DLQ.** Ya existe, pero da acceso a todo el broker (borrar colas, ver credenciales), no deja auditoría y no explica el motivo. Además, "mover" un mensaje ahí es fácil de hacer dos veces.
- **Dejar los mensajes en la DLQ y leerlos con `basic.get` desde el panel.** RabbitMQ no permite buscar ni marcar un mensaje sin sacarlo de la cola; dos administradores podrían ver cosas distintas. Una tabla sí se consulta, se filtra y se bloquea.
- **Reprocesar con `x-intentos` conservado.** El mensaje volvería con los intentos ya gastados y, al primer error, terminaría otra vez en la DLQ.
- **Permisos por persona (ACL) en vez de roles.** Con un solo tipo de administrador no hace falta. Si mañana aparece "soporte, que solo mira", se agrega un rol.
- **Auditoría protegida solo por el código** (que el servicio "no tenga" una ruta para borrar). Alcanza con un bug, o con alguien que entre a la base con el usuario de la aplicación. El trigger no depende del código.
- **Crear el primer admin con una variable de entorno al arrancar.** Quedaría una contraseña en un archivo y el servidor podría recrear la cuenta sin que nadie lo note. El comando se corre a propósito, una vez.

## 5. Consecuencias

- **Positivas:**
  - Un mensaje fallido ya no es un misterio: dice por qué, dónde y cuántas veces falló, y se resuelve con un botón que queda registrado.
  - Las acciones peligrosas son de un solo uso y de todo o nada.
  - El RBAC se revisa en dos lugares (gateway y servicio). Una ruta mal configurada en el gateway no alcanza para abrir la sala de control.
- **Negativas / riesgos:**
  - Un servicio más que mantener y desplegar (8 en total).
  - Si `operaciones` está caído, los mensajes se juntan en las DLQ como antes, y se archivan cuando vuelve.
  - Un mensaje fuera de contrato que se reprocesa sin corregir vuelve a la DLQ: reprocesar es para fallas transitorias o bugs ya arreglados, y la interfaz lo dice.
  - La auditoría crece para siempre. Más adelante, si hace falta, se archiva por mes en otra tabla (copiando, nunca borrando).
