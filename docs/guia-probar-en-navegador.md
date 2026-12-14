# Probar las interfaces en el navegador

Todo el sistema (infraestructura, 8 microservicios y 4 interfaces) se levanta con un solo comando.

## Requisitos

- Docker Desktop abierto.
- Dependencias instaladas (`pnpm install`).

## 1. Levantar todo

```powershell
pnpm dev
```

El script:

1. levanta Postgres, RabbitMQ, Redis y MinIO (las fotos) en Docker y espera a que estén sanos;
2. crea lo que falte: el `.env` de cada servicio (desde su `.env.example`), las claves JWT y las migraciones;
3. compila y arranca los 8 microservicios;
4. arranca las 4 interfaces.

La primera vez tarda unos minutos, porque compila todo y Expo prepara sus paquetes.

Cuando aparece **Todo listo**, abre:

| Interfaz | URL | Cuenta de prueba |
|---|---|---|
| Panel del comercio | http://localhost:5173 | `fritanga.demo@example.com` |
| App del repartidor | http://localhost:8081 | `mateo.demo@example.com` |
| App del cliente | http://localhost:8082 | `ana.demo@example.com` |
| Panel de administración | http://localhost:5174 | La que crees con `admin:crear` (sección 5) |

Opciones:

- `pnpm dev -- --sin-build`: no recompila los servicios. Es más rápido si no cambiaste código del backend.
- `pnpm dev -- --solo-servicios`: solo el backend, sin las interfaces.

Los registros de cada proceso quedan en `.logs/<nombre>.log`. **Ctrl+C** apaga todo (los contenedores de Docker siguen arriba; `pnpm infra:down` los baja).

> Si dice que un puerto ya está en uso, quedó abierto otro `pnpm dev` o un Vite/Expo suelto. Ciérralo y vuelve a correrlo.

## 2. Crear los datos de prueba (una sola vez)

En **otra** terminal, con `pnpm dev` corriendo:

```powershell
pnpm demo:preparar
```

Crea tres cuentas y le pone a la fritanga, en Metrocentro (Managua), un menú en córdobas: vigorón, nacatamal, gallo pinto, quesillo y tiste.

La contraseña de las tres cuentas se genera al azar y queda en `.demo/cuentas.json`. Ese archivo lo ignora git y es solo para tu máquina.

Se puede correr las veces que quieras: reutiliza lo que ya existe.

## 3. El recorrido completo

1. **Panel del comercio** (5173): entra con la cuenta de la fritanga y ve el menú con precios en C$.
2. **App del repartidor** (8081): entra con Mateo, activa **Ubicación simulada** en la pestaña **Cuenta** y luego toca **Conectarme** en **Entregas**. Queda esperando cerca de Metrocentro.
3. **App del cliente** (8082): entra con Ana y haz un pedido de punta a punta:
   1. Toca la fritanga, suma platos con **+** abre el carrito y toca **Agrega tu dirección**: mueve el mapa hasta el punto, confírmalo y guárdala.
   2. **Pedir**: verás "Reservando tus productos…" mientras el catálogo aparta el stock (es el primer paso de la saga).
   3. **Paga** con una tarjeta de prueba. Si eliges una sin fondos, el pedido **no** se cancela: los productos siguen reservados y puedes probar otra tarjeta o tocar **Cancelar pedido** (el stock vuelve al menú).
   4. Con el pago aprobado, el pedido pasa a **CONFIRMADO**: recién ahí suena el panel del comercio y despacho busca repartidor. La app pasa sola al mapa de Managua con la moto en vivo.
   5. **Ciclo de vida (Fase 11).** En el panel, el pedido aparece en la columna **Nuevos** de "Pedidos en curso":
      - **Aceptar** lo pasa a **En preparación** (el cliente ve "Preparando tu pedido").
      - **Listo para retirar** lo pasa a **Listos**. Recién ahí la app de Mateo habilita **Marcar retirado**; antes muestra "Esperando que el comercio lo termine".
      - Mateo toca **Marcar retirado** (el pedido pasa a **En camino** en el panel y en la app del cliente) y después **Marcar entregado**.
      - Si en vez de aceptar tocas **✕ Rechazar**, el panel pide confirmación: el pedido se cancela (`RECHAZADO_POR_COMERCIO`), al cliente se le devuelve el dinero, el stock vuelve al menú y Mateo queda libre.

   > Hay **15 minutos para pagar**. Si no, el pedido se cancela solo (`PAGO_VENCIDO`) y el stock vuelve al menú.

   > **Un repartidor lleva un pedido a la vez.** Si Mateo todavía lleva un pedido anterior, el nuevo espera en la fila y el cliente ve "Buscando repartidor". Cuando Mateo toca **Marcar entregado** en su app, o corres `pnpm demo:entregar` (que hace todos los pasos que falten: aceptar, listo, retirado y entregado), despacho le asigna el siguiente, del más viejo al más nuevo.

4. Lo mismo desde la terminal:

   ```powershell
   pnpm demo:pedido
   ```

   Ana pide dos platos al azar. El script muestra el **número de pedido** y espera a que el catálogo reserve el stock (`PENDIENTE_PAGO`). Después:

   ```powershell
   pnpm demo:pagar
   ```

   Paga con una tarjeta de prueba y **repite el mismo pago con la misma Idempotency-Key**, para mostrar que no cobra dos veces. Luego espera a que el pedido quede **CONFIRMADO** y te dice si despacho ya se lo asignó a Mateo. En la app del cliente aparece arriba del inicio, como pedido en curso.

   ```powershell
   pnpm demo:cancelar
   ```

   Cancela el último pedido sin pagar y muestra el stock que volvió al menú (la compensación de la saga).

Tarjetas de prueba (`pnpm demo:pagar <token>`):

| Token | Resultado |
|---|---|
| `tok_visa_aprobada` (por defecto) | Aprobado, VISA ****4242 |
| `tok_mastercard_aprobada` | Aprobado, MASTERCARD ****4444 |
| `tok_fondos_insuficientes` | Rechazado: fondos insuficientes |
| `tok_tarjeta_vencida` | Rechazado: tarjeta vencida |

En la app del cliente estas tarjetas aparecen para elegir al pagar.

**Historial (Fase 13).** Cuando ya hay pedidos entregados o rechazados:

- En el panel, la sección **Historial** muestra lo vendido, entregado y rechazado hoy (día de Managua) y la lista de pedidos terminados, con las pestañas Todos / Entregados / Rechazados y "Cargar más" cada 10 pedidos.
- En la app del cliente, la pestaña **Mis pedidos** lista todos los pedidos de la clienta. **Repetir** arma el carrito con el menú de hoy y avisa si algo se agotó o cambió de precio.

**Envío y horarios (Fase 14).**

- En el panel, la sección **Horario** define a qué hora abre el comercio cada día (hora de Managua). Un comercio sin horario cargado aparece **cerrado** y no recibe pedidos. "Copiar el lunes a todos los días" ahorra trabajo. Para abrir hasta la medianoche, pon 00:00 como hora de cierre.
- En la app del cliente, cada comercio muestra "Abierto · cierra a las …" o "Cerrado · abre …". El carrito muestra la línea **Envío** con los km de ruta, y el total ya la incluye. La tarifa es C$30 hasta 2 km y C$10 por km adicional; más de 15 km queda fuera de cobertura.
- El precio del envío vale 10 minutos. Si tardas más en pedir, la app pide otro precio sola.
- En el panel, los pedidos muestran el **subtotal** (lo que cobra el comercio), sin el envío.

**Sesiones (Fase 15).**

- La sesión ya no vence a la hora: el token de acceso dura 15 minutos y la interfaz lo renueva sola, sin que lo notes. Si dejas el panel abierto más de 15 minutos y vuelves, sigue funcionando.
- **Salir** cierra la sesión también en el servidor: ese dispositivo ya no la puede renovar.
- **Cerrar sesión en todos los dispositivos** está en el menú de tu nombre (panel) y en la pestaña **Cuenta** (apps). Para probarlo, entra con la misma cuenta en dos pestañas, ciérralas todas desde una y espera hasta 15 minutos en la otra: al vencer su token, vuelve al login.
- El panel guarda la sesión en sessionStorage: cada pestaña tiene la suya. En las apps vive en memoria: al recargar hay que entrar de nuevo.

## 4. Seguir un pedido por todos los servicios

Cada solicitud recibe un **número de guía** (trace id), igual que un paquete. Todos los servicios lo escriben en sus logs, y los logs están en `.logs/`. Para ver el viaje completo de un pedido en orden:

```powershell
pnpm traza 1c9316c8-51c6-4e1d-8c6d-3ac17da01912
```

Con el número de pedido se ven los recorridos que lo cambiaron: crear, reservar el stock, pagar, avisar al comercio. Las consultas de la app que solo leen el pedido se cuentan en una línea al final. También se puede buscar por el número de guía, que el gateway devuelve en el header `X-Trace-Id` de cada respuesta (pestaña Network del navegador):

```powershell
pnpm traza 284ec5aa03364c24ba18d4768886dbb4
```

Sin argumentos, `pnpm traza` lista los últimos 10 recorridos.

**Con Jaeger (opcional, una pantalla con el árbol de spans):** necesita la imagen `jaegertracing/jaeger:2.23.0`.

```powershell
docker compose -f infra/docker-compose.yml --profile observabilidad up -d jaeger
```

```powershell
$env:OTEL_EXPORTER_OTLP_ENDPOINT = "http://localhost:4318"; pnpm dev
```

Después abre http://localhost:16686. Sin esa variable, no se exporta nada.

## 5. La torre de control (panel de administración)

Las cuentas de administrador **no** se crean desde el registro público ni con `demo:preparar`. Se crean en la terminal, a propósito:

```powershell
pnpm --filter @delivery/usuarios build
```

```powershell
pnpm --filter @delivery/usuarios admin:crear
```

Pide email, nombre y contraseña (no se ve mientras la escribes; mínimo 12 caracteres). Si el email ya tiene una cuenta, no la convierte en administrador: usa otro.

Después entra a http://localhost:5174:

- **Métricas del día:** pedidos creados hoy en Managua, facturado, ticket promedio y cancelados por motivo.
- **Pedidos en curso** de todos los comercios, y **repartidores conectados** en el mapa (verde libre, naranja con pedido).
- **Comercios:** abiertos, cerrados o sin horario cargado.
- **Mensajes fallidos:** lo que ningún servicio pudo procesar, con el motivo. Para ver uno, publica un mensaje roto desde el panel de RabbitMQ (http://localhost:15672, usuario `guest`): *Queues* → `despacho.pedidos` → *Publish message* con un payload que no sea JSON. Aparece en el panel con el motivo **JSON inválido**. Descártalo con una nota.
- **Auditoría:** cada reprocesar o descartar queda anotado con quién, cuándo y por qué. Ni siquiera la base deja borrarlo.

## 6. Buscar un plato en todos los comercios

En la app del cliente (http://localhost:8082), escribe en "Buscar comercio o comida":

- `vigoron` (sin tilde) → encuentra "Vigorón".
- `NACATMAL` (en mayúsculas y mal escrito) → encuentra "Nacatamal".
- `gayo pinto` → encuentra "Gallo pinto con carne asada".

Los resultados aparecen agrupados por comercio, con su estado abierto o cerrado. Toca un producto: se abre el menú de ese comercio con el producto arriba, en "Lo que buscaste", listo para sumarlo al carrito.

También se puede probar directo contra el gateway: http://localhost:3000/api/productos/buscar?q=vigoron

## 7. Fotos de los productos y del local

En el panel del comercio (http://localhost:5173):

1. En **Mis productos**, toca el ícono de un producto y elige una foto (JPG, PNG o WebP, hasta 10 MB). La miniatura aparece en un par de segundos. La × de la esquina la quita.
2. Más abajo, en **Foto del local**, elige la portada del comercio.
3. Abre la app del cliente (http://localhost:8082): la portada aparece en la lista de comercios y en la cabecera del menú, y la foto del producto en el menú y en el carrito.

Para ver qué viajó: en las herramientas del navegador (F12 → Red), los dos `PUT` van a `localhost:9000` (la bodega) y no al gateway. Los archivos se ven en la consola de MinIO: http://localhost:9001 (usuario y clave en `infra/docker-compose.yml`), bucket `delivery-fotos`.

Para probar el respaldo, apaga la bodega (`docker stop delivery_minio`) y recarga la app del cliente: vuelven los emojis y se puede seguir pidiendo. `docker start delivery_minio` la devuelve.

## 8. Avisos al celular

En el navegador no hay notificaciones push (el ADR-015 explica por qué). Igual se puede ver todo lo que pasa por dentro:

1. **Las preferencias.** En la app del cliente (http://localhost:8082), abre **Cuenta → Avisos**: un interruptor por cada aviso. La app del repartidor (http://localhost:8081) los tiene en la pestaña **Cuenta**. Un aviso apagado se sigue guardando en la bandeja; solo deja de sonar en el celular.
2. **El fan-out en el log.** Haz un pedido y llévalo hasta el final (`pnpm demo:pedido`, `pnpm demo:pagar` y `pnpm demo:entregar`). En `.logs/notificaciones.log` aparece una línea `📨` por cada aviso: a quién va y a cuántos celulares sale. Desde el navegador son `0 celulares`, porque solo se registra un celular de verdad.
3. **Los envíos**, si hay celulares registrados:

   ```
   docker exec delivery_postgres psql -U delivery_admin -d delivery_db -c "select estado, intentos, error from notificaciones.envios order by creado_en desc limit 10"
   ```

Para que suene un celular de verdad hace falta una *development build* de la app con el `projectId` de EAS (ver el README de `apps/cliente-mobile`).

## 9. Calificar y dejar propina

1. Lleva un pedido hasta el final: `pnpm demo:pedido`, `pnpm demo:pagar` y `pnpm demo:entregar`.
2. En la app del cliente (http://localhost:8082) abre **Mis pedidos**: el pedido entregado tiene el botón **Calificar**. Te lleva al seguimiento, donde aparece **¿Cómo te fue?**. Elige las estrellas para el comercio y el repartidor (el comentario es opcional) y toca **Enviar calificación**. Si vuelves a intentarlo, el servidor responde que ya está calificado.
3. Abajo aparece **¿Una propina para tu repartidor?**: elige el monto y una tarjeta de prueba. Con "sin fondos" o "vencida" el cobro se rechaza y puedes probar con otra tarjeta. Una vez aprobada, no se puede dejar otra propina para ese pedido.
4. **Las estrellas en la lista.** Vuelve al inicio: el comercio muestra "★ 5.0 (1)" (o lo que hayas puesto). Los demás dicen "Nuevo".
5. **Del lado del repartidor** (http://localhost:8081), la tarjeta **⭐ Tu calificación y propinas** muestra su promedio y el total recibido. Se refresca cada minuto.
6. **El marcador por dentro:**

   ```
   docker exec delivery_postgres psql -U delivery_admin -d delivery_db -c "select * from catalogo.calificaciones_comercio"
   ```

   La tabla tiene `suma` y `cantidad`, no las calificaciones una por una: esas viven en `pedidos.calificaciones`.

## 10. Las ganancias del repartidor (el libro contable)

1. Lleva un pedido hasta el final (`pnpm demo:pedido`, `pnpm demo:pagar` y `pnpm demo:entregar`) y, si quieres, déjale propina desde la app del cliente (sección 9).
2. En la app del repartidor (http://localhost:8081), la tarjeta **💰 Tus ganancias** muestra lo de hoy, el total, una barra por día y cada movimiento: la entrega (el envío menos el 20 % de comisión) y la propina completa.
3. En el panel de administración (http://localhost:5174), la sección **Ganancias de los repartidores** muestra los totales del período, lo de cada repartidor y **✓ El libro cuadra**.
4. **Una corrección.** En "Últimos asientos", toca **Revertir** en la entrega, escribe el motivo y anota la reversa. El original no cambia: aparece una reversa con los signos al revés, y la ganancia del repartidor baja. El libro sigue cuadrando.
5. **El libro por dentro, e intentar hacer trampa:**

   ```
   docker exec delivery_postgres psql -U delivery_admin -d delivery_db -c "select a.tipo, a.revierte_a is not null as reversa, m.cuenta, m.monto_centavos from pagos.asientos a join pagos.movimientos m on m.asiento_id = a.id order by a.creado_en desc, m.id limit 12"
   docker exec delivery_postgres psql -U delivery_admin -d delivery_db -c "update pagos.movimientos set monto_centavos = 999999"
   ```

   El `update` falla: *El libro contable no se edita ni se borra*.

## 11. Cupones (y la carrera por el último uso)

1. **Como comercio** (http://localhost:5173), en **Cupones**, crea uno: código `PRUEBA1`, 20 %, vence a fin de mes, **1 uso en total**.
2. **Como administrador** (http://localhost:5174), en **Cupones**, crea uno de la plataforma (sin comercio): `BIENVENIDA`, monto fijo C$50, 100 usos, 1 por cliente.
3. **Como cliente** (http://localhost:8082), arma un carrito en ese comercio y escribe `prueba1` en **¿Tienes un cupón?**. El resumen muestra el descuento; el envío no cambia. Haz el pedido. En el panel del comercio, el cupón dice **1 de 1 usos · Agotado**.
4. **Otro cliente** (otra ventana privada) intenta el mismo cupón: *ya no tiene usos disponibles*.
5. **La devolución:** cancela el primer pedido antes de pagarlo. El cupón vuelve a **0 de 1 usos** y se puede usar otra vez.
6. **La carrera, a mano.** Dos pedidos a la vez por el último uso no pueden ganar los dos: el segundo espera el candado (`SELECT … FOR UPDATE`) y, cuando le toca, ve el cupón agotado. Lo prueban los tests de `services/pedidos/test/cupones.spec.ts` ("la condición de carrera"). Y aunque el código se equivocara, la base no lo deja:

   ```
   docker exec delivery_postgres psql -U delivery_admin -d delivery_db -c "update pedidos.cupones set usos = limite_usos + 1"
   ```

   Falla con `cupones_usos_check`.

## 12. Crear una cuenta y guardar direcciones

1. En la app del cliente (http://localhost:8082) toca **Crea tu cuenta**. Al terminar ya estás adentro, sin volver a escribir la contraseña.
2. Arriba del inicio toca **Agrega tu dirección**. Mueve el mapa hasta tu puerta, o toca **Usar mi ubicación** (el navegador pide permiso recién ahí). Confirma, ponle nombre y escribe cómo llegar.
3. Agrega otra y elige entre las dos desde el carrito: el envío se vuelve a calcular y el carrito no se pierde.
4. **La copia.** Haz un pedido y después corrige la dirección en **Cuenta → Mis direcciones**. El seguimiento del pedido sigue mostrando la de antes.
5. **Como repartidor**, con el pedido asignado, debajo de la calle aparece lo que escribió el cliente para llegar.
6. **La regla en la base.** Con dos o más direcciones guardadas, esto falla con `direcciones_una_predeterminada`:

   ```
   docker exec delivery_postgres psql -U delivery_admin -d delivery_db -c "update usuarios.direcciones set predeterminada = true"
   ```

## Notas

- `demo:*` guarda las sesiones en `.demo/cuentas.json` y las reutiliza mientras el token esté vigente.
- El gateway permite 10 logins por minuto por IP, como protección contra fuerza bruta. Si el script choca con ese límite, espera lo que pide el gateway y sigue solo.
