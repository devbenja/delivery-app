# ADR-020: Direcciones del cliente, una libreta y una copia en cada pedido

- **Estado:** Aprobado
- **Fecha:** 2026-12-14
- **Decisores:** Benja (Tech Lead & Product Owner)
- **Área:** `services/usuarios`, `services/despacho`, `services/gateway`, `apps/cliente-mobile`, `apps/repartidor-mobile`. Contratos:

  | Contrato | Versión |
  | :--- | :--- |
  | `usuarios.openapi.yaml` | v0.5.0 |
  | `gateway.openapi.yaml` | v0.20.0 |
  | `despacho.openapi.yaml` | v0.7.0 |

## 1. Contexto

Hasta la Fase 24 solo se podía pedir a cinco puntos fijos de Managua, y nadie podía crear su cuenta desde la app. Además, la referencia que escribía el cliente ("del semáforo, 2 cuadras al lago") se guardaba en el pedido, pero despacho la descartaba: el repartidor nunca la veía.

## 2. El concepto: la libreta y el sobre

La libreta de direcciones dice dónde queda "Casa". Para mandar una carta, la dirección se **copia** en el sobre. Si después te mudas y corriges la libreta, los sobres ya enviados siguen diciendo a dónde fueron.

| Carta | Este proyecto |
| :--- | :--- |
| La libreta | `direcciones` en el servicio de usuarios |
| El sobre | `direccion_entrega` dentro del pedido |

Si el pedido guardara solo el id de la dirección, editarla con un pedido en camino mandaría al repartidor a otro lado, y borrarla dejaría el historial sin destino. Además, pedidos tendría que preguntarle a usuarios en cada consulta.

## 3. Decisión

### 3.1 La libreta vive en `usuarios`

Son datos de la persona, como su nombre. Pedidos y despacho no la conocen: la app copia la dirección elegida al crear el pedido, con el contrato que ya existía.

### 3.2 "Una sola predeterminada" lo garantiza la base

Un **índice único parcial** (`UNIQUE (usuario_id) WHERE predeterminada`) hace imposible que un cliente tenga dos. Las operaciones que tocan esa regla, o el máximo de 10, bloquean primero la fila del usuario (`SELECT … FOR UPDATE`): dos teléfonos guardando a la vez pasan de a uno, como en la caja única de los cupones (ADR-018).

### 3.3 Elegir una dirección la vuelve predeterminada

No hay dos ideas distintas ("la elegida ahora" y "la de siempre"). La última que usaste es la que aparece la próxima vez, también en otro teléfono.

### 3.4 El punto lo pone la persona, no un buscador

El mapa se mueve por debajo de un pin fijo en el centro, y un botón lo lleva a la ubicación del GPS. El texto lo escribe el cliente.

- El GPS se pide **solo al tocar el botón**, no al abrir la app. Quien diga que no, igual puede mover el mapa.
- La ubicación del GPS no se manda a ningún servicio para convertirla en una calle.

## 4. Consecuencias

**A favor**
- Cualquiera puede registrarse y pedir a su puerta.
- El repartidor ve la referencia, que en Managua es lo que de verdad sirve para llegar.

**En contra / pendiente**
- El email no se verifica: alguien puede registrarse con uno que no es suyo. Hace falta un servicio de correo.
- No hay buscador de direcciones por texto.
- Nada impide guardar un punto fuera de Managua. La app avisa, pero la zona de cobertura no es todavía una regla del servidor.
- Las imágenes del mapa las sirve OpenStreetMap, que por eso ve qué zona se está mirando. Ya pasaba con el seguimiento.

## 5. Alternativas descartadas

- **Guardar las direcciones solo en el teléfono.** Se pierden al cambiar de celular o reinstalar.
- **Que el pedido guarde el id de la dirección.** Ver la sección 2.
- **Convertir el punto en una calle con Nominatim.** Mandaría la ubicación de la casa de cada cliente a un servidor ajeno, y en Managua casi ninguna calle tiene nombre en el mapa.
