# Mapa de calor de incidencia delictiva · Ciudad de México

Aplicación web (React + TypeScript + Leaflet) para explorar la distribución geográfica de las
carpetas de investigación de la **Fiscalía General de Justicia de la CDMX (FGJCDMX)** por alcaldía
y colonia, con mapa de calor, nivel de incidencia por colonia, filtros y panel de estadísticas.

> La app **no incluye datos de ejemplo ni estimaciones**. Muestra únicamente lo que genera el
> pipeline a partir de fuentes oficiales. Si no hay datos cargados, lo indica en pantalla.

## Inicio rápido

```bash
# 1) Datos (Python 3.10+)
cd pipeline
python -m venv .venv && source .venv/bin/activate      # opcional
pip install -r requirements.txt
python build_data.py --download --out ../public/data   # descarga del Portal de Datos Abiertos CDMX
cd ..

# 2) App (Node 18+)
npm install
npm run dev          # desarrollo: http://localhost:5173
npm run build        # producción: carpeta dist/
```

La primera descarga ocupa varios cientos de MB, porque son todas las carpetas desde 2016. Se guarda
en `pipeline/cache/` y se reutiliza. Por defecto se procesan los hechos desde 2019-01; puedes cambiarlo con
`--desde AAAA-MM` y `--hasta AAAA-MM`.

### Tasas por población (opcional, recomendado)

Descarga de INEGI:
- **Censo 2020, Principales resultados por AGEB y manzana urbana, CDMX**: `RESAGEBURB_09CSV20.csv`
- **Marco Geoestadístico, AGEB urbanas CDMX**: `09a.shp` (con sus .dbf/.shx/.prj)

```bash
python build_data.py --download --ageb-csv RESAGEBURB_09CSV20.csv --ageb-shp 09a.shp --out ../public/data
```

La población se interpola de AGEB a colonia por superficie. La tasa solo se calcula si la colonia tiene
≥ 500 habitantes y ≥ 50 % de su superficie cubierta por AGEB urbanas.

### Archivos locales en lugar de descarga

Si el portal cambia de URL o prefieres descargar a mano:

```bash
python build_data.py \
  --carpetas carpetas_completa.csv \
  --colonias colonias.geojson --alcaldias alcaldias.geojson \
  --out ../public/data
```

Si el script no reconoce el nombre de los campos de las capas, indícalo con `--colonia-field` y
`--alcaldia-field`.

## Actualizar los datos sin recompilar

La app lee `config.json` y `data/` **en tiempo de ejecución**. Para actualizar, vuelve a ejecutar el
pipeline sobre la carpeta `data/` que se está sirviendo (en producción, `dist/data/`) y recarga
la página. Si los datos viven en otro servidor, cambia `dataUrl` en `config.json`. Ese servidor debe
permitir CORS.

`config.json`:

| Clave | Uso |
|---|---|
| `dataUrl` | Ruta o URL de la carpeta de datos |
| `minRecordsForLevel` | Mínimo de carpetas en el periodo para asignar nivel (por defecto 10) |
| `minPopulationForRate` | Población mínima para calcular tasa (por defecto 500) |

## Archivos de datos generados

| Archivo | Contenido |
|---|---|
| `manifest.json` | Fuentes, fechas de actualización, periodo cubierto, categorías, reglas, calidad y limitaciones |
| `colonias.geojson` / `alcaldias.geojson` | Límites simplificados (≈6 m), superficie y población |
| `cells.bin` | Centros de celdas del mapa de calor (~220 m) |
| `records_AAAA.bin` | Conteos agregados por colonia × celda × categoría × mes × franja horaria (binario columnar) |
| `delitos_clasificacion.csv` | Cada texto de delito, su categoría en la app y número de registros (auditoría) |

## Metodología

**Clasificación de delitos.** Se aplican reglas (expresiones regulares) sobre el campo `delito`, en
orden, y gana la primera que coincide. Lo que no coincide va a *Otros delitos patrimoniales y
personales*. Los hechos no delictivos se excluyen. Homicidios y lesiones culposos (p. ej., accidentes
de tránsito) van a *Otros*. Las reglas están en `pipeline/build_data.py` (`CATEGORY_RULES`) y se
pueden revisar en `delitos_clasificacion.csv`.

**Nivel de incidencia por colonia** (5 niveles + «Datos insuficientes»):
1. Indicadores: total de carpetas, densidad por km² y, si hay población confiable, tasa por 100 mil habitantes.
2. Las colonias con menos de `minRecordsForLevel` carpetas o con menos de 0.01 km² se marcan como
   **Datos insuficientes**. Nunca se clasifica una colonia como de baja incidencia solo por tener pocos registros.
3. Para las demás se calcula el rango percentil de cada indicador en toda la CDMX y se promedian.
4. Cortes: ≥ 80 Muy alto · 60–80 Alto · 40–60 Medio · 20–40 Bajo · < 20 Muy bajo.

Los niveles son **relativos** entre colonias para el periodo, los tipos y los horarios elegidos. El
filtro de alcaldía no altera la referencia: siempre es toda la CDMX.

**Mapa de calor.** Las carpetas se agregan en celdas de ~220 m. La intensidad se escala al percentil 95
de la vista actual, así que el color indica concentración relativa en cualquier nivel de zoom.

## Limitaciones principales

- Solo incluye delitos **denunciados** ante la FGJCDMX (no la cifra negra).
- Las coordenadas pueden ser aproximadas. Los registros sin coordenadas se excluyen y se contabilizan en el reporte de calidad.
- La resolución temporal mínima del filtro es **mensual**.
- Los últimos meses pueden estar incompletos por denuncias tardías y por actualizaciones retroactivas.
- Las cifras difieren de las del **SESNSP**, que usa otra homologación y solo publica por municipio. Por eso no se usa para el mapa.
- Las zonas con mucha población flotante muestran tasas por residente elevadas.

## Estructura

```
pipeline/build_data.py        Descarga, limpieza, clasificación, unión espacial y exportación
src/data/aggregate.worker.ts  Web Worker: agregación de registros por filtros (sin bloquear la UI)
src/data/risk.ts              Indicador y niveles de incidencia
src/data/useCrimeData.ts      Carga de config/manifest/geografía y comunicación con el worker
src/components/MapView.tsx    Mapa Leaflet: calor, colonias, alcaldías, tooltips, selección
src/components/FiltersPanel   Filtros (zona, periodo, tipo, horario, capas)
src/components/StatsPanel     KPIs, rankings, distribución, evolución, horario, comparación
src/components/SourcesPanel   Fuentes, cobertura, calidad, metodología y limitaciones
```

Mapa base: Esri World Light Gray Canvas (© Esri, HERE, Garmin, © OpenStreetMap contributors).
