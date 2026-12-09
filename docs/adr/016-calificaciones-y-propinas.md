# ADR-016: Calificaciones y propinas (promedios precalculados y un segundo cobro idempotente)

- **Estado:** Aprobado
- **Fecha:** 2026-12-09
- **Decisores:** Benja (Tech Lead & Product Owner)
- **Área:** `services/pedidos`, `services/catalogo`, `services/despacho`, `services/pagos`, `services/gateway`, `services/operaciones` (DLQ), `apps/cliente-mobile`, `apps/repartidor-mobile`. Contratos:

  | Contrato | Versión |
  | :--- | :--- |
  | `pedidos.openapi.yaml` | v0.8.0 |
  | `pedidos.asyncapi.yaml` | v0.7.0 |
  | `catalogo.openapi.yaml` | v0.5.0 |
  | `catalogo.asyncapi.yaml` | v0.5.0 |
  | `despacho.openapi.yaml` | v0.6.0 |
  | `despacho.asyncapi.yaml` | v0.7.0 |
  | `pagos.openapi.yaml` | v0.3.0 |
  | `gateway.openapi.yaml` | v0.17.0 |
  | `operaciones.asyncapi.yaml` | v0.1.2 |

## 1. Contexto

Después de la entrega, el cliente quiere decir cómo le fue y, si quiere, dejarle algo al repartidor. Eso trae tres preguntas:

1. **¿Dónde vive la calificación?** Es una opinión sobre un pedido. Solo es válida si el pedido es del cliente, se entregó y no se calificó antes. Quien sabe todo eso es `pedidos`.
2. **¿Cómo se muestra el promedio?** La lista de comercios muestra "★ 4.6 (23)" en cada tarjeta, y el seguimiento muestra el promedio del repartidor. Calcularlo en cada consulta exige recorrer todas las calificaciones, y esas viven en otro servicio.
3. **¿Cómo se cobra la propina sin romper lo que ya funciona?** El cobro del pedido es idempotente (Fase 9) y su aprobación arranca la saga (Fase 11). La propina es otro cobro, del mismo cliente y del mismo pedido.

## 2. El concepto: el marcador (dato precalculado)

En un partido de fútbol nadie vuelve a ver los 90 minutos para saber cómo van: mira el **marcador**. Cada gol suma uno, en el momento.

Un **agregado precalculado** es eso. En vez de guardar solo las calificaciones y promediarlas cada vez, cada servicio que muestra un promedio guarda dos números por comercio o por repartidor:

- `suma`: el total de estrellas;
- `cantidad`: cuántas calificaciones hubo.

Cada calificación nueva suma sus estrellas y uno a la cantidad. El promedio es `suma / cantidad`, y leerlo cuesta lo mismo con 3 calificaciones que con 30.000.

El riesgo del marcador es **anotar un gol dos veces**. Los eventos llegan "al menos una vez" (Fase 7): si el mismo `pedido.calificado.v1` llega dos veces, el promedio queda mal para siempre. Por eso cada suma es **idempotente**: se anota qué pedido ya se sumó, en el mismo paso que la suma.

## 3. Decisión

### 3.1 La calificación vive en `pedidos`

`POST /pedidos/{id}/calificacion` con estrellas (1 a 5) y un comentario opcional (hasta 500 caracteres) para el comercio y para el repartidor. Las reglas:

- Solo un CLIENTE, sobre un pedido suyo (uno ajeno → 404, como en el resto).
- Solo un pedido `ENTREGADO`, dentro de los 7 días desde `entregado_en`. Fuera de eso → 409.
- Una sola vez: la tabla `calificaciones` tiene `pedido_id` como clave primaria. Dos intentos simultáneos chocan en la base, y el segundo recibe 409.

Para saber a quién califica, `pedidos` guarda ahora `repartidor_id` y `entregado_en`, que llegan con `pedido.entregado.v1`.

La calificación y el evento `pedido.calificado.v1` se escriben en la **misma transacción**, con la outbox (Fase 6). El evento lleva solo las estrellas: los comentarios se quedan en `pedidos`, porque nadie más los necesita.

### 3.2 Los promedios viven donde se muestran

| Promedio | Dónde | Cómo se evita sumar dos veces | Cómo se lee |
| :--- | :--- | :--- | :--- |
| Del comercio | `catalogo`, tabla `calificaciones_comercio (suma, cantidad)` | En una transacción: `calificaciones_procesadas` (clave `pedido_id`) + `INSERT … ON CONFLICT DO UPDATE` | `GET /comercios/calificaciones` (público, en bloque, como los horarios y las fotos) |
| Del repartidor | `despacho`, en Redis: `despacho:repartidor:{id}:calificacion` (`suma`, `cantidad`) | Un script Lua: `SET NX` de `despacho:calificado:{pedido}` (30 días) y `HINCRBY`, en un solo paso | En el seguimiento del pedido y en `GET /repartidores/me/calificacion` |

`catalogo` ya mostraba la lista de comercios con su horario y su foto, así que el promedio va al lado. `despacho` ya conocía a cada repartidor y lo mostraba en el seguimiento. Para que `catalogo` reciba el evento, su cola pasó de `catalogo.stock` a `catalogo.pedidos`, porque ya no recibe solo eventos de stock. Las colas viejas se borran al arrancar.

El promedio se redondea a un decimal al leerlo. Un comercio que nadie calificó no aparece en la lista, y la app muestra "Nuevo".

### 3.3 La propina es un `Pago` más, con `concepto = PROPINA`

`POST /pagos/propinas` con `pedido_id`, `monto_centavos` (de C$10 a C$1,000) y el token de la tarjeta, más su propia `Idempotency-Key`. Recorre el **mismo camino idempotente** que el pago del pedido: reclamar la clave, crear el pago `PENDIENTE`, cobrar y guardar la respuesta. Las diferencias:

- **A quién va:** `pagos` le pregunta a `pedidos` por el pedido, con el token del cliente, y toma de ahí el `repartidor_id`. El cliente no lo elige, así no puede mandar la propina a otro.
- **Cuándo:** solo para un pedido `ENTREGADO`, dentro de los 7 días.
- **Una sola vez:** el índice único parcial "un pago vigente por pedido" pasó a ser "un pago vigente por pedido **y concepto**". Un pedido pagado admite su propina, pero no dos. Una propina rechazada no cuenta, y se puede intentar de nuevo con otra clave.
- **La huella de la clave** incluye la palabra `PROPINA` y el monto. La misma clave con otro monto, o la clave de un pago del pedido, → 422.
- **Sin evento.** Una propina aprobada no publica `pago.aprobado.v1`: la saga del pedido no tiene que enterarse. Los reembolsos (Fase 11) solo miran los pagos con concepto `PEDIDO`.

`GET /pagos/propinas/recibidas` le muestra al repartidor el total y sus últimas 50 propinas aprobadas.

## 4. Alternativas descartadas

- **Calcular el promedio en cada consulta.** Haría falta que `catalogo` le pidiera a `pedidos` todas las calificaciones de todos los comercios cada vez que alguien abre la app, o que la app hiciera esa cuenta. Es lento y une dos servicios que hoy son independientes.
- **Guardar el promedio en vez de la suma.** Con solo el promedio no se puede sumar una calificación más sin saber cuántas hubo, y los decimales acumulan error. Con `suma` y `cantidad`, la cuenta es exacta.
- **Un servicio nuevo de "reputación".** Agrega un despliegue, una base y una cola para dos números por entidad. Si mañana hacen falta reseñas con fotos o moderación, se puede separar.
- **La propina dentro del pago del pedido.** El cliente decide la propina después de ver cómo le fue, y el pedido ya se cobró antes de cocinarse. Juntarlos obligaría a reabrir un pago aprobado.
- **Un evento `propina.aprobada.v1`.** Hoy nadie lo necesita: el repartidor consulta sus propinas en `pagos`. Se agrega cuando exista quien lo consuma (por ejemplo, el libro contable de ganancias).

## 5. Consecuencias

- **Positivas:**
  - Ver los promedios cuesta lo mismo con pocas o con muchas calificaciones, y no depende de que `pedidos` esté arriba.
  - Un evento repetido no cambia ningún promedio.
  - La propina reusa la idempotencia ya probada: reintentar el mismo intento nunca cobra dos veces.
- **Negativas / riesgos:**
  - **Los promedios son eventualmente consistentes.** Tardan lo que tarda el evento (normalmente menos de un segundo) en reflejar una calificación nueva.
  - **Si se pierde Redis**, se pierde el promedio de los repartidores, porque Redis es la única copia del agregado. Se puede reconstruir desde `pedidos.calificaciones`, que tiene todas las calificaciones. Pasa lo mismo si se borra la tabla de `catalogo`.
  - **La marca "ya sumado" de `despacho` dura 30 días.** Un evento repetido después de 30 días sumaría dos veces. Es muy improbable: la outbox reintenta durante minutos, no meses.
  - **Las calificaciones de antes de la Fase 20 no existen**, y los pedidos entregados antes no tienen `entregado_en`, así que no se pueden calificar.
  - **El comentario no se modera.** Por ahora solo lo ven el cliente y un ADMIN.
