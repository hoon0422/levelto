"""OSM highway=steps filtering, 1m+ stair-coverage & road-type asymmetric matching."""

from __future__ import annotations

import math
from collections.abc import Iterator, Sequence
from dataclasses import dataclass

from shapely import STRtree
from shapely.geometry import LineString, Point
from shapely.geometry.base import BaseGeometry

from levelto_pipeline.graph.geometry import (
    axial_angle_diff_deg,
    axial_bearing_deg,
    coords_to_mtm10_linestring,
    to_mtm10,
)
from levelto_pipeline.models import Coord, RawOsmWay, SidewalkType

STREET_ROAD_TYPES: frozenset[str] = frozenset(
    {"major arterial", "minor arterial", "collector", "local"}
)
PEDESTRIAN_BUFFER_M = 5.0
LANEWAY_BUFFER_M = 4.0
STREET_BUFFER_M = 3.0
STAIRS_MIN_OVERLAP_M = 1.0
STAIRS_LONG_OVERLAP_M = 5.0
STAIRS_MAX_ANGLE_DIFF_DEG = 45.0
SUBWAY_ENTRANCE_EXCLUDE_DIST_M = 3.0
SUBWAY_ENTRANCE_MAX_STAIR_LEN_M = 30.0
STAIRS_OVERLAP_CHUNK_M = 2.0


@dataclass(frozen=True)
class StairsMatch:
    """Best parallel outdoor staircase match metadata for an edge."""

    osm_id: str
    overlap_m: float
    stair_len_m: float
    stair_coverage: float
    edge_ratio: float
    distance_m: float


def _is_truthy_tag(raw: str | None) -> bool:
    if raw is None:
        return False
    val = raw.strip().lower()
    return val not in {"", "no", "false", "0"}


def _is_negative_or_range(raw: str | None) -> bool:
    if raw is None:
        return False
    val = raw.strip()
    if not val:
        return False
    if ";" in val or "," in val or "-" in val[1:]:
        return True
    try:
        return float(val) < 0.0
    except ValueError:
        return False


def is_outdoor_public_stairs(tags: dict[str, str]) -> bool:
    """Return False for indoor, subterranean, range-level, escalator, or private steps."""
    highway = tags.get("highway")
    if highway is not None and highway.strip().lower() != "steps":
        return False
    if _is_truthy_tag(tags.get("indoor")):
        return False
    if _is_negative_or_range(tags.get("level")):
        return False
    if _is_negative_or_range(tags.get("layer")):
        return False
    if _is_truthy_tag(tags.get("tunnel")):
        return False
    if (tags.get("location") or "").strip().lower() in {"underground", "indoor"}:
        return False
    if _is_truthy_tag(tags.get("conveying")):
        return False
    if (tags.get("access") or "").strip().lower() == "private":
        return False
    return True


def _iter_linestrings(geom: BaseGeometry) -> Iterator[LineString]:
    if geom.is_empty:
        return
    if isinstance(geom, LineString):
        yield geom
        return
    geoms = getattr(geom, "geoms", None)
    if geoms is not None:
        for sub in geoms:
            yield from _iter_linestrings(sub)


def _local_line_bearing(line_mtm: LineString, mid_pt: Point, chord_bearing: float) -> float:
    total = float(line_mtm.length)
    d_mid = float(line_mtm.project(mid_pt))
    d_a = max(0.0, d_mid - 1.5)
    d_b = min(total, d_mid + 1.5)
    if d_b - d_a <= 0.2:
        return chord_bearing
    qa = line_mtm.interpolate(d_a)
    qb = line_mtm.interpolate(d_b)
    return axial_bearing_deg((qa.x, qa.y), (qb.x, qb.y))


def compute_parallel_overlap_m(
    seg_mtm: LineString,
    stair_mtm: LineString,
    *,
    buffer_m: float = PEDESTRIAN_BUFFER_M,
    max_angle_diff_deg: float = STAIRS_MAX_ANGLE_DIFF_DEG,
) -> float:
    """Length (m) of stair_mtm beside seg_mtm running locally parallel (<= 2m chunks)."""
    if seg_mtm.length <= 0.01 or stair_mtm.length <= 0.01:
        return 0.0
    # Flat endcaps avoid counting stairs extending beyond segment endpoints/intersections.
    clipped = stair_mtm.intersection(seg_mtm.buffer(buffer_m, cap_style="flat"))
    if clipped.is_empty:
        return 0.0

    seg_coords = list(seg_mtm.coords)
    seg_chord = axial_bearing_deg(
        (float(seg_coords[0][0]), float(seg_coords[0][1])),
        (float(seg_coords[-1][0]), float(seg_coords[-1][1])),
    )

    total_overlap = 0.0
    for line in _iter_linestrings(clipped):
        pts = [(float(c[0]), float(c[1])) for c in line.coords]
        for p0, p1 in zip(pts, pts[1:], strict=False):
            dx = p1[0] - p0[0]
            dy = p1[1] - p0[1]
            sub_len = (dx * dx + dy * dy) ** 0.5
            if sub_len <= 1e-6:
                continue
            stair_bearing = axial_bearing_deg(p0, p1)
            n_chunks = max(1, math.ceil(sub_len / STAIRS_OVERLAP_CHUNK_M))
            chunk_len = sub_len / n_chunks
            for idx in range(n_chunks):
                t = (idx + 0.5) / n_chunks
                mid_pt = Point(p0[0] + dx * t, p0[1] + dy * t)
                local_seg_bearing = _local_line_bearing(seg_mtm, mid_pt, seg_chord)
                if axial_angle_diff_deg(stair_bearing, local_seg_bearing) <= max_angle_diff_deg:
                    total_overlap += chunk_len
    return total_overlap


@dataclass(frozen=True)
class _StairsFeature:
    osm_id: str
    line_mtm: LineString


def _select_buffer_m(road_type_norm: str) -> float:
    if road_type_norm in STREET_ROAD_TYPES:
        return STREET_BUFFER_M
    if road_type_norm == "laneway":
        return LANEWAY_BUFFER_M
    return PEDESTRIAN_BUFFER_M


class StairsIndex:
    """Spatial index of filtered outdoor OSM highway=steps ways."""

    def __init__(self, features: Sequence[_StairsFeature]) -> None:
        self._features: tuple[_StairsFeature, ...] = tuple(features)
        self._tree: STRtree | None = (
            STRtree([f.line_mtm for f in self._features]) if self._features else None
        )

    def match(
        self,
        seg_mtm: LineString,
        *,
        sw: SidewalkType = "both",
        road_type: str = "",
        g_fwd: float = 0.0,
        max_g: float = 0.0,
        is_bridge: bool = False,
    ) -> StairsMatch | None:
        """Return best outdoor staircase match via road-type-asymmetric rules."""
        if self._tree is None or seg_mtm.length < STAIRS_MIN_OVERLAP_M or sw == "crosswalk":
            return None

        rt_norm = road_type.strip().lower()
        is_street = rt_norm in STREET_ROAD_TYPES
        buffer_m = _select_buffer_m(rt_norm)

        best: StairsMatch | None = None
        idxs = self._tree.query(seg_mtm, predicate="dwithin", distance=buffer_m)
        for idx_np in idxs:
            stair = self._features[int(idx_np)]
            stair_len = float(stair.line_mtm.length)
            if stair_len <= 0.01:
                continue
            ov = compute_parallel_overlap_m(seg_mtm, stair.line_mtm, buffer_m=buffer_m)
            if ov < STAIRS_MIN_OVERLAP_M:
                continue
            cov = ov / stair_len
            edge_ratio = ov / float(seg_mtm.length)

            if not is_street:
                matched = (ov >= STAIRS_MIN_OVERLAP_M and cov >= 0.50) or (
                    ov >= STAIRS_LONG_OVERLAP_M and (abs(g_fwd) >= 3.0 or max_g >= 8.0)
                )
            else:
                base_ok = (ov >= STAIRS_LONG_OVERLAP_M and cov >= 0.50) or (
                    ov >= STAIRS_MIN_OVERLAP_M and cov >= 0.70
                )
                if is_bridge:
                    matched = base_ok and edge_ratio >= 0.40
                else:
                    grade_confirms = abs(g_fwd) >= 5.0 or (max_g >= 15.0 and edge_ratio >= 0.20)
                    matched = base_ok and (edge_ratio >= 0.40 or grade_confirms)

            if not matched:
                continue
            dist = float(seg_mtm.distance(stair.line_mtm))
            if best is None or ov > best.overlap_m:
                best = StairsMatch(
                    osm_id=stair.osm_id,
                    overlap_m=ov,
                    stair_len_m=stair_len,
                    stair_coverage=cov,
                    edge_ratio=edge_ratio,
                    distance_m=dist,
                )
        return best

    def matches(
        self,
        seg_mtm: LineString,
        *,
        sw: SidewalkType = "both",
        road_type: str = "",
        g_fwd: float = 0.0,
        max_g: float = 0.0,
        is_bridge: bool = False,
    ) -> bool:
        """Return True iff seg_mtm matches any outdoor staircase."""
        return (
            self.match(
                seg_mtm,
                sw=sw,
                road_type=road_type,
                g_fwd=g_fwd,
                max_g=max_g,
                is_bridge=is_bridge,
            )
            is not None
        )


def build_stairs_index(
    osm_steps: Sequence[RawOsmWay],
    subway_entrances: Sequence[Coord] = (),
) -> StairsIndex:
    """Filter OSM steps ways to outdoor public stairs (excluding subway entrances) and index."""
    subway_tree: STRtree | None = None
    if subway_entrances:
        subway_pts = [Point(to_mtm10(lat, lng)) for lat, lng in subway_entrances]
        subway_tree = STRtree(subway_pts)

    features: list[_StairsFeature] = []
    for way in osm_steps:
        if not is_outdoor_public_stairs(way.tags):
            continue
        if len(way.coords) < 2:
            continue
        line_mtm = coords_to_mtm10_linestring(way.coords)
        if line_mtm.length <= 0.01:
            continue
        if subway_tree is not None and line_mtm.length <= SUBWAY_ENTRANCE_MAX_STAIR_LEN_M:
            nearby_entrances = subway_tree.query(
                line_mtm, predicate="dwithin", distance=SUBWAY_ENTRANCE_EXCLUDE_DIST_M
            )
            if len(nearby_entrances) > 0:
                continue
        features.append(_StairsFeature(osm_id=way.osm_id, line_mtm=line_mtm))
    return StairsIndex(features)
