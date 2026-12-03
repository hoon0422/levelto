"""Extract lightweight static JSON indices from Open Toronto TTC completegtfs.zip."""

from __future__ import annotations

import csv
import io
import json
import math
import re
import sys
import zipfile
from collections import defaultdict
from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

_TOWARDS_RE = re.compile(r"\btowards\b.*$")
_DIRECTION_PLATFORM_RE = re.compile(
    r"\b(?:(?:line\s+\d+|northbound|southbound|eastbound|westbound|subway)\s+)*platform\b"
)
_STATION_SUFFIX_RE = re.compile(r"\b(?:subway\s+)?station\b")
_PUNCTUATION_RE = re.compile(r"[^a-z0-9\s]")
_GENERIC_ENTRANCE_LABELS = frozenset({"entrance", "exit", "entrance/exit", "exit/entrance"})
_GTFS_DATE_RE = re.compile(r"^(\d{4})(\d{2})(\d{2})$")

WHEELCHAIR_BOARDING_UNKNOWN = 0
WHEELCHAIR_BOARDING_ACCESSIBLE = 1
WHEELCHAIR_BOARDING_NOT_ACCESSIBLE = 2
GTFS_ROUTE_TYPE_SUBWAY = 1
GTFS_ROUTE_TYPE_BUS = 3


def normalize_stop_name(name: str) -> str:
    """Normalize a TTC stop or station name for cross-source matching."""
    cleaned = name.strip().lower().replace("&", " and ")
    cleaned = _TOWARDS_RE.sub(" ", cleaned)
    cleaned = _DIRECTION_PLATFORM_RE.sub(" ", cleaned)
    cleaned = _STATION_SUFFIX_RE.sub(" ", cleaned)
    cleaned = _PUNCTUATION_RE.sub(" ", cleaned)
    collapsed = " ".join(cleaned.split())
    if collapsed:
        return collapsed
    return " ".join(_PUNCTUATION_RE.sub(" ", name.strip().lower()).split())


def _parse_coord(raw_lat: str | None, raw_lon: str | None) -> tuple[float, float] | None:
    if raw_lat is None or raw_lon is None:
        return None
    lat_str = raw_lat.strip()
    lon_str = raw_lon.strip()
    if not lat_str or not lon_str:
        return None
    try:
        lat = float(lat_str)
        lon = float(lon_str)
    except ValueError:
        return None
    if not (math.isfinite(lat) and math.isfinite(lon)):
        return None
    if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
        return None
    if lat == 0.0 and lon == 0.0:
        return None
    return round(lat, 6) + 0.0, round(lon, 6) + 0.0


def _parse_wheelchair_boarding(raw: str | None) -> int:
    val = (raw or "").strip()
    if val == str(WHEELCHAIR_BOARDING_ACCESSIBLE):
        return WHEELCHAIR_BOARDING_ACCESSIBLE
    if val == str(WHEELCHAIR_BOARDING_NOT_ACCESSIBLE):
        return WHEELCHAIR_BOARDING_NOT_ACCESSIBLE
    return WHEELCHAIR_BOARDING_UNKNOWN


def _parse_direction_id(raw: str | None) -> int | None:
    val = (raw or "").strip()
    if val == "0":
        return 0
    if val == "1":
        return 1
    return None


def _format_gtfs_date(raw: str | None) -> str | None:
    val = (raw or "").strip()
    match = _GTFS_DATE_RE.match(val)
    if not match:
        return None
    return f"{match.group(1)}-{match.group(2)}-{match.group(3)}"


def _iter_csv_rows(zf: zipfile.ZipFile, member_name: str) -> Iterator[dict[str, str]]:
    with zf.open(member_name, "r") as raw_stream:
        text_stream = io.TextIOWrapper(raw_stream, encoding="utf-8-sig", newline="")
        reader = csv.DictReader(text_stream)
        for row in reader:
            yield {
                str(k).strip().lower(): (v if v is not None else "")
                for k, v in row.items()
                if k is not None
            }


def _find_zip_member(zf: zipfile.ZipFile, filename: str) -> str | None:
    target = filename.lower()
    for info in zf.infolist():
        if Path(info.filename).name.lower() == target and not info.is_dir():
            return info.filename
    return None


def _require_zip_member(zf: zipfile.ZipFile, zip_path: Path, filename: str) -> str:
    member = _find_zip_member(zf, filename)
    if member is None:
        raise RuntimeError(f"Missing {filename} in GTFS ZIP: {zip_path}")
    return member


def _extract_stops(
    zf: zipfile.ZipFile,
    zip_path: Path,
) -> tuple[dict[str, dict[str, Any]], dict[str, dict[str, Any]]]:
    stops_member = _require_zip_member(zf, zip_path, "stops.txt")
    parents: dict[str, dict[str, Any]] = {}
    stops: dict[str, dict[str, Any]] = {}
    pending_entrances: list[tuple[str, str, float, float, int]] = []

    for row in _iter_csv_rows(zf, stops_member):
        loc_type = (row.get("location_type") or "").strip() or "0"
        stop_id = (row.get("stop_id") or "").strip()
        stop_name = (row.get("stop_name") or "").strip()
        if not stop_id or not stop_name:
            continue
        coords = _parse_coord(row.get("stop_lat"), row.get("stop_lon"))
        if coords is None:
            continue
        lat, lng = coords

        if loc_type == "1":
            # ADR-0004 Bug #1: never read or store wheelchair_boarding on location_type=1 rows.
            parents[stop_id] = {
                "name": stop_name,
                "normalizedName": normalize_stop_name(stop_name),
                "lat": lat,
                "lng": lng,
                "entrances": [],
            }
        elif loc_type == "0":
            entry: dict[str, Any] = {
                "name": stop_name,
                "normalizedName": normalize_stop_name(stop_name),
                "lat": lat,
                "lng": lng,
                "wheelchairBoarding": _parse_wheelchair_boarding(row.get("wheelchair_boarding")),
            }
            parent_station = (row.get("parent_station") or "").strip()
            if parent_station:
                entry["parentStationId"] = parent_station
            stops[stop_id] = entry
        elif loc_type == "2":
            parent_station = (row.get("parent_station") or "").strip()
            if not parent_station or stop_name.lower() in _GENERIC_ENTRANCE_LABELS:
                continue
            pending_entrances.append(
                (
                    parent_station,
                    stop_name,
                    lat,
                    lng,
                    _parse_wheelchair_boarding(row.get("wheelchair_boarding")),
                )
            )

    seen_entrances: dict[str, set[tuple[str, float, float]]] = {}
    for parent_id, name, lat, lng, wheelchair_boarding in pending_entrances:
        parent = parents.get(parent_id)
        if parent is None:
            continue
        dedup_key = (name.lower(), round(lat, 5), round(lng, 5))
        parent_seen = seen_entrances.setdefault(parent_id, set())
        if dedup_key in parent_seen:
            continue
        parent_seen.add(dedup_key)
        parent["entrances"].append(
            {
                "name": name,
                "lat": lat,
                "lng": lng,
                "wheelchairBoarding": wheelchair_boarding,
            }
        )

    return parents, stops


def _extract_routes(
    zf: zipfile.ZipFile,
    zip_path: Path,
) -> tuple[dict[str, str], dict[str, dict[str, Any]]]:
    routes_member = _require_zip_member(zf, zip_path, "routes.txt")
    route_id_to_short: dict[str, str] = {}
    route_meta: dict[str, dict[str, Any]] = {}

    for row in _iter_csv_rows(zf, routes_member):
        route_id = (row.get("route_id") or "").strip()
        if not route_id:
            continue
        short_name = (row.get("route_short_name") or "").strip().upper() or route_id
        long_name = (row.get("route_long_name") or "").strip()
        try:
            route_type = int((row.get("route_type") or "").strip() or str(GTFS_ROUTE_TYPE_BUS))
        except ValueError:
            route_type = GTFS_ROUTE_TYPE_BUS

        route_id_to_short[route_id] = short_name
        existing = route_meta.get(short_name)
        if existing is None:
            route_meta[short_name] = {
                "routeType": route_type,
                "routeLongName": long_name,
            }
        elif not existing["routeLongName"] and long_name:
            existing["routeLongName"] = long_name

    return route_id_to_short, route_meta


def _extract_trips(
    zf: zipfile.ZipFile,
    zip_path: Path,
    route_id_to_short: dict[str, str],
) -> dict[str, tuple[str, int | None, str]]:
    trips_member = _require_zip_member(zf, zip_path, "trips.txt")
    trips: dict[str, tuple[str, int | None, str]] = {}

    for row in _iter_csv_rows(zf, trips_member):
        trip_id = (row.get("trip_id") or "").strip()
        route_id = (row.get("route_id") or "").strip()
        short_name = route_id_to_short.get(route_id)
        if not trip_id or short_name is None:
            continue
        direction_id = _parse_direction_id(row.get("direction_id"))
        headsign = sys.intern((row.get("trip_headsign") or "").strip())
        trips[trip_id] = (sys.intern(short_name), direction_id, headsign)

    return trips


def _extract_patterns(
    zf: zipfile.ZipFile,
    zip_path: Path,
    route_meta: dict[str, dict[str, Any]],
    trip_info: dict[str, tuple[str, int | None, str]],
) -> dict[str, dict[str, Any]]:
    stop_times_member = _require_zip_member(zf, zip_path, "stop_times.txt")
    trip_stops: dict[str, list[tuple[int, str]]] = defaultdict(list)

    for row in _iter_csv_rows(zf, stop_times_member):
        trip_id = (row.get("trip_id") or "").strip()
        if trip_id not in trip_info:
            continue
        stop_id = (row.get("stop_id") or "").strip()
        if not stop_id:
            continue
        try:
            seq = int((row.get("stop_sequence") or "").strip())
        except ValueError:
            continue
        trip_stops[trip_id].append((seq, sys.intern(stop_id)))

    # Deduplicate by (route_short_name, direction_id, ordered stop_ids) and union headsigns.
    grouped_headsigns: dict[str, dict[tuple[int | None, tuple[str, ...]], set[str]]] = defaultdict(
        lambda: defaultdict(set)
    )
    for trip_id, seq_stops in trip_stops.items():
        if not seq_stops:
            continue
        seq_stops.sort(key=lambda pair: pair[0])
        ordered_stop_ids = tuple(stop_id for _, stop_id in seq_stops)
        short_name, direction_id, headsign = trip_info[trip_id]
        pattern_key = (direction_id, ordered_stop_ids)
        headsigns_set = grouped_headsigns[short_name][pattern_key]
        if headsign:
            headsigns_set.add(headsign)

    routes_out: dict[str, dict[str, Any]] = {}
    for short_name, meta in route_meta.items():
        pattern_map = grouped_headsigns.get(short_name)
        if not pattern_map:
            continue
        sorted_items = sorted(
            pattern_map.items(),
            key=lambda item: (
                -len(item[0][1]),
                item[0][0] is None,
                item[0][0] if item[0][0] is not None else 0,
                item[0][1],
            ),
        )
        routes_out[short_name] = {
            "routeType": meta["routeType"],
            "routeLongName": meta["routeLongName"],
            "patterns": [
                {
                    "directionId": direction_id,
                    "headsigns": sorted(headsigns),
                    "stopIds": list(stop_ids),
                }
                for (direction_id, stop_ids), headsigns in sorted_items
            ],
        }

    return routes_out


def _extract_feed_metadata(zf: zipfile.ZipFile) -> tuple[str | None, str | None, str | None]:
    feed_version: str | None = None
    start_date: str | None = None
    end_date: str | None = None

    feed_info_member = _find_zip_member(zf, "feed_info.txt")
    if feed_info_member is not None:
        for row in _iter_csv_rows(zf, feed_info_member):
            raw_ver = (row.get("feed_version") or "").strip()
            if raw_ver and feed_version is None:
                feed_version = raw_ver
            if start_date is None:
                start_date = _format_gtfs_date(row.get("feed_start_date"))
            if end_date is None:
                end_date = _format_gtfs_date(row.get("feed_end_date"))
            break

    if start_date is None or end_date is None:
        calendar_member = _find_zip_member(zf, "calendar.txt")
        if calendar_member is not None:
            starts: list[str] = []
            ends: list[str] = []
            for row in _iter_csv_rows(zf, calendar_member):
                s = _format_gtfs_date(row.get("start_date"))
                e = _format_gtfs_date(row.get("end_date"))
                if s:
                    starts.append(s)
                if e:
                    ends.append(e)
            if start_date is None and starts:
                start_date = min(starts)
            if end_date is None and ends:
                end_date = max(ends)

    return feed_version, start_date, end_date


def extract_ttc_gtfs(zip_path: Path, out_dir: Path) -> dict[str, Path]:
    """Extract stops.json, patterns.json, and manifest.json from a TTC GTFS ZIP archive."""
    if not zip_path.is_file():
        raise FileNotFoundError(f"TTC GTFS ZIP not found: {zip_path}")

    out_dir.mkdir(parents=True, exist_ok=True)

    with zipfile.ZipFile(zip_path, "r") as zf:
        parents, stops = _extract_stops(zf, zip_path)
        route_id_to_short, route_meta = _extract_routes(zf, zip_path)
        trip_info = _extract_trips(zf, zip_path, route_id_to_short)
        routes_out = _extract_patterns(zf, zip_path, route_meta, trip_info)
        feed_version, feed_start_date, feed_end_date = _extract_feed_metadata(zf)

    subway_stop_ids: set[str] = set()
    total_patterns = 0
    for route in routes_out.values():
        patterns = route["patterns"]
        total_patterns += len(patterns)
        if route["routeType"] == GTFS_ROUTE_TYPE_SUBWAY:
            for pattern in patterns:
                subway_stop_ids.update(pattern["stopIds"])

    subway_inaccessible_count = sum(
        1
        for stop_id in subway_stop_ids
        if stop_id in stops
        and stops[stop_id]["wheelchairBoarding"] == WHEELCHAIR_BOARDING_NOT_ACCESSIBLE
    )
    entrance_count = sum(len(parent["entrances"]) for parent in parents.values())

    stops_path = out_dir / "stops.json"
    patterns_path = out_dir / "patterns.json"
    manifest_path = out_dir / "manifest.json"

    stops_path.write_text(
        json.dumps(
            {"schemaVersion": 1, "parents": parents, "stops": stops},
            separators=(",", ":"),
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    patterns_path.write_text(
        json.dumps(
            {"schemaVersion": 1, "routes": routes_out},
            separators=(",", ":"),
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    manifest_payload = {
        "schemaVersion": 1,
        "generatedAt": datetime.now(tz=UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "feedVersion": feed_version,
        "feedStartDate": feed_start_date,
        "feedEndDate": feed_end_date,
        "counts": {
            "parents": len(parents),
            "stops": len(stops),
            "entrances": entrance_count,
            "routes": len(routes_out),
            "patterns": total_patterns,
            "subwayInaccessibleStops": subway_inaccessible_count,
        },
    }
    manifest_path.write_text(
        json.dumps(manifest_payload, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )

    return {
        "stops": stops_path,
        "patterns": patterns_path,
        "manifest": manifest_path,
    }
