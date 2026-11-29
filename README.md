# LevelTO _(Working Codename)_

Accessible wheelchair and limited-mobility navigation web app for **Toronto Open Data Awards 2026**.

## Mission

Help wheelchair users and people with limited mobility navigate Toronto safely by combining Open Toronto pedestrian infrastructure, bare-earth terrain slope analysis, TTC accessible station verification, municipal accessible washrooms, live road restrictions, and community barrier reports.

## Architecture Overview

- **Pedestrian Network & Tiling (`pipeline/` -> Supabase Storage `pedestrian-tiles`)**: Offline Python preprocessing joins Open Toronto's Pedestrian Network (87,105 edges) and Centreline with NRCan HRDEM 1m DTM bare-earth elevation, filtered outdoor OSM `highway=steps`, OSM `bridge=*` linear deck interpolation, and Traffic Signals (APS) into 2km x 2km (`lat 0.018° x lng 0.025°`) static JSON tiles. Each edge is stored once in its origin node `u`'s tile (`r{row}_c{col}`), while boundary nodes replicated across referencing tiles carry sorted `edgeTiles` lists so the client lazy-loads adjacent tiles cleanly on demand.
- **Pure Client/Edge Routing (`src/lib/routing/`)**: Directional A*/minimax routing computes mobility-preset-aware routes (`manual`, `power`, `mobility_aid`) using preloaded and lazily fetched static Pedestrian Network tiles in memory (`edgeTiles` on demand, bounded by a 2000 m detour ellipse) — allowing instant zero-API re-ranking and re-routing when presets change.
- **Hybrid TTC Transit Stitching (`POST /api/transit` + `src/lib/transit/`)**: Queries Google Routes API (`TRANSIT` mode, Essentials `X-Goog-FieldMask`), verifies boarding/alighting stops within 50m against Open Toronto TTC GTFS `stops.txt` (`wheelchair_boarding`), and replaces every `WALK` leg with local wheelchair A*.
- **Live Barriers & Quota Protection (`supabase/` + `/api/*`)**: Planned Supabase PostgreSQL + PostGIS schema for crowdsourced barrier/ramp reports and server-side daily API quota guards (migrations to be added in `supabase/migrations/`).

## Open Data Sources

- **City of Toronto Open Data (`open.toronto.ca`)**:
  - Pedestrian Network (87,105 segments)
  - TTC Routes and Schedules (GTFS `stops.txt` wheelchair boarding)
  - Road Restrictions (live construction closures)
  - Traffic Signals Tabular (APS / LPI crossings)
  - Park Washroom Facilities & CREM Public Washrooms
- **External Open Data**:
  - Natural Resources Canada HRDEM 1m DTM (bare-earth terrain elevation)
  - OpenStreetMap filtered `highway=steps`

Detailed dataset audit: [docs/research/open-toronto-datasets.md](docs/research/open-toronto-datasets.md).

## Tech Stack

- **Frontend & API Routes**: Next.js (App Router), TypeScript, Tailwind CSS v4, shadcn/ui, `@vis.gl/react-google-maps`, Zod, Vitest
- **Database**: Supabase (PostgreSQL + PostGIS)
- **Geospatial Pipeline**: Python (`uv`, `geopandas`, `rasterio`, `shapely`, `pyproj`)
- **Deployment**: Vercel

## Folder Structure

- `src/` — Next.js App Router pages, `/api/*` proxies, UI components, pure TS routing/scoring/tile modules
- `public/data/` — TTC stops and municipal washrooms JSON; `tiles/` is a gitignored local staging dir for pedestrian tiles uploaded to Supabase Storage
- `pipeline/` — Offline Python (`uv`) data ingestion, DTM slope enrichment, and tiling scripts
- `supabase/` — PostGIS SQL migrations and config
- `docs/` — Architecture Decision Records (`adr/`), dataset research (`research/`), submission notes (`submission/`)
- `scripts/` — Third-party interactive setup wizard (`setup-third-party.sh`)

## Local Development

### Prerequisites

- Node.js 22+ & `npm`
- `uv` (Python package manager)

### 1. Environment Variables

Copy `.env.example` to `.env` (or complete remaining dashboard steps with `./scripts/setup-third-party.sh`):

```bash
cp .env.example .env
```

#### Map style (hide Google's own POI icons)

The map runs with a Map ID, so the `styles` prop is ignored and basemap POIs (cafes, libraries, museums...) can only be hidden by a Cloud-based map style. Without one, those icons appear next to our numbered result pins. In the Google Cloud console (project with the Maps JavaScript API enabled):

1. **Google Maps Platform → Map Management → Map Styles → Create Style**. Pick the **JavaScript** map type, start from Standard, then in the style editor open **Points of interest** and turn it off (also check **Transit → Transit stations** if wanted). **Save → Publish**.
2. **Map Management → Create Map ID**: type **JavaScript**, map type **Vector** (or Raster), then **Save**.
3. Open that Map ID, **Map style → Associate style**, choose the style from step 1, and save.
4. Set `NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID` to this Map ID in `.env` and in the Vercel environment variables, then redeploy. For an existing Map ID, only step 3 is needed. Style changes can take a few minutes to show.

### 2. Web App (`npm`)

```bash
npm install
npm run dev
```

Verification commands:

```bash
npm run format:check && npm run typecheck && npm run lint && npm test && npm run build
```

### 3. Geospatial Pipeline (`uv`)

```bash
uv sync --directory pipeline
uv run --directory pipeline ruff check . && uv run --directory pipeline ruff format --check .
uv run --directory pipeline pytest
uv run --directory pipeline python -m levelto_pipeline
```

### 4. Finish Third-Party Setup (Browser Steps)

If provisioning from scratch, run the interactive wizard for Google Maps Studio Map ID, billing budget alerts/quotas, and Vercel deployment:

```bash
./scripts/setup-third-party.sh
```

## Known Limitations (v1)

- **Crosswalk Street Naming**: Crosswalks (`CROSSWALK = 1`) match Toronto Centreline segments by parallel proximity (within 20 m and ±20°), so a crosswalk typically inherits the street it runs alongside rather than the street it crosses.
- **Shallow-Angle Fork Names**: Paths or sidewalks diverging at shallow angles (`<= 20°`) near a roadway may match the adjacent street name from Centreline.
- **Travel Speed Assumptions**: Preset travel speeds and cost weights used for ETA estimates in `src/lib/routing/` are domain assumptions not yet empirically calibrated with wheelchair users ([docs/walk-route/routing-spec.md](docs/walk-route/routing-spec.md)).
- **1 m DTM Sub-Meter Blind Spots**: Isolated 2–3 step drops (< 0.6 m) or single curbs fall below the 1 m HRDEM LiDAR grid resolution and are supplemented by crowdsourced `User Report` entries rather than automated slope outlier detection.

## Compliance & Accessibility

- **Google Maps Platform Terms 3.2.3**: Places and Routes data are never cached/persisted in the database and are always rendered over a Google Maps basemap. Server-side proxies hide API keys and enforce daily quota caps.
- **WCAG 2.1 AA**: Full keyboard navigation, ARIA landmarks/labels, `>= 4.5:1` contrast, and colorblind-safe slope encodings (dash patterns, icons, and numeric grades).
