# ADR-011: Sesiones con refresh token, rotación y detección de reutilización

- **Estado:** Aprobado
- **Fecha:** 2026-12-07
- **Decisores:** Benja (Tech Lead & Product Owner)
- **Área:** `services/usuarios`, `services/gateway`, las tres interfaces, `contracts/api/usuarios.openapi.yaml` (v0.3.0), `contracts/api/gateway.openapi.yaml` (v0.12.0)

## 1. Contexto

Desde la Fase 2, el login entregaba un solo JWT válido por **1 hora**. Eso tenía dos problemas:

- **Robo:** si alguien copiaba el token (un script inyectado, un log, un teléfono prestado), podía usarlo durante una hora entera, y no había forma de anularlo.
- **Comodidad:** a la hora, el comercio quedaba afuera del panel en medio de un turno y tenía que volver a entrar.

"Salir" solo borraba el token del navegador: el servidor no se enteraba.

## 2. El concepto: la pulsera del hotel

**Analogía: la pulsera de un hotel todo incluido.** La pulsera te deja pasar al restaurante y a la piscina, y los guardias solo miran la pulsera: no llaman a recepción. Por eso dura poco. Para seguir adentro, vas a recepción con el **comprobante de tu estadía**, te cambian la pulsera y el comprobante por uno nuevo. Recepción sí anota todo, y puede cancelar una estadía.

| Hotel | Delivery |
| :--- | :--- |
| La pulsera | El `access_token` (JWT, 15 minutos). El gateway lo verifica sin consultar a nadie. |
| El comprobante | El `refresh_token` (opaco, 30 días). Solo `usuarios` lo conoce. |
| Cambiar la pulsera | `POST /auth/refresh`: pulsera **y** comprobante nuevos. El viejo queda gastado. |
| Alguien muestra un comprobante ya canjeado | Hay una copia: recepción cancela la estadía entera. |
| Hacer el check-out | `POST /auth/logout` (este dispositivo) o `DELETE /usuarios/me/sesiones` (todos). |

## 3. Decisión

### Tokens

- **Access token:** JWT RS256 de **15 minutos** (antes 1 hora). Los servicios y el gateway lo siguen verificando igual, sin estado.
- **Refresh token:** 32 bytes aleatorios en base64url (43 caracteres). No lleva datos adentro. Dura 30 días, y cada renovación entrega uno nuevo que vuelve a durar 30 días: una sesión que se usa no vence.
- **Lo que se guarda:** el servicio guarda solo el **hash SHA-256** de cada refresh token. Quien lea la base no puede usarlos. Alcanza con SHA-256 porque el token tiene 256 bits al azar: no hay diccionario con el que probar. Las contraseñas, que las elige una persona, sí necesitan Argon2id.

### Modelo (`usuarios`)

- **`sesiones`:** una por login, es decir, un dispositivo. Guarda `revocada_en` y `motivo_revocacion` (`LOGOUT`, `CERRAR_TODAS`, `REUTILIZACION`).
- **`refresh_tokens`:** cada token emitido, con `hash` (único), `vence_en` y `usado_en`. Los tokens de una sesión forman una cadena: cada uno gastado tiene un sucesor.

### Rotación y reutilización

- **Gastar el token:** renovar hace un UPDATE condicional (`usado_en IS NULL`, vigente, sesión abierta) dentro de una transacción. Si llegan dos renovaciones a la vez con el mismo token, Postgres hace esperar a la segunda, y cuando le toca el token ya está gastado.
- **Token gastado de una sesión abierta:** es **reutilización**. Puede ser el dueño con una copia vieja, o un ladrón que lo renovó primero; el servidor no puede saber cuál es el legítimo. Así que **revoca la sesión entera** y responde 401 a los dos. Las otras sesiones del usuario, en otros dispositivos, siguen.
- **Para no autocerrarse:** cada interfaz hace **una sola renovación a la vez**. Si fallan cinco llamadas juntas, las cinco esperan la misma renovación.

### Cierre de sesión

- **`POST /auth/logout`:** recibe el refresh token y cierra su sesión. Es idempotente: un token desconocido también responde 204, para no revelar nada.
- **`DELETE /usuarios/me/sesiones`:** cierra todas las sesiones del usuario. Las ya cerradas conservan su motivo original.

### Gateway

- `/api/auth/refresh` y `/api/auth/logout` son públicas: la credencial es el refresh token.
- **No cuentan para el límite de intentos del login.** Adivinar un token de 256 bits no es posible, y un panel con varias pestañas no debe bloquearse.

### Interfaces

- **Manejador de sesión:** el panel y las dos apps tienen uno (`crearManejoDeSesion`). Renueva **antes** de que venza el access token (30 s de margen), y también al recibir un 401: renueva y repite la llamada una vez. Si renovar responde 401, vuelve al login con "Tu sesión venció".
- **"Salir":** avisa al servidor y nunca bloquea. Sin red, la sesión igual se olvida en el dispositivo.
- **"Cerrar sesión en todos los dispositivos":** está en el menú de la cuenta del panel y al final de la pantalla principal de cada app.
- **WebSocket de seguimiento:** el de la app del cliente pide un token vigente en cada conexión, así que una reconexión a los 20 minutos usa un token renovado.
- **Dónde vive la sesión:** en el panel, en `sessionStorage` (una por pestaña, así dos pestañas no compiten por el mismo refresh token). En las apps vive en memoria.

## 4. Alternativas descartadas

| Alternativa | Por qué no |
| :--- | :--- |
| Un solo JWT largo (lo que había) | No se puede anular; robarlo sirve por horas. |
| JWT corto sin refresh token | Seguro, pero el comercio vuelve a escribir la contraseña cada 15 minutos. |
| Refresh token como JWT firmado | No se puede revocar sin guardarlo igual en la base, y lleva datos que no hacen falta. Un token opaco más su hash es más simple. |
| Refresh token sin rotación | Un token robado serviría 30 días sin que nadie lo note. Con rotación, el robo se descubre en la siguiente renovación del dueño (o del ladrón). |
| Período de gracia para reutilizar el token anterior unos segundos | Tapa los problemas de concurrencia del cliente, pero abre una ventana para el ladrón. Se resolvió en el cliente (una renovación a la vez). |
| Lista de tokens revocados en el gateway (Redis), para cortar también el access token al instante | Haría que el gateway consulte un estado en cada solicitud, y `usuarios` tendría que avisarle. Con 15 minutos de vida, la ventana es acotada. Se puede agregar más adelante si hace falta. |
| Cookie `httpOnly` para el refresh token del panel | Un script inyectado no podría leerla, pero obliga a CORS con credenciales y protección CSRF. El panel ya evita HTML de terceros; queda como mejora posible. |

## 5. Consecuencias

- **A favor:**
  - Un token robado sirve como máximo 15 minutos, o hasta la siguiente renovación si era el refresh token.
  - "Salir" y "cerrar todas" funcionan de verdad en el servidor.
  - El comercio no pierde la sesión a mitad del turno.
- **En contra:**
  - Después de "cerrar todas", un access token ya emitido sigue funcionando hasta 15 minutos (ver alternativas).
  - Dos pestañas del panel que compartan la misma sesión no es posible: cada pestaña inicia la suya.
  - Las tablas de tokens crecen con cada renovación (unas 4 por hora por dispositivo activo). Habrá que limpiar los tokens vencidos de sesiones cerradas; no es urgente con el volumen actual.
