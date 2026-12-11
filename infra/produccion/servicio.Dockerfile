# syntax=docker/dockerfile:1
# Imagen de producción de un microservicio NestJS (docs/adr/019-despliegue.md).
#   docker build -f infra/produccion/servicio.Dockerfile --build-arg SERVICIO=pedidos -t delivery/pedidos .
# (la etapa "final" es la última: es la que se construye si no se pide otra con --target).
#
# Multi-etapa = "cocinar en la cocina grande y llevar en la lonchera solo el plato":
#   1. construccion: instala TODO (compiladores, Prisma CLI, tipos), genera Prisma y compila.
#   2. final: solo dist/, las dependencias de producción y los contratos. Sin pnpm, sin TypeScript,
#      sin código fuente. Corre con el usuario `node` (sin privilegios), nunca como root.

# La misma versión de Node que usa CI (.github/workflows/ci.yml).
ARG NODE_IMAGE=node:24-alpine

# -----------------------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS construccion
ARG SERVICIO
# openssl: lo necesita el motor de Prisma en Alpine.
RUN apk add --no-cache openssl \
 && corepack enable
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    PNPM_HOME=/pnpm
WORKDIR /repo

# Solo lo que este servicio necesita del monorepo: su carpeta, la librería común y los contratos.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/shared packages/shared
COPY contracts contracts
COPY services/${SERVICIO} services/${SERVICIO}

# `@delivery/X...` = el servicio y todo aquello de lo que depende (packages/shared).
# --frozen-lockfile: exactamente las versiones del pnpm-lock.yaml, o falla.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter "@delivery/${SERVICIO}..."
RUN pnpm --filter "@delivery/${SERVICIO}" build

# Una carpeta autosuficiente con el package.json y SOLO las dependencias de producción.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm --filter "@delivery/${SERVICIO}" deploy --prod --ignore-scripts /salida \
 && rm -rf /salida/src /salida/test /salida/dist /salida/tsconfig*.json /salida/vitest.config.ts /salida/nest-cli.json /salida/README.md /salida/.env.example \
 && cp -r services/${SERVICIO}/dist /salida/dist \
 # El motor de Prisma (un .so.node) no lo copia el compilador: va junto al cliente generado.
 && if [ -d services/${SERVICIO}/src/generated/prisma ]; then \
      cp services/${SERVICIO}/src/generated/prisma/*.node /salida/dist/src/generated/prisma/; \
    fi \
 # Los contratos: los servicios validan con ellos en tiempo de ejecución.
 && cp -r contracts /salida/contracts

# -----------------------------------------------------------------------------------------------
# Migraciones: un contenedor de un solo uso que corre `prisma migrate deploy` y termina.
# Usa la etapa de construcción porque necesita la CLI de Prisma (que la imagen final no lleva).
#   docker build ... --target migraciones -t delivery/pedidos-migraciones .
FROM construccion AS migraciones
ARG SERVICIO
WORKDIR /repo/services/${SERVICIO}
USER node
CMD ["node_modules/.bin/prisma", "migrate", "deploy"]

# -----------------------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS final
RUN apk add --no-cache openssl
ENV NODE_ENV=production \
    HOST=0.0.0.0
WORKDIR /app
COPY --from=construccion --chown=node:node /salida ./
USER node
CMD ["node", "dist/src/main.js"]
