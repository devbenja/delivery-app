# Sistema de diseño

Las tres interfaces (panel del comercio, app del cliente, app del repartidor) comparten una sola identidad visual. Los valores viven como **tokens**: nombres con significado (`marca`, `tinta-500`, `radio-lg`) en vez de colores o números sueltos en cada pantalla.

| Dónde | Archivo |
| :--- | :--- |
| Panel del comercio (Tailwind) | `apps/comercio-web/src/index.css` (bloque `@theme`) |
| App del cliente (React Native) | `apps/cliente-mobile/src/tema.ts` |
| App del repartidor (React Native) | `apps/repartidor-mobile/src/tema.ts` |

Si un valor cambia aquí, cambia en los tres archivos. Los dos `tema.ts` son idénticos a propósito: las apps de Expo no comparten código con el resto del monorepo (Metro no resuelve los paquetes del workspace).

## Marca

- **Nombre de trabajo:** Antojo ("¿Qué se te antoja hoy?"). Aparece en los encabezados y en el login. Cambiarlo es cambiar el texto en esos lugares.
- **Tono:** cercano y directo, en español de Nicaragua. Precios en córdobas (`C$1,450.50`).

## Color

| Token | Valor | Uso |
| :--- | :--- | :--- |
| `marca-50` | `#FFF4EE` | Fondos suaves de la marca (chips activos, avisos nuevos) |
| `marca-100` | `#FFE4D4` | Bordes y fondos de selección |
| `marca-500` | `#FF5A1F` | Botón principal, acentos, íconos activos |
| `marca-600` | `#E5460E` | Botón principal al pasar el mouse o presionar |
| `marca-700` | `#B9370A` | Texto sobre fondo `marca-50` |
| `tinta-900` | `#15171C` | Títulos y texto principal |
| `tinta-700` | `#3A3F49` | Texto normal |
| `tinta-500` | `#6B7280` | Texto secundario, etiquetas |
| `tinta-300` | `#D3D6DC` | Bordes de campos |
| `tinta-200` | `#E6E8EC` | Divisores, bordes de tarjetas |
| `tinta-100` | `#F2F3F5` | Fondos de controles (stepper, botón secundario) |
| `fondo` | `#F7F7F9` | Fondo de la aplicación |
| `exito-500` / `exito-50` | `#15A34A` / `#EAF8EF` | Disponible, conectado, pago aprobado |
| `aviso-500` / `aviso-50` | `#D97706` / `#FFF8E8` | Poco stock, reintentando |
| `peligro-500` / `peligro-50` | `#DC2626` / `#FDEEEE` | Errores, cancelar, quitar |
| `info-500` / `info-50` | `#2563EB` / `#EEF3FE` | Información neutra, en camino |

Regla: el naranja de la marca es para **la acción principal** de cada pantalla. Si todo es naranja, nada se destaca.

## Tipografía

Fuente del sistema (`Inter` si está instalada, si no `system-ui`): rápida, sin descargar nada.

| Token | Tamaño / peso | Uso |
| :--- | :--- | :--- |
| `titulo-xl` | 28 / 800 | Título de pantalla en móvil, login |
| `titulo-lg` | 22 / 700 | Encabezado de sección |
| `titulo-md` | 17 / 700 | Título de tarjeta |
| `cuerpo` | 15 / 400 | Texto normal |
| `pequeno` | 13 / 500 | Etiquetas, ayudas |
| `micro` | 11 / 700, mayúsculas | Encabezados de tabla, sobretítulos |

Los montos usan números tabulares (`tabular-nums`) para que las columnas queden alineadas.

## Espacios, radios y sombras

- **Espacios:** múltiplos de 4 (4, 8, 12, 16, 20, 24, 32). Entre tarjetas, 16; dentro de una tarjeta, 16 a 20.
- **Radios:** `sm` 8 (campos, chips), `md` 12 (botones), `lg` 16 (tarjetas), `xl` 24 (hojas inferiores en móvil), `full` (píldoras).
- **Sombras:** `sm` para tarjetas en reposo, `md` para elementos que flotan (barra del carrito, hoja del seguimiento).

## Componentes

| Componente | Cómo se ve |
| :--- | :--- |
| Botón principal | Fondo `marca-500`, texto blanco, radio `md`, alto 48 en móvil |
| Botón secundario | Fondo `tinta-100`, texto `tinta-900` |
| Insignia de estado | Píldora con fondo `*-50` y texto `*-500` (Disponible, Sin stock, En vivo) |
| Tarjeta | Fondo blanco, borde `tinta-200`, radio `lg`, sombra `sm` |
| Ficha de producto | Cuadrado con fondo de color suave y un emoji según el nombre (`visual.ts`). No hay fotos todavía. |

## Pantallas en el celular

Android dibuja la app de borde a borde: la hora y la batería quedan encima de ella, y los botones del sistema también. Ninguna pantalla empieza en `y = 0`; todas usan las piezas de `src/pantalla.tsx` (idéntico en las dos apps, con un test que avisa si se separan):

| Pieza | Para qué |
| :--- | :--- |
| `Raiz` | Una sola vez, alrededor de la app: mide los márgenes del sistema y hace lugar al teclado |
| `Pantalla` | Cabecera fija con título y volver, contenido que se desliza y un `pie` con la acción principal |
| `BarraDePestanas` | Navegación principal, al alcance del pulgar (hasta 4 pestañas) |
| `Grupo` y `Opcion` | Listas de ajustes, como las del teléfono |
| `useAtras` | El botón "atrás" de Android: vuelve a la pantalla anterior en vez de cerrar la app |

- **Íconos:** Ionicons, con `Icono`. Los emojis quedan para la comida (cuando no hay foto) y los saludos.
- **Tamaño táctil:** 44 como mínimo en todo lo que se toca.
- **Cuenta aparte:** cerrar sesión y los ajustes viven en la pestaña Cuenta, lejos de los botones de comprar o entregar.

## Accesibilidad

- Contraste: el texto normal va en `tinta-700` o más oscuro sobre blanco.
- Cada botón con solo un ícono lleva `aria-label` (web) o `accessibilityLabel` (móvil).
- Los estados no se indican solo con color: siempre van con texto ("Sin stock", "En vivo").
