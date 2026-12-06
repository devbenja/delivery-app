# ADR-003: Mercado inicial — Managua, Nicaragua

- **Estado:** Aprobado
- **Fecha:** 2026-12-05
- **Decisores:** Benja (Tech Lead & Product Owner)
- **Área:** Producto, datos geográficos y dinero

## 1. Contexto

Hasta la Fase 6 los datos de ejemplo eran de Buenos Aires (pesos argentinos, mapa centrado en el Obelisco).
La primera versión de la app va a operar en **Managua**.

## 2. Decisión

| Tema | Valor |
| :--- | :--- |
| Mapa (apps) | Centrado en Managua |
| Ruteo (OSRM) | Recorte de **Nicaragua** de Geofabrik (incluye Managua; deja lista la expansión a otras ciudades) |
| Moneda | **Córdoba, `NIO`** (los contratos ya aceptaban cualquier código ISO 4217) |
| Formato | `es-NI`: `C$1,450.50` — punto decimal y coma de miles |

## 3. Consecuencias

- El panel del comercio crea los productos en `NIO` y acepta precios como `12.50` o `1,250.50` (y `12,50`, por si alguien escribe con coma decimal).
- Los avisos de notificaciones muestran los montos como `C$33.00`.
- Los tests de despacho y del gateway siguen usando coordenadas de Buenos Aires: son datos geométricos (distancias, radios) y no dependen del mercado.
- Los pagos (Fase 7) se cobran en `NIO`.
