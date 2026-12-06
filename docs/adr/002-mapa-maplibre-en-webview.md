# ADR-002: Un solo mapa MapLibre en HTML (iframe en web, WebView en el celular)

- **Estado:** Aprobado (Fase 6)
- **Fecha:** 2026-12-05
- **Decisores:** Benja (Tech Lead & Product Owner), Agente 1 (Arquitecto & QA)
- **Área:** Frontend Mobile (`apps/cliente-mobile`)

## 1. Contexto

ADR-001 eligió MapLibre GL. En Expo hay dos caminos para mostrarlo:

1. **SDK nativo** (`@maplibre/maplibre-react-native`): mejor rendimiento, pero necesita un *development build* (no funciona en Expo Go) y no corre en la versión web.
2. **MapLibre GL JS** (la versión para navegador) dentro de una página HTML.

Además, `maplibre-gl` v6 se distribuye solo como módulo ES que crea su *worker* con `import.meta.url`, algo que Metro (el empaquetador de Expo) no soporta: importarlo directo en el código de la app no funciona.

## 2. Decisión

- El mapa es **una sola página HTML** (`src/mapa-html.ts`) con MapLibre GL JS. En web se muestra en un `iframe` (`Mapa.web.tsx`) y en Android/iOS en un `WebView` (`Mapa.tsx`). La app solo le manda datos (`actualizar({repartidor, entrega})`); el mapa no habla con el servidor.
- MapLibre se carga desde jsDelivr con **versión fija y huella SRI** (*Subresource Integrity*): si el CDN sirviera un archivo distinto, el navegador no lo ejecuta.
- Las calles salen de los **tiles raster de OpenStreetMap**, con su atribución visible.

## 3. Consecuencias

- (+) Funciona en Expo Go, en el celular y en el navegador con el mismo código de mapa.
- (+) Cambiar de proveedor de tiles o de estilo es tocar un solo archivo.
- (−) Depende de internet para cargar MapLibre y los tiles (igual que cualquier mapa con tiles remotos). El *worker* de MapLibre no queda cubierto por la huella SRI (lo crea la propia librería).
- (−) Los tiles de `tile.openstreetmap.org` sirven para desarrollo, pero su política no permite tráfico de producción: antes de salir a producción hay que usar un servidor de tiles propio o un proveedor.
- (−) Un `WebView` es más pesado que el SDK nativo; si el mapa necesitara miles de marcadores o animaciones fluidas, conviene migrar a `@maplibre/maplibre-react-native` con un *development build*.
