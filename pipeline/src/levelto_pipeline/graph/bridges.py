"""OSM bridge pre-matching, abutment probing, and linear deck elevation interpolation."""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass

from shapely import STRtree
from shapely.geometry import LineString, Point

from levelto_pipeline.graph.geometry import (
    axial_angle_diff_deg,
    axial_bearing_deg,
    coords_to_mtm10_linestring,
    from_mtm10,
    to_mtm10,
)
from levelto_pipeline.models import Coord, RawOsmWay

BRIDGE_BUFFER_M = 4.0
BRIDGE_MIN_FRACTION = 0.80
BRIDGE_MAX_ANGLE_DIFF_DEG = 20.0
BRIDGE_SAMPLE_STEP_M = 2.0
BRIDGE_PARTIAL_MIN_SAMPLES = 5
BRIDGE_PARTIAL_MIN_FRACTION = 0.25
BRIDGE_PARTIAL_MIN_OVERLAP_M = 10.0
BRIDGE_SPAN_END_EPS_M = 0.1
ABUTMENT_PROBE_OFFSETS_M: tuple[float, ...] = (0.0, 3.0, 6.0)


@dataclass(frozen=True)
class BridgeFeature:
    """Normalized OSM bridge centerline in MTM Zone 10 coordinates."""

    osm_id: str
    name: str
    line_mtm: LineString
    length_m: float
    start_xy: tuple[float, float]
    end_xy: tuple[float, float]
    chord_bearing: float
    separates_layers: bool = True

    def distance_to_coord(self, coord: Coord) -> float:
        """MTM10 distance in meters from a WGS84 coordinate to this bridge centerline."""
        return float(Point(to_mtm10(coord[0], coord[1])).distance(self.line_mtm))


@dataclass(frozen=True)
class PreBridgeMetrics:
    """DTM elevation and Grade metrics recorded before bridge deck interpolation."""

    g_fwd: float
    max_g: float
    climb_fwd: float
    climb_rev: float
    z_u: float
    z_v: float


class BridgeIndex:
    """Spatial index over normalized OSM bridge centerlines."""

    def __init__(self, features: Sequence[BridgeFeature]) -> None:
        self.features: tuple[BridgeFeature, ...] = tuple(features)
        self.by_id: dict[str, BridgeFeature] = {f.osm_id: f for f in self.features}
        self._tree: STRtree | None = (
            STRtree([f.line_mtm for f in self.features]) if self.features else None
        )

    def query_near(self, geom_mtm: LineString | Point, radius_m: float) -> list[BridgeFeature]:
        """Return bridge features within radius_m (MTM10) of geom_mtm."""
        if self._tree is None:
            return []
        idxs = self._tree.query(geom_mtm, predicate="dwithin", distance=radius_m)
        return [self.features[int(i)] for i in idxs]


def build_bridge_index(osm_bridges: Sequence[RawOsmWay]) -> BridgeIndex:
    """Filter OSM bridge centerlines (excluding closed area polygons) and build spatial index."""
    features: list[BridgeFeature] = []
    for way in osm_bridges:
        bridge_tag = way.tags.get("bridge", "").strip().lower()
        if bridge_tag in {"", "no", "false", "0"}:
            continue
        if way.tags.get("area", "").strip().lower() == "yes":
            continue
        if len(way.coords) < 2 or way.coords[0] == way.coords[-1]:
            continue
        line_mtm = coords_to_mtm10_linestring(way.coords)
        length_m = float(line_mtm.length)
        if length_m <= 0.01:
            continue
        start_xy = (float(line_mtm.coords[0][0]), float(line_mtm.coords[0][1]))
        end_xy = (float(line_mtm.coords[-1][0]), float(line_mtm.coords[-1][1]))
        if Point(start_xy).distance(Point(end_xy)) <= 0.5:
            continue
        layer_raw = way.tags.get("layer", "").strip()
        has_positive_layer = False
        if layer_raw:
            try:
                layer_val = float(layer_raw)
                has_positive_layer = math.isfinite(layer_val) and layer_val > 0
            except ValueError:
                has_positive_layer = False
        separates_layers = bridge_tag != "boardwalk" or has_positive_layer
        features.append(
            BridgeFeature(
                osm_id=way.osm_id,
                name=way.tags.get("name", "").strip(),
                line_mtm=line_mtm,
                length_m=length_m,
                start_xy=start_xy,
                end_xy=end_xy,
                chord_bearing=axial_bearing_deg(start_xy, end_xy),
                separates_layers=separates_layers,
            )
        )
    return BridgeIndex(features)


def _sample_mtm10_points(line_mtm: LineString, step_m: float = BRIDGE_SAMPLE_STEP_M) -> list[Point]:
    total = float(line_mtm.length)
    if total <= 0.0:
        return [Point(line_mtm.coords[0][:2])]
    dists = [0.0]
    d = step_m
    while d < total - 1e-6:
        dists.append(d)
        d += step_m
    dists.append(total)
    return [line_mtm.interpolate(dist) for dist in dists]


def _local_bridge_bearing(bridge: BridgeFeature, seg_mtm: LineString) -> float:
    p_u = Point(seg_mtm.coords[0][:2])
    p_v = Point(seg_mtm.coords[-1][:2])
    d_u = float(bridge.line_mtm.project(p_u))
    d_v = float(bridge.line_mtm.project(p_v))
    if abs(d_v - d_u) <= 0.5:
        return bridge.chord_bearing
    q_u = bridge.line_mtm.interpolate(d_u)
    q_v = bridge.line_mtm.interpolate(d_v)
    return axial_bearing_deg((q_u.x, q_u.y), (q_v.x, q_v.y))


def _iter_aligned_bridge_samples(
    line_mtm: LineString,
    bridge_index: BridgeIndex,
) -> list[tuple[BridgeFeature, list[float]]]:
    if not bridge_index.features or line_mtm.length <= 0.01:
        return []
    candidates = bridge_index.query_near(line_mtm, BRIDGE_BUFFER_M)
    if not candidates:
        return []

    sample_pts = _sample_mtm10_points(line_mtm, BRIDGE_SAMPLE_STEP_M)
    p0 = (float(line_mtm.coords[0][0]), float(line_mtm.coords[0][1]))
    p1 = (float(line_mtm.coords[-1][0]), float(line_mtm.coords[-1][1]))
    seg_bearing = axial_bearing_deg(p0, p1)

    aligned: list[tuple[BridgeFeature, list[float]]] = []
    for bridge in candidates:
        bridge_bearing = _local_bridge_bearing(bridge, line_mtm)
        if axial_angle_diff_deg(seg_bearing, bridge_bearing) > BRIDGE_MAX_ANGLE_DIFF_DEG:
            continue
        dists = [float(pt.distance(bridge.line_mtm)) for pt in sample_pts]
        aligned.append((bridge, dists))
    return aligned


def match_segment_bridge(line_mtm: LineString, bridge_index: BridgeIndex) -> str | None:
    """Return matching OSM bridge osm_id iff >= 80% of 2m samples <= 4m and angle <= 20 deg."""
    best_score: tuple[float, float] | None = None
    best_id: str | None = None
    for bridge, dists in _iter_aligned_bridge_samples(line_mtm, bridge_index):
        inside = sum(1 for d in dists if d <= BRIDGE_BUFFER_M)
        frac = inside / len(dists)
        if frac < BRIDGE_MIN_FRACTION:
            continue
        mean_dist = sum(dists) / len(dists)
        score = (frac, -mean_dist)
        if best_score is None or score > best_score:
            best_score = score
            best_id = bridge.osm_id
    return best_id


def match_partial_bridge(line_mtm: LineString, bridge_index: BridgeIndex) -> str | None:
    """Match long segments overlapping a parallel bridge partially for sample smoothing."""
    if line_mtm.length < BRIDGE_PARTIAL_MIN_OVERLAP_M:
        return None
    best_score: tuple[int, float] | None = None
    best_id: str | None = None
    for bridge, dists in _iter_aligned_bridge_samples(line_mtm, bridge_index):
        inside_dists = [d for d in dists if d <= BRIDGE_BUFFER_M]
        inside = len(inside_dists)
        frac = inside / len(dists)
        if inside < BRIDGE_PARTIAL_MIN_SAMPLES:
            continue
        if frac < BRIDGE_PARTIAL_MIN_FRACTION:
            overlap_m = float(line_mtm.intersection(bridge.line_mtm.buffer(BRIDGE_BUFFER_M)).length)
            if overlap_m < BRIDGE_PARTIAL_MIN_OVERLAP_M:
                continue
        mean_inside = sum(inside_dists) / inside
        score = (inside, -mean_inside)
        if best_score is None or score > best_score:
            best_score = score
            best_id = bridge.osm_id
    return best_id


def bridge_abutment_probe_coords(bridge: BridgeFeature) -> tuple[list[Coord], list[Coord]]:
    """Return [0m, 3m, 6m] outward WGS84 probe points at bridge start and end abutments."""
    coords_xy = [(float(c[0]), float(c[1])) for c in bridge.line_mtm.coords]
    start_pt = coords_xy[0]
    next_pt = next(
        (pt for pt in coords_xy[1:] if math.hypot(pt[0] - start_pt[0], pt[1] - start_pt[1]) > 1e-3),
        coords_xy[-1],
    )
    dx_s = start_pt[0] - next_pt[0]
    dy_s = start_pt[1] - next_pt[1]
    norm_s = math.hypot(dx_s, dy_s) or 1.0

    end_pt = coords_xy[-1]
    prev_pt = next(
        (
            pt
            for pt in reversed(coords_xy[:-1])
            if math.hypot(end_pt[0] - pt[0], end_pt[1] - pt[1]) > 1e-3
        ),
        coords_xy[0],
    )
    dx_e = end_pt[0] - prev_pt[0]
    dy_e = end_pt[1] - prev_pt[1]
    norm_e = math.hypot(dx_e, dy_e) or 1.0

    start_probes = [
        from_mtm10(start_pt[0] + offset * (dx_s / norm_s), start_pt[1] + offset * (dy_s / norm_s))
        for offset in ABUTMENT_PROBE_OFFSETS_M
    ]
    end_probes = [
        from_mtm10(end_pt[0] + offset * (dx_e / norm_e), end_pt[1] + offset * (dy_e / norm_e))
        for offset in ABUTMENT_PROBE_OFFSETS_M
    ]
    return start_probes, end_probes


def bridge_tangent_bearing(bridge: BridgeFeature, proj_m: float) -> float:
    """Return local axial bearing of bridge around projected distance proj_m."""
    pa = bridge.line_mtm.interpolate(max(0.0, proj_m - 2.0))
    pb = bridge.line_mtm.interpolate(min(bridge.length_m, proj_m + 2.0))
    if pa.distance(pb) <= 1e-3:
        return bridge.chord_bearing
    return axial_bearing_deg((pa.x, pa.y), (pb.x, pb.y))


def is_point_in_bridge_span(
    pt_mtm: Point,
    bridge: BridgeFeature,
    *,
    end_eps_m: float = BRIDGE_SPAN_END_EPS_M,
) -> tuple[bool, float, float]:
    """Return (in_span, dist_m, proj_m) for an MTM10 point relative to bridge interior span."""
    dist_m = float(pt_mtm.distance(bridge.line_mtm))
    proj_m = float(bridge.line_mtm.project(pt_mtm))
    in_span = dist_m <= BRIDGE_BUFFER_M and end_eps_m < proj_m < bridge.length_m - end_eps_m
    return in_span, dist_m, proj_m


def is_abutment_coord(coord: Coord, bridge: BridgeFeature) -> bool:
    """Return True if WGS84 coord lies outside the bridge span or near either end abutment."""
    pt_mtm = Point(to_mtm10(coord[0], coord[1]))
    if float(pt_mtm.distance(bridge.line_mtm)) > BRIDGE_BUFFER_M:
        return True
    proj_m = float(bridge.line_mtm.project(pt_mtm))
    tol = min(BRIDGE_BUFFER_M, bridge.length_m * 0.2)
    return proj_m <= tol or proj_m >= bridge.length_m - tol


def interpolate_bridge_z(
    bridge: BridgeFeature,
    z_start: float,
    z_end: float,
    coord: Coord,
) -> float:
    """Linearly interpolate deck elevation along bridge between z_start and z_end."""
    pt_mtm = Point(to_mtm10(coord[0], coord[1]))
    t = float(bridge.line_mtm.project(pt_mtm)) / bridge.length_m
    t = max(0.0, min(1.0, t))
    return z_start + t * (z_end - z_start)
