# 🪟 Guía de Instalación para Windows 10/11

> Versión para Windows de [guia-m1-setup.md](guia-m1-setup.md). Los conceptos (Docker, pnpm, schemas) son los mismos; solo cambian las herramientas de instalación.
>
> ¿No tienes permisos de administrador? Usa [guia-codespaces.md](guia-codespaces.md).

---

## 💡 Lo que cambia respecto a la Mac

| En la Mac | En Windows | Por qué |
| :--- | :--- | :--- |
| Homebrew | `winget` (ya viene con Windows 11) | Es la "App Store" de la terminal de Windows. |
| OrbStack | **Docker Desktop** con WSL2 | OrbStack solo existe para macOS. Docker Desktop usa WSL2, un Linux liviano dentro de Windows, para correr los contenedores. |

---

## 🛠️ Paso a Paso (en PowerShell)

### Paso 1: Node.js y Git
Si ya tienes Node 20 o superior (`node -v`), salta este paso.
```powershell
winget install OpenJS.NodeJS.LTS Git.Git
```

### Paso 2: pnpm
```powershell
npm install -g pnpm@9
```
Cierra y vuelve a abrir la terminal, y verifica con `pnpm -v` (debe responder 9.x.x).

> ⚠️ **Error "la ejecución de scripts está deshabilitada en este sistema"**
> *Analogía:* PowerShell trae un portero que, por defecto, no deja entrar a ningún script (`.ps1`), ni siquiera los de tu casa. `npm` instala `pnpm` con dos "puertas": `pnpm.ps1` (bloqueada por el portero) y `pnpm.cmd` (que el portero no revisa).
> - **Opción rápida, sin cambiar nada:** usa `pnpm.cmd` en lugar de `pnpm` (ej. `pnpm.cmd infra:up`).
> - **Opción permanente:** permite los scripts locales solo para tu usuario. Así puedes escribir `pnpm` a secas; los scripts descargados de internet siguen necesitando firma:
>   ```powershell
>   Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
>   ```

### Paso 3: Docker Desktop
```powershell
winget install Docker.DockerDesktop
```
1. Reinicia Windows si el instalador lo pide (activa WSL2).
2. Abre **Docker Desktop** y espera a que la ballena de la barra de tareas deje de moverse.
3. Verifica:
   ```powershell
   docker --version
   docker compose version
   ```

> 💡 **Cuida la RAM:** en Docker Desktop → *Settings → Resources* puedes limitar la memoria de WSL2. Nuestro `docker-compose.yml` ya limita los 3 contenedores a ~1.3 GB en total.

---

## 🚀 Puesta en Marcha

Desde la raíz del proyecto:
```powershell
pnpm install
pnpm infra:up
pnpm infra:status
```
Deberías ver `delivery_postgres`, `delivery_rabbitmq` y `delivery_redis` en estado **healthy**.

Tablero pixel art:
```powershell
pnpm dashboard
```
Se abre en [http://localhost:4321](http://localhost:4321). Si el puerto está ocupado: `$env:DASHBOARD_PORT=4322; pnpm dashboard`.
