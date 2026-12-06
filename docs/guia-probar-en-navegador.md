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
3. En la terminal:

   ```powershell
   pnpm demo:pedido
   ```

   Ana le pide dos platos al azar a la fritanga, con entrega en el Centro, Altamira o Bolonia. Después de crear el pedido:
   - el script muestra el **número de pedido**;
   - el panel del comercio suena con el aviso de pedido nuevo;
   - el script espera unos segundos y te dice si despacho ya se lo asignó a Mateo. Si no, te dice por qué: Mateo no está conectado, o todavía lleva otro pedido.

   > **Un repartidor lleva un pedido a la vez.** Si Mateo todavía lleva un pedido anterior, el nuevo espera en la fila y el cliente ve "Buscando repartidor". Cuando Mateo toca **Entregado** en su app, o corres `pnpm demo:entregar`, despacho le asigna el siguiente, del más viejo al más nuevo. Ojo: apenas tocas Entregado, la tarjeta de Mateo cambia al siguiente pedido, así que no la toques dos veces seguidas.
4. **App del cliente** (8082): entra con Ana y pega el número de pedido. Ves el mapa de Managua con el repartidor moviéndose en vivo.
5. Para cobrarlo:

   ```powershell
   pnpm demo:pagar
   ```

   Paga el último pedido con una tarjeta de prueba y **repite el mismo pago con la misma Idempotency-Key**, para mostrar que no cobra dos veces. Un pedido se paga una sola vez: para otro cobro, haz otro pedido.

Tarjetas de prueba (`pnpm demo:pagar <token>`):

| Token | Resultado |
|---|---|
| `tok_visa_aprobada` (por defecto) | Aprobado, VISA ****4242 |
| `tok_mastercard_aprobada` | Aprobado, MASTERCARD ****4444 |
| `tok_fondos_insuficientes` | Rechazado: fondos insuficientes |
| `tok_tarjeta_vencida` | Rechazado: tarjeta vencida |

Por ahora el pago se hace desde la terminal: las apps todavía no tienen pantalla de pago.

## Notas

- `demo:*` guarda las sesiones en `.demo/cuentas.json` y las reutiliza mientras el token esté vigente.
- El gateway permite 10 logins por minuto por IP, como protección contra fuerza bruta. Si el script choca con ese límite, espera lo que pide el gateway y sigue solo.
