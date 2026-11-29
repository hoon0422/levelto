"""MTM Zone 10 (EPSG:2952) geometry, 5m sampling, and slope metric helpers."""

from __future__ import annotations

import math
from collections.abc import Sequence
from itertools import pairwise

from pyproj import Transformer
from shapely.geometry import LineString

from levelto_pipeline.models import Coord

_TO_MTM10 = Transformer.from_crs("EPSG:4326", "EPSG:2952", always_xy=True)
_FROM_MTM10 = Transformer.from_crs("EPSG:2952", "EPSG:4326", always_xy=True)


def to_mtm10(lat: float, lng: float) -> tuple[float, float]:
    """Project WGS84 (lat, lng) into MTM Zone 10 (EPSG:2952) meters (x, y)."""
    x, y = _TO_MTM10.transform(lng, lat)
    return float(x), float(y)


def from_mtm10(x: float, y: float) -> Coord:
    """Inverse-project MTM Zone 10 (EPSG:2952) meters (x, y) into WGS84 (lat, lng)."""
    lng, lat = _FROM_MTM10.transform(x, y)
    return float(lat), float(lng)


def coords_to_mtm10_linestring(coords: Sequence[Coord]) -> LineString:
    """Build an EPSG:2952 LineString from WGS84 (lat, lng) coordinates."""
    if len(coords) < 2:
        raise ValueError("Polyline requires at least 2 coordinates")
    lats = [c[0] for c in coords]
    lngs = [c[1] for c in coords]
    xs, ys = _TO_MTM10.transform(lngs, lats)
    return LineString(list(zip(xs, ys, strict=True)))


def sample_polyline_points(
    line_mtm: LineString,
    step_m: float = 5.0,
) -> tuple[list[Coord], list[float]]:
    """Sample (lat, lng) points and cumulative distances every step_m, including endpoints."""
    total_len = float(line_mtm.length)
    if total_len <= 0.0:
        pt = from_mtm10(*line_mtm.coords[0][:2])
        return [pt], [0.0]

    distances: list[float] = [0.0]
    d = step_m
    while d < total_len - 1e-6:
        distances.append(d)
        d += step_m
    distances.append(total_len)

    sample_xy = [line_mtm.interpolate(dist) for dist in distances]
    xs = [pt.x for pt in sample_xy]
    ys = [pt.y for pt in sample_xy]
    lngs, lats = _FROM_MTM10.transform(xs, ys)
    coords = [(float(lat), float(lng)) for lat, lng in zip(lats, lngs, strict=True)]
    return coords, distances


def _fill_nodata_elevations(
    values: Sequence[float | None],
    distances: Sequence[float],
) -> list[float]:
    """Fill None elevation entries via distance-weighted linear interpolation or nearest clamp."""
    valid_indices = [i for i, v in enumerate(values) if v is not None and math.isfinite(v)]
    if not valid_indices:
        return [0.0] * len(values)

    filled: list[float] = [0.0] * len(values)
    for idx in valid_indices:
        v = values[idx]
        assert v is not None
        filled[idx] = float(v)

    first_valid = valid_indices[0]
    for i in range(0, first_valid):
        filled[i] = filled[first_valid]

    last_valid = valid_indices[-1]
    for i in range(last_valid + 1, len(values)):
        filled[i] = filled[last_valid]

    for left_idx, right_idx in pairwise(valid_indices):
        if right_idx == left_idx + 1:
            continue
        span = distances[right_idx] - distances[left_idx]
        for i in range(left_idx + 1, right_idx):
            alpha = (distances[i] - distances[left_idx]) / span if span > 1e-9 else 0.0
            filled[i] = filled[left_idx] + alpha * (filled[right_idx] - filled[left_idx])

    return filled


def compute_grade_metrics(
    sample_z: Sequence[float | None],
    sample_s: Sequence[float],
    z_u: float | None,
    z_v: float | None,
    length_m: float,
) -> tuple[float, float, float, float, float, float]:
    """Compute (g_fwd, max_g, climb_fwd, climb_rev, resolved_z_u, resolved_z_v) from 5m samples."""
    merged = list(sample_z)
    if merged and z_u is not None and math.isfinite(z_u):
        merged[0] = float(z_u)
    if merged and z_v is not None and math.isfinite(z_v):
        merged[-1] = float(z_v)

    filled = _fill_nodata_elevations(merged, sample_s)
    resolved_u = filled[0] if filled else 0.0
    resolved_v = filled[-1] if filled else 0.0

    g_fwd = ((resolved_v - resolved_u) / length_m) * 100.0 if length_m > 1e-6 else 0.0
    max_g = 0.0
    climb_fwd = 0.0
    climb_rev = 0.0

    for i in range(len(filled) - 1):
        ds = sample_s[i + 1] - sample_s[i]
        if ds <= 1e-6:
            continue
        dz = filled[i + 1] - filled[i]
        seg_grade = abs(dz / ds) * 100.0
        if seg_grade > max_g:
            max_g = seg_grade
        if dz > 0.0:
            climb_fwd += dz
        else:
            climb_rev += -dz

    return g_fwd, max_g, climb_fwd, climb_rev, resolved_u, resolved_v


def axial_bearing_deg(p0_xy: tuple[float, float], p1_xy: tuple[float, float]) -> float:
    """Compute undirected (axial) bearing in [0, 180) degrees from north in MTM10 XY."""
    dx = p1_xy[0] - p0_xy[0]
    dy = p1_xy[1] - p0_xy[1]
    if abs(dx) < 1e-12 and abs(dy) < 1e-12:
        return 0.0
    angle = math.degrees(math.atan2(dx, dy)) % 180.0
    return angle


def axial_angle_diff_deg(b1: float, b2: float) -> float:
    """Minimum undirected angle difference between two bearings in [0, 90] degrees."""
    diff = abs((b1 - b2) % 180.0)
    return min(diff, 180.0 - diff)
