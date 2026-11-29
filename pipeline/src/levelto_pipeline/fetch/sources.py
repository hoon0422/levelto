"""Open Toronto CKAN and OSM Overpass acquisition, mirror failover, and raw cache loading."""

from __future__ import annotations

import csv
import hashlib
import json
import re
from collections.abc import Iterator, Sequence
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import Any, Protocol
from urllib.parse import urlparse

import geopandas as gpd
import pandas as pd
import pyogrio
import requests
from pyproj import CRS, Transformer
from shapely.geometry import LineString, MultiLineString
from shapely.geometry.base import BaseGeometry

from levelto_pipeline.models import (
    BBox,
    Coord,
    RawCentrelineSegment,
    RawDatasetBundle,
    RawOsmWay,
    RawPedestrianSegment,
    RawTrafficSignal,
)

CKAN_PACKAGE_SHOW_URL = "https://ckan0.cf.opendata.inter.prod-toronto.ca/api/3/action/package_show"
OVERPASS_ENDPOINTS: tuple[str, ...] = (
    "https://overpass-api.de/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
)

_DATE_RE = re.compile(r"\d{4}-\d{2}-\d{2}")


class HttpResponse(Protocol):
    status_code: int
    content: bytes

    @property
    def text(self) -> str: ...

    def json(self) -> Any: ...


class HttpClient(Protocol):
    """Injectable HTTP client port for Open Toronto and Overpass requests."""

    def get(
        self,
        url: str,
        *,
        params: dict[str, str] | None = None,
        timeout: float = 60.0,
    ) -> HttpResponse: ...

    def post(
        self,
        url: str,
        *,
        data: dict[str, str] | str | None = None,
        timeout: float = 90.0,
    ) -> HttpResponse: ...


class RequestsHttpClient:
    """Default requests.Session-backed HttpClient implementation."""

    def __init__(self, user_agent: str = "LevelTO-Pipeline/0.1") -> None:
        self._session = requests.Session()
        self._session.headers.update({"User-Agent": user_agent})

    def get(
        self,
        url: str,
        *,
        params: dict[str, str] | None = None,
        timeout: float = 60.0,
    ) -> HttpResponse:
        return self._session.get(url, params=params, timeout=timeout)

    def post(
        self,
        url: str,
        *,
        data: dict[str, str] | str | None = None,
        timeout: float = 90.0,
    ) -> HttpResponse:
        return self._session.post(url, data=data, timeout=timeout)


@dataclass(frozen=True)
class RawSourcePaths:
    """Paths to locally cached Open Toronto and OSM Overpass raw datasets."""

    pedestrian_network: Path
    centreline: Path
    traffic_signals: Path
    osm_json: Path
    source_updated: str


def _extract_date(raw_ts: str | None) -> str | None:
    if not raw_ts:
        return None
    match = _DATE_RE.search(raw_ts)
    return match.group(0) if match else None


def _select_ckan_resource(
    package_result: dict[str, Any],
    preferred_formats: Sequence[str],
) -> dict[str, Any]:
    resources: list[dict[str, Any]] = package_result.get("resources", [])
    pref_rank = {fmt.upper(): i for i, fmt in enumerate(preferred_formats)}

    candidates: list[tuple[int, int, dict[str, Any]]] = []
    for idx, res in enumerate(resources):
        url = str(res.get("url") or "").strip()
        if not url.startswith(("http://", "https://")):
            continue
        fmt = str(res.get("format") or "").strip().upper()
        if fmt not in pref_rank:
            continue
        # Prefer WGS84 / 4326 when a dataset offers both WGS84 and MTM variants.
        name_lower = str(res.get("name") or url).lower()
        crs_rank = 0 if "4326" in name_lower or "wgs84" in name_lower else 1
        candidates.append((pref_rank[fmt], crs_rank, {"idx": idx, **res}))

    if not candidates:
        available = [f"{r.get('name')} ({r.get('format')})" for r in resources]
        raise RuntimeError(
            f"No matching resource with formats {preferred_formats}; available={available}"
        )

    candidates.sort(key=lambda item: (item[0], item[1], item[2]["idx"]))
    return candidates[0][2]


def _resource_extension(resource: dict[str, Any]) -> str:
    url_path = urlparse(str(resource.get("url") or "")).path.lower()
    for ext in (".gpkg.zip", ".shp.zip", ".gpkg", ".geojson", ".json", ".csv", ".zip"):
        if url_path.endswith(ext):
            return ext
    fmt = str(resource.get("format") or "").strip().lower()
    return f".{fmt}" if fmt else ".dat"


def _fetch_ckan_package(
    http_client: HttpClient,
    slugs: Sequence[str],
) -> tuple[str, dict[str, Any]]:
    errors: list[str] = []
    for slug in slugs:
        resp = http_client.get(CKAN_PACKAGE_SHOW_URL, params={"id": slug}, timeout=60.0)
        if resp.status_code >= 400:
            errors.append(f"{slug}: HTTP {resp.status_code}")
            continue
        payload = resp.json()
        if not payload.get("success"):
            errors.append(f"{slug}: CKAN success=false")
            continue
        return slug, payload["result"]
    raise RuntimeError(f"Failed to query Open Toronto CKAN package {slugs}: {'; '.join(errors)}")


def fetch_open_toronto_sources(
    *,
    raw_dir: Path,
    http_client: HttpClient | None = None,
    force_refresh: bool = False,
) -> tuple[Path, Path, Path, str]:
    """Fetch or load cached Open Toronto Pedestrian Network, Centreline, and Traffic Signals."""
    ot_dir = raw_dir / "open_toronto"
    meta_path = ot_dir / "metadata.json"

    if not force_refresh and meta_path.is_file():
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        ped = ot_dir / meta["files"]["pedestrian_network"]
        cl = ot_dir / meta["files"]["centreline"]
        sig = ot_dir / meta["files"]["traffic_signals"]
        if ped.is_file() and cl.is_file() and sig.is_file():
            return ped, cl, sig, str(meta["source_updated"])

    client = http_client or RequestsHttpClient()
    ot_dir.mkdir(parents=True, exist_ok=True)

    specs: tuple[tuple[str, tuple[str, ...], tuple[str, ...]], ...] = (
        ("pedestrian_network", ("pedestrian-network",), ("GPKG", "GEOJSON", "JSON", "SHP")),
        (
            "centreline",
            ("toronto-centreline-tcl", "toronto-centreline"),
            ("GPKG", "GEOJSON", "SHP"),
        ),
        ("traffic_signals", ("traffic-signals-tabular",), ("CSV", "JSON", "GEOJSON")),
    )

    saved_files: dict[str, str] = {}
    dates: list[str] = []
    resource_meta: dict[str, dict[str, Any]] = {}

    for key, slugs, preferred_formats in specs:
        used_slug, pkg_result = _fetch_ckan_package(client, slugs)
        resource = _select_ckan_resource(pkg_result, preferred_formats)
        ext = _resource_extension(resource)
        filename = f"{key}{ext}"
        download_url = str(resource["url"])

        resp = client.get(download_url, timeout=180.0)
        if resp.status_code >= 400:
            raise RuntimeError(
                f"Failed downloading {used_slug} from {download_url}: HTTP {resp.status_code}"
            )
        (ot_dir / filename).write_bytes(resp.content)
        saved_files[key] = filename

        modified = _extract_date(resource.get("last_modified")) or _extract_date(
            pkg_result.get("metadata_modified")
        )
        if modified:
            dates.append(modified)
        resource_meta[key] = {
            "slug": used_slug,
            "url": download_url,
            "format": resource.get("format"),
            "last_modified": modified,
        }

    source_updated = max(dates) if dates else date.today().isoformat()
    meta_payload = {
        "source_updated": source_updated,
        "files": saved_files,
        "resources": resource_meta,
    }
    meta_path.write_text(json.dumps(meta_payload, indent=2), encoding="utf-8")

    return (
        ot_dir / saved_files["pedestrian_network"],
        ot_dir / saved_files["centreline"],
        ot_dir / saved_files["traffic_signals"],
        source_updated,
    )


def _build_overpass_query(bboxes: Sequence[BBox]) -> tuple[str, str]:
    normalized = sorted(
        (round(b.min_lat, 5), round(b.min_lng, 5), round(b.max_lat, 5), round(b.max_lng, 5))
        for b in bboxes
    )
    clauses: list[str] = []
    for min_lat, min_lng, max_lat, max_lng in normalized:
        exp = BBox(min_lat=min_lat, min_lng=min_lng, max_lat=max_lat, max_lng=max_lng).expand_m(
            150.0
        )
        bbox_str = f"{exp.min_lat:.6f},{exp.min_lng:.6f},{exp.max_lat:.6f},{exp.max_lng:.6f}"
        clauses.append(f'  way["highway"="steps"]({bbox_str});')
        clauses.append(f'  way["bridge"]["bridge"!="no"]({bbox_str});')
        clauses.append(f'  node["railway"="subway_entrance"]({bbox_str});')

    query = "[out:json][timeout:60];\n(\n" + "\n".join(clauses) + "\n);\nout geom;\n"
    query_hash = hashlib.sha256(query.encode("utf-8")).hexdigest()[:12]
    return query, query_hash


def fetch_osm_sources(
    bboxes: Sequence[BBox],
    *,
    raw_dir: Path,
    http_client: HttpClient | None = None,
    force_refresh: bool = False,
    endpoints: Sequence[str] = OVERPASS_ENDPOINTS,
) -> Path:
    """Fetch OSM steps and bridges via Overpass with mirror failover and local caching."""
    if not bboxes:
        raise ValueError("At least one BBox is required for Overpass query")

    osm_dir = raw_dir / "osm"
    query, query_hash = _build_overpass_query(bboxes)
    cache_path = osm_dir / f"overpass_{query_hash}.json"

    if not force_refresh and cache_path.is_file():
        return cache_path

    client = http_client or RequestsHttpClient()
    osm_dir.mkdir(parents=True, exist_ok=True)
    errors: list[str] = []

    for endpoint in endpoints:
        try:
            resp = client.post(endpoint, data={"data": query}, timeout=90.0)
            if resp.status_code >= 400:
                errors.append(f"{endpoint}: HTTP {resp.status_code}")
                continue
            payload = resp.json()
            if not isinstance(payload, dict) or "elements" not in payload:
                errors.append(f"{endpoint}: malformed Overpass response")
                continue
            cache_path.write_bytes(resp.content)
            return cache_path
        except Exception as exc:  # noqa: BLE001
            errors.append(f"{endpoint}: {exc}")

    raise RuntimeError(f"All Overpass endpoints failed: {'; '.join(errors)}")


def fetch_all_sources(
    bboxes: Sequence[BBox],
    *,
    raw_dir: Path,
    http_client: HttpClient | None = None,
    force_refresh: bool = False,
) -> RawSourcePaths:
    """Fetch (or reuse cached) Open Toronto and OSM Overpass datasets."""
    ped, cl, sig, source_updated = fetch_open_toronto_sources(
        raw_dir=raw_dir,
        http_client=http_client,
        force_refresh=force_refresh,
    )
    osm_json = fetch_osm_sources(
        bboxes,
        raw_dir=raw_dir,
        http_client=http_client,
        force_refresh=force_refresh,
    )
    return RawSourcePaths(
        pedestrian_network=ped,
        centreline=cl,
        traffic_signals=sig,
        osm_json=osm_json,
        source_updated=source_updated,
    )


def load_cached_source_paths(bboxes: Sequence[BBox], *, raw_dir: Path) -> RawSourcePaths:
    """Resolve existing local cache files under raw_dir without making any HTTP requests."""
    ot_dir = raw_dir / "open_toronto"
    meta_path = ot_dir / "metadata.json"
    if not meta_path.is_file():
        raise FileNotFoundError(f"Open Toronto cache metadata missing: {meta_path}")
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    ped = ot_dir / meta["files"]["pedestrian_network"]
    cl = ot_dir / meta["files"]["centreline"]
    sig = ot_dir / meta["files"]["traffic_signals"]
    _, query_hash = _build_overpass_query(bboxes)
    osm_json = raw_dir / "osm" / f"overpass_{query_hash}.json"
    for p in (ped, cl, sig, osm_json):
        if not p.is_file():
            raise FileNotFoundError(f"Cached raw file missing for --skip-fetch: {p}")
    return RawSourcePaths(
        pedestrian_network=ped,
        centreline=cl,
        traffic_signals=sig,
        osm_json=osm_json,
        source_updated=str(meta["source_updated"]),
    )


def _iter_line_coords(geom: BaseGeometry | None) -> Iterator[tuple[Coord, ...]]:
    if geom is None or geom.is_empty:
        return
    if isinstance(geom, LineString):
        coords = tuple((float(y), float(x)) for x, y in geom.coords)
        if len(coords) >= 2:
            yield coords
        return
    if isinstance(geom, MultiLineString):
        for sub in geom.geoms:
            yield from _iter_line_coords(sub)


def _col_lookup(df: pd.DataFrame) -> dict[str, str]:
    return {str(col).strip().lower(): str(col) for col in df.columns}


def _clean_val(val: Any) -> Any:
    if val is None:
        return None
    if isinstance(val, float) and pd.isna(val):
        return None
    if pd.isna(val):
        return None
    return val


def _read_geo_filtered(path: Path, bboxes: Sequence[BBox]) -> gpd.GeoDataFrame:
    info = pyogrio.read_info(str(path))
    file_crs = CRS.from_user_input(info["crs"]) if info.get("crs") else CRS.from_epsg(4326)
    wgs84 = CRS.from_epsg(4326)
    transformer = (
        Transformer.from_crs(wgs84, file_crs, always_xy=True) if file_crs != wgs84 else None
    )

    frames: list[gpd.GeoDataFrame] = []
    for bbox in bboxes:
        exp = bbox.expand_m(200.0)
        if transformer is not None:
            xs, ys = transformer.transform(
                [exp.min_lng, exp.max_lng],
                [exp.min_lat, exp.max_lat],
            )
            query_bbox = (min(xs), min(ys), max(xs), max(ys))
        else:
            query_bbox = (exp.min_lng, exp.min_lat, exp.max_lng, exp.max_lat)
        part = gpd.read_file(str(path), bbox=query_bbox)
        if len(part) > 0:
            frames.append(part)

    if not frames:
        return gpd.GeoDataFrame(geometry=[], crs="EPSG:4326")

    combined = gpd.GeoDataFrame(pd.concat(frames, ignore_index=True), crs=frames[0].crs)
    if combined.crs is None:
        combined = combined.set_crs("EPSG:4326")
    elif CRS.from_user_input(combined.crs) != wgs84:
        combined = combined.to_crs("EPSG:4326")
    return combined


def _load_traffic_signals(path: Path) -> tuple[RawTrafficSignal, ...]:
    suffix = path.suffix.lower()
    rows: list[dict[str, Any]] = []

    if suffix == ".csv":
        with path.open("r", encoding="utf-8-sig", newline="") as fh:
            reader = csv.DictReader(fh)
            for row in reader:
                rows.append({k.strip().lower(): v for k, v in row.items() if k is not None})
    elif suffix in {".json", ".geojson"}:
        payload = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(payload, dict) and "features" in payload:
            for feat in payload["features"]:
                props = feat.get("properties") or {}
                rows.append({str(k).strip().lower(): v for k, v in props.items()})
        elif isinstance(payload, list):
            for item in payload:
                if isinstance(item, dict):
                    rows.append({str(k).strip().lower(): v for k, v in item.items()})
    else:
        gdf = gpd.read_file(str(path))
        col_map = _col_lookup(gdf)
        px_col = col_map.get("px")
        aps_col = col_map.get("audiblepedsignal") or col_map.get("audible_ped_signal")
        for _, row in gdf.iterrows():
            rows.append(
                {
                    "px": _clean_val(row[px_col]) if px_col else None,
                    "audiblepedsignal": _clean_val(row[aps_col]) if aps_col else None,
                }
            )

    signals: list[RawTrafficSignal] = []
    for row in rows:
        px = row.get("px")
        aps = row.get("audiblepedsignal")
        if aps is None:
            aps = row.get("audible_ped_signal")
        signals.append(RawTrafficSignal(px=px, audible_ped_signal=aps))
    return tuple(signals)


def _load_osm_ways(
    path: Path,
) -> tuple[tuple[RawOsmWay, ...], tuple[RawOsmWay, ...], tuple[Coord, ...]]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    elements = payload.get("elements", [])
    node_coords: dict[int, Coord] = {}
    subway_entrances: list[Coord] = []
    seen_subway_coords: set[Coord] = set()
    for el in elements:
        if el.get("type") == "node" and "lat" in el and "lon" in el:
            coord = (float(el["lat"]), float(el["lon"]))
            node_coords[int(el["id"])] = coord
            tags = el.get("tags") or {}
            if (
                str(tags.get("railway") or "").strip().lower() == "subway_entrance"
                and coord not in seen_subway_coords
            ):
                seen_subway_coords.add(coord)
                subway_entrances.append(coord)

    steps_ways: list[RawOsmWay] = []
    bridge_ways: list[RawOsmWay] = []
    seen_steps: set[str] = set()
    seen_bridges: set[str] = set()

    for el in elements:
        if el.get("type") != "way":
            continue
        tags = {str(k): str(v) for k, v in (el.get("tags") or {}).items()}
        coords: tuple[Coord, ...]
        if "geometry" in el and el["geometry"]:
            coords = tuple((float(pt["lat"]), float(pt["lon"])) for pt in el["geometry"])
        elif "nodes" in el and el["nodes"]:
            resolved = [node_coords[int(nid)] for nid in el["nodes"] if int(nid) in node_coords]
            coords = tuple(resolved)
        else:
            continue

        if len(coords) < 2:
            continue
        oid = str(el["id"])
        if tags.get("highway") == "steps" and oid not in seen_steps:
            seen_steps.add(oid)
            steps_ways.append(RawOsmWay(osm_id=oid, coords=coords, tags=tags))
        if "bridge" in tags and oid not in seen_bridges:
            seen_bridges.add(oid)
            bridge_ways.append(RawOsmWay(osm_id=oid, coords=coords, tags=tags))

    return tuple(steps_ways), tuple(bridge_ways), tuple(subway_entrances)


def load_raw_bundle(paths: RawSourcePaths, bboxes: Sequence[BBox]) -> RawDatasetBundle:
    """Load and normalize cached Open Toronto + OSM files within bboxes into RawDatasetBundle."""
    ped_gdf = _read_geo_filtered(paths.pedestrian_network, bboxes)
    ped_cols = _col_lookup(ped_gdf)
    oid_col = ped_cols.get("objectid") or ped_cols.get("object_id") or ped_cols.get("id")
    sw_col = ped_cols.get("sidewalk_description")
    cw_col = ped_cols.get("crosswalk")
    rt_col = ped_cols.get("road_type")
    px_col = ped_cols.get("px")

    ped_segments: list[RawPedestrianSegment] = []
    seen_ped_ids: set[str] = set()
    for row_idx, row in ped_gdf.iterrows():
        raw_oid = _clean_val(row[oid_col]) if oid_col else row_idx
        if isinstance(raw_oid, float) and raw_oid.is_integer():
            oid_str = str(int(raw_oid))
        else:
            oid_str = str(raw_oid) if raw_oid is not None else str(row_idx)
        if oid_str in seen_ped_ids:
            continue
        seen_ped_ids.add(oid_str)

        parts = list(_iter_line_coords(row.geometry))
        if not parts:
            continue
        sw_desc = str(_clean_val(row[sw_col]) or "") if sw_col else ""
        cw_val = _clean_val(row[cw_col]) if cw_col else None
        road_type = str(_clean_val(row[rt_col]) or "") if rt_col else ""
        px_val = _clean_val(row[px_col]) if px_col else None

        for part_idx, coords in enumerate(parts):
            seg_oid = oid_str if len(parts) == 1 else f"{oid_str}#{part_idx}"
            ped_segments.append(
                RawPedestrianSegment(
                    object_id=seg_oid,
                    coords=coords,
                    sidewalk_description=sw_desc,
                    crosswalk=cw_val,
                    road_type=road_type,
                    px=px_val,
                )
            )

    cl_gdf = _read_geo_filtered(paths.centreline, bboxes)
    cl_cols = _col_lookup(cl_gdf)
    name_col = (
        cl_cols.get("linear_name_full") or cl_cols.get("linear_name") or cl_cols.get("street_name")
    )
    cl_oid_col = cl_cols.get("centreline_id") or cl_cols.get("objectid") or cl_cols.get("id")
    seen_cl: set[str] = set()
    centreline_segments: list[RawCentrelineSegment] = []
    for row_idx, row in cl_gdf.iterrows():
        key = str(_clean_val(row[cl_oid_col])) if cl_oid_col else str(row_idx)
        if key in seen_cl:
            continue
        seen_cl.add(key)
        name = str(_clean_val(row[name_col]) or "").strip() if name_col else ""
        if not name:
            continue
        for coords in _iter_line_coords(row.geometry):
            centreline_segments.append(RawCentrelineSegment(linear_name_full=name, coords=coords))

    signals = _load_traffic_signals(paths.traffic_signals)
    osm_steps, osm_bridges, osm_subway_entrances = _load_osm_ways(paths.osm_json)

    return RawDatasetBundle(
        pedestrian_segments=tuple(ped_segments),
        centreline_segments=tuple(centreline_segments),
        traffic_signals=signals,
        osm_steps=osm_steps,
        osm_bridges=osm_bridges,
        osm_subway_entrances=osm_subway_entrances,
        source_updated=paths.source_updated,
    )
