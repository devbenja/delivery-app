# 👤 Servicio de Usuarios

Microservicio NestJS de registro, login y emisión de **JWT con roles**.

- Contrato REST: [`contracts/api/usuarios.openapi.yaml`](../../contracts/api/usuarios.openapi.yaml)

## Cómo funciona

```text
POST /auth/registro ──► valida contra el contrato ──► Argon2id(password) ──► INSERT usuarios
POST /auth/login    ──► busca por email ──► verifica el hash ──► firma un JWT RS256 { sub, rol, iss, aud, iat, exp }
GET  /usuarios/me   ──► JwtAuthGuard verifica firma + vencimiento + emisor + audiencia ──► devuelve el usuario
```

- **Un solo verificador:** `JwtAuthGuard` y `VerificadorJwt` vienen de [`@delivery/shared`](../../packages/shared), los mismos que usan el gateway y pedidos. Este servicio es el único que **firma** (`TokenService`).
- **Solo localhost:** escucha en `HOST=127.0.0.1`; desde otra máquina se entra por el gateway (que además limita los intentos de login y registro).

- **Validación y errores:** contra el YAML del contrato y en formato Problem Details, con el paquete compartido [`@delivery/shared`](../../packages/shared).
- **Contraseñas:** Argon2id con los parámetros mínimos de OWASP (19 MiB, 2 iteraciones, 1 hilo). El hash guarda dentro la sal y los parámetros.
- **Tokens:** se firman con la clave **privada** (`keys/jwt-private.pem`) y se verifican con la **pública**. Solo se acepta RS256, así que tokens con `alg: none` u otro algoritmo se rechazan.
- **Sin pistas para atacantes:** el login responde el mismo `401` exista o no el email, y tarda lo mismo: si el email no existe, se verifica contra un hash ficticio.
- Nadie puede registrarse como `ADMIN`. Los administradores se crean con un comando local (`admin:crear`, Fase 16), que nunca convierte una cuenta existente.
- `GET /usuarios?rol=&limite=` lista las cuentas, solo para `ADMIN` (el directorio del panel de administración).
- `/usuarios/me/direcciones` es la libreta de direcciones del cliente (Fase 25, [ADR-020](../../docs/adr/020-direcciones-del-cliente.md)). Los pedidos no la consultan: llevan su propia copia.

## Comandos (desde esta carpeta)

| Tarea | Comando |
| :--- | :--- |
| Primera vez: crear `.env` | `copy .env.example .env` |
| Primera vez: generar las claves RS256 | `pnpm keys:generate` |
| Crear/actualizar tablas en el Postgres local | `pnpm db:migrate` |
| Desarrollo con recarga | `pnpm start:dev` |
| Tests de integración (necesita Docker) | `pnpm test` |
| Compilar y ejecutar | `pnpm build` y `pnpm start` |
| Crear un administrador (después de `pnpm build`) | `pnpm admin:crear` (pide email, nombre y contraseña oculta; o `ADMIN_EMAIL`, `ADMIN_NOMBRE`, `ADMIN_PASSWORD`) |

Los archivos `.pem` y `.env` están en `.gitignore`: **la clave privada nunca se sube al repositorio**.
Los tests usan su propio Postgres desechable (Testcontainers) y su propio par de claves temporal.
