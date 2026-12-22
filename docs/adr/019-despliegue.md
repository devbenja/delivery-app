# ADR-019: Despliegue a producción con contenedores

- **Estado:** Aprobado
- **Fecha:** 2026-12-11
- **Decisores:** Benja (Tech Lead & Product Owner)
- **Área:** los 8 servicios, `packages/shared`, `apps/comercio-web`, `apps/admin-web`, `apps/cliente-mobile`, `apps/repartidor-mobile`, `infra/produccion/`. Contratos:

  | Contrato | Versión |
  | :--- | :--- |
  | `salud.openapi.yaml` (nuevo, común a los 8 servicios) | v1.0.0 |

- **Guía práctica:** [`docs/guia-despliegue.md`](../guia-despliegue.md)

## 1. Contexto

Hasta la Fase 22 el sistema solo corre con `pnpm dev`: depende de lo que tiene instalado la computadora de desarrollo (Node, pnpm, los `.env` copiados, claves generadas a mano). Llevarlo a un servidor sería repetir todo eso a mano, y cada servidor quedaría un poco distinto.

Además, los servicios tienen valores por defecto pensados para desarrollo (`localhost`, `guest:guest`). En producción, un valor olvidado no falla al arrancar: falla horas después, de forma confusa.

## 2. El concepto: la imagen de contenedor

**La analogía: la lonchera.** Hoy los servicios "comen en casa": usan la cocina, los platos y el refrigerador de tu computadora. Una **imagen de contenedor** es una lonchera ya preparada: la comida, los cubiertos y la servilleta van adentro. Se abre en cualquier lugar y se come exactamente lo mismo.

**Multi-etapa:** se cocina en la cocina grande (con compiladores, la CLI de Prisma y los tipos de TypeScript) y a la lonchera va **solo el plato terminado** (`dist/` y las dependencias de producción). La imagen queda más chica y sin herramientas que un atacante pueda aprovechar.

## 3. Decisión

### 3.1 Un Dockerfile para los 8 servicios, otro para los paneles

| Archivo | Qué construye |
| :--- | :--- |
| `infra/produccion/servicio.Dockerfile` (`--build-arg SERVICIO=pedidos`) | Etapa `construccion`: `pnpm install --frozen-lockfile` solo del servicio y de `shared`, Prisma y `nest build`. Etapa `migraciones`: corre `prisma migrate deploy`. Etapa `final`: `node:24-alpine`, usuario `node`, sin pnpm ni código fuente |
| `infra/produccion/panel.Dockerfile` (`--build-arg PANEL=comercio-web`) | Vite compila; `nginx-unprivileged` sirve los archivos y reenvía `/api` al gateway (mismo origen, sin CORS) |

El cliente de Prisma se genera **dentro** de la etapa Alpine, así su motor es el de Linux (`linux-musl-openssl-3.0.x`), no el de Windows.

Un `.dockerignore` en la raíz impide que lleguen a la imagen `.env`, `*.pem`, `keys/`, `.demo/`, `node_modules/` o `dist/`.

**Tamaño:** la imagen de un servicio pesa unos 500 MB. La mayor parte es `@prisma/client` y lo que arrastra. Achicarla más exige trucos frágiles; se deja así.

### 3.2 Chequeos de salud: vivo y listo

Cada servicio expone dos rutas (contrato `salud.openapi.yaml`):

| Ruta | Pregunta | Revisa |
| :--- | :--- | :--- |
| `GET /salud/vivo` | ¿El proceso responde? | Nada más |
| `GET /salud/listo` | ¿Puede atender? | Su Postgres, RabbitMQ y/o Redis, en paralelo y con 2 s de plazo cada uno |

`/salud/vivo` nunca revisa dependencias. Si Postgres se cae, reiniciar los 8 servicios no lo arregla. El detalle del error va al log, no a la respuesta, porque podría mostrar direcciones internas.

El gateway solo revisa Redis. Si un servicio de atrás cae, esa ruta responde 502, pero el gateway sigue atendiendo las demás.

Docker Compose usa `/salud/listo` como healthcheck: un servicio espera a que sus dependencias estén **listas**, no solo encendidas. `/salud/vivo` queda para orquestadores que distinguen ambos casos (Kubernetes).

### 3.3 La configuración se valida al arrancar

Con `NODE_ENV=production` (lo pone la imagen), cada `loadConfig` llama a `validarEntorno`. Si falta alguna variable obligatoria, o si alguna trae una contraseña de desarrollo que está escrita en el repositorio (`delivery_secret_2026`, `guest:guest`…), **el servicio no arranca**. El mensaje lista todas las variables problemáticas de una vez, sin mostrar sus valores.

En desarrollo no cambia nada: `pnpm dev` sigue funcionando sin configurar.

### 3.4 La composición de producción

`infra/produccion/docker-compose.prod.yml`, separada de la de desarrollo:

- **Migraciones al arrancar:** un contenedor de un solo uso por servicio con base de datos. Los servicios esperan `service_completed_successfully`.
- **Orden por salud:** `depends_on` con `service_healthy`.
- **Nombre fijo de RabbitMQ** (`hostname: rabbitmq`, agregado el 2026-12-22): guarda sus datos en una carpeta con el nombre del host. Sin fijarlo, cada contenedor recreado abría una carpeta vacía y perdía las colas.
- **Límites:** memoria y CPU por contenedor, `restart: unless-stopped` y logs con rotación (10 MB × 3).
- **Endurecimiento:** `read_only`, `no-new-privileges` y usuarios sin root.
- **Red:** Postgres, RabbitMQ, Redis, MinIO y los 8 servicios viven en la red interna. Hacia afuera se publican solo la **entrada**, el panel del comercio y, siempre en `127.0.0.1`, el panel de administración.

### 3.5 Una sola entrada pública: API y fotos por el mismo puerto

Las apps necesitan dos cosas del servidor: la API y las fotos (MinIO, con URLs prefirmadas). Exponer ambos exigiría dos direcciones públicas, y para probar en teléfonos, dos túneles.

Por eso un nginx `entrada` hace de recepcionista:

- `/api/...` va al gateway, incluido el WebSocket de seguimiento.
- `/delivery-fotos/...` va a MinIO.

Las URLs prefirmadas se firman con el host de `URL_PUBLICA`. Si un túnel cambia el `Host`, nginx igual le entrega a MinIO el host con que se firmó.

Ese nginx y los de los paneles le preguntan al DNS de Docker cada 10 segundos dónde está el gateway (`resolver`). Sin eso, recrear solo el contenedor del gateway cambiaba su IP y todo respondía 502 hasta reiniciar nginx (pasó en la Fase 25).

### 3.6 La IP real del cliente detrás de nginx

El gateway limita los intentos de login por IP (Fase 15). Detrás de nginx, todas las conexiones llegan desde la IP de nginx, así que **todos los usuarios compartirían el mismo contador**: diez intentos fallidos de cualquiera bloquearían a todo el mundo.

`TRUST_PROXY` (opción `trust proxy` de Express) le dice al gateway en quién confiar. En producción vale `loopback, uniquelocal`: se cree el `X-Forwarded-For` solo si lo manda alguien de la red interna (nginx). Un cliente de internet que invente ese header no esquiva el límite, porque su propia IP no es de confianza. En desarrollo queda vacío y nada cambia.

### 3.7 Secretos fuera del repositorio

`node scripts/produccion.mjs preparar` crea, si no existen:

- `infra/produccion/secretos/`: los pares de claves RS256 de JWT y de cotizaciones;
- `infra/produccion/.env.produccion`: contraseñas aleatorias de 64 caracteres hex para Postgres, RabbitMQ, Redis y MinIO.

Las dos rutas están en `.gitignore` y en `.dockerignore`. El script nunca imprime un valor y no sobrescribe lo que ya existe: regenerar las claves JWT cerraría la sesión de todos.

Las claves llegan a cada contenedor como **secretos de Docker** (archivos en `/run/secrets/`), no como variables de entorno, que se filtran con más facilidad (`docker inspect`, volcados de error). Cada servicio recibe solo las que necesita: `pedidos` nunca ve la clave privada de `usuarios`.

### 3.8 Apps móviles: APK con EAS, URL por entorno

- `app.json`: identificadores fijos, `com.antojo.cliente` y `com.antojo.repartidor`. Cambiarlos después equivale a publicar otra app.
- `eas.json`:
  - perfil `preview`: APK de distribución interna, que se instala sin tienda;
  - perfil `production`: AAB para Play Store.
- La URL de la API **no** está en `eas.json`. Es `EXPO_PUBLIC_API_URL` en el entorno de EAS de cada perfil (`eas env:create`).
- Un APK compilado no acepta `http://` sin cifrar, así que la URL tiene que ser `https://` (túnel o dominio).

## 4. Consecuencias

**A favor**
- El sistema completo se levanta en cualquier máquina con Docker, con un comando, siempre igual.
- Una configuración incompleta o insegura falla al arrancar con un mensaje claro.
- Para probar en teléfonos alcanza con un túnel HTTPS a un solo puerto.

**En contra**
- La primera construcción tarda varios minutos: son 16 imágenes, contando las de migraciones.
- Las imágenes de servicio pesan unos 500 MB cada una.
- Sigue siendo **un solo servidor**: si se cae, se cae todo. Repartir la carga en varias máquinas (Kubernetes, Swarm) queda fuera de esta fase.

**Fuera de esta fase:** contratar un servidor, el dominio y el certificado HTTPS propio, y la publicación en las tiendas. Todo eso necesita la cuenta y la decisión del Tech Lead; la guía explica los pasos.
