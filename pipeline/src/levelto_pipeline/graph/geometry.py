"""MTM Zone 10 (EPSG:2952) geometry, 5m sampling, and Grade metric helpers."""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass
from itertools import pairwise

from shapely.geometry import LineString

from levelto_pipeline.models import (
    Coord,
    coords_mtm10_to_wgs84,
    coords_wgs84_to_mtm10,
    mtm10_to_wgs84,
    wgs84_to_mtm10,
)

to_mtm10 = wgs84_to_mtm10
from_mtm10 = mtm10_to_wgs84


@dataclass(frozen=True)
class GradeMetrics:
    """Computed Grade, Peak Grade, cumulative climb/descent, and resolved endpoint elevations."""

    g_fwd: float
    max_g: float
    climb_fwd: float
    climb_rev: float
    z_u: float
    z_v: float


def grade_pct(z_u: float, z_v: float, length_m: float) -> float:
    """Compute signed average Grade (%) from z_u to z_v over length_m."""
    return ((z_v - z_u) / length_m) * 100.0 if length_m > 1e-6 else 0.0


def coords_to_mtm10_linestring(coords: Sequence[Coord]) -> LineString:
    """Build an EPSG:2952 LineString from WGS84 (lat, lng) coordinates."""
    if len(coords) < 2:
        raise ValueError("Polyline requires at least 2 coordinates")
    xs, ys = coords_wgs84_to_mtm10(coords)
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
    coords = coords_mtm10_to_wgs84([pt.x for pt in sample_xy], [pt.y for pt in sample_xy])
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
) -> GradeMetrics:
    """Compute GradeMetrics from 5m DTM samples and optional override endpoint elevations."""
    merged = list(sample_z)
    if merged and z_u is not None and math.isfinite(z_u):
        merged[0] = float(z_u)
    if merged and z_v is not None and math.isfinite(z_v):
        merged[-1] = float(z_v)

    filled = _fill_nodata_elevations(merged, sample_s)
    resolved_u = filled[0] if filled else 0.0
    resolved_v = filled[-1] if filled else 0.0

    g_fwd = grade_pct(resolved_u, resolved_v, length_m)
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

    return GradeMetrics(
        g_fwd=g_fwd,
        max_g=max_g,
        climb_fwd=climb_fwd,
        climb_rev=climb_rev,
        z_u=resolved_u,
        z_v=resolved_v,
    )


def axial_bearing_deg(p0_xy: tuple[float, float], p1_xy: tuple[float, float]) -> float:
    """Compute undirected (axial) bearing in [0, 180) degrees from north in MTM10 XY."""
    dx = p1_xy[0] - p0_xy[0]
    dy = p1_xy[1] - p0_xy[1]
    if abs(dx) < 1e-12 and abs(dy) < 1e-12:
        return 0.0
    return math.degrees(math.atan2(dx, dy)) % 180.0


def axial_angle_diff_deg(b1: float, b2: float) -> float:
    """Minimum undirected angle difference between two bearings in [0, 90] degrees."""
    diff = abs((b1 - b2) % 180.0)
    return min(diff, 180.0 - diff)
