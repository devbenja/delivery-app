# ADR-010: Cotización de envío firmada y horario de los comercios

- **Estado:** Aprobado
- **Fecha:** 2026-12-06
- **Decisores:** Benja (Tech Lead & Product Owner)
- **Área:** `services/despacho`, `services/pedidos`, `services/catalogo`, `packages/shared/src/cotizacion.ts`, `contracts/api/despacho.openapi.yaml` (v0.4.0), `contracts/api/pedidos.openapi.yaml` (v0.6.0), `contracts/api/catalogo.openapi.yaml` (v0.2.0), `contracts/events/catalogo.asyncapi.yaml` (v0.3.0)

## 1. Contexto

Hasta la Fase 13, el total del pedido era solo la suma de los productos. El envío no existía, y se podía pedir a un comercio a las 3 de la mañana.

Para cobrar el envío hay dos problemas:

- **Quién calcula el precio.** La distancia de ruta la conoce despacho (OSRM), pero el pedido lo crea pedidos. Si el cliente mandara el costo, podría poner C$0.
- **Cuándo se calcula.** El cliente ve el precio en el carrito y paga un rato después. Si se recalcula al crear el pedido, el precio puede cambiar entre lo que vio y lo que paga (OSRM caído, otra ruta). Si se calcula una sola vez y vale para siempre, alguien puede guardar un precio viejo y usarlo semanas después.

## 2. El concepto: una cotización con vencimiento

**Analogía: el precio de un pasaje de avión.** La aerolínea te muestra un precio y te lo respeta por unos minutos mientras pagas. El papel lleva un sello: quien lo recibe no necesita llamar a la aerolínea para creerle, le basta revisar el sello y la hora. Pasado ese tiempo, hay que pedir otro precio.

| Pasaje | Delivery |
| :--- | :--- |
| La aerolínea | Despacho (sabe la distancia y la tarifa) |
| El sello | La firma RS256 con la clave **privada** de despacho |
| Quien revisa el sello | Pedidos, con la clave **pública** (puede leerla, nunca fabricarla) |
| "Válido por 10 minutos" | `exp` = `iat` + 600 s |
| El pasaje es nominativo | `sub` = el cliente; también van el comercio y el destino |

## 3. Decisión

### Tarifa (córdobas)

- C$30 hasta 2 km de ruta.
- C$10 por cada km o fracción a partir de ahí: 2,1 km → C$40; 5 km → C$60.
- Más de 15 km → 422, fuera de cobertura.
- La distancia es la de la ruta OSRM del comercio al cliente. Si OSRM falla, se estima como línea recta × 1,4 (`FACTOR_CALLES`), el mismo criterio del ETA.

### Cotización

1. La app pide `POST /api/cotizaciones/envio` con el comercio y el destino.
2. Despacho responde con el costo, la distancia, `vence_en` y un `token` (JWT RS256: `iss` despacho, `aud` pedidos).
3. La app manda ese token en `cotizacion_envio` al crear el pedido.
4. Pedidos lo verifica **localmente**, sin llamar a despacho. Comprueba la firma, el vencimiento, que sea del mismo cliente, comercio y destino, y que la moneda coincida.
5. El costo queda guardado en el pedido (`costo_envio_centavos`) y no se recalcula nunca.
6. `total_centavos = subtotal_centavos + costo_envio_centavos`. Pagos cobra el total.

Si algo falla, pedidos responde 422:

- **"Cotización vencida":** la app pide otra y reintenta una vez sola.
- **"Cotización inválida":** el token no es nuestro o no corresponde a este pedido.

### Horario

- Cada comercio carga su horario semanal en el panel. Catálogo lo guarda con `PUT /comercios/me/horario`.
- Las horas van en `America/Managua`, como `HH:MM`, con hasta 3 franjas por día. `24:00` vale solo como hora de cierre (medianoche). Una franja no cruza la medianoche.
- Un comercio sin horario cargado está **cerrado**.
- La decisión final la toma catálogo en la saga, al reservar stock. Usa la hora en que se **creó** el pedido, no la hora en que llega el evento. Así, un pedido hecho a las 21:59 no se rechaza porque el evento se procesó a las 22:00.
- Si el comercio está cerrado, catálogo publica `stock.rechazado.v1` con motivo `COMERCIO_CERRADO`, y el pedido termina `CANCELADO` con ese motivo.
- La app del cliente lee `GET /api/comercios/horarios` (público) para mostrar "Abierto · cierra a las 22:00" o "Cerrado · abre mañana a las 08:00". Esto es solo para informar: la regla la aplica catálogo.

### Lo que ve el comercio

El panel muestra el **subtotal** de cada pedido: el envío no es del comercio. Lo "vendido" del resumen del día también suma subtotales.

## 4. Alternativas descartadas

| Alternativa | Por qué no |
| :--- | :--- |
| Que el cliente mande el costo de envío | Se puede falsificar. |
| Que pedidos llame a despacho por HTTP al crear el pedido | Acopla los servicios: si despacho está caído, no se puede pedir. Además el precio puede cambiar entre el carrito y el pago. |
| Guardar las cotizaciones en una tabla de despacho | Funciona, pero pedidos igual tendría que consultarla. La firma lleva la prueba dentro del token. |
| Firma con secreto compartido (HS256) | Quien verifica también podría firmar: pedidos podría fabricar cotizaciones. Con RS256 solo despacho tiene la clave privada (como los JWT de usuarios, Fase 2). |
| Validar el horario en pedidos | El horario es un dato del comercio y vive en catálogo, que ya decide si el pedido se puede preparar (stock). |
| Tarifa por línea recta | En Managua las calles dan muchas vueltas: subestima el envío. |

## 5. Consecuencias

- **A favor:**
  - El precio que ve el cliente es el que paga.
  - Pedidos no depende de que despacho esté en línea.
  - Un precio viejo no sirve después de 10 minutos.
- **En contra:**
  - Hay un par de claves más que custodiar: `services/despacho/keys/`, fuera del repositorio. `pnpm dev` las genera si faltan.
  - El token puede usarse más de una vez dentro de los 10 minutos para el mismo cliente, comercio y destino. Es aceptable: el precio es el mismo.
  - Cambiar la tarifa no afecta los pedidos ya creados (es lo que queremos), pero las cotizaciones emitidas en los 10 minutos anteriores siguen valiendo con la tarifa vieja.
