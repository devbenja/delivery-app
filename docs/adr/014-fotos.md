# ADR-014: Fotos de productos y comercios (almacenamiento de objetos)

- **Estado:** Aprobado
- **Fecha:** 2026-12-09
- **Decisores:** Benja (Tech Lead & Product Owner)
- **Área:** `infra/docker-compose.yml` (MinIO), `services/catalogo`, `services/gateway`, `apps/comercio-web`, `apps/cliente-mobile`. Contratos: `catalogo.openapi.yaml` v0.4.0 y `gateway.openapi.yaml` v0.15.0.

## 1. Contexto

Hasta la Fase 17 cada producto y cada comercio se mostraba con un emoji elegido por su nombre (🍕, 🌮, 🍗). Los comercios quieren mostrar **sus** fotos. Una foto es muy distinta de los datos que manejamos hasta ahora:

- **Pesa mucho:** una foto de celular tiene 3 a 8 MB. Un pedido entero es 1 KB.
- **No es un dato para consultar:** no se filtra ni se suma, solo se guarda y se muestra.
- **Se lee muchísimo más de lo que se escribe:** se sube una vez y la ven miles de clientes.

Pasarla por el gateway y por catálogo ocuparía la memoria y la red de los dos servicios durante toda la subida, y guardarla en Postgres llenaría la base de algo que no se consulta.

## 2. El concepto: el pase temporal para la bodega

**Analogía: una bodega con portón propio.** Para dejar un paquete grande en la bodega de un edificio no lo cargas por la recepción y los ascensores. Le pides a la recepción un **pase**: un papel firmado que dice "este paquete, de este tamaño, en el estante 14, hasta las 10:15". Con ese pase vas directo al portón de la bodega, y el guardia solo revisa que el pase sea auténtico, que no esté vencido y que el paquete coincida. La recepción nunca toca el paquete.

| Edificio | Delivery |
| :--- | :--- |
| La bodega | MinIO, un almacenamiento de objetos compatible con S3. |
| La recepción | Catálogo, a través del gateway: decide quién puede subir qué. |
| El pase firmado | La **URL prefirmada**: lleva la firma (HMAC-SHA256 con la clave secreta) de "PUT de este archivo, este tipo, este tamaño, hasta tal hora". |
| El guardia del portón | MinIO verifica la firma: si cambia el tamaño, el tipo o venció, responde 403. |
| Avisarle a la recepción "ya lo dejé" | Confirmar la subida (`PUT …/foto`). |
| La recepción revisa el paquete antes de anotarlo | Catálogo mira los dos archivos (tamaño, tipo y los primeros bytes). |

La firma es lo que hace seguro el atajo: la app nunca ve la clave secreta de la bodega, y el pase no sirve para otro archivo, otra ruta ni más tiempo.

## 3. Decisión

### La bodega: MinIO, de la imagen de Chainguard

- **Las imágenes oficiales de MinIO ya no se pueden bajar.** `minio/minio` en Docker Hub ya no existe, y `quay.io/minio/minio` pide credenciales.
- Usamos `cgr.dev/chainguard/minio`: Chainguard la compila desde el código fuente de MinIO y la mantiene actualizada. Está **fijada por su huella** (digest) en `infra/docker-compose.yml` y en los tests, como fijamos MapLibre con SRI.
- **El código no depende de MinIO:** habla el protocolo S3. En producción sirve igual AWS S3, Cloudflare R2 o cualquier almacenamiento compatible.
- Escucha solo en `127.0.0.1` (API en 9000, consola en 9001).

### Cliente S3 sin librerías

- `services/catalogo/src/fotos/s3.ts` firma con **AWS Signature Version 4** usando `node:crypto`, en unas 150 líneas.
- Solo hace lo que catálogo usa: crear el bucket con lectura pública, firmar subidas, mirar un objeto, leer sus primeros bytes y borrar.
- El SDK oficial de AWS sumaría decenas de paquetes para cinco operaciones. Las pruebas contra MinIO real cubren la firma.

### El recorrido de una foto

1. **El panel achica la foto en el navegador** (`apps/comercio-web/src/fotos.ts`), con un `<canvas>`:
   - una versión **grande** de 1200 px y una **miniatura** de 320 px, en WebP (JPEG si el navegador no sabe hacer WebP);
   - si alguna pesa más del límite, baja la calidad de a poco.

   Una foto de 2400×1600 px y 495 KB quedó en 69 KB (grande) y 15 KB (miniatura). Achicar en el navegador es gratis para nosotros y sube 7 veces menos datos. Además, el navegador ya sabe leer la rotación de las fotos de celular.
2. **Pedir el pase:** `POST /productos/{id}/foto/subida` con el tipo y el tamaño exacto de las dos versiones. Catálogo:
   - crea una fila PENDIENTE;
   - responde dos URLs prefirmadas para `PUT`, válidas 5 minutos.

   El tipo, el tamaño y `Cache-Control` van firmados.
3. **Subir directo a la bodega:** el navegador hace `PUT` de cada archivo. **Ni el gateway ni catálogo ven un byte de la foto.**
4. **Confirmar:** `PUT /productos/{id}/foto` con el `subida_id`. Catálogo revisa que estén los dos archivos, con el tamaño y el tipo declarados, y que **empiecen como un WebP o un JPEG de verdad** (`RIFF…WEBP` o `FF D8 FF`), porque `content-type` es solo una etiqueta. Entonces, en una sola transacción:
   - la foto anterior pasa a BORRANDO;
   - la nueva pasa a ACTIVA.

   Un índice único parcial asegura una sola foto ACTIVA por producto y por comercio.

### Leer las fotos

- El producto trae `foto: { url, miniatura_url } | null` en el menú, en la búsqueda y al confirmar. `GET /comercios/fotos` (público) da la foto de cada comercio.
- **Las URLs apuntan directo a la bodega**, que deja leer sin firma pero no listar ni escribir. Leer una foto no pasa por ningún servicio.
- **Cada subida tiene su propia carpeta** (`productos/{id}/{subida}/grande.webp`), así que la URL de una foto nunca cambia de contenido. Por eso se guarda en caché **un año** (`immutable`): cambiar la foto es cambiar de URL.
- Armar las URLs no consulta a la bodega: si MinIO se cae, el menú sigue funcionando y las apps muestran el emoji.

### Limpieza y límites

- **Una subida sin confirmar vence a los 10 minutos.** Cada 5 minutos, un barrido borra de la bodega los archivos de las subidas vencidas y de las fotos reemplazadas o quitadas, y recién después sus filas. Si la bodega no responde, quedan en BORRANDO para el próximo barrido.
- **Límites:**
  - la grande hasta 1,5 MB y la miniatura hasta 150 KB (las firma la bodega);
  - el original elegido, hasta 10 MB (lo controla el panel);
  - como mucho 10 subidas pendientes por comercio (429 con `Retry-After`).
- **Borrar un producto borra sus fotos.**

### En las apps

- **Panel del comercio:**
  - la miniatura de cada producto se toca para elegir una foto, y tiene un botón para quitarla;
  - "Foto del local" queda junto al horario.
- **App del cliente:**
  - la foto del local en la lista de comercios y en la cabecera del menú;
  - la foto del producto en el menú, el carrito y la búsqueda;
  - la miniatura en las listas y la grande en las portadas.
- **El emoji es el respaldo:** se muestra si no hay foto **o si la foto no carga** (sin conexión o con la bodega caída). Nunca queda un recuadro roto.

## 4. Alternativas descartadas

- **Subir la foto a través del gateway y catálogo** (`multipart/form-data`). Es lo más simple de programar, pero cada subida ocupa los dos servicios durante segundos, y hay que cuidar límites de memoria y tiempos en dos lugares. Con miles de comercios subiendo fotos, los servicios pasarían el día moviendo bytes.
- **Guardar las fotos en Postgres** (`BYTEA`). Agranda la base y sus copias de seguridad con algo que no se consulta, y cada lectura de una foto pasaría por un servicio.
- **Miniaturas en el servidor** (con `sharp` al confirmar). Son de mejor calidad y no dependen del navegador, pero suman una librería nativa pesada, mueven el trabajo pesado justo al servicio que queríamos liviano y obligan a descargar el original completo. Si mañana hacen falta más tamaños o formatos (AVIF), conviene un servicio aparte, alimentado por un evento `foto.subida`.
- **Formulario POST prefirmado** (*POST policy*, con `content-length-range`). Permite fijar un tamaño máximo en vez del exacto, pero no todos los almacenamientos compatibles lo soportan igual. Con `PUT` y el tamaño exacto firmado es más simple, y el panel ya sabe el tamaño exacto.
- **Una URL fija por producto** (`productos/{id}/foto.webp`, sobrescribiéndola). No se puede cachear a largo plazo, porque el cliente seguiría viendo la foto vieja.
- **Las imágenes viejas de MinIO** (Bitnami *legacy*) o forks de la comunidad: las primeras están congeladas sin correcciones de seguridad, y los forks tienen un origen menos verificable que Chainguard.

## 5. Consecuencias

- **Positivas:**
  - Los servicios no cargan con los archivos: ni al subir ni al leer.
  - Una foto mal subida (otro tamaño, otro tipo, o un HTML disfrazado de imagen) no llega nunca a una pantalla.
  - El código S3 sirve igual en producción con S3 o R2: solo cambian las variables `S3_*`.
- **Negativas / riesgos:**
  - Un contenedor más en local (MinIO, 512 MB como máximo).
  - **La caché de un año tiene su costo:** quien ya descargó una foto la sigue viendo en su navegador aunque se borre. Ninguna pantalla la vuelve a pedir (la URL deja de aparecer en el menú), pero si alguien guardó el enlace, su navegador puede mostrarla hasta que se le limpie la caché. Si alguna vez hay que **retirar** una foto a la fuerza (por ejemplo, contenido indebido), se borra en la bodega y ningún navegador nuevo la consigue.
  - **Las claves de MinIO en local son las del administrador** (como la contraseña de Postgres de `docker-compose.yml`). En producción, catálogo debe tener claves propias que solo puedan leer, escribir y borrar en su bucket.
  - **El navegador debe poder llegar a la bodega** (`S3_ENDPOINT_PUBLICO`). En un celular físico con Expo, `localhost` no sirve: hay que poner la IP de la máquina, igual que con el gateway.
  - La calidad de las miniaturas depende del navegador del comercio (todos los actuales hacen WebP).
  - Nadie revisa *qué muestra* la foto, solo que sea una imagen. La moderación de contenido queda para más adelante.
