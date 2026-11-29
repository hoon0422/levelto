# LevelTO Geospatial Pipeline

Offline Python preprocessing pipeline managed with `uv`. Builds static 2km x 2km (`0.018° x 0.025°`) pedestrian graph JSON tiles, `index.json`, and a 7-category read-only Sanity Check report from Open Toronto, OSM Overpass, and NRCan HRDEM 1m DTM COG sources.

## Setup

```bash
uv sync --directory pipeline
```

## Build Pilot Tiles (Bloor-Yonge + High Park)

```bash
uv run --directory pipeline python -m levelto_pipeline
```

Options:

- `--bbox min_lat,min_lng,max_lat,max_lng` (repeatable; defaults to Bloor-Yonge `43.6709, -79.3857` and High Park `43.6537, -79.4667` at ~2km radius)
- `--overrides path/to/overrides.json` (optional declarative spatial + bearing overrides with open-license `source`)
- `--report-out raw/sanity-report.json` (when running with `--directory pipeline`; defaults to `pipeline/raw/sanity-report.json` outside `public/data/tiles/` so `upload_tiles.py` uploads tiles only)
- `--force-refresh` / `--skip-fetch` / `--dtm-uri <uri>`

## Checks

```bash
uv run --directory pipeline ruff check .
uv run --directory pipeline ruff format --check .
uv run --directory pipeline pytest
uv run --directory pipeline python -c "import geopandas, rasterio, shapely, pyproj, requests, levelto_pipeline; print('PIPELINE_OK')"
```

## Upload Tiles

Tiles are not committed. After building into `../public/data/tiles/`, upload them to the public Supabase Storage bucket `pedestrian-tiles` (reads `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` from `../.env`):

```bash
uv run --directory pipeline python scripts/upload_tiles.py
```

## Datasets (`raw/` is gitignored)

- Open Toronto Pedestrian Network (87,105 edges) & Toronto Centreline
- NRCan HRDEM `hrdem-mosaic-1m` DTM COG (partial windowed reads in `EPSG:3979`)
- OpenStreetMap Overpass `highway=steps` (indoor/underground & `railway=subway_entrance` filtered; 1m+ asymmetric stairs matching) & `bridge=*` (with mirror failover and `raw/osm/` cache)
- Open Toronto Traffic Signals Tabular (APS `PX` integer join)
- Open Toronto TTC Routes and Schedules GTFS (`stops.txt` `wheelchair_boarding`)
- Open Toronto Park Washroom Facilities + CREM Public Washrooms
