# Plan de implementación — App de Delivery Escalable (Tipo PedidosYa)

> **Nota para el equipo:** Este proyecto se desarrolla con un enfoque pedagógico de excelencia para un **Ingeniero en Computación Jr.** en conjunto con **Agentes de IA**. El objetivo es aprender y dominar la arquitectura de software real de sistemas distribuidos, construyendo un producto de calidad de producción paso a paso, sin sobrecarga ni complejidades innecesarias.

---

## 1. El Equipo de Trabajo y Reglas de Convivencia

### 1.1 Miembros del Equipo
1. **🧑‍💻 Humano (Tech Lead & Product Owner):** Define requerimientos, aprueba contratos, aprende los conceptos clave y valida los checkpoints.
2. **📐 Agente 1 (Arquitecto y QA en Antigravity):** Diseña contratos (OpenAPI/AsyncAPI), redacta pruebas y explica los conceptos de forma sencilla antes de programar.
3. **💻 Agente 2 (Core Developer en OpenCode / Subagente):** Programa la lógica de negocio en NestJS y React Native/React para hacer pasar los tests.

### 1.2 Reglas para no perderse en el camino
- **Regla del Bocado Único:** Solo se trabaja y se discute la fase activa. No nos preocupamos por fases futuras hasta haber completado y entendido la actual.
- **Explicaciones con Analogías:** Antes de implementar un patrón técnico (ej. Outbox, Idempotencia, Sagas), el agente debe explicarlo en lenguaje cotidiano con una analogía simple.
- **Contract-First:** Toda funcionalidad se define primero en un archivo de contrato YAML legible y breve que el humano aprueba con un vistazo.
- **Brújula Visual (Dashboard Pixel Art):** Una app web local estilo retro 16-bits muestra el estado de las tareas y qué está haciendo cada miembro del equipo en tiempo real.

---

## 2. Stack Tecnológico Oficial

### 2.1 Backend (Microservicios)
- **Framework:** **NestJS** con TypeScript (aprovecha su estructura modular ordenada y soporte nativo de `@nestjs/microservices`).
- **Persistencia:** **PostgreSQL 16** con **Prisma ORM** (fácil de leer, seguro y con autocompletado total).
- **Mensajería Asíncrona:** **RabbitMQ 3.13** (Exchange tipo topic y colas durables con DLQ).
- **Caché y Coordenadas GPS:** **Redis 7** (para caché de catálogo y comandos geoespaciales `GEOADD`/`GEOSEARCH` para repartidores).
- **Comunicación en Tiempo Real:** **WebSockets (Socket.IO / ws)** integrado en NestJS para tracking de pedidos.

### 2.2 Frontend y Aplicaciones Clientes (Enfoque B)
- **App Móvil del Cliente (Comensal):** **React Native con Expo** (exploración de menús, carrito, pago y seguimiento en mapa en vivo).
- **App Móvil del Repartidor (Rider):** **React Native con Expo** (recepción de pedidos, mapa de ruta y emisión de coordenadas GPS).
- **Panel del Comercio (Restaurante):** **React + Vite / Tailwind** (pantalla de pedidos de cocina con alertas sonoras en vivo).
- **Panel de Administración (Backoffice):** **React + Vite / Tailwind** (métricas y gestión de comercios).
- **Dashboard Pixel Art del Equipo:** **HTML5 Canvas / Vite** (oficina virtual retro que muestra el estado de las tareas de los agentes).

### 2.3 Rendimiento y Entorno Local (MacBook Air M1 / Apple Silicon)
- **Gestor de Paquetes:** **pnpm** con Workspaces (`pnpm-workspace.yaml`) para evitar duplicación de `node_modules`, ahorrando hasta un 70% de espacio en disco y cuidando la vida útil del SSD.
- **Motor de Contenedores:** **OrbStack** (recomendado sobre Docker Desktop) para arrancar en 2 segundos con menos de 100 MB de RAM y consumo mínimo de batería.
- **Compilación Ultrarrápida:** **SWC** en NestJS (`nest start -b swc`) para compilar a velocidades nativas sin calentar el procesador M1 (refrigeración pasiva).
- **Límites de Recursos:** Topes de memoria en `docker-compose.yml` (máximo ~1.3 GB (512 + 512 + 256 MB) sumando Postgres, RabbitMQ y Redis) para garantizar fluidez en modelos de 8 GB o 16 GB de RAM unificada.
- **Testing Rápido:** **Vitest** en lugar de Jest tradicional para aprovechar el soporte nativo ESM y paralelismo de núcleos Apple Silicon.

### 2.4 Mapas, Geolocalización y Ruteo (Estrategia Open Source y Self-Hosted)
- **Visualización Cartográfica:** **MapLibre GL** (librería open-source para React Native y React, libre de ataduras de Google Maps / Apple Maps).
- **Búsqueda de Direcciones (Geocoding):** Integración con **Nominatim / LocationIQ** (Free tiers generosos de miles de consultas diarias).
- **Indexación y Búsqueda de Repartidores:** **Redis 7 Geo** (`GEOADD`, `GEOSEARCH`) para filtrar motos cercanas en radio de kilómetros en menos de 2 milisegundos sin consultar disco.
- **Motor de Ruteo y Distancias (Self-Hosted):** Contenedor Docker con **OSRM (Open Source Routing Machine)** alimentado con datos libres de **OpenStreetMap (.osm.pbf)**. Permite calcular rutas, tiempos de entrega (ETA) y matrices de distancia a **$0 USD en llamadas de API**. *(Ver ADR-001 en `/docs/adr/`)*.

---

## 3. Estructura del Monorepo

```text
/nombre-app
├── /apps                          # Aplicaciones de usuario
│   ├── /cliente-mobile            # React Native (Expo) - App comensal
│   ├── /repartidor-mobile         # React Native (Expo) - App repartidor
│   ├── /comercio-web              # React (Vite) - Pantalla de pedidos del local
│   ├── /admin-web                 # React (Vite) - Panel administrativo
│   └── /pixel-dashboard           # Tablero Pixel Art de monitoreo del equipo
│
├── /packages                      # Código compartido entre servicios
│   └── /shared                    # Validación contra /contracts + errores Problem Details
│
├── /services                      # Microservicios en NestJS
│   ├── /gateway                   # API Gateway (Auth, Proxy y WebSockets)
│   ├── /pedidos                   # Máquina de estados del pedido + Outbox
│   ├── /usuarios                  # Registro, login y roles (JWT)
│   ├── /pagos                     # Cobros seguros e idempotentes
│   ├── /catalogo                  # Menús, productos y stock con caché
│   ├── /despacho                  # Asignación de repartidores y GPS (Redis)
│   └── /notificaciones            # Consumidor de eventos para emails/push
│
├── /contracts                     # Contratos formales de comunicación
│   ├── /api                       # Especificaciones OpenAPI 3.1 (REST)
│   └── /events                    # Especificaciones AsyncAPI (RabbitMQ)
│
├── /docs                          # Documentación y registros de decisiones
│   └── guia-m1-setup.md           # Guía paso a paso para MacBook Air M1
│
└── /infra                         # Infraestructura Docker local
    └── docker-compose.yml         # Postgres, RabbitMQ y Redis
```

---

## 4. Fases de Implementación Progresivas

---

### Fase 0 — Entorno Base y el Tablero Pixel Art

**Objetivo:** Levantar la infraestructura mínima necesaria y el visor visual de tu equipo de IA optimizado para tu MacBook Air M1.

- [x] Estructura base de carpetas del proyecto y configuración de monorepo con `pnpm`.
- [x] `docker-compose.yml` con límites de memoria M1 para **PostgreSQL**, **RabbitMQ** y **Redis**.
- [x] Guía paso a paso de instalación y configuración pedagógica en [`docs/guia-m1-setup.md`](docs/guia-m1-setup.md).
- [x] Módulo `/apps/pixel-dashboard`: interfaz web estilo oficina retro pixel art sincronizada con `team-status.json` (servida con `pnpm dashboard`, se actualiza sola cada 3 s).
- [x] Ejecutar `pnpm infra:up` (Mac con OrbStack o Windows con Docker Desktop) y validar salud de los 3 contenedores.

> **¿Qué aprenderás en esta fase?**
> Cómo Docker/OrbStack y un gestor eficiente como `pnpm` permiten levantar un ecosistema distribuido completo (Postgres, RabbitMQ, Redis) con un solo comando, de forma silenciosa y sin saturar la memoria de tu Mac.

---

### Fase 1 — Servicio de Pedidos (Tu primer microservicio NestJS + Outbox)

**Objetivo:** Crear el servicio que gestiona la vida de un pedido y aprender a no perder eventos.

- [x] Concepto explicado: *¿Por qué no podemos guardar en la base de datos y enviar a RabbitMQ en dos pasos separados si se corta la luz? (Problema de la doble escritura).*
- [x] Contrato de endpoints y eventos (`crear_pedido`, `pedido_creado`): [`contracts/api/pedidos.openapi.yaml`](contracts/api/pedidos.openapi.yaml) y [`contracts/events/pedidos.asyncapi.yaml`](contracts/events/pedidos.asyncapi.yaml).
- [x] Proyecto NestJS para `pedidos` conectado a Postgres con Prisma.
- [x] Implementación de la tabla `pedidos` y la tabla `outbox_events`.
- [x] Worker que lee de la tabla outbox y envía el mensaje a RabbitMQ (17 tests de integración en verde con Vitest + Testcontainers).

> **¿Qué aprenderás en esta fase?**
> Cómo funciona una máquina de estados de un pedido y cómo el patrón Outbox garantiza que ningún pedido se quede sin avisar al resto del sistema.

---

### Fase 2 — Servicio de Usuarios y Autenticación (JWT y Roles)

**Objetivo:** Saber quién es quién en el marketplace (Cliente, Dueño de Restaurante o Repartidor).

- [x] Concepto explicado: *¿Cómo viaja tu identidad en un token JWT sin tener que consultar la base de datos en cada clic?*
- [x] Servicio NestJS de `usuarios` con registro y login (contrato: [`contracts/api/usuarios.openapi.yaml`](contracts/api/usuarios.openapi.yaml)).
- [x] Contraseñas protegidas con un hash seguro (Argon2id con parámetros OWASP).
- [x] Emisión de JWT (RS256) con el rol correspondiente del usuario y ruta protegida `/usuarios/me` (24 tests de integración en verde).

> **¿Qué aprenderás en esta fase?**
> Autenticación moderna con tokens y cómo proteger rutas según el tipo de usuario.

---

### Fase 3 — API Gateway (El recepcionista del sistema)

**Objetivo:** Crear la puerta de entrada única para no exponer todos los microservicios directamente a internet.

- [x] Concepto explicado: *¿Por qué una app móvil debe hablar con un solo punto central en vez de con 6 servidores distintos?*
- [x] Servicio NestJS `gateway` que redirige el tráfico a `pedidos` y `usuarios` (contrato: [`contracts/api/gateway.openapi.yaml`](contracts/api/gateway.openapi.yaml)).
- [x] Validación de tokens JWT y roles en la puerta de entrada: si el token no es válido, no pasa (18 tests de integración en verde).

> **¿Qué aprenderás en esta fase?**
> El rol fundamental de un API Gateway y el filtrado de seguridad centralizado.

---

### Fase 4 — Bus de Eventos y Notificaciones (Comunicación Asíncrona)

**Objetivo:** Aprender a desacoplar servicios para que funcionen como piezas de dominó que no se bloquean entre sí.

- [x] Concepto explicado: *¿Cómo funciona un cartero digital (RabbitMQ) y qué pasa si el destinatario está apagado?*
- [x] Servicio NestJS `notificaciones` que escucha el evento `pedido.creado.v1` (contrato: [`contracts/events/notificaciones.asyncapi.yaml`](contracts/events/notificaciones.asyncapi.yaml)).
- [x] Configuración de colas durables, reintentos con espera y Dead Letter Queue (DLQ) para mensajes con error (12 tests de integración en verde).

> **¿Qué aprenderás en esta fase?**
> El patrón Publicador/Suscriptor (Pub/Sub) y por qué hace que el sistema sea inmune a caídas temporales de servicios secundarios.

---

### Fase 5 — Catálogo (Caché con Redis) y Panel del Comercio

**Objetivo:** Publicar menús y recibir pedidos en la cocina del restaurante.

- [x] Concepto explicado: *¿Por qué guardar en memoria RAM (Redis) las pizzas de la pizzería en lugar de preguntarle a la base de datos 10,000 veces por minuto?*
- [x] Servicio `catalogo` con CRUD de productos y stock (contrato: [`contracts/api/catalogo.openapi.yaml`](contracts/api/catalogo.openapi.yaml)), expuesto por el gateway.
- [x] Implementación de caché rápida con Redis (Cache-Aside): HIT/MISS/BYPASS, invalidación al escribir y menú servido aunque Redis esté caído (35 tests en verde).
- [x] `/apps/comercio-web`: Panel web simple en React para que el restaurante vea sus productos y reciba alertas de pedidos (polling cada 5 s a la API de lectura de `notificaciones`, contrato [`contracts/api/notificaciones.openapi.yaml`](contracts/api/notificaciones.openapi.yaml); 20 tests de componentes en verde).

> **¿Qué aprenderás en esta fase?**
> Estrategias de caché y cómo conectar una app web con NestJS.

---

### Fase 6 — Despacho y Tracking en Tiempo Real (GPS + WebSockets + OpenStreetMap)

**Objetivo:** Localizar a los repartidores en tiempo real, calcular rutas precisas y asignar el pedido a la moto más cercana sin incurrir en costos de Google Maps.

- [x] Concepto explicado: *¿Por qué Redis Geo para proximidad inmediata y OpenStreetMap/OSRM para ruteo en lugar de pagar miles de dólares a Google Maps?*
- [x] Servicio `despacho` con almacenamiento y filtrado de coordenadas GPS en **Redis 7 Geo** (`GEOADD`, `GEOSEARCH`).
- [x] Motor de Ruteo **OSRM (Open Source Routing Machine)** en Docker con datos de **OpenStreetMap (.osm.pbf)** para calcular distancias, rutas y ETA a $0 USD.
- [x] Canal WebSocket en el Gateway para streaming de coordenadas en vivo hacia los clientes.
- [x] `/apps/repartidor-mobile`: App Expo simple con emisión periódica de GPS.
- [x] Visualización en mapa en `/apps/cliente-mobile` usando **MapLibre GL** (open source).

> **¿Qué aprenderás en esta fase?**
> Cómo combinar memoria RAM (Redis Geo) para búsquedas de proximidad en milisegundos con motores de ruteo abiertos (OSRM + OpenStreetMap) para crear un sistema de logística profesional sin dependencia de APIs comerciales caras.

---

### Fase 7 — Pagos Seguros e Idempotencia

**Objetivo:** Cobrar de forma segura sin peligro de cobrar dos veces si el usuario aprieta el botón repetidamente con mala señal.

- [x] Concepto explicado: *¿Qué es una Idempotency Key y por qué evita cobros dobles?*
- [x] Servicio `pagos` con integración simulada de tarjeta / tokens.
- [x] Registro de claves de idempotencia para transacciones únicas.

> **¿Qué aprenderás en esta fase?**
> Seguridad en transacciones financieras y cumplimiento básico de estándares de pago.

---

### Fase 8 — La App del Cliente y la Saga Completa

**Objetivo:** Juntar todas las piezas en la app del comensal.

- [x] Concepto explicado: *¿Qué es el patrón Saga? (Si no hay saldo en la tarjeta, avisarle a la cocina que no prepare la pizza y reponer el stock).*
- [x] `/apps/cliente-mobile`: App en React Native (Expo) donde el usuario elige productos, paga y ve en un mapa el tracking en vivo.
- [x] Flujo completo de la orden coordinado de punta a punta (`docs/adr/004-saga-del-pedido.md`).

> **¿Qué aprenderás en esta fase?**
> Cómo orquestar un flujo completo de negocio entre múltiples servicios móviles y backend.

---

### Fase 9 — Observabilidad (Rastrear un pedido con lupa)

**Objetivo:** Poder ver exactamente qué camino siguió un pedido a través de todos los servicios cuando algo falla.

- [x] Concepto explicado: *¿Qué es un Trace ID y por qué es como el número de guía de seguimiento de un paquete?*
- [x] Integración de OpenTelemetry y logs con formato estructurado.

> **¿Qué aprenderás en esta fase?**
> Monitoreo y depuración profesional de sistemas distribuidos en producción.

---

### Fase 10 — Diseño profesional de las interfaces

**Objetivo:** Que el panel del comercio, la app del cliente y la del repartidor se vean y se usen como un producto real, con una identidad visual común.

- [x] Concepto explicado: *¿Qué es un sistema de diseño (design tokens) y por qué es como el uniforme de una franquicia?*
- [x] Sistema de diseño compartido: colores, tipografía, espacios, radios y sombras.
- [x] Rediseño del panel del comercio: navegación lateral, indicadores, tabla del menú con búsqueda y filtros.
- [x] Rediseño de la app del cliente: portada de comercios, menú con carrito, pago por pasos y seguimiento en el mapa.
- [x] Rediseño de la app del repartidor: estado de conexión y pedido asignado por etapas.

> **¿Qué aprenderás en esta fase?**
> Diseño de interfaces consistente entre web y móvil, y cómo separar la identidad visual del código de cada pantalla.

---

### Fase 11 — Ciclo de vida completo del pedido (Máquina de estados)

**Objetivo:** Que cada pedido recorra todos sus estados de verdad, desde que se paga hasta que llega a la puerta, y que cada servicio sepa en qué etapa está.

- [x] Concepto explicado: *¿Qué es una máquina de estados y por qué es como un semáforo que nunca puede saltarse un color?* (ver `docs/adr/006-ciclo-de-vida-del-pedido.md`)
- [x] Tabla de transiciones permitidas en `pedidos` (`CONFIRMADO → EN_PREPARACION → LISTO_PARA_RETIRO → EN_CAMINO → ENTREGADO`) con rechazo de cualquier salto inválido.
- [x] El comercio acepta o rechaza el pedido, lo marca "en preparación" y "listo para retirar" desde su panel (contratos OpenAPI primero), en el tablero "Pedidos en curso" (`GET /pedidos/activos`).
- [x] El rechazo del comercio dispara la compensación de la saga: reembolso en `pagos` y devolución del stock en `catalogo`.
- [x] `despacho` publica `pedido.retirado.v1` y `pedido.entregado.v1` con Outbox (en Redis, con un script Lua atómico); `pedidos` los consume y actualiza el estado.
- [x] Las apps del cliente y del repartidor muestran el estado real del pedido en lugar de deducirlo.

> **¿Qué aprenderás en esta fase?**
> Modelar reglas de negocio como estados y transiciones explícitas, y mantener varios servicios de acuerdo sobre la misma entidad.

---

### Fase 12 — Integración Continua (CI con GitHub Actions)

**Objetivo:** Que ningún cambio llegue a `main` sin que las pruebas, el typecheck y el build pasen automáticamente.

- [x] Concepto explicado: *¿Qué es la integración continua y por qué es como el control de calidad al final de una línea de ensamblaje?* (ver `docs/adr/007-integracion-continua.md`)
- [x] Workflow de GitHub Actions (`.github/workflows/ci.yml`): instalación con caché de `pnpm`, typecheck, tests de las apps y build del panel.
- [x] Tests de integración de los servicios con Testcontainers dentro de CI (Docker disponible en el runner), en una matriz de 7 servicios.
- [x] Validación automática de los contratos OpenAPI y AsyncAPI (`pnpm contratos:revisar`), y test que compara las rutas del gateway con su contrato.
- [ ] Protección de la rama `main`: solo se une con pull request y CI en verde. *(Se configura en GitHub, no en el código: pasos en el ADR-007. Pendiente del humano.)*

> **¿Qué aprenderás en esta fase?**
> Automatizar la verificación del código para trabajar en equipo sin romper lo que ya funciona.

---

### Fase 13 — Historial y listas de pedidos (Paginación por cursor)

**Objetivo:** Que el cliente vea "Mis pedidos" y que el comercio tenga su lista de pedidos activos y del día, no solo avisos.

- [x] Concepto explicado: *¿Qué es la paginación por cursor y por qué es como un marcapáginas en lugar de contar páginas desde el inicio?*
- [x] Endpoints de lista en `pedidos` filtrados por rol (cliente: los suyos; comercio: los de su negocio), con filtros por estado y fecha.
- [x] Pantalla "Mis pedidos" en la app del cliente, con el detalle y la opción de volver a pedir.
- [x] Panel del comercio: historial de pedidos (entregados y cancelados) y resumen del día (cantidad y total vendido). Los activos por etapa ya están desde la Fase 11.

> **¿Qué aprenderás en esta fase?**
> Consultar grandes volúmenes de datos de forma eficiente y estable, con índices pensados para cada consulta.

---

### Fase 14 — Costo de envío y horarios de los comercios

**Objetivo:** Que el total del pedido incluya el envío calculado por distancia real y que solo se pueda pedir a comercios abiertos.

- [x] Concepto explicado: *¿Qué es una cotización con vencimiento y por qué es como el precio de un pasaje que se respeta solo por unos minutos?*
- [x] Tarifa de envío en córdobas según la distancia de ruta de OSRM entre el comercio y la dirección del cliente.
- [x] Cotización firmada y con vencimiento: el pedido guarda el costo de envío cotizado y no se recalcula después.
- [x] Horario semanal de cada comercio (zona horaria `America/Managua`), editable en el panel; los cerrados no reciben pedidos.
- [x] La app del cliente muestra el envío en el carrito y la insignia "Abierto" / "Cerrado" con datos reales.

> **¿Qué aprenderás en esta fase?**
> Calcular precios de forma confiable entre servicios y manejar fechas y zonas horarias sin errores.

---

### Fase 15 — Sesiones seguras (Refresh tokens y cierre de sesión)

**Objetivo:** Que las sesiones duren lo necesario sin exponer un token largo, y que se puedan cerrar desde el servidor.

- [x] Concepto explicado: *¿Por qué un token de acceso corto más uno de renovación es como la pulsera de un hotel que se cambia cada día?*
- [x] Token de acceso de vida corta y refresh token guardado con hash en `usuarios`, con rotación en cada uso.
- [x] Detección de reutilización: si un refresh token viejo vuelve a usarse, se revoca toda la familia de sesiones.
- [x] Cierre de sesión real (y "cerrar todas las sesiones") desde las tres interfaces.

> **¿Qué aprenderás en esta fase?**
> Diseñar autenticación robusta frente al robo de tokens y entender los compromisos entre seguridad y comodidad.

---

### Fase 16 — Panel de administración (La torre de control)

**Objetivo:** Que el equipo de operación vea y gestione toda la plataforma desde un solo lugar.

- [x] Concepto explicado: *¿Qué es el control de acceso por roles (RBAC) y por qué es como las llaves distintas de un edificio?* (`docs/adr/012-torre-de-control.md`)
- [x] Creación del primer administrador con un comando local (nunca desde el registro público): `pnpm --filter @delivery/usuarios admin:crear`.
- [x] `/apps/admin-web`: pedidos en curso, comercios, repartidores conectados en el mapa y métricas del día.
- [x] Gestión de mensajes en las Dead Letter Queues: ver por qué fallaron y reprocesarlos (servicio nuevo `operaciones`).
- [x] Registro de auditoría de cada acción del administrador (de solo agregar: la base rechaza modificarlo).

> **¿Qué aprenderás en esta fase?**
> Construir herramientas internas de operación y proteger las acciones de mayor privilegio.

---

### Fase 17 — Búsqueda de productos en toda la plataforma

**Objetivo:** Que el cliente encuentre "nacatamal" o "vigorón" en todos los comercios a la vez, aunque escriba sin tildes o con errores.

- [x] Concepto explicado: *¿Qué es un índice de búsqueda de texto y por qué es como el índice alfabético al final de un libro?*
- [x] Búsqueda en `catalogo` con PostgreSQL (`unaccent` y similitud con `pg_trgm`), ordenada por relevancia.
- [x] Resultados agrupados por comercio en la app del cliente, con acceso directo al producto.

> **¿Qué aprenderás en esta fase?**
> Búsqueda tolerante a errores sin sumar un motor externo, y cuándo sí valdría la pena uno.

---

### Fase 18 — Fotos de productos y comercios (Almacenamiento de objetos)

**Objetivo:** Reemplazar los emojis por fotos reales que sube cada comercio.

- [x] Concepto explicado: *¿Qué es una URL prefirmada y por qué es como un pase temporal para dejar un paquete en una bodega sin pasar por recepción?*
- [x] MinIO (compatible con S3) en Docker para guardar las imágenes.
- [x] Subida directa desde el panel con URL prefirmada, validación de tipo y tamaño, y miniaturas optimizadas.
- [x] Las apps muestran la foto y conservan el emoji como respaldo cuando no hay imagen.

> **¿Qué aprenderás en esta fase?**
> Manejar archivos grandes sin cargar a los servicios y servir imágenes de forma eficiente.

---

### Fase 19 — Notificaciones push al celular

**Objetivo:** Que el cliente y el repartidor se enteren de los cambios del pedido aunque la app esté cerrada.

- [x] Concepto explicado: *¿Qué es el fan-out de notificaciones y por qué es como un altavoz que avisa a todos los que deben escuchar?*
- [x] Registro de los tokens de push de cada dispositivo en `notificaciones`.
- [x] Envío con Expo Push al cambiar de estado el pedido, con reintentos y limpieza de tokens inválidos.
- [x] Preferencias del usuario para elegir qué avisos recibir.

> **¿Qué aprenderás en esta fase?**
> Comunicación con servicios externos poco confiables y entrega de mensajes a muchos dispositivos.

---

### Fase 20 — Calificaciones y propinas

**Objetivo:** Que el cliente califique al comercio y al repartidor y pueda dejar una propina después de la entrega.

- [x] Concepto explicado: *¿Qué es un dato precalculado (agregado) y por qué es como llevar la cuenta de los goles en el marcador en vez de volver a ver todo el partido?*
- [x] Calificación de 1 a 5 con comentario, una sola vez por pedido entregado.
- [x] Promedio por comercio y por repartidor actualizado por eventos y visible en la app del cliente.
- [x] Propina como cobro adicional idempotente en `pagos`, asignada al repartidor.

> **¿Qué aprenderás en esta fase?**
> Mantener datos derivados consistentes con eventos y extender un flujo de pagos sin romper la idempotencia.

---

### Fase 21 — Ganancias del repartidor (Libro contable)

**Objetivo:** Que cada repartidor vea cuánto ganó por entrega, por día y en total, con números que siempre cuadren.

- [x] Concepto explicado: *¿Qué es la contabilidad de doble entrada y por qué es como una balanza donde lo que sale de un lado entra al otro?*
- [x] Libro contable inmutable: cada entrega y cada propina generan movimientos que nunca se editan, solo se compensan.
- [x] Pantalla de ganancias en la app del repartidor y reporte en el panel de administración.

> **¿Qué aprenderás en esta fase?**
> Modelar dinero de forma auditable, como lo hacen los sistemas financieros reales.

---

### Fase 22 — Cupones y promociones

**Objetivo:** Que la plataforma y los comercios ofrezcan descuentos con límites de uso que no se puedan burlar.

- [x] Concepto explicado: *¿Qué es una condición de carrera y por qué dos personas no pueden usar a la vez el último cupón disponible?*
- [x] Cupones por porcentaje o monto fijo, con vencimiento, mínimo de compra y límite de usos total y por usuario.
- [x] Canje atómico dentro de la saga del pedido, con devolución del uso si el pedido se cancela.
- [x] Gestión de cupones en el panel del comercio y en el de administración.

> **¿Qué aprenderás en esta fase?**
> Controlar la concurrencia en recursos limitados y sumar reglas de negocio a una saga existente.

---

### Fase 23 — Despliegue a producción

**Objetivo:** Que la plataforma pueda correr fuera de la computadora de desarrollo, de forma repetible y segura.

- [x] Concepto explicado: *¿Qué es una imagen de contenedor y por qué es como una lonchera que lleva todo lo necesario para comer en cualquier lugar?*
- [x] Dockerfiles multi-etapa para cada servicio y para el panel web.
- [x] Composición de producción: migraciones al arrancar, chequeos de salud y límites de recursos.
- [x] Manejo de secretos fuera del repositorio y configuración por entorno.
- [x] Builds de las apps móviles con EAS (APK de prueba sin tienda) y guía de publicación ([docs/guia-despliegue.md](docs/guia-despliegue.md)).

> **¿Qué aprenderás en esta fase?**
> Empaquetar y desplegar un sistema distribuido completo con prácticas de producción.

---

### Fase 24 — Apps móviles: diseño pensado para el teléfono

**Objetivo:** Que las apps del cliente y del repartidor se sientan como apps, no como páginas web dentro del teléfono.

- [x] Concepto explicado: *¿Qué son los márgenes seguros y por qué son como el paspartú de un cuadro?*
- [x] Ninguna pantalla se dibuja debajo de la hora, la batería o los botones del sistema.
- [x] Pestañas abajo en las dos apps, con la cuenta separada de las acciones de compra y entrega.
- [x] Pedido en curso a la vista en el inicio del cliente; ganancias y "Cómo llegar" en la app del repartidor.
- [x] El botón "atrás" de Android vuelve a la pantalla anterior.

> **¿Qué aprenderás en esta fase?**
> Diseñar para el pulgar y para los bordes de la pantalla, con piezas compartidas en vez de arreglos sueltos.

---

### Fase 25 — Registro y direcciones del cliente

**Objetivo:** Que cualquier persona pueda crear su cuenta en la app y pedir a su propia puerta, no a un punto fijo.

- [x] Concepto explicado: *¿Por qué el pedido copia la dirección, como el sobre de una carta, en vez de apuntar a la libreta?*
- [x] Contrato de la libreta de direcciones (`/usuarios/me/direcciones`) y [ADR-020](docs/adr/020-direcciones-del-cliente.md).
- [x] Crear cuenta desde la app del cliente.
- [x] Elegir el punto exacto con el GPS o moviendo el mapa, con una referencia escrita.
- [x] Guardar varias direcciones y elegir a cuál va cada pedido.
- [x] La referencia le llega al repartidor.

> **¿Qué aprenderás en esta fase?**
> La diferencia entre guardar una copia y guardar una referencia, y cómo hacer que la base de datos garantice una regla ("una sola predeterminada").

---

## 5. Criterio de Avance

Avanzamos de fase cuando:
1. Las pruebas automatizadas preparadas por el Agente 1 pasan en verde.
2. Tú, como Tech Lead, comprendes la analogía y el propósito del patrón implementado.
3. El Dashboard Pixel Art marca la fase completada y pasa a la siguiente.
