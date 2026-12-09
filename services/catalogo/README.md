# 🍕 Servicio de Catálogo

Microservicio NestJS con los productos (menú) de cada comercio y su stock, con **caché Cache-Aside en Redis** y **búsqueda tolerante en todos los comercios** (Fase 17).

- Contrato REST: [`contracts/api/catalogo.openapi.yaml`](../../contracts/api/catalogo.openapi.yaml)

## Cómo funciona

```text
GET /comercios/{id}/productos (público)
   └─► ¿está en Redis "catalogo:menu:{id}"?
          ├─ sí  → responde desde Redis                         X-Cache: HIT
          ├─ no  → lee Postgres, guarda en Redis (60 s), responde X-Cache: MISS
          └─ Redis no responde → lee Postgres, responde           X-Cache: BYPASS

POST / PATCH / DELETE /productos (solo COMERCIO, solo los suyos)
   └─► escribe en Postgres ──► borra "catalogo:menu:{comercio}" de Redis
```

- **El dueño sale del token:** `comercio_id` no se acepta en el cuerpo. Un producto ajeno responde 404, igual que uno que no existe.
- **Primero Postgres, después la caché:** se borra la copia recién cuando el cambio quedó guardado.
- **Redis es opcional:** si se cae, el menú sale de Postgres (`BYPASS`) y las escrituras siguen funcionando. Cuando vuelve, el servicio se reconecta solo (queda en el log).
- **Límite conocido:** si Redis está caído justo cuando se cambia un producto, no se puede borrar la copia vieja; esa copia vence sola en como máximo 60 s (`MENU_TTL_SEGUNDOS`). Lo mismo cubre la carrera clásica de Cache-Aside (una lectura lenta que guarda datos viejos justo después de un borrado).
- **Qué gana la caché:** con pocos productos y un usuario, Postgres responde igual de rápido. La ganancia es de **carga**: con miles de lecturas por minuto del mismo menú, casi ninguna llega a Postgres.

## Búsqueda (Fase 17, [`docs/adr/013-busqueda-de-productos.md`](../../docs/adr/013-busqueda-de-productos.md))

`GET /productos/buscar?q=vigoron&limite=20` (público) busca en los productos de todos los comercios:

- **Sin tildes ni mayúsculas:** se compara `normalizar(texto)` = `lower(unaccent(texto))`.
- **Con errores de tipeo:** por trigramas (`pg_trgm`); cuenta si se parece al menos un 40 % (`word_similarity`).
- **Rápida:** índices GIN de trigramas sobre el nombre y la descripción normalizados (`productos_nombre_trgm`, `productos_descripcion_trgm`).
- **Ordenada por relevancia** (0 a 1). Una coincidencia en la descripción vale como mucho 0,6.
- No usa Redis: cada texto buscado es distinto.

## Fotos (Fase 18, [`docs/adr/014-fotos.md`](../../docs/adr/014-fotos.md))

Las fotos viven en un almacenamiento de objetos compatible con S3 (MinIO en local, puerto 9000). Catálogo **nunca recibe los archivos**:

1. `POST /productos/{id}/foto/subida` (o `/comercios/me/foto/subida`) con el tipo (`image/webp` o `image/jpeg`) y el tamaño exacto de la grande (≤ 1,5 MB) y la miniatura (≤ 150 KB) → dos **URLs prefirmadas** para `PUT`, válidas 5 minutos. Tipo, tamaño y `Cache-Control` van firmados.
2. El panel sube los dos archivos directo a la bodega.
3. `PUT /productos/{id}/foto` con el `subida_id` → catálogo revisa tamaño, tipo y los primeros bytes (WebP o JPEG de verdad) y la activa. La anterior se borra.

- **Respuestas:** 404 (subida vencida o ajena), 409 (falta un archivo: se puede reintentar), 422 (archivo inválido: la subida se descarta), 429 (más de 10 subidas pendientes), 503 (la bodega no responde; el menú sigue andando).
- **Lectura:** el menú y la búsqueda traen `foto: { url, miniatura_url } | null`; `GET /comercios/fotos` es público. Las URLs apuntan directo a la bodega, con caché de un año (cada subida tiene su propia carpeta).
- **Barrido** cada `FOTOS_BARRIDO_MS` (5 min): borra las subidas sin confirmar después de 10 minutos y las fotos reemplazadas.
- **Cliente S3 propio** (`src/fotos/s3.ts`): firma SigV4 con `node:crypto`, sin el SDK de AWS. Variables `S3_*` en `.env.example`.
- **Tests:** `test/fotos.api.spec.ts` levanta un MinIO real con Testcontainers.

## Promedio de estrellas (Fase 20, [`docs/adr/016-calificaciones-y-propinas.md`](../../docs/adr/016-calificaciones-y-propinas.md))

- La cola `catalogo.pedidos` (antes `catalogo.stock`; las colas viejas se borran al arrancar) recibe también `pedido.calificado.v1`.
- Cada comercio tiene un **marcador** en `calificaciones_comercio`: `suma` y `cantidad`. Cada evento suma sus estrellas en una transacción que también anota el pedido en `calificaciones_procesadas`. Si el evento llega repetido, no suma otra vez.
- `GET /comercios/calificaciones` (público) devuelve el promedio (un decimal) y la cantidad de cada comercio calificado. Los que nadie calificó no aparecen.

## Comandos (desde esta carpeta)

| Tarea | Comando |
| :--- | :--- |
| Primera vez: crear `.env` | `copy .env.example .env` |
| Requisito: claves del servicio de usuarios | `pnpm keys:generate` en `services/usuarios` |
| Crear/actualizar tablas en el Postgres local | `pnpm db:migrate` |
| Desarrollo con recarga | `pnpm start:dev` |
| Tests de integración (necesita Docker) | `pnpm test` |
| Compilar y ejecutar | `pnpm build` y `pnpm start` |

Para ver la caché por dentro: `docker exec delivery_redis redis-cli KEYS "catalogo:menu:*"` y `docker exec delivery_redis redis-cli TTL catalogo:menu:<comercioId>`.

Los tests levantan **su propio** Postgres y Redis desechables con Testcontainers: no tocan los de `infra/docker-compose.yml`.
