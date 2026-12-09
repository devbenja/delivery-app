# ADR-018: Cupones con límites de uso y canje atómico

- **Estado:** Aprobado
- **Fecha:** 2026-12-09
- **Decisores:** Benja (Tech Lead & Product Owner)
- **Área:** `services/pedidos`, `services/gateway`, `apps/cliente-mobile`, `apps/comercio-web`, `apps/admin-web`. Contratos:

  | Contrato | Versión |
  | :--- | :--- |
  | `pedidos.openapi.yaml` | v0.9.0 |
  | `pedidos.asyncapi.yaml` | v0.8.0 |
  | `gateway.openapi.yaml` | v0.19.0 |

## 1. Contexto

La plataforma y los comercios quieren ofrecer descuentos: "C$50 en tu primer pedido", "20 % los martes". Un cupón tiene reglas:

- vencimiento;
- mínimo de compra;
- un límite de usos **total** ("los primeros 100");
- un límite **por cliente** ("una vez cada uno").

Las reglas son fáciles. Lo difícil es que **se cumplan cuando muchos lo usan a la vez**.

## 2. El concepto: la condición de carrera

Queda **un** uso del cupón. Dos clientes tocan "Hacer pedido" en el mismo instante. Cada servidor hace lo mismo:

```text
Cliente A: lee "usos = 99 de 100" → ok, queda uno → guarda el pedido → usos = 100
Cliente B: lee "usos = 99 de 100" → ok, queda uno → guarda el pedido → usos = 100
```

Los dos leyeron antes de que el otro escribiera. Resultado: **101 canjes de un cupón de 100**, y el contador miente. Eso es una **condición de carrera**: el resultado depende de quién llega primero por milisegundos.

**La analogía:** el último pan de la panadería. Si dos personas lo ven en la vitrina y cada una se lo pide a un empleado distinto, los dos empleados dicen "sí, queda uno". La solución es **una sola caja con turno**: solo quien está en la caja puede llevarse el pan, y el siguiente espera. Cuando le toca, ve la vitrina vacía.

## 3. Decisión

### 3.1 Los cupones viven en `pedidos`, y el canje es parte de crear el pedido

El canje ocurre en `POST /pedidos`, **en la misma transacción** que guarda el pedido y su evento en la outbox:

1. `SELECT … FROM cupones WHERE codigo = … FOR UPDATE`: **bloquea la fila del cupón** (la caja). Otro canje del mismo cupón espera en esta línea hasta que el primero confirme o se deshaga.
2. Con la fila bloqueada, revisa todas las reglas con los usos **ya actualizados**:
   - que esté activo, vigente, sea de este comercio o de la plataforma, y llegue al mínimo;
   - que queden usos;
   - y que el cliente no haya llegado a su límite.
3. Guarda el pedido con su descuento, anota el canje y suma el uso.
4. Confirma: se suelta el candado y entra el siguiente.

Si el cupón no sirve, responde `422 Cupón inválido` y **no se guarda nada**: ni el pedido ni el canje.

### 3.2 Dos redes de seguridad, no una

| Red | Qué atrapa |
| :--- | :--- |
| El candado (`FOR UPDATE`) | La carrera en el límite total **y** en el límite por cliente (el mismo cliente desde dos pestañas) |
| `CHECK (usos >= 0 AND usos <= limite_usos)` en la base | Cualquier error futuro del código que intente canjear de más |

Lo comprobamos con una **prueba de mutación**: se quitó el `FOR UPDATE` y se corrieron los tests de concurrencia.

- El `CHECK` salvó el límite total, pero 7 de 8 clientes recibieron un **500** en vez de un 422 claro.
- El límite por cliente, que el `CHECK` no conoce, **se rompió**: el mismo cliente canjeó 5 veces un cupón de "una vez por cliente".

Con el candado, los tests pasan:

- 8 clientes por 1 uso dan exactamente 1;
- 10 clientes por 3 usos dan exactamente 3;
- 5 pestañas del mismo cliente dan 1.

### 3.3 Sumar la regla a la saga que ya existe

Un pedido se puede cancelar por cuatro caminos: el cliente, el plazo de pago vencido, catálogo que no reserva (sin stock, precio distinto o comercio cerrado) y el comercio que lo rechaza. Todos pasan por **un solo método**, `cancelar()`, que cambia el estado y guarda `pedido.cancelado.v1` en la outbox.

Ahí mismo, en la misma transacción, el uso **vuelve** al cupón:

- el canje se marca `devuelto_en` (no se borra: queda el historial);
- se resta el uso.

Un `UPDATE … WHERE devuelto_en IS NULL` hace que se devuelva **una sola vez**, aunque la cancelación se repita.

### 3.4 El descuento y el dinero

- Sale **solo de los productos**: `total = subtotal − descuento + envío`. El repartidor cobra su envío completo, y el libro contable (ADR-017) no cambia.
- El porcentaje se redondea **hacia abajo**, y el tope opcional lo limita. Un monto fijo mayor que los productos los deja en cero.
- Siempre queda algo que cobrar, al menos el envío. Pagos nunca recibe un total de cero.
- El pedido guarda `descuento_centavos` y `codigo_cupon`, y los dos viajan en `pedido.creado.v1`.

### 3.5 Quién hace qué

| | Cliente | Comercio | Admin |
| :--- | :--- | :--- | :--- |
| Crear | — | cupones de su negocio | de la plataforma o de cualquier comercio |
| Ver | — | los suyos, con sus usos | todos |
| Desactivar | — | los suyos | todos |
| Usar | `POST /cupones/validar` (vista previa) y `codigo_cupon` al pedir | — | — |

- Un cupón **no se borra**, porque sus canjes quedan en los pedidos. Se desactiva.
- Los códigos son únicos en toda la plataforma y no distinguen mayúsculas.

### 3.6 La vista previa no reserva

`POST /cupones/validar` muestra el descuento en el carrito con las mismas reglas, **sin bloquear ni reservar**. Reservar al validar dejaría usos "apartados" por carritos abandonados.

El precio de no reservar es que el cupón puede agotarse entre la vista previa y el pedido. La app lo maneja:
- quita el cupón;
- muestra el motivo;
- no crea el pedido, y el cliente decide si pide sin descuento.

## 4. Alternativas descartadas

- **Leer, verificar y después `UPDATE usos = usos + 1`** sin candado. Es exactamente la condición de carrera.
- **Solo un `UPDATE … SET usos = usos + 1 WHERE usos < limite_usos`** (un UPDATE condicional, como la máquina de estados del pedido). Resuelve el límite total sin bloquear, pero no el límite **por cliente**, que depende de contar otra tabla. Con el candado, una sola herramienta cubre las dos reglas.
- **Aislamiento `SERIALIZABLE`.** Postgres detecta el conflicto, pero lo resuelve abortando transacciones que la app tiene que reintentar. El candado hace esperar en vez de fallar, y es más fácil de razonar.
- **Un candado en Redis.** Es otro sistema que puede caerse, y el canje dejaría de estar en la misma transacción que el pedido. Postgres ya sabe hacerlo.
- **Un servicio de promociones aparte.** El canje tendría que ser otro paso de la saga, con su compensación por evento. Con los cupones en `pedidos`, el pedido y su canje nacen y mueren en la misma transacción.

## 5. Consecuencias

- **Positivas:**
  - Un cupón nunca se canjea de más, ni en el total ni por cliente.
  - La base lo garantiza aunque el código se equivoque.
  - El uso de un pedido cancelado vuelve solo, por cualquiera de los caminos de cancelación.
- **Negativas / riesgos:**
  - **Los canjes del mismo cupón van de a uno.** Con un cupón muy popular (miles de pedidos por segundo) la fila sería un cuello de botella. Con el volumen de Managua no lo es. A gran escala se reparte el límite en varias filas ("contadores fragmentados").
  - **El comercio paga sus cupones y la plataforma los suyos, pero todavía no hay liquidación.** El libro contable registra el envío y las propinas, no los productos. Cuando se liquide a los comercios, el descuento de la plataforma tendrá que anotarse como un asiento.
  - **La vista previa puede mentir por segundos**, porque no reserva. Es a propósito.
