# 🧰 @delivery/shared

Piezas comunes que usan todos los microservicios, para no copiarlas en cada uno.

| Export | Para qué sirve |
| :--- | :--- |
| `contratoApi('pedidos.openapi.yaml')` | Validador de un contrato OpenAPI de `/contracts/api` |
| `contratoEventos('pedidos.asyncapi.yaml')` | Validador de un contrato AsyncAPI de `/contracts/events` |
| `ValidacionFallida` | Error 400 con el detalle por campo |
| `NoAutenticado` | Error 401 con header `WWW-Authenticate` |
| `DemasiadosIntentos` | Error 429 con header `Retry-After` |
| `ProblemDetailsFilter` | Filtro global de NestJS: convierte cualquier error en Problem Details (RFC 9457) |
| `VerificadorJwt` | Verifica un JWT RS256 (firma, `iss`, `aud`, vencimiento) y devuelve `{ sub, rol }` |
| `JwtAuthGuard` + `VERIFICADOR_JWT` | Guard de NestJS: exige `Authorization: Bearer` y deja la identidad en `req.usuario` |
| `JWT_ISSUER`, `JWT_AUDIENCE`, `ROLES` | Constantes del token, iguales para quien lo firma y quien lo verifica |

Para proteger rutas, cada servicio registra el verificador con **su** clave (la pública alcanza):

```ts
{ provide: VERIFICADOR_JWT, useFactory: () => new VerificadorJwt(config.jwtPublicKeyPem) }
// y en el controlador: @UseGuards(JwtAuthGuard), luego req.usuario.sub / req.usuario.rol
```

```ts
const contrato = contratoApi('pedidos.openapi.yaml');
const r = contrato.validar('CrearPedidoRequest', body);
if (!r.ok) throw new ValidacionFallida(r.errores);
```

## Cómo se usa desde un servicio

```json
"dependencies": { "@delivery/shared": "workspace:*" }
```

El paquete se compila (`dist/`) automáticamente en cada `pnpm install`. Si cambias su código, recompílalo con `pnpm build` en esta carpeta.
