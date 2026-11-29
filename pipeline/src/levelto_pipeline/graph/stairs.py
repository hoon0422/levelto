"""OSM highway=steps indoor/underground filtering and 8m/5m parallel overlap matching."""

from __future__ import annotations

from collections.abc import Iterator, Sequence
from dataclasses import dataclass

from shapely import STRtree
from shapely.geometry import LineString, Point
from shapely.geometry.base import BaseGeometry

from levelto_pipeline.graph.geometry import (
    axial_angle_diff_deg,
    axial_bearing_deg,
    coords_to_mtm10_linestring,
)
from levelto_pipeline.models import RawOsmWay

STAIRS_BUFFER_M = 8.0
STAIRS_MIN_PARALLEL_OVERLAP_M = 5.0
STAIRS_MAX_ANGLE_DIFF_DEG = 45.0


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


def _local_stair_bearing(stair_mtm: LineString, mid_pt: Point, chord_bearing: float) -> float:
    total = float(stair_mtm.length)
    d_mid = float(stair_mtm.project(mid_pt))
    d_a = max(0.0, d_mid - 2.0)
    d_b = min(total, d_mid + 2.0)
    if d_b - d_a <= 0.5:
        return chord_bearing
    qa = stair_mtm.interpolate(d_a)
    qb = stair_mtm.interpolate(d_b)
    return axial_bearing_deg((qa.x, qa.y), (qb.x, qb.y))


def compute_parallel_overlap_m(
    seg_mtm: LineString,
    stair_mtm: LineString,
    *,
    buffer_m: float = STAIRS_BUFFER_M,
    max_angle_diff_deg: float = STAIRS_MAX_ANGLE_DIFF_DEG,
) -> float:
    """Projected interval-union length (m) along stair_mtm where seg_mtm runs parallel <= 8m."""
    if seg_mtm.length <= 0.01 or stair_mtm.length <= 0.01:
        return 0.0
    clipped = seg_mtm.intersection(stair_mtm.buffer(buffer_m))
    if clipped.is_empty:
        return 0.0

    s_coords = list(stair_mtm.coords)
    chord_bearing = axial_bearing_deg(
        (float(s_coords[0][0]), float(s_coords[0][1])),
        (float(s_coords[-1][0]), float(s_coords[-1][1])),
    )

    intervals: list[tuple[float, float]] = []
    for line in _iter_linestrings(clipped):
        pts = [(float(c[0]), float(c[1])) for c in line.coords]
        for p0, p1 in zip(pts, pts[1:], strict=False):
            if ((p1[0] - p0[0]) ** 2 + (p1[1] - p0[1]) ** 2) ** 0.5 <= 1e-6:
                continue
            sub_bearing = axial_bearing_deg(p0, p1)
            mid_pt = Point((p0[0] + p1[0]) / 2.0, (p0[1] + p1[1]) / 2.0)
            stair_bearing = _local_stair_bearing(stair_mtm, mid_pt, chord_bearing)
            if axial_angle_diff_deg(sub_bearing, stair_bearing) > max_angle_diff_deg:
                continue
            d0 = float(stair_mtm.project(Point(p0)))
            d1 = float(stair_mtm.project(Point(p1)))
            lo, hi = (d0, d1) if d0 <= d1 else (d1, d0)
            if hi - lo > 1e-6:
                intervals.append((lo, hi))

    if not intervals:
        return 0.0
    intervals.sort()
    merged: list[list[float]] = [[intervals[0][0], intervals[0][1]]]
    for lo, hi in intervals[1:]:
        if lo <= merged[-1][1]:
            merged[-1][1] = max(merged[-1][1], hi)
        else:
            merged.append([lo, hi])
    return sum(hi - lo for lo, hi in merged)


@dataclass(frozen=True)
class _StairsFeature:
    osm_id: str
    line_mtm: LineString


class StairsIndex:
    """Spatial index of filtered outdoor OSM highway=steps ways."""

    def __init__(self, features: Sequence[_StairsFeature]) -> None:
        self._features: tuple[_StairsFeature, ...] = tuple(features)
        self._tree: STRtree | None = (
            STRtree([f.line_mtm for f in self._features]) if self._features else None
        )

    def matches(self, seg_mtm: LineString) -> bool:
        """Return True iff seg_mtm overlaps any outdoor staircase >= 5m parallel within 8m."""
        if self._tree is None or seg_mtm.length < STAIRS_MIN_PARALLEL_OVERLAP_M:
            return False
        idxs = self._tree.query(seg_mtm, predicate="dwithin", distance=STAIRS_BUFFER_M)
        for idx_np in idxs:
            stair = self._features[int(idx_np)]
            if compute_parallel_overlap_m(seg_mtm, stair.line_mtm) >= STAIRS_MIN_PARALLEL_OVERLAP_M:
                return True
        return False


def build_stairs_index(osm_steps: Sequence[RawOsmWay]) -> StairsIndex:
    """Filter OSM steps ways to outdoor public stairs and build an MTM10 spatial index."""
    features: list[_StairsFeature] = []
    for way in osm_steps:
        if not is_outdoor_public_stairs(way.tags):
            continue
        if len(way.coords) < 2:
            continue
        line_mtm = coords_to_mtm10_linestring(way.coords)
        if line_mtm.length <= 0.01:
            continue
        features.append(_StairsFeature(osm_id=way.osm_id, line_mtm=line_mtm))
    return StairsIndex(features)
