# 🍕 Panel del comercio (`comercio-web`)

App web (React + Vite + Tailwind) para que el restaurante administre su menú y se entere de los pedidos nuevos.
Habla **solo con el API Gateway** (`/api/...`), nunca con un microservicio directo.

## Qué hace

| Sección | Cómo funciona | Rutas del gateway |
| :--- | :--- | :--- |
| Login | Solo entran cuentas `COMERCIO`. La sesión se guarda en `sessionStorage` (dura lo que la pestaña). Un 401 en cualquier llamada vuelve al login con "Tu sesión venció". | `POST /api/auth/login` |
| Mis productos | Lista el menú propio; `+`/`−` de stock, cambio de precio (en córdobas: acepta `12.50` y `1,250.50`), agregar y quitar (con confirmación). | `GET /api/comercios/{id}/productos`, `POST`/`PATCH`/`DELETE /api/productos` |
| Fotos (Fase 18) | Tocar la miniatura de un producto abre el selector; "Foto del local" junto al horario. El navegador achica la foto con un `<canvas>` (1200 px y 320 px, WebP) y la sube **directo a la bodega** con el pase de catálogo; después confirma. Ver `src/fotos.ts` y `docs/adr/014-fotos.md`. | `POST`/`PUT`/`DELETE /api/productos/{id}/foto[/subida]`, `/api/comercios/me/foto[/subida]`, `GET /api/comercios/fotos` |
| Cupones (Fase 22) | Crea cupones de su negocio (porcentaje con tope opcional o monto fijo, compra mínima, vigencia, usos en total y por cliente), ve cuántos usos lleva cada uno y su estado (Activo, Programado, Agotado, Vencido, Desactivado), y los desactiva. Ver `src/cupones.ts` y `docs/adr/018-cupones.md`. | `GET`/`POST /api/cupones`, `POST /api/cupones/{id}/desactivar` |
| Pedidos nuevos | Pregunta cada **5 s** por avisos no leídos (*polling*); suena si aparece uno que no estaba; "Entendido" lo marca como leído. | `GET /api/notificaciones?estado=no_leidas`, `PUT /api/notificaciones/{id}/leida` |

- **Sin CORS:** en desarrollo Vite reenvía `/api` al gateway (`vite.config.ts`), así que para el navegador todo es el mismo origen.
- **Sonido:** los navegadores no dejan sonar nada hasta que la persona toca la página. El audio se activa con el primer clic o tecla; si recargas la página con la sesión abierta, haz un clic en ella para que las alertas suenen.
- La próxima consulta se agenda recién cuando termina la anterior: si el gateway tarda, las consultas no se amontonan.

## Comandos (desde esta carpeta)

| Tarea | Comando |
| :--- | :--- |
| Desarrollo (`http://localhost:5173`) | `pnpm dev` |
| Tests de componentes (no necesitan Docker) | `pnpm test` |
| Compilar | `pnpm build` |

Para usarlo de verdad levanta el gateway y los servicios `usuarios`, `catalogo`, `notificaciones` (y `pedidos` para que lleguen pedidos).

Los tests reemplazan `fetch` por un **gateway falso** (`test/support/gateway-falso.ts`) que responde como dicen los contratos y anota cada llamada: así se comprueba qué manda el panel y cómo reacciona (incluido el polling con reloj simulado).
