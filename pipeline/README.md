# LevelTO Geospatial Pipeline

Offline Python preprocessing pipeline managed with `uv`. Builds static 2km x 2km (`0.018° x 0.025°`) pedestrian graph JSON tiles, `index.json`, and a 7-category read-only Sanity Check report from Open Toronto, OSM Overpass, and NRCan HRDEM 1m DTM COG sources.

## Setup

```bash
uv sync --directory pipeline
```

## Build Tiles

Pilot areas (Bloor-Yonge + High Park):

```bash
uv run --directory pipeline python -m levelto_pipeline
```

Citywide Toronto (`43.58,-79.64,43.86,-79.11`):

```bash
uv run --directory pipeline python -m levelto_pipeline --citywide
```

Options:

- `--citywide` (Toronto full-city bbox `43.58,-79.64,43.86,-79.11`; mutually exclusive with `--bbox`)
- `--bbox min_lat,min_lng,max_lat,max_lng` (mutually exclusive with `--citywide`; repeatable; defaults to Bloor-Yonge `43.6709, -79.3857` and High Park `43.6537, -79.4667` at ~2km radius)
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
uv run --directory pipeline python scripts/upload_tiles.py --prune
```

Options and cutover behavior:

- `[tiles_dir]` (optional positional path; defaults to `../public/data/tiles/`)
- `--workers <n>` (concurrent tile uploads; defaults to `6`)
- `--prune` (deletes stale/orphaned `r{row}_c{col}.json` tiles from the bucket after `index.json` succeeds)
- Atomic upload order: non-index tile JSON files upload first in parallel (`cache-control: 3600`, `x-upsert: true`), and `index.json` uploads last (`cache-control: 60`) only if every tile upload succeeds.

## Build & Upload TTC Static GTFS

Extract lightweight `stops.json`, `patterns.json`, and `manifest.json` from Open Toronto's official `merged-gtfs-ttc-routes-and-schedules` (`completegtfs.zip`) into `../public/data/ttc/` (raw archive cached under `pipeline/raw/ttc/`):

```bash
uv run --directory pipeline python -m levelto_pipeline.ttc
```

Options:

- `--raw-dir <dir>` (local raw cache directory; TTC archive stored under `<raw-dir>/ttc/`, defaults to `pipeline/raw`)
- `--out-dir <dir>` (output directory for `stops.json`, `patterns.json`, and `manifest.json`, defaults to `public/data/ttc`)
- `--gtfs-zip <path>` / `--force-refresh` / `--skip-fetch` (mutually exclusive source controls)

Upload the extracted TTC JSON bundle to the `ttc/` prefix of the public Supabase Storage bucket `pedestrian-tiles` (reads `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` from `../.env`):

```bash
uv run --directory pipeline python scripts/upload_ttc.py
```

Options and cutover behavior:

- `[ttc_dir]` (optional positional path; defaults to `../public/data/ttc/`)
- Atomic upload order: `ttc/stops.json` and `ttc/patterns.json` upload first (`cache-control: 3600`, `x-upsert: true`), and `ttc/manifest.json` uploads last (`cache-control: 60`) only if both data files succeed.

## Datasets (`raw/` is gitignored)

- Open Toronto Pedestrian Network (87,105 edges) & Toronto Centreline
- NRCan HRDEM `hrdem-mosaic-1m` DTM COG (partial windowed reads in `EPSG:3979`; fetched 1m DTM blocks are cached compressed in `pipeline/raw/hrdem/`)
- OpenStreetMap Overpass `highway=steps` (indoor/underground & `railway=subway_entrance` filtered; 1m+ asymmetric stairs matching) & `bridge=*` (with mirror failover and `raw/osm/` cache)
- Open Toronto Traffic Signals Tabular (APS `PX` integer join)
- Open Toronto Merged TTC GTFS (`merged-gtfs-ttc-routes-and-schedules` / `completegtfs.zip`, cached in `pipeline/raw/ttc/`)

> **Note on Washrooms:** Open Toronto Park Washroom Facilities and CREM Public Washrooms are not ingested by this pipeline. Nearby washrooms in the web app are currently served live via the Google Places API (New) (`public_bathroom`).
