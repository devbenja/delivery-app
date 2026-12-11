# syntax=docker/dockerfile:1
# APK de PRUEBA de una app móvil, compilado en un contenedor Linux: sin cuenta de Expo, sin instalar
# Java ni el SDK de Android en tu PC (docs/guia-despliegue.md, sección "APK en tu red Wi-Fi").
#
#   docker build -f infra/movil/apk.Dockerfile --build-arg APP=cliente-mobile \
#     --build-arg API_URL=http://192.168.2.93:3000/api --output type=local,dest=apk .
#
# Deja apk/cliente-mobile.apk. Va firmado con la clave de depuración de Android: sirve para instalar
# a mano y probar, NO para Play Store (para eso: perfil "production" de EAS).

FROM node:24-bookworm AS android
# Java 17 (el que pide Gradle de React Native) y lo necesario para bajar el SDK.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openjdk-17-jdk-headless unzip \
 && rm -rf /var/lib/apt/lists/*
ENV JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64 \
    ANDROID_HOME=/opt/android-sdk \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    PNPM_HOME=/pnpm
ENV PATH=$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$PATH
# Herramientas de línea de comandos del SDK (las oficiales de Google) y aceptación de licencias.
# Gradle baja solo el resto que necesite (plataforma, NDK, CMake) al compilar.
RUN curl -fsSL -o /tmp/tools.zip https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip \
 && mkdir -p $ANDROID_HOME/cmdline-tools \
 && unzip -q /tmp/tools.zip -d $ANDROID_HOME/cmdline-tools \
 && mv $ANDROID_HOME/cmdline-tools/cmdline-tools $ANDROID_HOME/cmdline-tools/latest \
 && rm /tmp/tools.zip \
 && yes | sdkmanager --licenses > /dev/null \
 && sdkmanager "platform-tools" > /dev/null \
 && corepack enable

# -----------------------------------------------------------------------------------------------
FROM android AS construccion
ARG APP
ARG API_URL
# Solo arm64-v8a: la de casi todos los teléfonos de los últimos años. Compilar las 4 tarda el doble.
ARG ARQUITECTURAS=arm64-v8a
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/shared packages/shared
COPY contracts contracts
COPY apps/${APP} apps/${APP}
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter "@delivery/${APP}..."

WORKDIR /repo/apps/${APP}
# La dirección del backend queda escrita en el APK. Si es http:// (tu Wi-Fi), PERMITIR_HTTP_LOCAL=1
# activa HTTP sin cifrar (app.config.js). Con https:// (túnel o dominio) el APK no lo permite.
ENV EXPO_PUBLIC_API_URL=${API_URL} \
    NODE_ENV=production
RUN test -n "$API_URL" || (echo "Falta --build-arg API_URL=http://<IP de tu PC>:3000/api o https://<túnel>/api" && exit 1)
RUN case "$API_URL" in http://*) export PERMITIR_HTTP_LOCAL=1 ;; esac \
 && npx expo prebuild --platform android --no-install --clean
RUN --mount=type=cache,id=gradle,target=/root/.gradle \
    --mount=type=cache,id=android-ndk,target=/opt/android-sdk/ndk \
    --mount=type=cache,id=android-cmake,target=/opt/android-sdk/cmake \
    cd android \
 # Memoria contenida: Docker Desktop suele tener ~8 GB. Con 4 hilos, 3 GB de Gradle y un daemon de
 # Kotlin aparte, la máquina virtual se quedó sin memoria y se colgó. 2 hilos y Kotlin en el mismo proceso.
 && ./gradlew assembleRelease --no-daemon --max-workers=2 \
      -PreactNativeArchitectures=${ARQUITECTURAS} \
      -Pkotlin.compiler.execution.strategy=in-process \
      -Dorg.gradle.jvmargs="-Xmx2560m -XX:MaxMetaspaceSize=768m" \
 && cp app/build/outputs/apk/release/app-release.apk /${APP}.apk

# -----------------------------------------------------------------------------------------------
# Solo el archivo: `--output type=local,dest=apk` lo deja en la carpeta apk/.
FROM scratch AS apk
ARG APP
COPY --from=construccion /${APP}.apk /
