# Open Data Architecture & Processing Guide

This document describes how **RollTO** acquires, cleans, enriches, validates, publishes, and consumes open data across its offline geospatial pipeline (`pipeline/`) and live Next.js runtime (`src/`). Every endpoint, schema, threshold, and fallback behavior documented here reflects the current codebase as ground truth.

---

## 1. Architecture Overview

RollTO combines **eight active open data sources** (six from City of Toronto Open Data / TTC, one from Natural Resources Canada, and one OpenStreetMap Overpass query covering steps, bridges, and subway entrance nodes) across two execution tiers:

1. **Offline Preprocessing Tier (`pipeline/` -> Supabase Storage bucket `pedestrian-tiles`)**: Transforms municipal pedestrian geometry, bare-earth LiDAR elevation, street centrelines, accessible pedestrian signals, OpenStreetMap stairs/bridges, and merged TTC GTFS schedules into static, versioned JSON artifacts served over HTTPS (`NEXT_PUBLIC_TILES_BASE_URL`).
2. **Live Runtime Tier (`src/app/api/*` & `src/lib/*`)**: Lazily loads static pedestrian tiles in the browser for zero-API wheelchair routing, polls City of Toronto Road Restrictions for sidewalk construction detours, and enriches Google Routes API v2 transit responses server-side with TTC static GTFS accessibility and live TTC GTFS-RT elevator outage alerts.

```mermaid
flowchart TB
  subgraph Offline["Offline Pipeline (Python / uv)"]
    OT1["Open Toronto CKAN\nPedestrian Network + Centreline + Traffic Signals"]
    HRDEM["NRCan HRDEM 1m DTM\nSTAC API + Windowed COGs"]
    OSM["OSM Overpass API\nsteps, bridge=*, subway_entrance"]
    TTC_ZIP["Open Toronto CKAN\nMerged TTC GTFS (completegtfs.zip)"]

    PED_BUILD["levelto_pipeline\nTopology, Bridge Z, 5m Grade,\nStairs, APS, Overrides, QA"]
    TTC_BUILD["levelto_pipeline.ttc\nPlatform WB, Entrances, Patterns"]

    OT1 --> PED_BUILD
    HRDEM --> PED_BUILD
    OSM --> PED_BUILD
    TTC_ZIP --> TTC_BUILD
  end

  subgraph Storage["Supabase Storage (pedestrian-tiles)"]
    TILES["index.json + r{row}_c{col}.json\n(2km x 2km static tiles)"]
    TTC_JSON["ttc/stops.json, ttc/patterns.json,\nttc/manifest.json"]
  end

  subgraph LiveOpen["Live Municipal & Transit Feeds"]
    RW["City of Toronto\nRoad Restrictions v3 JSON"]
    RT["TTC GTFS-RT\nAccessibility Alerts Protobuf"]
  end

  subgraph Runtime["RollTO Web App (Next.js)"]
    API_RW["GET /api/road-work\n(10m server cache)"]
    API_TR["POST /api/routes/transit\n(Google Routes v2 + TTC enrich)"]
    CLIENT["Browser Client\nsrc/lib/routing/* (Pure TS A* + Hybrid Stitcher)"]
  end

  PED_BUILD -->|upload_tiles.py| TILES
  TTC_BUILD -->|upload_ttc.py| TTC_JSON

  TILES -->|Lazy HTTP fetch| CLIENT
  RW --> API_RW --> CLIENT
  TTC_JSON -->|1h TTL cache| API_TR
  RT -->|2m TTL cache| API_TR
  API_TR --> CLIENT
```

### Active Open Data Inventory

| #   | Dataset                                    | Publisher                        | Identifier / Endpoint                                                                                                                                      | Format                           | Tier              | Refresh / Cache Strategy                                                      | Primary Role                                                                                                                |
| --- | ------------------------------------------ | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | ----------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| 1   | **Pedestrian Network**                     | City of Toronto Open Data        | CKAN slug `pedestrian-network`                                                                                                                             | GPKG (fallback GeoJSON/JSON/SHP) | Offline           | Cached in `pipeline/raw/open_toronto/`; rebuilt on demand                     | Base pedestrian graph geometry, sidewalk presence, crosswalks, `PX` signal IDs, `ROAD_TYPE`                                 |
| 2   | **Toronto Centreline (TCL)**               | City of Toronto Open Data        | CKAN slug `toronto-centreline-tcl` (fallback `toronto-centreline`)                                                                                         | GPKG (fallback GeoJSON/SHP)      | Offline           | Cached in `pipeline/raw/open_toronto/`                                        | Street name matching (`LINEAR_NAME_FULL`) for pedestrian segments                                                           |
| 3   | **Traffic Signals Tabular**                | City of Toronto Open Data        | CKAN slug `traffic-signals-tabular`                                                                                                                        | CSV (fallback GPKG/JSON/GeoJSON) | Offline           | Cached in `pipeline/raw/open_toronto/`                                        | Accessible Pedestrian Signal (`AUDIBLEPEDSIGNAL`) join onto crosswalks by integer `PX`                                      |
| 4   | **HRDEM 1m DTM Mosaic**                    | Natural Resources Canada (NRCan) | STAC `https://datacube.services.geo.ca/stac/api/collections/hrdem-mosaic-1m/items`                                                                         | Cloud-Optimized GeoTIFF (COG)    | Offline           | `512x512 px` compressed `.zblk` block cache in `pipeline/raw/hrdem/`          | Bare-earth elevation (`z`) and 5 m slope (`gFwd`, `maxG`, `climbFwd`, `climbRev`)                                           |
| 5   | **OSM Steps, Bridges & Subway Entrances**  | OpenStreetMap (via Overpass API) | `overpass-api.de`, `overpass.private.coffee`, `maps.mail.ru`                                                                                               | Overpass JSON                    | Offline           | Query-hash cached in `pipeline/raw/osm/`                                      | Outdoor staircase tagging, grade-separated bridge deck interpolation, subway entrance stair exclusion                       |
| 6   | **Merged GTFS — TTC Routes and Schedules** | City of Toronto Open Data / TTC  | CKAN `merged-gtfs-ttc-routes-and-schedules` (`b811ead4-6eaf-4adb-8408-d389fb5a069c`), resource `c920e221-7a1c-488b-8c5b-6d8cd4e85eaf` (`completegtfs.zip`) | GTFS ZIP -> static JSON          | Offline -> Server | Rebuilt on demand; server memory TTL `1 hour` (`DEFAULT_STATIC_STORE_TTL_MS`) | Platform-level (`location_type=0`) `wheelchair_boarding`, station entrances (`location_type=2`), intermediate stop patterns |
| 7   | **Road Restrictions v3**                   | City of Toronto Open Data        | `https://secure.toronto.ca/opendata/cart/road_restrictions/v3?format=json`                                                                                 | JSON                             | Live              | Server memory TTL `10 min` + client memory TTL `10 min`                       | Active sidewalk-related construction work zone avoidance (`avoidRoadWork`)                                                  |
| 8   | **TTC GTFS-RT Accessibility Alerts**       | Toronto Transit Commission       | `https://gtfsrt.ttc.ca/alerts/accessibility?format=binary`                                                                                                 | GTFS-RT v2 Protobuf binary       | Live              | Server memory TTL `2 min` (`DEFAULT_GTFS_RT_TTL_MS`), `3 s` timeout           | Real-time subway/LRT station elevator outage verification                                                                   |

---

## 2. Offline Pedestrian Graph Pipeline (`pipeline/src/levelto_pipeline/`)

The offline Python (`uv`) pipeline builds static 2 km x 2 km pedestrian graph tiles and a read-only structural QA report. Entry points are `pipeline/src/levelto_pipeline/cli.py` and `pipeline/src/levelto_pipeline/build.py`.

### 2.1 Target Bounding Boxes & Coordinate Reference Systems

- **Citywide mode (`--citywide`)**: `TORONTO_CITYWIDE_BBOX = (43.58, -79.64, 43.86, -79.11)` in WGS84 degrees (`cli.py`).
- **Default pilot mode**: Two 2,000 m radius boxes centered on Bloor-Yonge (`43.6709, -79.3857`) and High Park (`43.6537, -79.4667`), computed in MTM Zone 10 and inverse-projected to WGS84 (`BBox.from_center_radius_m` in `models.py`).
- **CLI Controls**: `python -m levelto_pipeline` supports `--citywide` (mutually exclusive with repeatable `--bbox`), `--overrides <path>`, `--dtm-uri <uri>` (skips STAC query), `--force-refresh`, `--skip-fetch`, `--raw-dir`, `--out-dir`, and `--report-out`.
- **Three-CRS Strategy**:
  - **Storage & Client Interchange**: WGS84 (`EPSG:4326`).
  - **Metric Geometry & Spatial Indexing**: NAD83(CSRS) / MTM Zone 10 (`EPSG:2952`) via `pyproj.Transformer` for all lengths, buffers, bearings, 5 m polyline sampling, and 1 m T-junction snapping (`models.py`, `graph/geometry.py`).
  - **Elevation Sampling**: Reprojected on the fly from `EPSG:4326` to each COG's native CRS (falling back to `EPSG:3979`, Canada Atlas Lambert) inside `HrdemElevationSampler` (`fetch/hrdem.py`).

### 2.2 Dataset Acquisition, Filtering & Caching

#### Open Toronto CKAN Sources (`fetch/sources.py`)

`fetch_open_toronto_sources()` queries `https://ckan0.cf.opendata.inter.prod-toronto.ca/api/3/action/package_show` for three packages and selects the highest-priority downloadable resource using deterministic ranking (`_select_ckan_resource`):

1. **Format preference**:
   - `pedestrian-network`: `GPKG > GEOJSON > JSON > SHP`
   - `toronto-centreline-tcl` (fallback `toronto-centreline`): `GPKG > GEOJSON > SHP`
   - `traffic-signals-tabular`: `CSV > GPKG > JSON > GEOJSON`
2. **Resource name filtering**: For `traffic-signals-tabular`, resources containing `"beacon"` in their name or URL are explicitly excluded (even invalidating stale local caches), while resources containing `"traffic-signal"`, `"traffic_signal"`, or `"signal"` are preferred.
3. **CRS preference**: Resources with `"4326"` or `"wgs84"` in `name` (falling back to `url` only when `name` is empty) rank ahead of MTM variants.

Downloaded files and a `metadata.json` manifest are cached in `pipeline/raw/open_toronto/`. `source_updated` is computed as the maximum `YYYY-MM-DD` date across each resource's `last_modified` (falling back to package `metadata_modified`, or today's date if none are present).

When loading vector datasets (`load_raw_bundle`), `_read_geo_filtered()` expands each target bbox by **200 m**, reads intersecting rows in the file's native CRS via `geopandas.read_file(..., bbox=...)`, and reprojects to `EPSG:4326`:

- **Pedestrian Network**: Deduplicates by `OBJECTID` / `OBJECT_ID` / `ID`, explodes `MultiLineString` geometries into `"{oid}#{part_idx}"`, and extracts `SIDEWALK_DESCRIPTION`, `CROSSWALK`, `ROAD_TYPE`, and `PX`.
- **Toronto Centreline**: Filters out 11 non-walkable `FEATURE_CODE_DESC` classes (`EXCLUDED_CENTRELINE_FEATURE_DESCS`): `river`, `creek/tributary`, `hydro line`, `major railway`, `minor railway`, `major shoreline`, `minor shoreline`, `geostatistical line`, `ferry route`, `expressway`, and `expressway ramp`. Deduplicates by `CENTRELINE_ID` / `OBJECTID` / `ID` and keeps only rows with a non-empty street name (`LINEAR_NAME_FULL` / `LINEAR_NAME` / `STREET_NAME`).
- **Traffic Signals Tabular**: Reads `PX` and `AUDIBLEPEDSIGNAL` (or `audible_ped_signal`) from CSV, JSON/GeoJSON, or tabular GeoPackage.

#### NRCan HRDEM 1m DTM (`fetch/hrdem.py`)

- **STAC Discovery (`discover_hrdem_dtm_cogs`)**: Expands each bbox by **100 m** and queries `https://datacube.services.geo.ca/stac/api/collections/hrdem-mosaic-1m/items` (`limit=50`, following `rel="next"` links). Extracts `assets.dtm.href`, sorts features **newest-first** by `properties.datetime`, and deduplicates URLs so newer LiDAR surveys take precedence while older COGs act as fallback for `nodata` gaps.
- **Windowed Block Sampling (`HrdemElevationSampler`)**:
  - Opens COGs with GDAL `/vsicurl/` options (`GDAL_DISABLE_READDIR_ON_OPEN=EMPTY_DIR`, `CPL_VSIL_CURL_ALLOWED_EXTENSIONS=.tif,.tiff`, `GDAL_HTTP_MAX_RETRY=5`, `GDAL_HTTP_RETRY_DELAY=2`, `GDAL_HTTP_TIMEOUT=30`, `GDAL_HTTP_MULTIPLEX=NO`, `VSI_CACHE=FALSE`, `CPL_VSIL_CURL_NON_CACHED=/vsicurl/`).
  - Projects all query coordinates into the COG CRS, computes pixel `(row, col)` indices, and groups them into **`512 x 512 px`** spatial blocks.
  - Checks a local disk cache under `pipeline/raw/hrdem/{sha1(uri)[:12]}_b512/r{br}_c{bc}.zblk` (zlib-compressed float32 arrays prefixed with `<II` height/width header).
  - Fetches uncached blocks in parallel using `ThreadPoolExecutor(max_workers=8)` when `max_workers > 1` and `len(uncached_blocks) > 1` (falling back to sequential reads otherwise), with per-thread GDAL dataset handles and up to **5 total attempts (4 retries)** using exponential backoff `min(8.0, 2^attempt)` seconds (`1s, 2s, 4s, 8s`).
  - Iterates across COGs in newest-first order, querying subsequent COGs only for points whose value remained `None` / `nodata` / non-finite.

#### OpenStreetMap Overpass (`fetch/sources.py`)

`fetch_osm_sources()` builds a deterministic Overpass QL query for each bbox expanded by **150 m**:

```overpass
way["highway"="steps"](south,west,north,east);
way["bridge"]["bridge"!="no"](south,west,north,east);
node["railway"="subway_entrance"](south,west,north,east);
```

Resilience mechanisms built into Overpass ingestion:

- **Mirror Failover**: Rotates through three endpoints (`overpass-api.de`, `overpass.private.coffee`, `maps.mail.ru`).
- **Chunking & 2x2 Sub-splitting**: Any bbox spanning `> 0.14°` latitude or `> 0.20°` longitude (such as `--citywide`) is split into a grid of chunks (`timeout:120`), cached individually as `chunk_{hash}.json` with `1.5 s` inter-request pacing. If a chunk fails across all mirrors (including retryable HTTP `429/502/503/504` or Overpass `remark` errors containing `"runtime error"`, `"timed out"`, `"timeout"`, `"out of memory"`, or `"error"`) and spans `> 0.05°` latitude, it automatically falls back to a **2x2 quadrant sub-split** (`subchunk_{hash}.json`, `timeout:90`).
- **Deduplication & Atomic Writes**: Elements across chunks are deduplicated by `(type, id)` and written atomically via `.tmp` + `os.replace()`.

---

### 2.3 Attribute Mapping (`graph/attributes.py`)

#### Sidewalk Classification (`map_sidewalk`)

Each Pedestrian Network segment is mapped through a **7-tier priority ladder** before topology construction; returning `None` excludes the segment from the graph entirely:

| Priority | Condition                                                                                                                                                                    | Output `sw`       |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| 1        | `CROSSWALK` is truthy (`1`, `1.0`, `true`, `yes`)                                                                                                                            | `"crosswalk"`     |
| 2        | `SIDEWALK_DESCRIPTION` starts with `"roadway under development"`                                                                                                             | `None` (excluded) |
| 3        | `SIDEWALK_DESCRIPTION` contains `"both sides"`, `"city walkway"`, `"recreational trail"`, or `"laneway with sidewalk on both sides"`                                         | `"both"`          |
| 4        | `SIDEWALK_DESCRIPTION` contains `"one side"`, `"side only"` (unless starting with `"no sidewalk"`), `"partially"`, starts with `"partial"`, or starts with `"laneway with "` | `"one"`           |
| 5        | `SIDEWALK_DESCRIPTION` starts with `"no sidewalk"`                                                                                                                           | `"none"`          |
| 6        | `SIDEWALK_DESCRIPTION` contains `"laneway without any sidewalks"` or starts with `"not applicable; may be outdated"`                                                         | `"none"`          |
| 7        | `SIDEWALK_DESCRIPTION` is `"not applicable"`, `"n/a"`, or `""` **and** `ROAD_TYPE` is `"walkway"`, `"pathway"`, or `"trail"`                                                 | `"both"`          |
| Fallback | All remaining segments                                                                                                                                                       | `"none"`          |

Additionally, `trail` is set to `True` when `ROAD_TYPE` (case-insensitive) equals `"trail"`, and `laneway` is set to `True` when `ROAD_TYPE` equals `"laneway"` (`graph/topology.py`).

#### Accessible Pedestrian Signals (`build_aps_px_set`)

`build_aps_px_set()` collects every positive integer `PX` ID from Traffic Signals Tabular where `AUDIBLEPEDSIGNAL` is truthy (`1`, `1.0`, `true`, `yes`), handling numeric and float-string values like `"1234.0"` via `parse_px_int()`. An edge gets `aps = True` if and only if `sw == "crosswalk"` and its parsed integer `px` is in `aps_px_set` (`build.py`).

#### Street Naming (`CentrelineIndex.match_street_name`)

Because the Pedestrian Network does not carry street names on every segment, `CentrelineIndex` builds an MTM10 `STRtree` over filtered Toronto Centreline geometries and matches each pedestrian edge to the closest parallel street centerline:

- Searches within **`20.0 m`** (`CENTRELINE_MATCH_RADIUS_M`) using `dwithin`.
- Computes the local axial bearing of each candidate centerline (between projected `u` and `v`, or a `±5 m` tangent around the midpoint projection when `|d_v - d_u| <= 1.0 m`) and rejects candidates differing by more than **`20.0°`** (`CENTRELINE_MAX_ANGLE_DIFF_DEG`).
- Requires midpoint distance `<= 20.0 m` and selects the candidate minimizing `(mean_dist(u, mid, v), angle_diff)`.
- Fallback name when no centerline matches: `"crosswalk"` for crosswalks, `"path"` otherwise.

---

### 2.4 Topology, Grade-Separated Bridges & T-Junction Splitting (`graph/topology.py`, `graph/bridges.py`)

`build_topology()` runs in three passes over MTM10 geometries (discarding degenerate segments `<= 0.01 m`):

1. **Pass 1 — Coordinate Quantization & Bridge Pre-Matching**:
   - All polyline vertices are quantized to `1e-6°` (~0.1 m).
   - Each segment is matched against `BridgeIndex` (OSM `bridge=*` ways excluding `bridge` in `{"", "no", "false", "0"}`, `area=yes`, closed rings, and chords `<= 0.5 m`).
   - **Full bridge match (`match_segment_bridge`)**: Samples the segment every `2.0 m` (`BRIDGE_SAMPLE_STEP_M`); matches if `>= 80%` (`BRIDGE_MIN_FRACTION`) of samples lie within `4.0 m` (`BRIDGE_BUFFER_M`) of a bridge centerline whose local bearing is within `20.0°` (`BRIDGE_MAX_ANGLE_DIFF_DEG`).
   - **Partial bridge match (`match_partial_bridge`)**: For segments `>= 10.0 m` not fully matched, matches a parallel bridge (`<= 20.0°`) when at least `5` samples (`BRIDGE_PARTIAL_MIN_SAMPLES`) lie within `4.0 m` and either `>= 25%` of samples fall inside or buffered intersection length is `>= 10.0 m`. Partial bridge matching runs in Pass 1 for crossing isolation and is re-run in `build.py` on post-split `working_segments` (where edges touching a `:bridge` node also enter `partial_bridge_by_edge`).

2. **Pass 2 — Grade-Separated Crossing Isolation**:
   - Bare 2D coordinate quantization would accidentally fuse an overpass deck with an underpass street crossing beneath it.
   - For every quantized vertex inside an elevated bridge's interior span (`0.1 m < proj_m < length_m - 0.1 m`, where `separates_layers` is `True` — all bridges except `bridge=boardwalk` without a positive `layer`), incident segments are partitioned into **deck-aligned** (`<= 25.0°` of bridge tangent, `BRIDGE_CROSSING_ALIGN_DEG`) and **non-aligned** (crossing underneath).
   - Deck-aligned endpoints receive a distinct `:bridge` node key (`"{lat:.6f},{lng:.6f}:bridge"`) while non-aligned endpoints remain on the ground layer (`"{lat:.6f},{lng:.6f}"`) in two cases: **Case 1** (through-deck pair meets non-aligned underpass edges, requiring either a deck-aligned full bridge match `any_fb` or a partial bridge match `any_pb` paired with a through-underpass pair) and **Case 2** (pure mid-span bridge vertex with no non-aligned edges, requiring `any_fb` or `any_pb` with a through-deck pair).
   - Global node IDs are deterministic hashes: `"n" + sha1(key)[:10]`.

3. **Pass 3 — 1 m Dead-End T-Junction Snapping & Splitting**:
   - Finds degree-1 (dead-end) endpoints and searches for the nearest same-layer segment (`:bridge` never merges or splits with ground) within **`1.0 m`** (`T_JUNCTION_SNAP_M`).
   - If the projection falls within **`0.05 m`** (`ENDPOINT_SNAP_TOL_M`) of the target segment's `u` or `v`, the dead-end remaps directly onto that endpoint (breaking ties between facing degree-1 endpoints deterministically via `nid > target_endpoint_id`).
   - Otherwise, interior hits on a target segment are clustered within **`0.1 m`** (`SPLIT_MERGE_TOL_M`), materialized as new split nodes, and the target segment is split into sub-edges with IDs `"{object_id}:{idx}"`. Unused nodes are pruned.

---

### 2.5 Bare-Earth Elevation, Bridge Deck Interpolation & Grade Metrics (`build.py`, `graph/geometry.py`, `graph/bridges.py`)

1. **Batch DTM Sampling**: Every segment is sampled every **`5.0 m`** (including endpoints) in MTM10. All node coordinates, 5 m segment samples, and bridge abutment probe coordinates are combined into a single `elevation_sampler.sample()` batch call.
2. **NoData Filling**: Missing (`None` / non-finite) elevation samples along a segment are filled by distance-weighted linear interpolation between adjacent valid samples, clamping leading/trailing gaps to the nearest valid sample (or `0.0` if every sample is missing).
3. **Raw Grade Metrics (`compute_grade_metrics`)**:
   - Signed average grade (`u -> v`): $\text{gFwd} = \frac{z_v - z_u}{\text{length\_m}} \times 100$
   - Peak grade across 5 m sub-intervals: $\text{maxG} = \max_i \left(\left|\frac{\Delta z_i}{\Delta s_i}\right| \times 100\right)$
   - Cumulative 5 m ascent/descent: `climbFwd` (sum of positive $\Delta z_i$) and `climbRev` (sum of $|\text{negative } \Delta z_i|$)
4. **Bridge Deck Linear Interpolation**:
   - Because bare-earth DTMs remove bridge decks, raw DTM elevations along bridges plunge into ravines or underpasses.
   - For each bridge, RollTO probes the DTM outward along the bridge tangent at **`0.0 m`, `3.0 m`, and `6.0 m`** (`ABUTMENT_PROBE_OFFSETS_M`) beyond both the start and end abutments, taking `max(valid_probes)` at each abutment (`z_start`, `z_end`).
   - Bridge-matched nodes receive linearly interpolated deck elevation `z_start + t * (z_end - z_start)` where `t = clamp(proj_m / bridge.length_m, 0, 1)`. Partial-bridge edges never overwrite nodes that also have non-bridge incident edges (`non_bridge_incident` guard).
   - For any edge touching a bridge (full match, partial match, or `:bridge` endpoint), every 5 m sample within `4.0 m` of an incident bridge replaces its raw DTM reading with the interpolated deck elevation before recomputing `gFwd`, `maxG`, `climbFwd`, and `climbRev`. Non-bridge edges whose endpoint node elevation changed have `gFwd` recomputed from updated `z_u` / `z_v`.

---

### 2.6 Outdoor Staircase Detection (`graph/stairs.py`)

OSM `highway=steps` ways include many indoor mall/building stairs, subway station stairs, and escalators that would cause false positives on adjacent surface sidewalks. `StairsIndex` applies two filtering stages:

1. **Tag & Subway-Entrance Filtering (`is_outdoor_public_stairs`, `build_stairs_index`)**:
   - Rejects any way with truthy `indoor`, `tunnel`, or `conveying`; negative or range `level`/`layer` (e.g., `-1`, `0;1`, `0-1`); `location` in `{"underground", "indoor"}`; or `access=private`.
   - Rejects stairs of length `<= 30.0 m` (`SUBWAY_ENTRANCE_MAX_STAIR_LEN_M`) located within `3.0 m` (`SUBWAY_ENTRANCE_EXCLUDE_DIST_M`) of any OSM `railway=subway_entrance` node.
2. **Parallel Overlap & Road-Type-Asymmetric Matching (`StairsIndex.match`)**:
   - Crosswalks (`sw == "crosswalk"`) and segments `< 1.0 m` are never marked as stairs.
   - Buffer width adapts by `ROAD_TYPE`: **`3.0 m`** for street classes (`major arterial`, `minor arterial`, `collector`, `local`), **`4.0 m`** for `laneway`, and **`5.0 m`** for pedestrian paths/other.
   - Clips the stair geometry against a **flat-capped** buffer of the segment (`cap_style="flat"` so stairs past intersections are not counted), subdivides clipped segments into `<= 2.0 m` chunks, and accumulates `overlap_m` only for chunks within **`45.0°`** (`STAIRS_MAX_ANGLE_DIFF_DEG`) of the local segment bearing.
   - Let `ov = overlap_m`, `cov = ov / stair_len`, and `edge_ratio = ov / seg_len`:
     - **Non-street segments**: matched if `(ov >= 1.0 m and cov >= 0.50)` OR `(ov >= 5.0 m and (|gFwd| >= 3.0% or maxG >= 8.0%))`.
     - **Street-class segments**: requires `base_ok = (ov >= 5.0 m and cov >= 0.50) or (ov >= 1.0 m and cov >= 0.70)`, **and**:
       - On bridges (`is_bridge`): `edge_ratio >= 0.40`.
       - Off bridges: `edge_ratio >= 0.40` OR `|gFwd| >= 5.0%` OR `(maxG >= 15.0% and edge_ratio >= 0.20)`.

---

### 2.7 Declarative Overrides & 7-Category Structural QA (`graph/overrides.py`, `graph/sanity.py`)

#### Audited Spatial + Bearing Overrides (`--overrides`)

When manual corrections are needed (e.g., a known bridge or staircase anomaly verified via open imagery or field survey), `apply_overrides()` applies Pydantic-validated rules (`OverrideRule`, `extra="forbid"`):

- **Stable Spatial Keys Only**: Rules match by `bbox` and/or `(center_lat, center_lng, radius_m=15.0)`, optional axial `bearing_deg` (`±20.0°` default), and optional `street_name`. Volatile `OBJECTID` or `edge_id` matchers are forbidden by schema.
- **Terms-of-Service Guard**: `_FORBIDDEN_SOURCE_PATTERN` automatically rejects override rules whose `source` references Google Street View (`gsv`, `street view`), Google Maps/Earth, or Photorealistic 3D Tiles to preserve Google Maps Platform Terms 3.2.3 compliance.
- **Neighbor Consistency**: When an override updates `z_u` or `z_v`, `gFwd` is recomputed on neighboring edges sharing those nodes unless those edges had an explicit `g_fwd` patch.

#### Read-Only 7-Category Sanity Check Report (`generate_sanity_report`)

Every tile build writes a read-only QA report (`pipeline/raw/sanity-report.json` by default, outside `--out-dir`) covering seven categories without mutating graph output:

| #   | Report Key                     | Trigger Criteria                                                                                                                  |
| --- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `highGradeOutliers`            | Non-stairs edge with `                                                                                                            | gFwd | > 10.0%`, OR sidewalk edge (`sw`in`{"both", "one"}`) with `                                           | gFwd      | > 8.33%` |
| 2   | `peakGradeSpikes`              | `maxG > 25.0%` while `                                                                                                            | gFwd | <= 5.0%`, OR sawtooth excess `(climbFwd + climbRev) -                                                 | z_v - z_u | > 3.0 m` |
| 3   | `bridgeClusterAudit`           | Every full or partial bridge-matched edge, storing both pre-interpolation DTM metrics (`preBridge`) and post-interpolation values |
| 4   | `unmatchedNearBridgeSteep`     | Non-full-bridge edge within `25.0 m` of any OSM bridge with `                                                                     | gFwd | > 6.0%`or`maxG > 12.0%`                                                                               |
| 5   | `bridgeAbutmentSteepNeighbors` | 1-hop non-bridge edge touching a full-bridge endpoint with `                                                                      | gFwd | > 8.33%`                                                                                              |
| 6   | `overrideAudit`                | Match count, matched edge IDs, and `stale` flag (`matchCount == 0`) for every override rule                                       |
| 7   | `stairsAudit`                  | Any `stairs=True` edge that is flat (`                                                                                            | gFwd | < 3.0%`and`maxG < 5.0%`), street-class, bridge-matched, or `len >= 40.0 m`with`overlap_m / len < 25%` |

---

### 2.8 Static Tile Partitioning, Schema & Publishing (`tiling/tile_writer.py`, `scripts/upload_tiles.py`)

- **Grid Geometry**: `TILE_LAT_DEG = 0.018°`, `TILE_LNG_DEG = 0.025°` (~2 km x 2 km at Toronto's latitude). Origin defaults to `(min(min_lat), min(min_lng))` rounded to 6 decimal places (`43.58, -79.64` for `--citywide`).
- **Tile ID Formula**:
  ```text
  row = floor((lat - origin_lat) / 0.018 + 1e-12)
  col = floor((lng - origin_lng) / 0.025 + 1e-12)
  tileId = "r{row}_c{col}"
  ```
- **U-Only Edge Placement & Boundary Propagation**:
  - Every edge is placed in **exactly one tile** — the tile containing its start node `u` — eliminating edge duplication across tiles.
  - Both endpoint nodes (`u` and `v`) are copied into that tile's `nodes` map.
  - Any node incident to edges stored in **2 or more tiles** receives a sorted `edgeTiles: string[]` array so the client A* router knows all tiles holding its outgoing/incoming edges.
- **Serialization & Precision**:
  - `lat`, `lng`, and `pts` coordinates are rounded to **6 decimal places**; `z`, `len`, `gFwd`, `maxG`, `climbFwd`, and `climbRev` are rounded to **2 decimal places**.
  - `r{row}_c{col}.json` files use compact JSON (`separators=(",", ":")`); `index.json` uses 2-space indented JSON with `version: "{source_updated}+{build_date}"`.
  - `GraphNode.bench` is reserved in the schema and unpopulated in v1.

#### Tile v1 JSON Schema (`models.py` / `src/lib/routing/types.ts`)

```json
// index.json
{
  "version": "2026-11-28+2026-11-30",
  "origin": { "lat": 43.58, "lng": -79.64 },
  "tileSizeDeg": { "lat": 0.018, "lng": 0.025 },
  "tiles": {
    "r0_c3": { "nodes": 142, "edges": 167, "bytes": 53164 }
  }
}

// r{row}_c{col}.json
{
  "tileId": "r5_c10",
  "nodes": {
    "n0123456789": { "lat": 43.6532, "lng": -79.3832, "z": 85.4, "edgeTiles": ["r5_c10", "r5_c11"] }
  },
  "edges": [
    {
      "id": "123456:0",
      "u": "n0123456789",
      "v": "n9876543210",
      "len": 42.5,
      "name": "Yonge St",
      "sw": "both",
      "gFwd": 1.85,
      "maxG": 3.2,
      "climbFwd": 0.82,
      "climbRev": 0.04,
      "stairs": false,
      "aps": false,
      "trail": false,
      "laneway": false,
      "pts": [[43.6532, -79.3832], [43.65358, -79.3832]]
    }
  ]
}
```

#### Atomic Upload to Supabase Storage (`pipeline/scripts/upload_tiles.py`)

`upload_tiles.py` publishes staged local tiles (`public/data/tiles/`, gitignored) to the public Supabase Storage bucket `pedestrian-tiles` using `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (read from `.env` + process environment):

1. Uploads all `r{row}_c{col}.json` files concurrently (`--workers 6`, `x-upsert: true`, `cache-control: 3600`, up to 3 exponential-backoff retries on 5xx/network errors).
2. Aborts without updating `index.json` if any tile upload fails.
3. Uploads `index.json` **last** (`cache-control: 60`) for atomic client cutover.
4. With `--prune`, lists existing `r{row}_c{col}.json` objects (paginated by 1,000) and deletes orphaned tiles not present in the new build in batches of 500.

---

## 3. Offline TTC Static GTFS Pipeline (`pipeline/src/levelto_pipeline/ttc/`)

To keep server cold starts fast and avoid bundling a ~68 MB GTFS archive in serverless deployments, `levelto_pipeline.ttc` extracts three compact static JSON files from Open Toronto's official merged TTC GTFS archive (`completegtfs.zip`).

### 3.1 Acquisition (`ttc/fetch.py`)

Queries Open Toronto CKAN package `merged-gtfs-ttc-routes-and-schedules` (fallback package ID `b811ead4-6eaf-4adb-8408-d389fb5a069c`) and selects resource `c920e221-7a1c-488b-8c5b-6d8cd4e85eaf` (`completegtfs.zip`, fallback ZIP resource with `"completegtfs"` in its name or URL). Caches the ZIP and `metadata.json` atomically under `pipeline/raw/ttc/`. The CLI (`python -m levelto_pipeline.ttc`) accepts mutually exclusive `--gtfs-zip <path>`, `--force-refresh`, or `--skip-fetch`, plus `--raw-dir` and `--out-dir`.

> **Why Merged GTFS instead of the legacy `ttc-routes-and-schedules` package?**
> As documented in [ADR-0004](adr/0004-ttc-gtfs-and-elevator-outage-integration.md), the legacy feed lacks `parent_station` links and `location_type=2` station entrances, and contains outdated `wheelchair_boarding=2` flags on 17 accessible subway platforms (e.g., Greenwood).

### 3.2 Extraction & Upstream Bug #1 Defense (`ttc/extract.py`)

`extract_ttc_gtfs()` streams CSV members directly out of `completegtfs.zip` and emits `stops.json`, `patterns.json`, and `manifest.json` (`schemaVersion: 1`):

- **Critical Upstream Data Bug Defense (Parent Station `wheelchair_boarding`)**:
  - In `completegtfs.zip`, `location_type=1` parent station rows erroneously set `wheelchair_boarding=1` for all stations — including wheelchair-inaccessible subway stations.
  - `_extract_stops()` **intentionally ignores and never stores `wheelchair_boarding` on `location_type=1` parent rows**. Accessibility codes (`0` unknown, `1` accessible, `2` not accessible) are extracted exclusively from **`location_type=0`** platform/stop rows (and stored separately on `location_type=2` entrance rows).
- **Station Entrances (`location_type=2`)**:
  - Linked to their `parent_station` entry in `stops.json`.
  - Excludes generic uninformative labels (`"entrance"`, `"exit"`, `"entrance/exit"`, `"exit/entrance"`) and deduplicates by `(name.lower(), round(lat, 5), round(lng, 5))`.
  - Exposed purely as informational metadata (`entrances[]`); walk-leg endpoints are **not** automatically snapped to `location_type=2` rows because stair-only entrances cannot be reliably distinguished from elevator entrances.
- **Route Patterns (`patterns.json`)**:
  - Groups `routes.txt`, `trips.txt`, and `stop_times.txt` by uppercase `route_short_name`.
  - Deduplicates trip stop sequences by `(direction_id, ordered stopIds)` and unions distinct `trip_headsign` values per pattern, sorted longest-pattern-first.
- **Feed Metadata (`manifest.json`)**:
  - Captures `feedVersion`, `feedStartDate`, `feedEndDate` from `feed_info.txt` (falling back to min `start_date` / max `end_date` from `calendar.txt`), plus counts of `parents`, `stops`, `entrances`, `routes`, `patterns`, and `subwayInaccessibleStops`.
- **Cross-Source Name Normalization (`normalize_stop_name`)**:
  - Identical logic in Python (`ttc/extract.py`) and TypeScript (`src/lib/ttc/normalize.ts`): lowercases, replaces `&` with `and`, strips `towards ...`, strips directional/line/subway `platform` suffixes, strips `subway station` / `station`, replaces non-alphanumeric punctuation with spaces, and collapses whitespace.

### 3.3 Atomic Upload (`pipeline/scripts/upload_ttc.py`)

Uploads `ttc/stops.json` and `ttc/patterns.json` first (`cache-control: 3600`, `x-upsert: true`), and `ttc/manifest.json` **last** (`cache-control: 60`) into the `ttc/` prefix of the `pedestrian-tiles` Supabase Storage bucket, authenticating with `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (from `.env` + process environment).

---

## 4. Live Runtime Open Data Integration (`src/`)

### 4.1 Browser-Side Pedestrian Tile Loading & Wheelchair A* Routing

Modules: `src/lib/tiles/http.ts`, `src/lib/tiles/tile-source.ts`, `src/lib/routing-client/tileSource.ts`, `src/lib/routing/graph.ts`, `src/lib/routing/route-walk.ts`, `src/lib/routing/presets.ts`, `src/lib/routing/route-options.ts`.

- **Singleton Page Cache**: `getSharedTileSource()` loads `{NEXT_PUBLIC_TILES_BASE_URL}/index.json` once per page session; `createTileSource()` caches fetched `GraphTile` JSON objects in a `Map` and coalesces duplicate in-flight fetches. Failed index loads reset the promise so subsequent attempts retry.
- **Preload + Lazy Boundary Expansion ([ADR-0002](adr/0002-lazy-tile-loading-in-astar.md))**:
  1. `preloadWorkingGraph()` fetches all indexed tiles intersecting the origin-destination bounding box padded by **`500 m`** (`PRELOAD_MARGIN_M`).
  2. Each tile edge is expanded into two `DirectedEdge`s: forward (`gradePct = gFwd`, `climbM = climbFwd`, `descentM = climbRev`) and reverse (`gradePct = -gFwd`, `climbM = climbRev`, `descentM = climbFwd`).
  3. Origin and destination snap to the nearest edge within **`100 m`** (`DEFAULT_SNAP_RADIUS_M`), splitting snapped edges temporarily via virtual nodes (`__snap_origin`, `__snap_dest`) with linearly interpolated `z` without mutating cached tiles.
  4. During A* expansion (`expandNodeWithinCap`), if a boundary node lists unloaded tiles in `edgeTiles`, `ensureNodeEdgeTilesLoaded()` fetches and merges them before reading adjacency. Expansion is bounded by a detour ellipse:
     $$\text{haversine}(\text{origin}, n) + \text{haversine}(n, \text{destination}) \le \text{haversine}(\text{origin}, \text{destination}) + 2000\text{ m}$$
- **How Open Data Attributes Drive Routing Cost, Warnings & Steps**:
  - **Slope Hard-Cut Policy ([ADR-0001](adr/0001-grade-limit-and-stairs-policy.md))**: Edges whose signed average `|gradePct|` exceeds the grade limit (default `10%`, clamped to `[0, 10]`, or separate directional `maxUpPct` / `maxDownPct` in `RouteOptions`) are excluded (`null` cost). The 5 m peak `maxG` never hard-cuts an edge; instead it emits an informational `PEAK_GRADE` warning when `|gradePct| <= gradeLimitPct < maxG`.
  - **Preset Speeds & Penalties (`presets.ts`, `route-options.ts`)**:
    - Base cost (`computeRecommendedEdgeCost()`): `(len / getSpeedMs(preset, gradePct)) * (1 + flatnessWeight * (|gradePct| / 10)^1.4)` where `flatnessWeight` is `2.2` (`manual`), `1.2` (`power`), or `1.8` (`mobility_aid`).
    - Base infrastructure multipliers from Pedestrian Network attributes: `laneway` (`× 1.2`), non-laneway `sw === "none"` (`× 1.5`), and `trail` (`× 1.1`), followed by additive penalties: `stairs` adds `600 s` (`manual`), `900 s` (`power`), or `360 s` (`mobility_aid`), and non-APS crosswalks (`sw === "crosswalk" && !aps`) add `20 s` for `mobility_aid` (`0 s` for `manual`/`power`).
    - `RouteOptions` (`optionEdgeCost()` in `route-options.ts`): `avoidStairs: true` (default) hard-blocks `stairs` edges, and `maxUpPct`/`maxDownPct` enforce directional grade cutoffs. Preference modes then transform `base`: `prefer: "sidewalk"` (default) multiplies the full `base` by `× 4` on **any** `sw === "none"` edge (including laneways); `prefer: "gentle"` multiplies `base` by `1 + |gradePct| / 5`; and `prefer: "shortest"` returns `edge.len` directly (bypassing preset speeds/weights while still enforcing `avoidStairs`, `maxUpPct`/`maxDownPct`, and `ROAD_WORK_PENALTY`).
  - **Minimax Failure Diagnostic**: When recommended A* finds no passable path, `findMinimaxDiagnostic()` runs a bottleneck-grade search to report `minRequiredGradePct` and the specific steep streets blocking the route (`UNROUTABLE_UNDER_PRESET`).
  - **Elevation Profile, Warnings, Steps, Comparison & Nearby Ranking**:
    - `buildElevationProfile()` (`elevation.ts`) linearly interpolates node `z` along polyline vertices, and `routeWalk()` computes route `totalClimbM`/`totalDescentM` from per-edge net `(gradePct / 100) * len` so 5 m DEM micro-noise does not inflate climb totals on flat streets.
    - `classifySlopeTier()` (`presets.ts`) maps `|gradePct|` into 5 tiers (`flat`, `gentle`, `steep`, `very_steep`, `inaccessible`), rendered with colorblind-safe dash patterns and numeric `%` / `"Possible stairs"` map labels (`src/components/routing/slopeStyle.ts`).
    - `buildRouteWarnings()` (`warnings.ts`) emits 6 warning codes: `SNAP_FAR` (`> 30 m`), `STAIR_SUSPECTED`, `STEEP_DOWNHILL` (downhill `gradePct < 0`: `critical` when `|gradePct| > 0.8 * gradeLimitPct`, taking precedence over `warn` at `< -5%`), `NO_SIDEWALK` (`sw === "none" && !laneway`), `PEAK_GRADE`, and `OVER_GRADE_LIMIT` (shortest mode).
    - `buildRouteSteps()` (`steps.ts`) groups segments by `>= 30°` turns, `300 m` straight splits, and crosswalk transitions, surfacing matched Centreline street names and crosswalk maneuvers; APS crossing indicators are exposed via `WalkRouteSegment.flags.apsSignal`, `summary.apsCrossingCount`, and step UI badges via `stepHasAps()` (`src/lib/routing-client/routeView.ts`).
    - Additional pure-TS consumers of the same static pedestrian tiles include `routeNearbyPlaces()` (`src/lib/routing/nearby.ts` / `useNearbyWalks()` in `src/hooks/useWalkRouting.ts`, replacing straight-line estimates when ranking nearby places), `compareWalkRoutes()` (`src/lib/routing/compare.ts`, explaining recommended-vs-shortest detours using grade/stairs/sidewalk/trail/APS/laneway flags), and `joinWalkLegs()` (`src/lib/routing/multi-stop.ts`, stitching multi-stop walk routes).

---

### 4.2 Live City of Toronto Road Restrictions (`GET /api/road-work`, `src/lib/routing/road-work.ts`)

- **Upstream Feed**: `https://secure.toronto.ca/opendata/cart/road_restrictions/v3?format=json`, fetched with `cache: "no-store"` and a **`15 s`** timeout.
- **Caching**: Because the JSON feed exceeds Next.js's 2 MB data-cache limit, `src/app/api/road-work/route.ts` caches the validated raw feed in server-instance memory for **`10 minutes`** (`TTL_MS = 600_000`), rejecting malformed feeds via `parseWorkZones()` before updating the cache. On the browser side, `getWorkZones()` (`src/lib/routing-client/getWalkRoute.ts`) caches `/api/road-work` for **`10 minutes`** and resets on error so subsequent trips retry.
- **Active Sidewalk Filtering (`parseWorkZones`)**:
  - Validates the feed's `Closure[]` array using Zod.
  - Keeps only closures that are active at `now` (`expired !== 1`, `(startTime ?? 0) <= now`, `now <= (endTime || Number.MAX_VALUE)`), whose `description` matches `/sidewalk/i`, and whose `geoPolyline` parses from Toronto's `"[lng,lat],[lng,lat]"` format into `[lat, lng][]` coordinates.
- **Spatial Matching & Routing Penalty (`runsAlongWorkZone`, `route-walk.ts`)**:
  - Only evaluated when the user enables `options.avoidRoadWork` (default `false`); results are memoized per `edgeId` within a single `routeWalk()` call.
  - Samples each candidate edge every **`5 m`** (minimum `3` samples) at interval midpoints.
  - Cheap rejection skips any work zone whose every vertex is `> 2,000 m` from the edge midpoint.
  - Counts samples projecting within **`15 m`** (`NEAR_M`) of the zone polyline. An edge is flagged as running along the work zone if **`>= 60%`** (`ALONG_SHARE`) of its samples OR **`>= 25 m`** (`ALONG_M`) of its length falls within `15 m` (preventing cross-streets touching a corner from triggering false detours).
  - Flagged edges incur an **`8×` cost penalty** (`ROAD_WORK_PENALTY = 8`) in `recommended` mode when `options` is provided, and carry `flags.roadWork = true` whenever `options.avoidRoadWork` is enabled. If `/api/road-work` fails, routing still succeeds and reports `roadWork: "unavailable"`.

---

### 4.3 Server-Side TTC GTFS + GTFS-RT Transit Enrichment (`POST /api/routes/transit`, `src/lib/ttc/`)

For single-destination trips with straight-line distance `>= 1,000 m` (`HYBRID_THRESHOLD_M` in `src/lib/routing/hybrid.ts`), the client calls `POST /api/routes/transit` alongside a companion wheelchair walk route (`resolveTripRoutes.ts`).

1. **Google Routes API v2 Query (`src/lib/google/routes.ts`)**:
   - Requests `computeRoutes` (`travelMode: "TRANSIT"`, `computeAlternativeRoutes: true`, Essentials-tier `X-Goog-FieldMask`, `cache: "no-store"`, protected by an in-memory per-server-instance UTC `300/day`, `9,000/month` quota counter in `src/lib/google/quota.ts`).
   - Never caches or stores Google responses; `enrichTransitItineraries()` clones and enriches fresh itineraries per request (filtering to legs whose `agencyName` matches `/\b(?:ttc|toronto\s+transit\s+commission)\b/i`).
2. **Static TTC Index Store (`src/lib/ttc/static-store.ts`)**:
   - Loads `stops.json` and `patterns.json` from `{NEXT_PUBLIC_TILES_BASE_URL}/ttc/` (`5 s` timeout), or falls back to reading `public/data/ttc/` from disk when `NEXT_PUBLIC_TILES_BASE_URL` is unset.
   - Validates `schemaVersion === 1`, precomputes `routeStopIds: Map<routeShortName, Set<stopId>>`, caches successful (`status === "OK"`) loads for **`1 hour`** (`DEFAULT_STATIC_STORE_TTL_MS = 3_600_000`), and coalesces concurrent in-flight loads.
   - Fail-safe: if static loading fails, itineraries are returned unenriched (`accessibility: "unknown"`).
3. **Live GTFS-RT Elevator Alerts (`src/lib/ttc/gtfs-rt.ts`, `src/lib/ttc/gtfs-rt-decoder.ts`)**:
   - Only queried when at least one matched TTC stop in the response has a `parentStationId` (subway, LRT, or station terminal).
   - Fetches `https://gtfsrt.ttc.ca/alerts/accessibility?format=binary` with `cache: "no-store"`, **`3 s` timeout**, **`2-minute` TTL cache** (`DEFAULT_GTFS_RT_TTL_MS = 120_000`), and in-flight coalescing.
   - Decoded by a zero-dependency Protobuf wire-format decoder (`decodeGtfsRtFeedMessage`) extracting `FeedHeader.timestamp` and non-deleted `Alert` records (`active_period`, `informed_entity`, `cause`, `effect`, English-preferred `header_text`).
   - **Upstream Bug #2 Defense (Substring False Positives & Escalator Noise)**:
     - Keeps only alerts matching `/\belevator\b/i` on `headerText` (excluding escalator-only alerts).
     - Extracts the `<Station>:` prefix before the first colon (`extractStationPrefix`), normalizes it via `normalizeStopName()`, and expands official TTC station aliases (`STATION_ALIAS_MAP` in `normalize.ts`: `dundas <-> tmu`, `eglinton west <-> cedarvale`, `bloor`/`yonge <-> bloor yonge`, `sheppard <-> sheppard yonge`, `st george <-> saint george`).
     - Cross-checks every `informedEntity.stopId` by resolving its `parent_station` in `stops.json` (accepting either a direct key in `stops.parents` or a child stop's `parentStationId`) and verifying that the parent station's aliases intersect the `<Station>:` prefix aliases — discarding substring false tags such as `Finch:` attaching to `Jane and Finch` or `Museum:` attaching to `Aga Khan Park & Museum`.
     - Matches alerts against the leg's stop timestamp (`departureStop.timeIso` / `arrivalStop.timeIso`, falling back to `now`) using `activePeriods` (`0` means unbounded start/end; an empty `activePeriods` array is treated as always active).
4. **3-Tier Stop Matching (`src/lib/ttc/enrich.ts`)**:
   - Route candidates are extracted from Google `shortName` / `name` (e.g., `"Line 1"` -> `"1"`, `"504A"` -> `"504A"`, `"504"`).
   - Search radius is **`300 m`** for subway/LRT legs (`SUBWAY_RADIUS_M`) and **`150 m`** for surface bus/streetcar legs (`SURFACE_RADIUS_M`).
   - **Primary pool** (`routeStopIds` for the matched route):
     - _Tier 1_: Exact normalized stop name, parent station name, or official TTC alias (tie-break: shortest distance, then `stopId`).
     - _Tier 2_: Token-subset containment within **`200 m`** (subway/LRT) or **`80 m`** (surface).
     - _Tier 3_ (surface only, within **`60 m`**): Unique route stop in radius, or highest token overlap + nearest distance.
   - **Global fallback**: Searches all stops in `stops.json` within `maxRadiusM` using **Tier 1 only** (no heuristic tiers).
5. **Intermediate Stop Restoration & Entrances**:
   - Scans `routeEntry.patterns` for slices where `depIdx + leg.stopCount === arrIdx` matching departure and arrival stops (by `stopId` or shared `parentStationId`).
   - If multiple branch patterns match, narrows by maximum `headsign` token overlap, then by mean point-to-polyline distance against Google's decoded transit polyline (accepted only if best mean distance `<= 120 m` and at least `30 m` closer than the second-best candidate). Otherwise omits `intermediateStops` rather than guessing.
   - Attaches sorted `parent.entrances` (ordered by distance from the adjacent walk-leg endpoint or stop coordinates) as metadata on `departureStop.entrances` and `arrivalStop.entrances`.
6. **4-State Accessibility Resolution & Hybrid Candidate Ranking (`enrich.ts`, `hybrid.ts`)**:
   - Per-stop precedence:
     1. `wheelchairBoarding === 2` -> `"not_accessible"`
     2. Active verified elevator alert -> `"elevator_outage"`
     3. Unmatched stop or `wheelchairBoarding === 0` -> `"unknown"`
     4. Matched `parentStationId` while GTFS-RT feed is unavailable (`!rtOk`) -> **`"unknown"` (fail-safe)**
     5. Otherwise -> `"accessible"`
   - Leg accessibility is the worse of departure and arrival (`not_accessible < elevator_outage < unknown < accessible`).
   - In the browser (`planRoute` in `src/lib/routing/hybrid.ts`), up to **3 deduplicated itineraries** have every `WALK` leg replaced by local `routeWalk()` over the static Open Toronto pedestrian tiles (except indoor transfers `< 100 m` between consecutive transit legs, which remain `google_fallback` with reason `"INDOOR_TRANSFER"`). Note that `resolveTripRoutes.ts` passes full `RouteOptions` and `workZones` to the companion walk-only option, whereas `planRoute()` forwards only symmetric `gradeLimitPct: overallLimitPct(options)` to transit access/egress/transfer walk legs (so hybrid walk legs use preset `stairPenaltySec` rather than `avoidStairs` hard-blocking or `avoidRoadWork`).
   - Hybrid candidates are classified as `"blocked"` (any slope-blocked walk leg or `"not_accessible"` transit leg), `"partial"` (any `"elevator_outage"` or non-indoor walk fallback), or `"accessible"`, and ranked by: `accessibilityStatus` -> `elevatorOutageCount > 0` -> `stairWarningCount > 0` -> `totalDurationSec` -> `walkDistanceM`.

---

## 5. Data Governance, Licensing & Compliance

- **Open Data Attribution**:
  - Contains information licensed under the **Open Government Licence – Toronto** (City of Toronto Open Data: Pedestrian Network, Toronto Centreline, Traffic Signals Tabular, Merged TTC GTFS, Road Restrictions; TTC GTFS-RT Accessibility Alerts).
  - Contains information licensed under the **Open Government Licence – Canada** (Natural Resources Canada HRDEM 1m DTM).
  - Staircase, bridge, and subway-entrance attributes derived from **OpenStreetMap** contributors under the **Open Database License (ODbL)**.
- **Strict Separation from Google Maps Platform (Terms 3.2.3)**:
  - Open data is preprocessed, tiled, and cached in Supabase Storage and server/browser memory.
  - Google Places and Routes API responses are fetched exclusively with `cache: "no-store"`, are never persisted in any database or static artifact, and are always displayed over a Google Maps basemap.
  - `pipeline/src/levelto_pipeline/graph/overrides.py` enforces automated validation rejecting Google Street View, Google Maps/Earth, or Photorealistic 3D Tiles as override evidence.
- **No Graph in PostgreSQL**: Keeping the ~87k-edge pedestrian graph in static CDN-cached JSON tiles rather than PostGIS enables instant client-side re-routing on profile/grade changes with zero per-query database load.

---

## 6. Known Data Limitations & Planned Extensions

### Verified Limitations in the Current Codebase

1. **Crosswalk & Shallow-Angle Street Naming**: `CentrelineIndex` matches segments by parallel proximity (`<= 20 m`, `±20°`). A crosswalk therefore inherits the street it runs _parallel_ to rather than the street it crosses, and paths diverging at `<= 20°` near a roadway can inherit the adjacent street's name.
2. **1 m DTM Sub-Meter Blind Spots**: Isolated 2–3 step drops (`< 0.6 m`), raised curbs, and curb cuts fall below the 1 m horizontal resolution of NRCan HRDEM LiDAR and cannot be reliably detected from bare-earth elevation alone.
3. **Road Restrictions Sidewalk Heuristic**: `parseWorkZones()` relies on `/sidewalk/i` in free-text `description` and ignores daily working-hour schedules (`src/lib/routing/road-work.ts`). A mention of "sidewalk" does not guarantee full pedestrian closure until the City publishes a structured sidewalk-closure field.
4. **Station Entrance Step-Free Ambiguity**: TTC GTFS `location_type=2` entrance rows can include stair-only exits alongside elevator entrances, so entrances are surfaced as reference metadata rather than automated walk-leg anchors.
5. **Preset Speed & Cost Calibration**: Wheelchair speeds and flatness weights in `src/lib/routing/presets.ts` and `src/lib/scoring/index.ts` are domain-informed parameters ([docs/wheelchair-speed-sources.md](wheelchair-speed-sources.md)), not yet empirically calibrated with local wheelchair user studies.

### Researched / Reserved Open Datasets Not Yet Ingested in Code

Earlier dataset research ([docs/research/open-toronto-datasets.md](research/open-toronto-datasets.md)) and schema placeholders identify several City of Toronto datasets that are **not yet wired into the live pipeline or runtime**:

- **Park Washroom Facilities (`washroom-facilities`) & CREM Public Washrooms (`corporate-real-estate-management-portfolio-washrooms`)**: `WashroomRecord` is reserved in `src/lib/routing/types.ts`, but the current Explore Nearby "Washrooms" category queries Google Places (`public_bathroom`) via `src/app/api/places/nearby/categories.ts`.
- **Street Furniture – Bench (`street-furniture-bench`)**: `GraphNode.bench` is reserved in `pipeline/src/levelto_pipeline/models.py` and `src/lib/routing/types.ts`, and remains unpopulated in v1.
- **Raised Curbs & Underground PATH**: `RouteOptions.avoidCurbs` and `prefer: "underground"` exist in `src/lib/routing/route-options.ts` as disabled UI options awaiting usable open curb-cut and indoor PATH network data.
- **Legacy Static Stop Type (`TtcStopRecord`)**: Reserved in `src/lib/routing/types.ts` and unused (superseded by `StaticStop` in `src/lib/ttc/types.ts`).
- **Crowdsourced Barrier Reports**: Planned for Supabase PostgreSQL + PostGIS (`AGENTS.md`), with schema migrations not yet added under `supabase/migrations/`.
