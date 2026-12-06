# Probar las interfaces en el navegador

Todo el sistema (infraestructura, 7 microservicios y 3 interfaces) se levanta con un solo comando.

## Requisitos

- Docker Desktop abierto.
- Dependencias instaladas (`pnpm install`).

## 1. Levantar todo

```powershell
pnpm dev
```

El script:

1. levanta Postgres, RabbitMQ y Redis en Docker y espera a que estén sanos;
2. crea lo que falte: el `.env` de cada servicio (desde su `.env.example`), las claves JWT y las migraciones;
3. compila y arranca los 7 microservicios;
4. arranca las 3 interfaces.

La primera vez tarda unos minutos, porque compila todo y Expo prepara sus paquetes.

Cuando aparece **Todo listo**, abre:

| Interfaz | URL | Cuenta de prueba |
|---|---|---|
| Panel del comercio | http://localhost:5173 | `fritanga.demo@example.com` |
| App del repartidor | http://localhost:8081 | `mateo.demo@example.com` |
| App del cliente | http://localhost:8082 | `ana.demo@example.com` |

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
2. **App del repartidor** (8081): entra con Mateo, activa **Ubicación simulada** y luego **Conectado**. Queda esperando cerca de Metrocentro.
3. **App del cliente** (8082): entra con Ana y haz un pedido de punta a punta:
   1. Toca la fritanga, suma platos con **+** y elige el barrio de entrega (Centro, Altamira, Bolonia, Los Robles o Villa Fontana).
   2. **Pedir**: verás "Reservando tus productos…" mientras el catálogo aparta el stock (es el primer paso de la saga).
   3. **Paga** con una tarjeta de prueba. Si eliges una sin fondos, el pedido **no** se cancela: los productos siguen reservados y puedes probar otra tarjeta o tocar **Cancelar pedido** (el stock vuelve al menú).
   4. Con el pago aprobado, el pedido pasa a **CONFIRMADO**: recién ahí suena el panel del comercio y despacho busca repartidor. La app pasa sola al mapa de Managua con la moto en vivo.

   > Hay **15 minutos para pagar**. Si no, el pedido se cancela solo (`PAGO_VENCIDO`) y el stock vuelve al menú.

   > **Un repartidor lleva un pedido a la vez.** Si Mateo todavía lleva un pedido anterior, el nuevo espera en la fila y el cliente ve "Buscando repartidor". Cuando Mateo toca **Entregado** en su app, o corres `pnpm demo:entregar`, despacho le asigna el siguiente, del más viejo al más nuevo. Ojo: apenas tocas Entregado, la tarjeta de Mateo cambia al siguiente pedido, así que no la toques dos veces seguidas.

4. Lo mismo desde la terminal:

   ```powershell
   pnpm demo:pedido
   ```

   Ana pide dos platos al azar. El script muestra el **número de pedido** y espera a que el catálogo reserve el stock (`PENDIENTE_PAGO`). Después:

   ```powershell
   pnpm demo:pagar
   ```

   Paga con una tarjeta de prueba y **repite el mismo pago con la misma Idempotency-Key**, para mostrar que no cobra dos veces. Luego espera a que el pedido quede **CONFIRMADO** y te dice si despacho ya se lo asignó a Mateo. En la app del cliente puedes pegar el número en "¿Ya pediste?" para verlo.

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

## Notas

- `demo:*` guarda las sesiones en `.demo/cuentas.json` y las reutiliza mientras el token esté vigente.
- El gateway permite 10 logins por minuto por IP, como protección contra fuerza bruta. Si el script choca con ese límite, espera lo que pide el gateway y sigue solo.
