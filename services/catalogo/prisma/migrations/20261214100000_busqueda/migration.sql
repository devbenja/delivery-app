-- Fase 17: búsqueda de productos en toda la plataforma (contracts/api/catalogo.openapi.yaml v0.3.0,
-- docs/adr/013-busqueda-de-productos.md). El "índice alfabético al final del libro", dentro de Postgres.

-- unaccent: quita las tildes ("Vigorón" → "Vigoron"). pg_trgm: compara por trigramas (grupos de 3 letras), lo que
-- tolera errores de tipeo. Las dos vienen con Postgres (contrib) y son "trusted": no hace falta un superusuario.
-- Van en el schema catalogo: es el único servicio que las usa.
CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA catalogo;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA catalogo;

-- La forma "de índice" de un texto: sin tildes y en minúsculas. Un índice solo admite funciones IMMUTABLE
-- (mismo texto → siempre el mismo resultado), y unaccent() no se declara así porque su diccionario se puede
-- cambiar. Fijando el diccionario por nombre, el resultado ya no depende de nada externo.
-- El cuerpo SQL estándar (RETURN …) se resuelve al crear la función: no depende del search_path de quien la llame.
CREATE FUNCTION catalogo.normalizar(texto TEXT) RETURNS TEXT
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  RETURN lower(catalogo.unaccent('catalogo.unaccent'::regdictionary, texto));

-- Índices GIN de trigramas: para cada grupo de 3 letras, en qué productos aparece. Sirven para LIKE '%…%'
-- y para el operador de parecido de palabras (<%), sin leer la tabla entera.
CREATE INDEX "productos_nombre_trgm" ON "productos" USING gin (catalogo.normalizar("nombre") catalogo.gin_trgm_ops);
CREATE INDEX "productos_descripcion_trgm" ON "productos" USING gin (catalogo.normalizar(coalesce("descripcion", '')) catalogo.gin_trgm_ops);
