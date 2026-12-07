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
