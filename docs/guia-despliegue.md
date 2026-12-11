# Guía de despliegue y pruebas en teléfonos

Cómo correr la plataforma "como en producción" y cómo probar las apps en celulares reales **sin publicarlas en las tiendas**. El porqué de cada decisión está en el [ADR-019](adr/019-despliegue.md).

| Quiero… | Sección |
| :--- | :--- |
| Levantar todo en contenedores, como en un servidor | [1](#1-levantar-la-composición-de-producción) |
| Probar la app en MI teléfono, rápido | [2](#2-probar-en-tu-teléfono-con-expo-go) |
| Instalar la app de verdad (APK) en teléfonos de mi Wi-Fi, sin cuentas | [2b](#2b-apk-en-tu-red-wi-fi-sin-cuentas) |
| Darle la app a otras personas fuera de mi casa (Android) | [3](#3-un-apk-para-testers-sin-play-store) |
| Llevarlo a un servidor de verdad | [4](#4-a-un-servidor-de-verdad) |
| Publicar en Play Store / App Store | [5](#5-cuando-quieras-publicar-en-las-tiendas) |

---

## 1. Levantar la composición de producción

Necesitas Docker Desktop encendido.

```powershell
node scripts/produccion.mjs preparar
```

Crea, solo la primera vez y sin mostrarlos:

- `infra/produccion/secretos/`: las claves RS256;
- `infra/produccion/.env.produccion`: contraseñas aleatorias.

Ninguno de los dos va a git.

```powershell
node scripts/produccion.mjs subir
```

Construye las imágenes (la primera vez tarda varios minutos), corre las migraciones y espera a que todo esté sano.

```powershell
node scripts/produccion.mjs estado
```

| Qué | Dónde |
| :--- | :--- |
| API para las apps (y fotos) | `http://localhost:3000/api` |
| Panel del comercio | `http://localhost:8080` |
| Panel de administración (solo esta máquina) | `http://localhost:8090` |

Para apagar todo (los datos quedan en volúmenes de Docker):

```powershell
node scripts/produccion.mjs bajar
```

**Primer administrador:** la base empieza vacía. Créalo dentro del contenedor de usuarios:

```powershell
docker compose -f infra/produccion/docker-compose.prod.yml --env-file infra/produccion/.env.produccion exec usuarios node dist/src/cli/crear-admin.js   # pregunta email, nombre y contraseña
```

> **Puertos ocupados:** si `pnpm dev` o el MinIO de desarrollo ya usan el 3000 u 8080, cambia `PUERTO_ENTRADA` o `PUERTO_COMERCIO` en `.env.produccion`. Si cambias `PUERTO_ENTRADA`, cambia también `URL_PUBLICA`.

---

## 2. Probar en tu teléfono con Expo Go

Lo más rápido. Sirve en Android y en iPhone, sin compilar nada.

1. Instala **Expo Go** desde la tienda del teléfono.
2. El teléfono y la computadora tienen que estar en el **mismo Wi-Fi**.
3. Busca la IP de tu computadora:

   ```powershell
   (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.PrefixOrigin -eq 'Dhcp' }).IPAddress
   ```

4. Arranca la app apuntando a esa IP (en lugar de `192.168.0.10`):

   ```powershell
   $env:EXPO_PUBLIC_API_URL = 'http://192.168.0.10:3000/api'; pnpm --filter @delivery/cliente-mobile start
   ```

5. Escanea el código QR con la cámara (iPhone) o desde Expo Go (Android).

El backend puede ser `pnpm dev` o la composición de producción. Si usas la de producción, pon `PUBLICAR_EN=0.0.0.0` y `URL_PUBLICA=http://192.168.0.10:3000` en `.env.produccion` para que el teléfono la alcance. Después corre `node scripts/produccion.mjs subir` de nuevo.

**Límites:**

- La computadora tiene que estar encendida y en la misma red.
- Las notificaciones push no funcionan en Expo Go en Android.
- Sirve para que **tú** pruebes, no para repartir la app.

---

## 2b. APK en tu red Wi-Fi (sin cuentas)

La app **de verdad**, instalada en el teléfono, sin Expo Go, sin cuenta de Expo y sin túnel. Se compila en un contenedor Linux, así que no hace falta instalar Java ni el SDK de Android.

1. Busca la IP de tu PC (como en la sección 2), por ejemplo `192.168.2.93`.
2. En `infra/produccion/.env.produccion`:

   ```
   PUBLICAR_EN=0.0.0.0
   URL_PUBLICA=http://192.168.2.93:3000
   ```

   y `node scripts/produccion.mjs subir`.
3. Compila cada APK. La primera vez tarda (baja el SDK de Android); las siguientes, mucho menos:

   ```powershell
   docker build -f infra/movil/apk.Dockerfile --build-arg APP=cliente-mobile --build-arg API_URL=http://192.168.2.93:3000/api --output type=local,dest=apk .
   ```

   ```powershell
   docker build -f infra/movil/apk.Dockerfile --build-arg APP=repartidor-mobile --build-arg API_URL=http://192.168.2.93:3000/api --output type=local,dest=apk .
   ```

   Quedan en la carpeta `apk/` (ignorada por git).
4. Pásalos al teléfono (cable USB, Drive o WhatsApp), ábrelos y acepta "instalar apps de fuentes desconocidas".

**Por qué funciona con `http://`:** cuando `API_URL` empieza con `http://`, el Dockerfile compila con `PERMITIR_HTTP_LOCAL=1` (ver `app.config.js`), que le permite a Android hablar sin cifrar con tu PC dentro de tu red. Con `https://` no lo hace. Los builds de EAS y de la tienda tampoco lo llevan y siguen exigiendo HTTPS.

**Fuera de tu Wi-Fi:** el mismo APK, apuntando a un túnel ngrok ([sección 3.1](#31-el-backend-necesita-una-dirección-https-pública)).

**Límites:**

- **La IP queda escrita en el APK.** Si tu router le da otra IP a la PC, hay que recompilar. Se evita reservando la IP en el router.
- **Mismo Wi-Fi:** el teléfono tiene que estar en la misma red que la PC.
- **Firewall:** si Windows pregunta por Docker, permite el acceso en redes **privadas**.
- **Teléfonos de 64 bits (arm64):** casi todos los de los últimos años. Para otros: `--build-arg ARQUITECTURAS=arm64-v8a,armeabi-v7a`.
- **Firma de prueba:** va firmado con la clave de depuración. Sirve para probar, no para Play Store.

---

## 3. Un APK para testers (sin Play Store)

Un **APK** es la app de Android empaquetada en un archivo, con su ícono y sus notificaciones. Se manda por WhatsApp o Drive y se instala tocándolo. No hace falta Play Store.

### 3.1 El backend necesita una dirección HTTPS pública

Un APK no acepta `http://` sin cifrar, y un tester en su casa no llega a la IP de tu Wi-Fi. La solución gratuita es un **túnel**: le da a tu puerto 3000 local una dirección pública con HTTPS. Es como un buzón público que reenvía las cartas a tu casa.

Como la URL de la API queda **escrita dentro del APK**, conviene una dirección que **no cambie**. Si cambia, hay que recompilar el APK.

| Herramienta | Dirección | Comando |
| :--- | :--- | :--- |
| **ngrok** (cuenta gratis) | Fija: un dominio gratis por cuenta (ver "Domains" en su panel) | `ngrok http --url=tu-nombre.ngrok-free.app 3000` |
| **Cloudflare Tunnel rápido** (sin cuenta) | Cambia cada vez que lo arrancas | `cloudflared tunnel --url http://localhost:3000` |

Para el APK, usa ngrok con su dominio fijo. Cloudflare rápido sirve para una prueba puntual.

**ngrok ya viene en la composición de producción** (servicio `tunel`): no hace falta instalarlo en la PC.

1. Crea una cuenta gratis en [ngrok.com](https://ngrok.com). En su panel copia:
   - tu **authtoken** ("Your Authtoken");
   - tu **dominio gratis** ("Domains"), por ejemplo `tu-nombre.ngrok-free.app`.
2. En `infra/produccion/.env.produccion` (no va a git):

   ```
   NGROK_DOMINIO=tu-nombre.ngrok-free.app
   NGROK_AUTHTOKEN=<tu token>
   URL_PUBLICA=https://tu-nombre.ngrok-free.app
   PUBLICAR_EN=127.0.0.1
   ```

   `PUBLICAR_EN=127.0.0.1`: con el túnel ya nadie necesita entrar por tu Wi-Fi.
3. `node scripts/produccion.mjs subir`. Al ver `NGROK_DOMINIO`, levanta también el túnel. Si falta el token o `URL_PUBLICA` no coincide con el dominio, avisa y no levanta nada. Las fotos también salen por esa dirección, en `/delivery-fotos/...`.

Prueba desde el navegador del teléfono, con datos móviles: `https://tu-nombre.ngrok-free.app/salud` debe responder `OK`. La primera vez, ngrok gratis muestra en el navegador una página de aviso ("You are about to visit…"): tócala y sigue. Las apps no la ven.

**Sin cuenta de Expo:** con el túnel arriba, el APK de la [sección 2b](#2b-apk-en-tu-red-wi-fi-sin-cuentas) también sirve fuera de tu casa. Compílalo con `API_URL=https://tu-nombre.ngrok-free.app/api`. Al ser `https://`, el APK no habilita HTTP sin cifrar.

**Límite:** la PC tiene que estar encendida, con Docker corriendo. Si se apaga, la app deja de responder para todos.

### 3.2 Compilar el APK con EAS

Necesitas una cuenta gratis en [expo.dev](https://expo.dev). El plan gratis incluye algunas compilaciones al mes en la nube de Expo.

```powershell
pnpm dlx eas-cli login
```

En la carpeta de la app:

```powershell
cd apps/cliente-mobile
```

```powershell
pnpm dlx eas-cli init
```

`init` enlaza la app con tu cuenta y agrega su `projectId` a `app.json`. Ese cambio sí va al repositorio.

```powershell
pnpm dlx eas-cli env:create --environment preview --name EXPO_PUBLIC_API_URL --value https://tu-nombre.ngrok-free.app/api --visibility plaintext
```

```powershell
pnpm dlx eas-cli build -p android --profile preview
```

Al terminar, EAS da un enlace y un código QR para descargar el `.apk`. Repite lo mismo en `apps/repartidor-mobile`.

> **Tu token de Expo** (`EXPO_ACCESS_TOKEN`) es solo para las notificaciones push en el servidor. Va en `.env.produccion`, nunca en el repositorio.

### 3.3 Instalarlo

1. Manda el enlace o el archivo `.apk` al tester.
2. Al abrirlo, Android pide permitir "instalar apps de fuentes desconocidas" para el navegador o WhatsApp. Acepta solo para esto.
3. Si hay una versión vieja instalada con otra firma, desinstálala primero.

**Límite:** mientras uses un túnel, tu computadora tiene que estar encendida con la composición corriendo.

### 3.4 ¿Y en iPhone?

Fuera de Expo Go, Apple exige la cuenta de desarrollador (99 USD al año), también para TestFlight. Mientras tanto, en iPhone se prueba con Expo Go (sección 2).

---

## 4. A un servidor de verdad

Cuando quieras dejar de depender de tu computadora:

1. Un servidor Linux con Docker. Un VPS de 4 GB de RAM alcanza para empezar.
2. Copia el repositorio y corre `node scripts/produccion.mjs preparar`.
   - Los secretos se generan **en el servidor** y nunca viajan por git.
   - En Linux, el contenedor corre como el usuario `node` (uid 1000) y tiene que poder leer las claves privadas:

     ```bash
     sudo chown 1000:1000 infra/produccion/secretos/*-private.pem
     ```

3. Un dominio (por ejemplo `api.antojo.com.ni`) y HTTPS delante de la entrada. Lo más simple es **Caddy**, que saca el certificado solo:

   ```
   api.antojo.com.ni {
       reverse_proxy 127.0.0.1:3000
   }
   ```

   También sirve un Cloudflare Tunnel con nombre.

4. `URL_PUBLICA=https://api.antojo.com.ni` y `node scripts/produccion.mjs subir`.
5. Recompila los APK con la nueva URL: `eas env:update` y `eas build`.
6. **Copias de seguridad** del volumen de Postgres, por ejemplo un `pg_dump` diario fuera del servidor. Sin respaldo, un disco dañado es perder todos los pedidos.

---

## 5. Cuando quieras publicar en las tiendas

| | Google Play | App Store |
| :--- | :--- | :--- |
| Cuenta | 25 USD, un solo pago | 99 USD al año |
| Antes del público | **Prueba interna:** hasta 100 testers instalan desde Play Store, sin revisión pública | **TestFlight:** hasta 10 000 testers |
| Compilar | `eas build -p android --profile production` (genera `.aab`) | `eas build -p ios --profile production` |
| Subir | `eas submit -p android` | `eas submit -p ios` |

Antes de publicar, ten listos una política de privacidad (las apps piden ubicación), capturas de pantalla y la descripción. El video de `marketing/` sirve para la ficha de la tienda.
