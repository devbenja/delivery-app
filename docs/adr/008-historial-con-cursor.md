# ADR-008: Historial de pedidos con paginación por cursor

- **Estado:** Aprobado
- **Fecha:** 2026-12-06
- **Decisores:** Benja (Tech Lead & Product Owner)
- **Área:** `services/pedidos`, `services/gateway`, `apps/comercio-web`, `apps/cliente-mobile`, `contracts/api/pedidos.openapi.yaml` (v0.5.0)

## 1. Contexto

Hasta la Fase 12 el cliente solo podía ver el pedido que estaba siguiendo, y el comercio solo los pedidos en curso. Faltaban:

- "Mis pedidos" en la app del cliente, con la opción de volver a pedir.
- El historial del comercio (entregados y rechazados) y el resumen del día: cuánto vendió, cuántos entregó y cuántos rechazó.

Un comercio con años de pedidos puede tener decenas de miles de filas. No se pueden mandar todas de una vez: hay que paginar.

## 2. El concepto: paginación por cursor

**Analogía: un marcapáginas en vez de contar páginas desde el principio.** Si para seguir leyendo un libro tienes que contar "voy por la página 300" desde la tapa, cada vez tardas más. Y si alguien pega una hoja nueva al principio, caes en una página equivocada. Con un marcapáginas abres el libro justo donde quedaste, sin contar nada, aunque le agreguen hojas adelante.

| Libro | Este proyecto |
| :--- | :--- |
| Contar páginas desde la tapa | `OFFSET 300`: la base lee y descarta 300 filas antes de devolver las siguientes |
| Pegar una hoja al principio | Llega un pedido nuevo mientras el usuario pagina |
| Caer en la página equivocada | Con offset, un pedido se repite (o se salta) entre la página 1 y la 2 |
| El marcapáginas | `siguiente_cursor`: "seguí después del pedido creado en *T* con id *X*" |

## 3. Decisión

### 3.1 Orden y cursor

- Orden fijo: `creado_en DESC, id DESC` (lo más nuevo primero).
- El `id` desempata: dos pedidos pueden crearse en el mismo milisegundo, y sin desempate el cursor no sabría cuál de los dos ya se mostró.
- La página siguiente pide `creado_en < T OR (creado_en = T AND id < X)`.
- El cursor es `base64url({"c": T, "i": X})`. Para las apps es **opaco**: lo devuelven tal cual, nunca lo arman ni lo leen. Así se puede cambiar por dentro sin romperlas.
- Un cursor mal formado (uuid inválido, fecha que no vuelve igual a ISO) responde **400** en el campo `cursor`.
- Se piden `limite + 1` filas. Si llega la fila extra, hay otra página: se descarta y se arma el cursor con la última fila mostrada. Así no hace falta un `COUNT(*)`.

### 3.2 Índices pensados para la consulta

Se reemplazó `@@index([clienteId])` por dos índices compuestos que coinciden exactamente con el orden pedido:

```prisma
@@index([clienteId, creadoEn(sort: Desc), id(sort: Desc)])
@@index([comercioId, creadoEn(sort: Desc), id(sort: Desc)])
```

PostgreSQL entra al índice en el marcapáginas y lee `limite + 1` entradas en orden, sin ordenar ni descartar filas. Da igual que sea la página 1 o la 500. La migración es `20261209100000_historial_por_cursor`.

### 3.3 Quién ve qué (`GET /pedidos`)

| Rol | Ve |
| :--- | :--- |
| `CLIENTE` | Todos sus pedidos, en cualquier estado. |
| `COMERCIO` | Los de su negocio **que llegaron a pagarse**: de `CONFIRMADO` a `ENTREGADO`, y `CANCELADO` solo con motivo `RECHAZADO_POR_COMERCIO`. Un pedido cancelado antes de pagar nunca le llegó a la cocina. |
| `REPARTIDOR`, `ADMIN` | 403: el repartidor ve lo suyo en despacho. |

Filtros: `estado` (lista separada por comas), `desde` (inclusivo), `hasta` (exclusivo) y `limite` (1–50, por defecto 20). Un parámetro repetido responde 400.

### 3.4 Resumen del día (`GET /pedidos/resumen`)

- Solo `COMERCIO`. `fecha` es opcional; si falta, se usa hoy en Managua.
- El día es el de Managua (UTC−6, sin horario de verano): de las 06:00Z a las 06:00Z del día siguiente. Si se usara el día UTC, un pedido de las 7 p. m. contaría para "mañana".
- Un solo `groupBy` por `estado`, `motivo_cancelacion` y `moneda` devuelve `entregados`, `total_vendido_centavos` (solo lo entregado), `en_curso` y `rechazados`.

### 3.5 Las pantallas

- **Panel del comercio:** sección "Historial" con los tres indicadores del día, las pestañas Todos / Entregados / Rechazados y "Cargar más". Se vuelve a pedir cuando cambia el tablero de pedidos en curso: si un pedido terminó, el historial y el resumen se actualizan solos.
- **App del cliente:** "Mis pedidos" con "Cargar más" y "Volver a pedir" en los pedidos terminados. "Volver a pedir" arma el carrito con el menú **de hoy**: lo que ya no está o se agotó queda afuera, la cantidad se ajusta al stock y se usa el precio actual. Cada ajuste se avisa con un mensaje, porque el catálogo rechazaría un precio viejo.

## 4. Alternativas descartadas

| Alternativa | Por qué no |
| :--- | :--- |
| `OFFSET` / número de página | Se vuelve más lento con cada página y repite o salta pedidos cuando llegan nuevos. |
| Cursor solo con `creado_en` | Dos pedidos en el mismo milisegundo: uno se perdería entre páginas. |
| Cursor legible (`?despues_de=2026-12-06T...`) | Las apps empezarían a armarlo a mano y quedaría atado al formato interno. |
| Total de páginas con `COUNT(*)` | Recorre todas las filas del comercio en cada consulta, y el diseño de "Cargar más" no lo necesita. |

## 5. Consecuencias

- **Positivas:** cada página cuesta lo mismo, la lista es estable aunque lleguen pedidos y el contrato no expone detalles internos.
- **Negativas:** no se puede saltar a "la página 7" ni mostrar "página 3 de 40". Para un historial que se recorre hacia atrás alcanza con "Cargar más".
- **Verificación:** 24 tests de integración en `services/pedidos/test/historial.spec.ts` (empates entre páginas, pedido insertado a mitad de la paginación, bordes del día de Managua, roles). Además, tests del gateway, del panel y de la app, y una prueba de punta a punta con el stack completo.
