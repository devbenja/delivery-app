# ADR-017: Ganancias del repartidor en un libro contable de doble entrada

- **Estado:** Aprobado
- **Fecha:** 2026-12-09
- **Decisores:** Benja (Tech Lead & Product Owner)
- **Área:** `services/pagos`, `services/gateway`, `services/operaciones` (DLQ), `apps/repartidor-mobile`, `apps/admin-web`. Contratos:

  | Contrato | Versión |
  | :--- | :--- |
  | `pagos.openapi.yaml` | v0.4.0 |
  | `pagos.asyncapi.yaml` | v0.4.0 |
  | `gateway.openapi.yaml` | v0.18.0 |
  | `operaciones.asyncapi.yaml` | v0.1.3 |

## 1. Contexto

El repartidor quiere saber cuánto ganó: por cada entrega, por día y en total. La plataforma quiere saber cuánto cobró de envío, cuánto se quedó de comisión y cuánto les debe a los repartidores.

Hasta la Fase 20, esos números no existían en ningún lado. Se podían calcular sumando pagos, pero un cálculo así tiene tres problemas:

1. **No deja rastro.** Si un número cambia, no se sabe por qué.
2. **Se puede "arreglar" en silencio.** Basta un `UPDATE` sobre un pago para que el historial mienta.
3. **No hay forma de comprobar que cuadra.** Si se pierde una entrega, nadie se entera.

Los sistemas financieros reales resuelven esto desde hace siglos con un **libro de doble entrada**.

## 2. El concepto: la balanza de dos platos

Una balanza de dos platos siempre queda nivelada: lo que sale de un plato entra en el otro. En contabilidad, cada hecho se anota como un **asiento** con dos o más **movimientos** entre cuentas, y los movimientos **suman cero**.

Si un día la suma de todo el libro no da cero, se sabe al instante que algo se perdió o se inventó.

La segunda regla es que **lo anotado no se borra**. Un error no se corrige con goma: se anota otro asiento que lo compensa (una **reversa**), como una nota de crédito. El historial completo queda siempre a la vista.

## 3. Decisión

### 3.1 El libro vive en `pagos`

`pagos` ya es el servicio del dinero y tiene su base y su outbox. Ahí:

- **La propina** se aprueba y se anota en la **misma transacción**. No puede quedar una propina aprobada sin anotar, ni un asiento de una propina que no se cobró.
- **La entrega** llega como evento (`pedido.entregado.v1`, de despacho). La cola de pagos pasó de `pagos.pedido-cancelado` a `pagos.pedidos`, porque ahora recibe más de un evento. Las colas viejas se borran al arrancar.
- **El costo del envío** no viaja en el evento. `pagos` lo guarda al cobrar el pedido (lo lee de pedidos, como el total) y lo usa cuando llega la entrega.

### 3.2 Las cuentas y los asientos

| Cuenta | Qué representa |
| :--- | :--- |
| `REPARTIDOR:{id}` | Lo que la plataforma le debe al repartidor |
| `PLATAFORMA:ENVIOS` | Los envíos cobrados a los clientes |
| `PLATAFORMA:COMISIONES` | Lo que se queda la plataforma |
| `PLATAFORMA:PROPINAS` | Las propinas cobradas a los clientes |

| Asiento | Movimientos (envío de C$30, comisión del 20 %) |
| :--- | :--- |
| `ENTREGA` | `ENVIOS` −30 · `REPARTIDOR` +24 · `COMISIONES` +6 |
| `PROPINA` (C$40) | `PROPINAS` −40 · `REPARTIDOR` +40 |
| Reversa de la entrega | `ENVIOS` +30 · `REPARTIDOR` −24 · `COMISIONES` −6 |

- La **comisión** se configura con `COMISION_ENVIO_PCT` (20 % por defecto) y se redondea **hacia arriba**: el centavo del redondeo queda en la plataforma, y el asiento sigue sumando cero.
- Los montos son **enteros en centavos**, nunca decimales: `0.1 + 0.2` no da `0.3` en coma flotante, y en dinero eso no se tolera.

### 3.3 Las reglas las garantiza la base, no solo el código

Un error en el código no debería poder romper el libro. Por eso Postgres lo impide por su cuenta:

| Regla | Cómo |
| :--- | :--- |
| Nada se edita ni se borra | Triggers `BEFORE UPDATE OR DELETE` (y `BEFORE TRUNCATE`) que siempre fallan |
| Cada asiento suma cero y tiene al menos dos movimientos | Un *constraint trigger* `DEFERRABLE INITIALLY DEFERRED`: se revisa al confirmar la transacción, cuando el asiento ya tiene todos sus movimientos |
| Ningún movimiento vale cero; las cuentas son las conocidas | `CHECK` |
| Un hecho se anota una sola vez | `origen` único: `ENTREGA:{pedido}`, `PROPINA:{pago}`, `REVERSA:{asiento}` |
| Un asiento se revierte una sola vez | `revierte_a` único |

El evento repetido, entonces, no necesita una tabla aparte de "eventos procesados": el propio origen del asiento hace de marca.

### 3.4 Lo que ve cada uno

- **El repartidor** (`GET /ganancias/me`): lo de hoy, su saldo total, cada uno de los últimos días (con barras) y sus últimos movimientos. Los días se cuentan en la hora de Managua.
- **El ADMIN** (`GET /ganancias/reporte`): los totales de un período (hasta 92 días), lo de cada repartidor, si el libro **cuadra**, y los últimos asientos con un botón para revertirlos (`POST /ganancias/asientos/{id}/reversa`, con motivo obligatorio).

## 4. Alternativas descartadas

- **Un número "saldo" en una tabla de repartidores**, sumado en cada entrega. Es rápido, pero no deja rastro: si el saldo está mal, no hay forma de saber por qué. El libro guarda los hechos, y el saldo es su suma.
- **Un servicio nuevo de contabilidad.** La propina dejaría de anotarse en la misma transacción que la aprueba, y haría falta otro evento y otra base. Si el libro crece (pagos a repartidores, facturación), se puede separar entonces.
- **Corregir con `UPDATE` y guardar el valor viejo en una auditoría.** Es inmutabilidad por buena voluntad. Con triggers, ni un script con acceso a la base puede reescribir la historia sin que quede registrado.
- **Calcular la comisión al mostrar.** Si la comisión cambia mañana, las ganancias de ayer cambiarían también. El asiento guarda lo que valía ese día.

## 5. Consecuencias

- **Positivas:**
  - Cada peso tiene un origen y se puede explicar.
  - El reporte comprueba que el libro cuadra.
  - Las correcciones quedan a la vista: el original, la reversa y el motivo.
- **Negativas / riesgos:**
  - **Las entregas anteriores a la Fase 21 no están en el libro**, porque sus pagos no guardaron el costo de envío. El evento se ignora con un aviso en el log.
  - **Un ADMIN no puede borrar un asiento hecho por error.** Solo puede revertirlo, y ambos quedan para siempre. Es a propósito.
  - **El libro solo crece.** Con el volumen de Managua no es un problema. A gran escala, los reportes necesitarían saldos precalculados por día (lo que en contabilidad se llama "cierre").
  - **Todavía no se le paga al repartidor.** El libro dice cuánto se le debe. El pago real (una transferencia) sería otro asiento, con una cuenta de banco, en una fase futura.
  - **`TRUNCATE` también está prohibido.** Para vaciar el libro en desarrollo hay que borrar el esquema entero, a propósito.
