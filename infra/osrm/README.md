# OSRM — rutas reales sobre OpenStreetMap

OSRM (Open Source Routing Machine) calcula cuánto se tarda en auto de un punto a otro siguiendo las
calles reales. El servicio de **despacho** lo usa para la ETA del seguimiento:

```
GET http://127.0.0.1:5000/route/v1/driving/{lng},{lat};{lng},{lat}?overview=false
```

Es **opcional**. Si OSRM no está, tarda más de 800 ms o falla, despacho estima la ETA con la
distancia en línea recta (`fuente: ESTIMADA`) y deja de preguntarle a OSRM durante 30 s.

## Preparar el mapa (una sola vez)

Necesita Docker y unos 2–4 GB de RAM para preprocesar Argentina (el recorte ocupa unos 350 MB).

```powershell
powershell -File infra/osrm/preparar.ps1
```

El script descarga el `.osm.pbf` de [Geofabrik](https://download.geofabrik.de/) a `infra/osrm/data/`
(ignorado por git) y corre `osrm-extract`, `osrm-partition` y `osrm-customize`. Con `-Url` se puede
elegir otro recorte más chico.

## Arrancarlo

```powershell
docker compose -f infra/docker-compose.yml --profile ruteo up -d osrm
```

Está bajo el perfil `ruteo`, así que un `docker compose up` normal no lo levanta (sin el mapa
preprocesado, el contenedor no podría arrancar).

Datos del mapa: © OpenStreetMap contributors, licencia ODbL.
