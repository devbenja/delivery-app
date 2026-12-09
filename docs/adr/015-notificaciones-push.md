# ADR-015: Notificaciones push al celular (fan-out con Expo Push)

- **Estado:** Aprobado
- **Fecha:** 2026-12-09
- **Decisores:** Benja (Tech Lead & Product Owner)
- **Área:** `services/notificaciones`, `services/despacho`, `services/gateway`, `apps/cliente-mobile`, `apps/repartidor-mobile`, `services/operaciones` (DLQ). Contratos:

  | Contrato | Versión |
  | :--- | :--- |
  | `notificaciones.asyncapi.yaml` | v0.5.0 |
  | `notificaciones.openapi.yaml` | v0.2.0 |
  | `despacho.asyncapi.yaml` | v0.6.0 |
  | `gateway.openapi.yaml` | v0.16.0 |
  | `operaciones.asyncapi.yaml` | v0.1.1 |

## 1. Contexto

Hasta la Fase 18, notificaciones solo guardaba avisos en una **bandeja**, y solo para dos momentos:

- al cliente: "recibimos tu pedido";
- al comercio: "tienes un pedido nuevo".

Para enterarse de algo más había que tener la app abierta y mirando. Pero los momentos que importan pasan con el celular en el bolsillo:

- **al repartidor:** "te tocó un pedido";
- **al cliente:** "tu pedido va en camino" y "llegó".

Mandar un aviso a un celular tiene tres dificultades que no teníamos:

1. **Uno a muchos.** Un evento (`pedido.retirado.v1`) le interesa a varias personas. Cada persona puede tener varios celulares, y cada persona puede haber silenciado algunos avisos.
2. **Un servicio externo poco confiable.** Los avisos salen por Expo, y de ahí por Apple (APNs) y Google (FCM). Pueden responder 429 o 503, tardar, o aceptar un aviso que después no entregan.
3. **Celulares que dejan de existir.** Se desinstala la app, se cambia de teléfono, se le niega el permiso. Si no se limpian, se les sigue mandando para siempre.

## 2. El concepto: el altavoz (fan-out)

**Analogía: el altavoz de un aeropuerto.** Cuando cambia la puerta de un vuelo, el aeropuerto no busca a cada pasajero. Lo anuncia por altavoz en las salas donde están **los que deben escuchar**: los de ese vuelo, no todo el aeropuerto. Quien se puso audífonos ("no molestar") no oye el altavoz, pero el cambio igual queda en la **pantalla de salidas**. Si un parlante está roto, el técnico lo vuelve a probar un rato después. Si lo arrancaron de la pared, se saca de la lista.

| Aeropuerto | Delivery |
| :--- | :--- |
| El cambio de puerta | Un evento del pedido (`pedido.asignado.v1`, `pedido.retirado.v1`…). |
| Los pasajeros de ese vuelo | El cliente y el repartidor de ese pedido (la **ficha** del pedido). |
| Los parlantes de cada sala | Los celulares registrados de cada persona (`dispositivos`). |
| Los audífonos | Las **preferencias**: qué avisos suenan en el celular. |
| La pantalla de salidas | La **bandeja**: guarda todos los avisos, aunque estén silenciados. |
| El parlante que falla un rato | Expo responde 429/5xx: **reintento** con espera creciente. |
| El parlante arrancado de la pared | `DeviceNotRegistered`: el celular **se borra**. |

**Fan-out** ("abrir en abanico") es eso: una entrada que se reparte en muchas salidas. Aquí son tres niveles: un evento → varias personas → varios celulares.

## 3. Decisión

### Un solo consumidor para todo el pedido

La cola `notificaciones.pedidos` escucha seis eventos: `pedido.confirmado`, `cancelado`, `listo`, `asignado`, `retirado` y `entregado` (`.v1`). Tiene sus colas `.reintento` y `.dlq`. Las colas viejas (`notificaciones.pedido-creado`, `notificaciones.pedido-confirmado` y sus variantes) se borran al arrancar.

Notificaciones guarda una **ficha** de cada pedido (`notificaciones.pedidos`):

- `pedido.confirmado` la crea, con cliente, comercio y dirección;
- `pedido.asignado` le pone el repartidor;
- `pedido.listo` la marca lista.

Así cada aviso sabe **a quién** va sin preguntarle a otro servicio.

| Evento | Cliente | Repartidor |
| :--- | :--- | :--- |
| confirmado | Recibimos tu pedido | — |
| asignado | — | Tienes un pedido para llevar (o "listo para retirar", si ya estaba listo) |
| listo | Tu pedido está listo | Pasa a retirar el pedido (si ya tiene repartidor) |
| retirado | Tu pedido va en camino | — |
| entregado | ¡Llegó tu pedido! | — |
| cancelado | Cancelamos tu pedido, con el motivo en palabras simples (salvo que lo haya cancelado él mismo) | Te quitamos el pedido, y la ficha queda sin repartidor |

Despacho ahora publica `pedido.asignado.v1`. El script Lua que asigna escribe el evento en el outbox de Redis **en la misma operación atómica** que el cambio de estado (Fase 9): no puede quedar una asignación sin evento.

**Si un evento llega antes que la confirmación:**

- Lo normal es que sea por milisegundos: despacho asigna apenas se confirma. Notificaciones vuelve a mirar tres veces (100, 200 y 300 ms).
- Si la confirmación sigue sin aparecer, es una falla transitoria: el mensaje va a la cola de reintento y, si nunca aparece, a la DLQ.

Una asignación vieja no pisa a una nueva: se compara `asignado_en`.

### Todo en una transacción; el envío, después

Al procesar un evento, **en la misma transacción** de Postgres:

1. se bloquea la ficha (`SELECT … FOR UPDATE`, para que dos eventos del mismo pedido no se pisen);
2. se escriben los avisos en la bandeja (con `skipDuplicates`: un evento repetido no avisa dos veces);
3. se escribe una fila en `envios` por cada celular del destinatario, **si su preferencia lo permite**.

El consumidor no llama a Expo. Solo despierta al **enviador** (`EnviadorPush`), que trabaja aparte. Es el mismo principio que el outbox de la Fase 9: primero se guarda la intención en la base y después se cumple. Si Expo está caído, RabbitMQ no se entera y los eventos no se atascan.

### El enviador

Cada `PUSH_INTERVALO_MS` (2 s), o apenas lo despiertan, el enviador:

1. **Reserva** hasta 100 envíos pendientes con `FOR UPDATE SKIP LOCKED` y un plazo (`PUSH_RESERVA_MS`). Dos réplicas del servicio nunca toman el mismo, y si una se cae a mitad, el envío vuelve a estar disponible al vencer el plazo.
2. Los manda a `POST /send` de Expo en un solo pedido (Expo acepta hasta 100). Con `EXPO_ACCESS_TOKEN` agrega `Authorization: Bearer …`.
3. Expo responde un **ticket** por aviso. Que lo acepte no significa que llegó: Expo todavía tiene que pasárselo a Apple o Google.
4. A los 15 minutos (`PUSH_RECIBOS_MS`) pide los **recibos** (`POST /getReceipts`). Ahí se sabe si llegó.

Qué pasa con cada resultado:

| Resultado | Qué hace |
| :--- | :--- |
| Ticket ok | ENVIADO, y se guarda el ticket. |
| Recibo ok | ENTREGADO. |
| 429, 5xx, sin conexión o `MessageRateExceeded` | Reintento con espera creciente (`base × 2^(intentos−1)`: 10 s, 20 s, 40 s…). Al quinto intento, FALLIDO. |
| Otro 4xx (el pedido a Expo está mal) | FALLIDO, sin reintentos: repetirlo daría lo mismo. |
| `DeviceNotRegistered` (en el ticket o en el recibo) | FALLIDO, y **el celular se borra**. |
| Sin recibo después de 24 h | FALLIDO con `SIN_RECIBO`. |

**Limpieza (cada hora):** se borran los envíos terminados de más de 7 días y los celulares que no abrieron la app en 60 días.

La entrega es **al menos una vez** (*at-least-once*). Si el servicio se cae justo después de que Expo aceptó y antes de guardar el ticket, el aviso se manda otra vez. Preferimos un aviso repetido a uno perdido.

### Celulares y preferencias

**Celulares** (`POST /notificaciones/dispositivos`, con token y plataforma):

- Solo CLIENTE y REPARTIDOR. El comercio trabaja con el panel web abierto.
- La app lo registra **cada vez que se abre** con sesión: así `visto_en` dice si se sigue usando.
- Un token es de **un solo usuario**: si otra persona inicia sesión en ese celular, el token pasa a ella.
- Máximo 10 celulares por usuario. Al pasarse, se suelta el que hace más tiempo que no se ve.
- Al **salir** (o al cerrar todas las sesiones), la app lo da de baja (`DELETE …/dispositivos/{token}`) **antes** de cerrar la sesión, porque después ya no podría autenticarse.

**Preferencias** (`GET/PUT /notificaciones/preferencias`):

- Una por tipo de aviso de su rol, todas activas al empezar.
- Solo deciden si el celular **suena**: la bandeja guarda el aviso igual.

### En las apps

- **La lógica está en `src/push.ts`, sin importar Expo**, así se prueba en Node con un `Notificador` falso. Hace esto: pedir permiso, obtener el token, registrar, dar de baja y leer el pedido de un aviso tocado.
- **`src/push-expo.ts` es lo que habla con Expo:**
  - usa `expo-notifications`, `expo-device` y `expo-constants`;
  - crea el canal "pedidos" de Android;
  - muestra el aviso aunque la app esté abierta.
- **`push-expo.web.ts`** es la versión para el navegador, sin avisos.
- **Al tocar un aviso:**
  - en el cliente, abre el seguimiento de ese pedido;
  - en el repartidor, solo abre la app (su pedido ya se ve en la pantalla principal).
- **Las preferencias:**
  - en el cliente están en la pantalla 🔔 Avisos;
  - en el repartidor, en una tarjeta del panel.

## 4. Alternativas descartadas

- **Llamar a Expo desde el consumidor, por evento.** Es más simple, pero si Expo responde 503, el evento de RabbitMQ va a reintento y después a la DLQ, mezclando "no entiendo el evento" con "Expo está caído". Además, un evento con tres celulares que falla en el segundo repetiría el primero.
- **Firebase Cloud Messaging y APNs directo.** Son dos integraciones, con credenciales y formatos distintos, para lo mismo. Expo Push las unifica, es gratis y las apps ya son Expo. Si mañana hace falta algo que Expo no ofrece, el cambio queda en `EnviadorPush`: el resto del diseño (envíos, reintentos, limpieza) sirve igual.
- **Una tabla de "suscripciones" por pedido.** Es más general, pero hoy los destinatarios salen de la ficha sin ambigüedad. Se puede agregar si aparecen otros interesados (por ejemplo, "seguir el pedido de un amigo").
- **Borrar el celular al vencer la sesión.** Notificaciones no se entera de que venció una sesión. El celular se da de baja al salir, se limpia con `DeviceNotRegistered` o a los 60 días sin abrir la app.

## 5. Consecuencias

- **Positivas:**
  - El cliente y el repartidor se enteran con la app cerrada. El repartidor no tiene que mirar la pantalla para saber que le tocó un pedido.
  - Si Expo falla, no afecta al resto: los eventos se procesan igual y los envíos esperan.
  - Los celulares muertos se limpian solos.
- **Negativas / riesgos:**
  - **Para que lleguen avisos de verdad hace falta:**
    - una *development build* (o una build de la tienda): Expo Go en Android ya no recibe push remotos desde el SDK 53;
    - un `projectId` de EAS en `app.json` (`extra.eas.projectId`). Sin él, la app no pide token: los avisos quedan apagados y la pantalla de avisos lo indica;
    - las credenciales de FCM (Android) y APNs (iOS) cargadas en EAS.
  - **En el navegador no hay avisos.** La demo web sigue funcionando sin ellos.
  - **Si la sesión vence y el usuario no sale**, el celular sigue registrado y puede recibir avisos de esa cuenta hasta que vuelva a entrar con otra, se desinstale la app o pasen 60 días.
  - **Avisos repetidos**: posibles, aunque raros (al menos una vez).
  - **El texto del aviso viaja por Apple, Google y Expo.** Por eso no lleva datos sensibles: ni el teléfono, ni el pago, ni la dirección completa del cliente. Solo el pedido, el tipo de aviso y la calle de entrega para el repartidor.
  - `EXPO_ACCESS_TOKEN` es un secreto: va en el `.env`, nunca en el repo.
