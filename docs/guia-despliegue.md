# Guía de despliegue y pruebas en teléfonos

Cómo correr la plataforma "como en producción" y cómo probar las apps en celulares reales **sin publicarlas en las tiendas**. El porqué de cada decisión está en el [ADR-019](adr/019-despliegue.md).

| Quiero… | Sección |
| :--- | :--- |
| Levantar todo en contenedores, como en un servidor | [1](#1-levantar-la-composición-de-producción) |
| Probar la app en MI teléfono, rápido | [2](#2-probar-en-tu-teléfono-con-expo-go) |
| Darle la app a otras personas (Android) | [3](#3-un-apk-para-testers-sin-play-store) |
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

Luego, en `infra/produccion/.env.produccion`:

```
URL_PUBLICA=https://tu-nombre.ngrok-free.app
```

y vuelve a subir: `node scripts/produccion.mjs subir`. Las fotos también salen por esa misma dirección, en `/delivery-fotos/...`.

Prueba desde el navegador del teléfono, con datos móviles: `https://tu-nombre.ngrok-free.app/salud` debe responder `OK`.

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
