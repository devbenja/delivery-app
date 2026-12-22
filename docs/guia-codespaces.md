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

## 4. Cuidar las horas gratis

GitHub Free incluye 120 horas de núcleo y 15 GB de almacenamiento al mes ([detalle](https://docs.github.com/en/billing/concepts/product-billing/github-codespaces)). Con 4 núcleos son unas 30 horas de uso.

- **Al terminar el día:** `Ctrl+Shift+P` → **Codespaces: Stop Current Codespace**. Cerrar VS Code no lo apaga al instante.
- **Si no lo vas a usar por un tiempo:** haz push de tus cambios y bórralo en https://github.com/codespaces. Apagado ya no gasta horas, pero sí almacenamiento.

Lo que no subiste con `git push` se pierde al borrar el codespace. También los datos de prueba, que se vuelven a crear con `pnpm demo:preparar`.
