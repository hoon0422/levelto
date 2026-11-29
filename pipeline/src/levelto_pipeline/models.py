"""Domain models and schemas for the LevelTO offline geospatial pipeline."""

from __future__ import annotations

import math
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any, Literal, Protocol

if TYPE_CHECKING:
    from levelto_pipeline.graph.sanity import SanityCheckReport

from pyproj import Transformer

TILE_LAT_DEG = 0.018
TILE_LNG_DEG = 0.025

Coord = tuple[float, float]
SidewalkType = Literal["both", "one", "none", "crosswalk"]

_WGS84_TO_MTM10 = Transformer.from_crs("EPSG:4326", "EPSG:2952", always_xy=True)
_MTM10_TO_WGS84 = Transformer.from_crs("EPSG:2952", "EPSG:4326", always_xy=True)


def wgs84_to_mtm10(lat: float, lng: float) -> tuple[float, float]:
    """Project WGS84 (lat, lng) into MTM Zone 10 (EPSG:2952) meters (x, y)."""
    x, y = _WGS84_TO_MTM10.transform(lng, lat)
    return float(x), float(y)


def mtm10_to_wgs84(x: float, y: float) -> Coord:
    """Inverse-project MTM Zone 10 (EPSG:2952) meters (x, y) into WGS84 (lat, lng)."""
    lng, lat = _MTM10_TO_WGS84.transform(x, y)
    return float(lat), float(lng)


def coords_wgs84_to_mtm10(coords: Sequence[Coord]) -> tuple[list[float], list[float]]:
    """Batch-project WGS84 (lat, lng) sequence into MTM10 (xs, ys)."""
    xs, ys = _WGS84_TO_MTM10.transform([c[1] for c in coords], [c[0] for c in coords])
    return [float(x) for x in xs], [float(y) for y in ys]


def coords_mtm10_to_wgs84(xs: Sequence[float], ys: Sequence[float]) -> list[Coord]:
    """Batch-inverse-project MTM10 (xs, ys) into WGS84 (lat, lng) coordinates."""
    lngs, lats = _MTM10_TO_WGS84.transform(xs, ys)
    return [(float(lat), float(lng)) for lat, lng in zip(lats, lngs, strict=True)]


@dataclass(frozen=True)
class BBox:
    """Geographic bounding box in WGS84 degrees."""

    min_lat: float
    min_lng: float
    max_lat: float
    max_lng: float

    def __post_init__(self) -> None:
        if self.min_lat >= self.max_lat or self.min_lng >= self.max_lng:
            raise ValueError(
                f"Invalid BBox ({self.min_lat}, {self.min_lng}, {self.max_lat}, {self.max_lng})"
            )

    @classmethod
    def from_center_radius_m(cls, lat: float, lng: float, radius_m: float) -> BBox:
        """Build a WGS84 bounding box covering +/- radius_m around (lat, lng) in MTM10."""
        if radius_m <= 0:
            raise ValueError(f"radius_m must be positive, got {radius_m}")
        cx, cy = _WGS84_TO_MTM10.transform(lng, lat)
        min_lng, min_lat = _MTM10_TO_WGS84.transform(cx - radius_m, cy - radius_m)
        max_lng, max_lat = _MTM10_TO_WGS84.transform(cx + radius_m, cy + radius_m)
        return cls(min_lat=min_lat, min_lng=min_lng, max_lat=max_lat, max_lng=max_lng)

    @classmethod
    def parse(cls, raw: str) -> BBox:
        """Parse 'min_lat,min_lng,max_lat,max_lng' string into a BBox."""
        parts = [part.strip() for part in raw.split(",")]
        if len(parts) != 4:
            raise ValueError(f"Expected 4 comma-separated floats in bbox, got: {raw!r}")
        min_lat, min_lng, max_lat, max_lng = (float(p) for p in parts)
        if not all(math.isfinite(v) for v in (min_lat, min_lng, max_lat, max_lng)):
            raise ValueError(f"Non-finite bbox coordinate in: {raw!r}")
        return cls(min_lat=min_lat, min_lng=min_lng, max_lat=max_lat, max_lng=max_lng)

    def intersects_coords(self, coords: Sequence[Coord]) -> bool:
        """Return True if any envelope overlap exists between coords and this BBox."""
        if not coords:
            return False
        lats = [c[0] for c in coords]
        lngs = [c[1] for c in coords]
        return not (
            max(lats) < self.min_lat
            or min(lats) > self.max_lat
            or max(lngs) < self.min_lng
            or min(lngs) > self.max_lng
        )

    def expand_m(self, margin_m: float) -> BBox:
        """Expand bbox outwards by approximately margin_m meters."""
        center_lat = (self.min_lat + self.max_lat) / 2.0
        d_lat = margin_m / 111_320.0
        cos_lat = max(0.1, math.cos(math.radians(center_lat)))
        d_lng = margin_m / (111_320.0 * cos_lat)
        return BBox(
            min_lat=self.min_lat - d_lat,
            min_lng=self.min_lng - d_lng,
            max_lat=self.max_lat + d_lat,
            max_lng=self.max_lng + d_lng,
        )


@dataclass(frozen=True)
class RawPedestrianSegment:
    """Normalized Open Toronto Pedestrian Network polyline record."""

    object_id: str
    coords: tuple[Coord, ...]
    sidewalk_description: str = ""
    crosswalk: int | bool | str | None = None
    road_type: str = ""
    px: int | float | str | None = None


@dataclass(frozen=True)
class RawCentrelineSegment:
    """Normalized Toronto Centreline polyline record."""

    linear_name_full: str
    coords: tuple[Coord, ...]


@dataclass(frozen=True)
class RawTrafficSignal:
    """Normalized Traffic Signals Tabular record."""

    px: int | float | str | None
    audible_ped_signal: int | bool | str | None


@dataclass(frozen=True)
class RawOsmWay:
    """Normalized OpenStreetMap way record from Overpass."""

    osm_id: str
    coords: tuple[Coord, ...]
    tags: dict[str, str] = field(default_factory=dict)


@dataclass(frozen=True)
class RawDatasetBundle:
    """In-memory normalized input bundle consumed by build_tiles."""

    pedestrian_segments: tuple[RawPedestrianSegment, ...]
    centreline_segments: tuple[RawCentrelineSegment, ...] = ()
    traffic_signals: tuple[RawTrafficSignal, ...] = ()
    osm_steps: tuple[RawOsmWay, ...] = ()
    osm_bridges: tuple[RawOsmWay, ...] = ()
    osm_subway_entrances: tuple[Coord, ...] = ()
    source_updated: str = "1970-01-01"


class ElevationSampler(Protocol):
    """Port for sampling bare-earth DTM elevations (meters) at (lat, lng) points."""

    def sample(self, points: Sequence[Coord]) -> list[float | None]: ...


@dataclass(frozen=True)
class CallableElevationSampler:
    """Pure-function ElevationSampler adapter for deterministic unit tests."""

    fn: Callable[[float, float], float | None]

    def sample(self, points: Sequence[Coord]) -> list[float | None]:
        return [self.fn(lat, lng) for lat, lng in points]


@dataclass(frozen=True)
class TileIndexEntry:
    nodes: int
    edges: int
    bytes: int

    def to_dict(self) -> dict[str, int]:
        return {"nodes": self.nodes, "edges": self.edges, "bytes": self.bytes}


@dataclass(frozen=True)
class TileIndex:
    version: str
    origin: dict[str, float]
    tile_size_deg: dict[str, float]
    tiles: dict[str, TileIndexEntry]

    def to_dict(self) -> dict[str, Any]:
        return {
            "version": self.version,
            "origin": self.origin,
            "tileSizeDeg": self.tile_size_deg,
            "tiles": {tid: entry.to_dict() for tid, entry in self.tiles.items()},
        }


@dataclass(frozen=True)
class GraphNode:
    lat: float
    lng: float
    z: float
    bench: bool | None = None
    edge_tiles: tuple[str, ...] | None = None

    def to_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {"lat": self.lat, "lng": self.lng, "z": self.z}
        if self.bench is not None:
            payload["bench"] = self.bench
        if self.edge_tiles is not None and len(self.edge_tiles) >= 2:
            payload["edgeTiles"] = list(self.edge_tiles)
        return payload


@dataclass(frozen=True)
class GraphEdge:
    id: str
    u: str
    v: str
    len: float
    name: str
    sw: SidewalkType
    g_fwd: float
    max_g: float
    climb_fwd: float
    climb_rev: float
    stairs: bool
    aps: bool
    trail: bool
    laneway: bool
    pts: tuple[Coord, ...]

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "u": self.u,
            "v": self.v,
            "len": self.len,
            "name": self.name,
            "sw": self.sw,
            "gFwd": self.g_fwd,
            "maxG": self.max_g,
            "climbFwd": self.climb_fwd,
            "climbRev": self.climb_rev,
            "stairs": self.stairs,
            "aps": self.aps,
            "trail": self.trail,
            "laneway": self.laneway,
            "pts": [[lat, lng] for lat, lng in self.pts],
        }


@dataclass(frozen=True)
class GraphTile:
    tile_id: str
    nodes: dict[str, GraphNode]
    edges: tuple[GraphEdge, ...]

    def to_dict(self) -> dict[str, Any]:
        return {
            "tileId": self.tile_id,
            "nodes": {nid: node.to_dict() for nid, node in self.nodes.items()},
            "edges": [edge.to_dict() for edge in self.edges],
        }


@dataclass(frozen=True)
class BuildTilesResult:
    index: TileIndex
    tiles: dict[str, GraphTile]
    report: SanityCheckReport | None = None
