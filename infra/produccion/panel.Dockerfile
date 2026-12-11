# syntax=docker/dockerfile:1
# Imagen de producción de un panel web (comercio-web o admin-web), docs/adr/019-despliegue.md.
#   docker build -f infra/produccion/panel.Dockerfile --build-arg PANEL=comercio-web -t delivery/comercio-web .
#
# 1. construccion: Vite compila React a archivos estáticos (HTML, JS, CSS).
# 2. final: nginx sin privilegios sirve esos archivos y reenvía /api al gateway. Sin Node en la imagen.

FROM node:24-alpine AS construccion
ARG PANEL
RUN corepack enable
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    PNPM_HOME=/pnpm
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/shared packages/shared
COPY contracts contracts
COPY apps/${PANEL} apps/${PANEL}
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter "@delivery/${PANEL}..."
RUN pnpm --filter "@delivery/${PANEL}" build

# -----------------------------------------------------------------------------------------------
# nginx-unprivileged: escucha en el 8080 y corre sin root.
FROM nginxinc/nginx-unprivileged:1.29-alpine AS final
ARG PANEL
COPY infra/produccion/nginx-panel.conf /etc/nginx/conf.d/default.conf
COPY --from=construccion /repo/apps/${PANEL}/dist /usr/share/nginx/html
EXPOSE 8080
