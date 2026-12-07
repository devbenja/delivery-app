# ADR-007: Integración continua con GitHub Actions

- **Estado:** Aprobado
- **Fecha:** 2026-12-06
- **Decisores:** Benja (Tech Lead & Product Owner)
- **Área:** Todo el monorepo (`.github/workflows/ci.yml`, `/contracts`, `packages/shared`)

## 1. Contexto

Hasta la Fase 11, verificar un cambio dependía de acordarse de correr a mano 11 suites (7 servicios, 3 apps y `@delivery/shared`), los typechecks y el build del panel. Algunos problemas pasaban desapercibidos:

- Una suite que nadie corrió porque "el cambio no la tocaba". Por ejemplo, un contrato modificado que rompe otro servicio que lo referencia.
- Un contrato YAML con una `$ref` rota o un `type: strin`. Nadie lo nota hasta que la validación falla en producción.
- La tabla de rutas del gateway (`src/rutas.ts`) y su contrato (`gateway.openapi.yaml`) se mantienen a mano y pueden decir cosas distintas.

## 2. El concepto: integración continua

**Analogía: el control de calidad al final de una línea de ensamblaje.** En una fábrica, cada pieza pasa por la misma estación de control antes de salir. No importa quién la hizo ni lo seguro que esté: la estación la revisa siempre igual, y si falla, la pieza no sale.

| Fábrica | Este proyecto |
| :--- | :--- |
| La pieza | Un push o un pull request |
| La estación de control | El workflow `CI` en los servidores de GitHub |
| Las pruebas de la estación | Contratos, typecheck, tests y build |
| "La pieza no sale" | El PR no se puede unir a `main` (con la rama protegida) |

## 3. Decisión

### 3.1 Tres trabajos en paralelo

| Trabajo | Qué revisa |
| :--- | :--- |
| **Contratos** | `pnpm contratos:revisar`: YAML válido (incluye claves repetidas), `$ref` que existen (también entre archivos), esquemas JSON válidos, versiones OpenAPI 3.1 / AsyncAPI 3.0 / `x.y.z`, `operationId` únicos y operaciones con `responses`. |
| **Apps** | Tests de `@delivery/shared`, del panel y de las dos apps móviles; typecheck de las apps; build del panel (que incluye su typecheck). |
| **Servicios** | Una matriz de 7 servicios: typecheck y tests de integración, cada uno en su propia máquina. |

- **Matriz con `fail-fast: false`:** si falla pedidos, despacho igual termina. Se ve de una vez todo lo que se rompió.
- **Instalación filtrada** (`--filter @delivery/<servicio>...`): cada máquina instala solo ese servicio y lo que necesita del monorepo.
- **Caché de pnpm** (`actions/setup-node` con `cache: pnpm`): las instalaciones siguientes reutilizan los paquetes ya bajados.
- **`concurrency` con `cancel-in-progress`:** un push nuevo a la misma rama cancela la corrida vieja.

### 3.2 Testcontainers dentro de CI

Los tests de los servicios ya levantan Postgres, RabbitMQ y Redis desechables con Testcontainers. Los runners `ubuntu-latest` de GitHub traen Docker, así que corren igual que en local, sin `services:` en el workflow. Las claves JWT de los tests se generan en memoria: CI no necesita secretos.

### 3.3 El contrato también se prueba contra el código

`services/gateway/test/rutas-contrato.spec.ts` recorre cada operación de `gateway.openapi.yaml` y verifica dos cosas:

- que `buscarRuta` la encuentra con los mismos `x-roles` (sin `x-roles` = pública);
- que no queda ninguna ruta del gateway fuera del contrato.

### 3.4 Proteger `main`

Es una configuración del repositorio en GitHub, no un archivo, así que no la puede hacer el código. En **Settings → Branches → Add branch ruleset** (o *branch protection rule*) para `main`:

1. *Require a pull request before merging.*
2. *Require status checks to pass*, con los checks `Contratos`, `Apps (panel, cliente, repartidor)` y los 7 `Servicio …`.
3. *Block force pushes.*

## 4. Consecuencias

**A favor**
- Ningún cambio llega a `main` sin pasar las 11 suites, los typechecks y la revisión de contratos.
- Los errores de contrato se marcan en el archivo del PR (anotaciones `::error`).
- La primera vez que se corrió en local, el revisor confirmó que los 13 contratos actuales están sanos, y el test de rutas que el gateway coincide con su contrato.

**En contra / pendiente**
- Cada corrida de los servicios tarda varios minutos: arrancar contenedores cuesta. Para un repo público los minutos son gratis; en uno privado cuentan contra la cuota de la cuenta.
- Con `main` protegida, unir una fase deja de ser un `merge` directo: pasa a ser un pull request con CI en verde.
- Las apps móviles se verifican con tests y typecheck, no con un build de Expo (eso queda para la fase de despliegue).
