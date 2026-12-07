# ADR-013: Búsqueda de productos en toda la plataforma

- **Estado:** Aprobado
- **Fecha:** 2026-12-07
- **Decisores:** Benja (Tech Lead & Product Owner)
- **Área:** `services/catalogo`, `services/gateway`, `apps/cliente-mobile`. Contratos: `catalogo.openapi.yaml` v0.3.0 y `gateway.openapi.yaml` v0.14.0.

## 1. Contexto

Hasta la Fase 16 el cliente solo podía buscar **comercios por su nombre**. Si tenía antojo de un vigorón, tenía que entrar comercio por comercio hasta encontrarlo. Además, la gente escribe como escribe:

- **sin tildes:** "vigoron", "chicharron";
- **en mayúsculas:** "NACATAMAL";
- **con errores:** "nacatmal", "gayo pinto".

Un `WHERE nombre = 'vigoron'` no encuentra nada en ninguno de esos casos. Y un `ILIKE '%vigoron%'` no tolera errores, además de leer la tabla entera en cada búsqueda.

## 2. El concepto: el índice alfabético al final de un libro

**Analogía: el índice al final de un libro de cocina.** Para encontrar las recetas con yuca no lees las 300 páginas: vas al índice del final, buscas la "Y" y ahí dice "yuca: págs. 12, 87, 140". Alguien hizo ese trabajo **una vez**, al imprimir el libro, para que cada búsqueda sea instantánea.

| Libro | Delivery |
| :--- | :--- |
| Leer el libro entero buscando "yuca" | `ILIKE '%yuca%'` sin índice: Postgres lee todas las filas. |
| El índice del final | Un índice **GIN de trigramas** sobre el nombre y la descripción. |
| Las entradas del índice, sin tildes y en minúsculas | `normalizar(texto)` = `lower(unaccent(texto))`: "Vigorón" se indexa como "vigoron". |
| Entradas por pedazos de palabra ("vig", "igo", "gor"…) | Los **trigramas** de `pg_trgm`: cada palabra se parte en grupos de 3 letras. |
| Encontrar "nacatmal" aunque esté mal escrito | Si "nacatmal" comparte la mayoría de sus trigramas con "nacatamal", se parecen (`word_similarity`). |
| Actualizar el índice cuando se agrega una receta | Postgres lo mantiene solo en cada `INSERT`/`UPDATE`. |

Los trigramas son la clave de la tolerancia: un error de tipeo cambia 2 o 3 trigramas de una palabra, pero deja casi todos los demás. "nacatmal" comparte 7 de sus 9 trigramas con "nacatamal". Contando también los trigramas de "nacatamal" que no están en lo buscado, son 7 de 12: un parecido de 0,58, que supera el umbral de 0,4.

## 3. Decisión

### Dónde vive: Postgres, en `catalogo`

- **Extensiones** `unaccent` y `pg_trgm`, dentro del schema `catalogo`. Vienen con Postgres y son "trusted": un dueño de base las puede instalar sin ser superusuario, también en un Postgres administrado.
- **`catalogo.normalizar(texto)`**: sin tildes y en minúsculas. Se declara `IMMUTABLE` fijando el diccionario de `unaccent` por nombre, porque un índice solo admite funciones que siempre den el mismo resultado.
- **Dos índices GIN de trigramas**: `productos_nombre_trgm` y `productos_descripcion_trgm`, sobre el texto normalizado. Sirven para `LIKE '%…%'` y para el operador de parecido `<%`.

### Qué coincide y en qué orden (`GET /productos/buscar?q=…&limite=…`)

- **Coincide** un producto si el texto buscado (normalizado) aparece dentro de su nombre o su descripción, **o** si alguna parte de ellos comparte al menos el 40 % de los trigramas de lo buscado.
- **Relevancia (0 a 1):** el mayor entre el parecido con el nombre y el 60 % del parecido con la descripción. Así, el nombre pesa más.
- **Orden:** relevancia; a igual relevancia, el nombre más parecido a lo buscado entero ("Nacatamal" antes que "Nacatamal de pollo con arroz"); después nombre e id, para que el orden sea estable.
- **Seguridad:** el texto viaja como parámetro (nunca pegado al SQL). `%`, `_` y `\` se escapan: "%%" no significa "todo".
- **Límites:** `q` de 2 a 80 caracteres, `limite` de 1 a 50 (20 por defecto). Es pública, como el menú.
- **Sin caché de Redis:** cada texto buscado es distinto y una copia casi nunca se volvería a usar. El índice ya hace que sea rápida.

### En la app del cliente

- El campo de inicio ahora dice "Buscar comercio o comida". Filtra los comercios por nombre como antes y, desde 2 letras, también busca productos.
- **Espera 300 ms** a que el cliente deje de escribir: una búsqueda por palabra, no por tecla. Una respuesta vieja (de un texto que ya no está en el campo) se ignora.
- **Agrupa por comercio** (`src/busqueda.ts`): primero el comercio con el mejor resultado, con su estado abierto o cerrado. El backend devuelve la lista plana; agrupar es una decisión de pantalla.
- **Acceso directo:** tocar un producto abre el menú de ese comercio con el producto arriba, resaltado como "Lo que buscaste", listo para sumarlo al carrito.

## 4. Alternativas descartadas

- **Un motor de búsqueda externo** (Elasticsearch, OpenSearch, Meilisearch, Typesense). Dan sinónimos, autocompletado, búsqueda facetada y escalan a millones de documentos. Hoy serían:
  - un servicio más que operar;
  - una copia de los productos que hay que mantener sincronizada con eventos;
  - y una fuente de "lo busqué y no aparece" cuando la copia se atrasa.

  **Cuándo sí valdría la pena:** con decenas de miles de productos, búsquedas por sinónimos ("gaseosa" = "refresco"), filtros combinados (precio, distancia, abierto ahora) o autocompletado mientras se escribe. Entonces la fuente de verdad sigue en `catalogo` y el motor se alimenta de sus eventos (el outbox ya existe).
- **Full-text search de Postgres** (`tsvector`, diccionario `spanish`). Es bueno con frases largas y raíces de palabras ("tacos" ≈ "taco"), pero no tolera errores de tipeo, y los nombres de comida nicaragüense no están en el diccionario. Para nombres cortos, los trigramas encajan mejor.
- **`ILIKE` sin índice.** Funciona con 5 productos, pero lee la tabla entera en cada búsqueda y no tolera errores.
- **Buscar en la app**, bajando los menús de todos los comercios. Con 50 comercios serían 50 llamadas por búsqueda.
- **Agrupar en el backend.** La app ya conoce los comercios (nombre y horario); devolver la lista plana y ordenada deja el contrato simple y sirve igual para otra pantalla (por ejemplo, un buscador en el panel de administración).

## 5. Consecuencias

- **Positivas:**
  - El cliente encuentra un plato en todos los comercios, aunque escriba sin tildes o con errores.
  - Sin servicios nuevos: es una migración, un endpoint y una pantalla.
  - Un test comprueba que Postgres **puede** usar el índice (`EXPLAIN` con el recorrido secuencial deshabilitado).
- **Negativas / riesgos:**
  - Con muy pocos productos, Postgres prefiere leer la tabla entera aunque exista el índice: es lo más rápido en ese caso, y el índice empieza a usarse solo cuando hay suficientes filas.
  - Cada `INSERT`/`UPDATE` de un producto mantiene dos índices más (un costo pequeño: los productos cambian poco).
  - El umbral del 40 % es un ajuste: más bajo trae resultados "parecidos" que no lo son; más alto deja afuera errores de tipeo. Si hace falta, se cambia en `busqueda.service.ts` y en el contrato.
  - Los productos de un comercio que no está en el directorio de usuarios no se muestran en la app: no hay a quién pedírselos.
