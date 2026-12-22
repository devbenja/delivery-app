# ☁️ Trabajar en GitHub Codespaces (sin permisos de administrador)

> *Analogía:* es como alquilar una cocina equipada en vez de instalar una en tu casa. Tu computadora solo pone la pantalla y el teclado; Docker, Node y los servicios corren en una máquina Linux de GitHub.

Sirve cuando no puedes instalar Docker en tu computadora. La configuración está en [`.devcontainer/devcontainer.json`](../.devcontainer/devcontainer.json).

## 1. Preparar tu computadora (una sola vez)

1. Instala [VS Code](https://code.visualstudio.com/docs/setup/windows) con el instalador **User**: no pide administrador.
2. En VS Code, instala la extensión **GitHub Codespaces** (`GitHub.codespaces`) e inicia sesión con tu cuenta de GitHub.

> ⚠️ **Usa VS Code de escritorio, no el editor del navegador.** Las apps del cliente y del repartidor llaman a `http://localhost:3000`, y las fotos a `http://localhost:9000`. VS Code conecta esos puertos con tu computadora; el editor del navegador les da otra dirección y las apps no encuentran el servidor.

## 2. Crear el codespace

1. En VS Code, `Ctrl+Shift+P` → **Codespaces: Create New Codespace**.
2. Elige `devbenja/delivery-app`, la rama y la máquina de **4 núcleos**.
3. Espera a que termine la preparación: instala pnpm y las dependencias sola.

## 3. Levantar el proyecto

En la terminal de VS Code, que ya es la del codespace:

```bash
pnpm dev
```

Cuando diga **Todo listo**, en otra terminal:

```bash
pnpm demo:preparar
```

Abre las mismas direcciones de siempre en el navegador de tu computadora: http://localhost:5173, http://localhost:5174, http://localhost:8081 y http://localhost:8082. El recorrido completo está en [guia-probar-en-navegador.md](guia-probar-en-navegador.md).

Si una página no abre, mira la pestaña **Ports** de VS Code: el puerto debe aparecer con el mismo número en *Forwarded Address*. Si no, cierra el programa de tu computadora que lo esté usando.

## 4. Probar las APK en tu teléfono

En el teléfono, `localhost` es el propio teléfono. Para llegar al servidor del codespace usa el túnel ngrok de la [guía de despliegue](guia-despliegue.md#31-el-backend-necesita-una-dirección-https-pública): da una dirección HTTPS fija que funciona desde cualquier red.

1. Si `pnpm dev` está corriendo, deténlo con Ctrl+C: la composición de producción también usa el puerto 3000.
2. Prepara la configuración. Crea contraseñas y claves nuevas, propias de este codespace:

   ```bash
   node scripts/produccion.mjs preparar
   ```

3. En `infra/produccion/.env.produccion` llena `NGROK_DOMINIO`, `NGROK_AUTHTOKEN` y `URL_PUBLICA=https://<tu dominio>`. Ese archivo no va a git.
4. Levanta el servidor y el túnel:

   ```bash
   node scripts/produccion.mjs subir
   ```

5. Abre en el navegador del teléfono `https://<tu dominio>/salud`: debe responder `OK`.

**¿Ya tienes APK compiladas con ese mismo dominio?** Úsalas: no hay que recompilar. Si cambiaste la app o el dominio:

```bash
docker build -f infra/movil/apk.Dockerfile --build-arg APP=cliente-mobile --build-arg API_URL=https://<tu dominio>/api --output type=local,dest=apk .
```

Repite con `APP=repartidor-mobile`. Los archivos quedan en `apk/`: en VS Code, clic derecho → **Download**, y pásalos al teléfono por Drive o WhatsApp.

- La base empieza vacía: no trae las cuentas ni los comercios de tu otra computadora.
- El mismo dominio no puede estar abierto en dos lugares: apaga el túnel de la otra computadora.
- Las apps solo responden mientras el codespace esté encendido.

## 5. Cuidar las horas gratis

GitHub Free incluye 120 horas de núcleo y 15 GB de almacenamiento al mes ([detalle](https://docs.github.com/en/billing/concepts/product-billing/github-codespaces)). Con 4 núcleos son unas 30 horas de uso.

- **Al terminar el día:** `Ctrl+Shift+P` → **Codespaces: Stop Current Codespace**. Cerrar VS Code no lo apaga al instante.
- **Si no lo vas a usar por un tiempo:** haz push de tus cambios y bórralo en https://github.com/codespaces. Apagado ya no gasta horas, pero sí almacenamiento.

Lo que no subiste con `git push` se pierde al borrar el codespace. También los datos de prueba, que se vuelven a crear con `pnpm demo:preparar`.
