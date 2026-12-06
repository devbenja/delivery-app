# 🚪 API Gateway

La única puerta de entrada de las apps. Revisa el token y el rol y reenvía cada solicitud al microservicio correcto.

- Contrato: [`contracts/api/gateway.openapi.yaml`](../../contracts/api/gateway.openapi.yaml)
- Tabla de rutas: [`src/rutas.ts`](src/rutas.ts)

## Cómo funciona

```text
App ──► :3000/api/...  ──►  1. ¿existe la ruta?                  no → 404
                            2. ¿quedan intentos? (login/registro) no → 429 + Retry-After
                            3. ¿token válido? (protegidas)        no → 401
                            4. ¿su rol puede pasar?               no → 403
                            5. ¿actúa a su propio nombre?         no → 403
                            ──► reenvía a usuarios (127.0.0.1:3002), pedidos (:3001), catálogo (:3003) o notificaciones (:3004)
                            ◄── devuelve la respuesta tal cual (Location con /api)
                                servicio caído → 502 · servicio lento (10 s) → 504
```

- El gateway tiene solo la **clave pública** del servicio de usuarios: puede verificar tokens, pero no fabricarlos. La verificación vive en [`@delivery/shared`](../../packages/shared) (`VerificadorJwt`): es la misma que usan los servicios.
- Lo que se rechaza en la puerta no llega a los servicios. Pero el gateway es la **primera barrera, no la única**: `usuarios` y `pedidos` vuelven a verificar el token, y escuchan solo en `127.0.0.1`, así que nadie de la red local puede llamarlos directo.
- **De quién es cada pedido, producto o aviso** no lo sabe el gateway: lo deciden los servicios de pedidos, catálogo y notificaciones (uno ajeno → 404).
- **El menú es público** (`GET /api/comercios/{id}/productos`, sin token); administrar productos es solo de `COMERCIO`.
- **Los avisos** (`GET /api/notificaciones`, `PUT /api/notificaciones/{id}/leida`) son para cualquier rol con token. El query string (`?estado=todas&limite=5`) viaja tal cual al servicio, que lo valida contra su contrato.
- **Límite de intentos:** login y registro comparten un contador por IP (`AUTH_LIMITE_MAXIMO` solicitudes cada `AUTH_LIMITE_VENTANA_MS`; por defecto 10 por minuto). Es en memoria: alcanza con una instancia del gateway; con varias, el contador tendría que vivir en Redis. Se usa la IP de la conexión y no `X-Forwarded-For`, que el cliente podría inventar.

## Comandos (desde esta carpeta)

| Tarea | Comando |
| :--- | :--- |
| Primera vez: crear `.env` | `copy .env.example .env` |
| Requisito: claves del servicio de usuarios | `pnpm keys:generate` en `services/usuarios` |
| Desarrollo con recarga | `pnpm start:dev` |
| Tests de integración (no necesitan Docker) | `pnpm test` |
| Compilar y ejecutar | `pnpm build` y `pnpm start` |

Para usar el sistema completo levanta también `usuarios`, `pedidos`, `catalogo` y `notificaciones`; después las apps solo hablan con `http://localhost:3000/api`.

Los tests reemplazan a los microservicios por **servidores falsos** (stubs) que registran lo que reciben: así se comprueba qué llega a cada servicio y que lo rechazado no llega.
