# Prepara el mapa para OSRM: descarga un recorte de OpenStreetMap (.osm.pbf) y lo preprocesa.
# Uso (desde la raíz del repo):
#   powershell -File infra/osrm/preparar.ps1
#   powershell -File infra/osrm/preparar.ps1 -Url https://download.geofabrik.de/central-america/costa-rica-latest.osm.pbf
# Después:  docker compose -f infra/docker-compose.yml --profile ruteo up -d osrm
param(
  [string]$Url = 'https://download.geofabrik.de/central-america/nicaragua-latest.osm.pbf',
  [string]$Imagen = 'ghcr.io/project-osrm/osrm-backend:v5.27.1'
)
$ErrorActionPreference = 'Stop'

$datos = Join-Path $PSScriptRoot 'data'
New-Item -ItemType Directory -Force $datos | Out-Null
$pbf = Join-Path $datos 'mapa.osm.pbf'

if (-not (Test-Path $pbf)) {
  Write-Host "Descargando $Url ..."
  Invoke-WebRequest -Uri $Url -OutFile $pbf
} else {
  Write-Host 'Ya existe data/mapa.osm.pbf: se reutiliza (bórralo para descargar otro).'
}

# Los tres pasos del algoritmo MLD: extraer calles con el perfil de auto, partir el grafo en celdas
# y precalcular los costos de cada celda. Solo se hace una vez por mapa.
docker run --rm -v "${datos}:/data" $Imagen osrm-extract -p /opt/car.lua /data/mapa.osm.pbf
if ($LASTEXITCODE -ne 0) { throw 'Falló osrm-extract' }
docker run --rm -v "${datos}:/data" $Imagen osrm-partition /data/mapa.osrm
if ($LASTEXITCODE -ne 0) { throw 'Falló osrm-partition' }
docker run --rm -v "${datos}:/data" $Imagen osrm-customize /data/mapa.osrm
if ($LASTEXITCODE -ne 0) { throw 'Falló osrm-customize' }

Write-Host 'Listo. Arranca OSRM con: docker compose -f infra/docker-compose.yml --profile ruteo up -d osrm'
