"""Open Toronto CKAN and OSM Overpass acquisition, mirror failover, and raw cache loading."""

from __future__ import annotations

import csv
import hashlib
import json
import math
import os
import re
import time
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

EXCLUDED_CENTRELINE_FEATURE_DESCS: frozenset[str] = frozenset(
    {
        "river",
        "creek/tributary",
        "hydro line",
        "major railway",
        "minor railway",
        "major shoreline",
        "minor shoreline",
        "geostatistical line",
        "ferry route",
        "expressway",
        "expressway ramp",
    }
)

_OVERPASS_ERROR_REMARK_TERMS: tuple[str, ...] = (
    "runtime error",
    "timed out",
    "timeout",
    "out of memory",
    "error",
)
_RETRYABLE_OVERPASS_STATUS_CODES: frozenset[int] = frozenset({429, 502, 503, 504})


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


@dataclass(frozen=True)
class _CkanDatasetSpec:
    key: str
    slugs: tuple[str, ...]
    preferred_formats: tuple[str, ...]
    exclude_name_substrings: tuple[str, ...] = ()
    prefer_name_substrings: tuple[str, ...] = ()


def _select_ckan_resource(
    package_result: dict[str, Any],
    preferred_formats: Sequence[str],
    *,
    exclude_name_substrings: Sequence[str] = (),
    prefer_name_substrings: Sequence[str] = (),
) -> dict[str, Any]:
    resources: list[dict[str, Any]] = package_result.get("resources", [])
    pref_rank = {fmt.upper(): i for i, fmt in enumerate(preferred_formats)}
    excluded_lower = tuple(sub.lower() for sub in exclude_name_substrings if sub)
    preferred_lower = tuple(sub.lower() for sub in prefer_name_substrings if sub)

    candidates: list[tuple[int, int, int, int, dict[str, Any]]] = []
    for idx, res in enumerate(resources):
        url = str(res.get("url") or "").strip()
        if not url.startswith(("http://", "https://")):
            continue
        fmt = str(res.get("format") or "").strip().upper()
        if fmt not in pref_rank:
            continue
        name_url_lower = f"{res.get('name') or ''} {url}".lower()
        if any(sub in name_url_lower for sub in excluded_lower):
            continue
        prefer_rank = (
            0 if not preferred_lower or any(sub in name_url_lower for sub in preferred_lower) else 1
        )
        # Prefer WGS84 / 4326 when a dataset offers both WGS84 and MTM variants.
        name_lower = str(res.get("name") or url).lower()
        crs_rank = 0 if "4326" in name_lower or "wgs84" in name_lower else 1
        candidates.append((pref_rank[fmt], prefer_rank, crs_rank, idx, res))

    if not candidates:
        available = [f"{r.get('name')} ({r.get('format')})" for r in resources]
        raise RuntimeError(
            f"No matching resource with formats {preferred_formats}; available={available}"
        )

    candidates.sort(key=lambda item: (item[0], item[1], item[2], item[3]))
    return candidates[0][4]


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
        sig_res = (meta.get("resources") or {}).get("traffic_signals") or {}
        sig_url = str(sig_res.get("url") or "").lower()
        sig_file = str(meta["files"].get("traffic_signals") or "").lower()
        if (
            "beacon" not in sig_url
            and "beacon" not in sig_file
            and ped.is_file()
            and cl.is_file()
            and sig.is_file()
        ):
            return ped, cl, sig, str(meta["source_updated"])

    client = http_client or RequestsHttpClient()
    ot_dir.mkdir(parents=True, exist_ok=True)

    specs: tuple[_CkanDatasetSpec, ...] = (
        _CkanDatasetSpec(
            key="pedestrian_network",
            slugs=("pedestrian-network",),
            preferred_formats=("GPKG", "GEOJSON", "JSON", "SHP"),
        ),
        _CkanDatasetSpec(
            key="centreline",
            slugs=("toronto-centreline-tcl", "toronto-centreline"),
            preferred_formats=("GPKG", "GEOJSON", "SHP"),
        ),
        _CkanDatasetSpec(
            key="traffic_signals",
            slugs=("traffic-signals-tabular",),
            preferred_formats=("CSV", "GPKG", "JSON", "GEOJSON"),
            exclude_name_substrings=("beacon",),
            prefer_name_substrings=("traffic-signal", "traffic_signal", "signal"),
        ),
    )

    saved_files: dict[str, str] = {}
    dates: list[str] = []
    resource_meta: dict[str, dict[str, Any]] = {}

    for spec in specs:
        used_slug, pkg_result = _fetch_ckan_package(client, spec.slugs)
        resource = _select_ckan_resource(
            pkg_result,
            spec.preferred_formats,
            exclude_name_substrings=spec.exclude_name_substrings,
            prefer_name_substrings=spec.prefer_name_substrings,
        )
        ext = _resource_extension(resource)
        filename = f"{spec.key}{ext}"
        download_url = str(resource["url"])

        resp = client.get(download_url, timeout=180.0)
        if resp.status_code >= 400:
            raise RuntimeError(
                f"Failed downloading {used_slug} from {download_url}: HTTP {resp.status_code}"
            )
        (ot_dir / filename).write_bytes(resp.content)
        saved_files[spec.key] = filename

        modified = _extract_date(resource.get("last_modified")) or _extract_date(
            pkg_result.get("metadata_modified")
        )
        if modified:
            dates.append(modified)
        resource_meta[spec.key] = {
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


def _is_overpass_error_remark(payload: dict[str, Any]) -> str | None:
    remark = payload.get("remark")
    if not isinstance(remark, str):
        return None
    stripped = remark.strip()
    if not stripped:
        return None
    lowered = stripped.lower()
    if any(term in lowered for term in _OVERPASS_ERROR_REMARK_TERMS):
        return stripped
    return None


def _split_large_bboxes(
    bboxes: Sequence[BBox],
    max_lat_span: float = 0.14,
    max_lng_span: float = 0.20,
) -> list[BBox]:
    split_boxes: list[BBox] = []
    for b in bboxes:
        lat_span = b.max_lat - b.min_lat
        lng_span = b.max_lng - b.min_lng
        if lat_span <= max_lat_span and lng_span <= max_lng_span:
            split_boxes.append(b)
            continue
        rows = max(1, math.ceil(lat_span / max_lat_span))
        cols = max(1, math.ceil(lng_span / max_lng_span))
        for r in range(rows):
            lat_0 = b.min_lat + r * lat_span / rows
            lat_1 = b.max_lat if r == rows - 1 else b.min_lat + (r + 1) * lat_span / rows
            for c in range(cols):
                lng_0 = b.min_lng + c * lng_span / cols
                lng_1 = b.max_lng if c == cols - 1 else b.min_lng + (c + 1) * lng_span / cols
                split_boxes.append(BBox(min_lat=lat_0, min_lng=lng_0, max_lat=lat_1, max_lng=lng_1))
    return split_boxes


def _build_overpass_query(bboxes: Sequence[BBox], *, timeout_s: int = 60) -> tuple[str, str]:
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

    query = f"[out:json][timeout:{timeout_s}];\n(\n" + "\n".join(clauses) + "\n);\nout geom;\n"
    query_hash = hashlib.sha256(query.encode("utf-8")).hexdigest()[:12]
    return query, query_hash


def _write_bytes_atomic(path: Path, data: bytes) -> None:
    tmp_path = path.with_name(f"{path.name}.tmp")
    tmp_path.write_bytes(data)
    os.replace(tmp_path, path)


def _read_valid_overpass_cache(path: Path) -> dict[str, Any] | None:
    if not path.is_file():
        return None
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(payload, dict) or not isinstance(payload.get("elements"), list):
        return None
    if _is_overpass_error_remark(payload) is not None:
        return None
    return payload


def _is_non_retryable_dns_error(exc: Exception) -> bool:
    msg = str(exc)
    return "NameResolutionError" in msg or "Failed to resolve" in msg


def _fetch_overpass_with_failover(
    query: str,
    *,
    client: HttpClient,
    endpoints: Sequence[str],
    timeout: float,
    max_attempts_per_endpoint: int = 1,
    retry_delay_s: float = 0.0,
) -> bytes:
    errors: list[str] = []
    attempts = max(1, max_attempts_per_endpoint)
    for endpoint in endpoints:
        for attempt in range(attempts):
            try:
                resp = client.post(endpoint, data={"data": query}, timeout=timeout)
                if resp.status_code >= 400:
                    errors.append(f"{endpoint}: HTTP {resp.status_code}")
                    if (
                        resp.status_code in _RETRYABLE_OVERPASS_STATUS_CODES
                        and attempt + 1 < attempts
                    ):
                        if retry_delay_s > 0:
                            time.sleep(retry_delay_s * (attempt + 1))
                        continue
                    break
                payload = resp.json()
                if not isinstance(payload, dict):
                    errors.append(f"{endpoint}: malformed Overpass response")
                    break
                remark = _is_overpass_error_remark(payload)
                if remark is not None:
                    errors.append(f"{endpoint}: {remark}")
                    if attempt + 1 < attempts:
                        if retry_delay_s > 0:
                            time.sleep(retry_delay_s * (attempt + 1))
                        continue
                    break
                if not isinstance(payload.get("elements"), list):
                    errors.append(f"{endpoint}: malformed Overpass response")
                    break
                return resp.content
            except Exception as exc:  # noqa: BLE001
                errors.append(f"{endpoint}: {exc}")
                if _is_non_retryable_dns_error(exc) or attempt + 1 >= attempts:
                    break
                if retry_delay_s > 0:
                    time.sleep(retry_delay_s * (attempt + 1))

    raise RuntimeError(f"All Overpass endpoints failed: {'; '.join(errors)}")


def _split_bbox_quadrants(bbox: BBox) -> list[BBox]:
    mid_lat = (bbox.min_lat + bbox.max_lat) / 2.0
    mid_lng = (bbox.min_lng + bbox.max_lng) / 2.0
    return [
        BBox(min_lat=bbox.min_lat, min_lng=bbox.min_lng, max_lat=mid_lat, max_lng=mid_lng),
        BBox(min_lat=bbox.min_lat, min_lng=mid_lng, max_lat=mid_lat, max_lng=bbox.max_lng),
        BBox(min_lat=mid_lat, min_lng=bbox.min_lng, max_lat=bbox.max_lat, max_lng=mid_lng),
        BBox(min_lat=mid_lat, min_lng=mid_lng, max_lat=bbox.max_lat, max_lng=bbox.max_lng),
    ]


def _fetch_chunk_with_subsplit(
    sub_bbox: BBox,
    *,
    chunk_query: str,
    osm_dir: Path,
    client: HttpClient,
    endpoints: Sequence[str],
    force_refresh: bool,
    retry_delay_s: float,
    inter_request_delay_s: float,
) -> bytes:
    try:
        return _fetch_overpass_with_failover(
            chunk_query,
            client=client,
            endpoints=endpoints,
            timeout=150.0,
            max_attempts_per_endpoint=2,
            retry_delay_s=retry_delay_s,
        )
    except RuntimeError:
        if (sub_bbox.max_lat - sub_bbox.min_lat) <= 0.05:
            raise

    print("[OSM] chunk failed across mirrors; falling back to 2x2 sub-split", flush=True)
    sub_payloads: list[dict[str, Any]] = []
    fetched_sub = False
    for sub_idx, quad in enumerate(_split_bbox_quadrants(sub_bbox), start=1):
        sub_query, sub_hash = _build_overpass_query([quad], timeout_s=90)
        sub_path = osm_dir / f"subchunk_{sub_hash}.json"
        sub_payload = None if force_refresh else _read_valid_overpass_cache(sub_path)
        if sub_payload is None:
            if fetched_sub and inter_request_delay_s > 0:
                time.sleep(inter_request_delay_s)
            print(f"[OSM subchunk {sub_idx}/4] fetching...", flush=True)
            raw_bytes = _fetch_overpass_with_failover(
                sub_query,
                client=client,
                endpoints=endpoints,
                timeout=120.0,
                max_attempts_per_endpoint=2,
                retry_delay_s=retry_delay_s,
            )
            _write_bytes_atomic(sub_path, raw_bytes)
            sub_payload = json.loads(raw_bytes.decode("utf-8"))
            fetched_sub = True
        sub_payloads.append(sub_payload)

    merged_elements = _merge_overpass_elements(sub_payloads)
    return json.dumps({"elements": merged_elements}).encode("utf-8")


def _merge_overpass_elements(chunk_payloads: Sequence[dict[str, Any]]) -> list[Any]:
    merged: list[Any] = []
    seen_keys: set[tuple[Any, Any]] = set()
    for payload in chunk_payloads:
        for el in payload.get("elements", []):
            if isinstance(el, dict):
                el_type = el.get("type")
                el_id = el.get("id")
                if el_type is not None and el_id is not None:
                    try:
                        dedup_key = (el_type, el_id)
                        if dedup_key in seen_keys:
                            continue
                        seen_keys.add(dedup_key)
                    except TypeError:
                        pass
            merged.append(el)
    return merged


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

    if not force_refresh and _read_valid_overpass_cache(cache_path) is not None:
        return cache_path

    client = http_client or RequestsHttpClient()
    osm_dir.mkdir(parents=True, exist_ok=True)

    split_boxes = _split_large_bboxes(bboxes)
    if len(split_boxes) == len(bboxes) and split_boxes == list(bboxes):
        raw_bytes = _fetch_overpass_with_failover(
            query,
            client=client,
            endpoints=endpoints,
            timeout=90.0,
        )
        _write_bytes_atomic(cache_path, raw_bytes)
        return cache_path

    chunk_payloads: list[dict[str, Any]] = []
    total_chunks = len(split_boxes)
    retry_delay_s = 3.0 if http_client is None else 0.0
    inter_request_delay_s = 1.5 if http_client is None else 0.0
    fetched_any = False
    for idx, sub_bbox in enumerate(split_boxes, start=1):
        chunk_query, chunk_hash = _build_overpass_query([sub_bbox], timeout_s=120)
        chunk_path = osm_dir / f"chunk_{chunk_hash}.json"
        chunk_payload = None if force_refresh else _read_valid_overpass_cache(chunk_path)
        if chunk_payload is not None:
            print(
                f"[OSM chunk {idx}/{total_chunks}] cached "
                f"({len(chunk_payload.get('elements', []))} elements)",
                flush=True,
            )
        else:
            if fetched_any and inter_request_delay_s > 0:
                time.sleep(inter_request_delay_s)
            print(f"[OSM chunk {idx}/{total_chunks}] fetching...", flush=True)
            raw_bytes = _fetch_chunk_with_subsplit(
                sub_bbox,
                chunk_query=chunk_query,
                osm_dir=osm_dir,
                client=client,
                endpoints=endpoints,
                force_refresh=force_refresh,
                retry_delay_s=retry_delay_s,
                inter_request_delay_s=inter_request_delay_s,
            )
            _write_bytes_atomic(chunk_path, raw_bytes)
            chunk_payload = json.loads(raw_bytes.decode("utf-8"))
            fetched_any = True
            print(
                f"[OSM chunk {idx}/{total_chunks}] ok "
                f"({len(chunk_payload.get('elements', []))} elements)",
                flush=True,
            )
        chunk_payloads.append(chunk_payload)

    merged_elements = _merge_overpass_elements(chunk_payloads)
    merged_bytes = json.dumps({"elements": merged_elements}).encode("utf-8")
    _write_bytes_atomic(cache_path, merged_bytes)
    return cache_path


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
        gdf = gpd.read_file(str(path), ignore_geometry=True)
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
    feat_desc_col = cl_cols.get("feature_code_desc")
    seen_cl: set[str] = set()
    centreline_segments: list[RawCentrelineSegment] = []
    for row_idx, row in cl_gdf.iterrows():
        if feat_desc_col:
            feat_desc = str(_clean_val(row[feat_desc_col]) or "").strip().lower()
            if feat_desc in EXCLUDED_CENTRELINE_FEATURE_DESCS:
                continue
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
