# RollTO

Accessible wheelchair and limited-mobility navigation web app for Toronto — built for the **Toronto Open Data Awards 2026**.

**Live App:** [https://roll-to.vercel.app/](https://roll-to.vercel.app/)

![RollTO home screen showing Toronto map and Explore nearby categories](docs/screenshots/home-explore.png)

## Mission

Help wheelchair users and people with limited mobility navigate Toronto safely and independently by combining City of Toronto Open Data pedestrian infrastructure, bare-earth terrain slope analysis, TTC accessible station & live elevator outage verification, traffic signal APS crossings, and live road restrictions.

## Features

### 1. Explore Nearby & Accessible Place Details

Discover nearby **Cafés**, **Restaurants**, **Pharmacies**, **Washrooms**, **Libraries**, and **Transit** within 1 km via the Google Places API (New) proxy (`/api/places/*`), or search any Toronto place or address. Each place card highlights wheelchair accessibility details (step-free entrance, washroom, seating, parking), estimated wheelchair travel time, hours, and one-tap directions.

![Accessible place search and details panel](docs/screenshots/place-details.png)

### 2. Slope-Aware Wheelchair Walk Routing

Plan step-free walking and rolling routes tailored to your mobility profile (`Manual wheelchair`, `Power wheelchair`, or `Mobility aid`) with configurable uphill/downhill grade limits, stairs avoidance, sidewalk preferences, and multi-stop support. Route segments use colorblind-safe slope encodings combining color, dash patterns, and numeric grade labels (`Flat 0–2%`, `Gentle 2–5%`, `Steep 5–8%`, `Very steep 8–10%`, `Inaccessible`).

![Slope-aware wheelchair walk route from Union Station to Nathan Phillips Square](docs/screenshots/walk-route-slopes.png)

### 3. Elevation Profile & Accessible Turn-by-Turn Steps

Inspect the full elevation profile along your route, including total ascent/descent and steepest segment callouts, alongside step-by-step instructions tagged with **Crosswalk** and **APS (Accessible Pedestrian Signal)** indicators and live turn-by-turn navigation.

![Elevation profile and step-by-step accessible directions](docs/screenshots/route-steps-elevation.png)

### 4. Hybrid TTC Transit + Wheelchair Walk Routing

For longer cross-town trips, RollTO pairs TTC subway, streetcar, and bus itineraries with official Open Toronto TTC GTFS wheelchair-boarding data and real-time TTC GTFS-RT elevator outage alerts, replacing every walking leg with local wheelchair A* routing.

- **Accessible transit breakdown:** Displays verified wheelchair-accessible stations, accessible entrance info, and per-leg wheelchair walk distance & max slope.

![Accessible hybrid TTC Line 1 transit route with stitched wheelchair walk legs](docs/screenshots/hybrid-transit-detail.png)

- **Inaccessible station & stair warnings:** Automatically flags transit routes that use wheelchair-inaccessible stations (such as Museum Station) or suspected stairs, while presenting a step-free walk alternative side by side.

![Hybrid transit comparison flagging an inaccessible TTC station alongside a step-free walk option](docs/screenshots/hybrid-transit-route.png)

## Architecture Overview

- **Pedestrian Network & Tiling (`pipeline/` → Supabase Storage `pedestrian-tiles`)**: Offline Python preprocessing joins Open Toronto's Pedestrian Network (87,105 edges) and Centreline with NRCan HRDEM 1 m DTM bare-earth elevation, filtered outdoor OSM `highway=steps`, OSM `bridge=*` linear deck interpolation, and Traffic Signals (APS) into 2 km × 2 km (`lat 0.018° × lng 0.025°`) static JSON tiles. Each edge is stored once in its origin node `u`'s tile (`r{row}_c{col}`), while boundary nodes carry sorted `edgeTiles` lists so the client lazy-loads adjacent tiles on demand.
- **Pure Client/Edge Routing (`src/lib/routing/`)**: Zero-DOM directional A* and minimax routing computes mobility-preset-aware routes (`manual`, `power`, `mobility_aid`) over in-memory static tiles (bounded by a 2,000 m detour ellipse) — enabling instant zero-API re-routing when grade limits or preferences change.
- **Hybrid TTC Transit Stitching (`POST /api/routes/transit` + `src/lib/ttc/`)**: Queries Google Routes API v2 (`TRANSIT` mode, Essentials `X-Goog-FieldMask`), joins platform-level (`location_type=0`) accessibility from Open Toronto's merged TTC GTFS (`completegtfs.zip`) and live elevator outages from TTC's official GTFS-RT accessibility feed, and stitches every `WALK` leg with local wheelchair A*.
- **Live Road Work & Quota Protection (`src/app/api/*` + `supabase/`)**: Integrates Open Toronto Road Restrictions (`/api/road-work`), enforces server-side API quota caps on Google Places/Routes proxies, and prepares Supabase PostgreSQL + PostGIS for crowdsourced barrier reports.

## Open Data Sources

- **City of Toronto Open Data (`open.toronto.ca`)**:
  - Pedestrian Network (87,105 segments) & Toronto Centreline
  - Merged TTC Routes and Schedules (`completegtfs.zip`, platform-level `wheelchair_boarding` & station entrances)
  - TTC GTFS-RT Accessibility Alerts (real-time elevator outages)
  - Road Restrictions (live construction closures)
  - Traffic Signals Tabular (APS crossings)
- **External Open Data**:
  - Natural Resources Canada HRDEM 1 m DTM (bare-earth terrain elevation)
  - OpenStreetMap filtered `highway=steps`, `bridge=*`, and `railway=subway_entrance`

- **Open Data Architecture & Processing Guide** (code-verified): [docs/open-data.md](docs/open-data.md)
- **Initial Dataset Audit**: [docs/research/open-toronto-datasets.md](docs/research/open-toronto-datasets.md)

## Tech Stack

- **Frontend & API Routes**: Next.js (App Router), TypeScript, Tailwind CSS v4, shadcn/ui, `@vis.gl/react-google-maps`, Lucide icons, Zod, Vitest
- **Database & Tile Storage**: Supabase (PostgreSQL + PostGIS, Storage bucket `pedestrian-tiles`)
- **Geospatial Pipeline**: Python (`uv`, `geopandas`, `rasterio`, `shapely`, `pyproj`)
- **Deployment**: Vercel ([https://roll-to.vercel.app/](https://roll-to.vercel.app/))

## Folder Structure

- `src/` — Next.js App Router pages, `/api/*` proxies, UI components, pure TS routing/scoring/tile/transit modules
- `public/data/` — Local static data fallback; `tiles/` is a gitignored local staging directory for pedestrian tiles uploaded to Supabase Storage
- `pipeline/` — Offline Python (`uv`) data ingestion, DTM slope enrichment, TTC GTFS preprocessing, and tiling scripts
- `supabase/` — PostGIS SQL migrations and config
- `docs/` — Architecture Decision Records (`adr/`), dataset research (`research/`), routing specs (`walk-route/`), and README screenshots (`screenshots/`)
- `scripts/` — Third-party interactive setup wizard (`setup-third-party.sh`)

## Local Development

### Prerequisites

- Node.js 22+ & `npm`
- `uv` (Python package manager)

### 1. Environment Variables

Copy `.env.example` to `.env` (or complete dashboard setup with `./scripts/setup-third-party.sh`):

```bash
cp .env.example .env
```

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
- **1 m DTM Sub-Meter Blind Spots**: Isolated 2–3 step drops (< 0.6 m) or single curbs fall below the 1 m HRDEM LiDAR grid resolution and are planned to be supplemented by crowdsourced barrier reports rather than automated slope outlier detection.

## Compliance & Accessibility

- **Google Maps Platform Terms 3.2.3**: Places and Routes responses are never cached or persisted in the database (`cache: "no-store"`) and are always rendered over a Google Maps basemap. Server-side proxies hide API keys and enforce daily quota caps.
- **WCAG 2.1 AA**: Full keyboard navigation, skip links, ARIA landmarks/labels, `>= 4.5:1` contrast, and colorblind-safe slope encodings (dash patterns, icons, and numeric grades).
