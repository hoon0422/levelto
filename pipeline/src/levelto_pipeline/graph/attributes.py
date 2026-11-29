"""Open Toronto Pedestrian Network, Traffic Signals (APS), and Centreline attribute mapping."""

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
)
from levelto_pipeline.models import (
    RawCentrelineSegment,
    RawTrafficSignal,
    SidewalkType,
)

CENTRELINE_MATCH_RADIUS_M = 20.0
CENTRELINE_MAX_ANGLE_DIFF_DEG = 20.0


def _is_truthy_one(value: int | float | bool | str | None) -> bool:
    if value is None:
        return False
    if isinstance(value, bool):
        return value
    if isinstance(value, int | float):
        return math.isfinite(value) and value == 1
    normalized = value.strip().lower()
    return normalized in {"1", "1.0", "true", "yes"}


def map_sidewalk(
    sidewalk_description: str,
    crosswalk: int | bool | str | None,
    road_type: str,
) -> SidewalkType | None:
    """Apply the 7-tier SIDEWALK_DESCRIPTION + CROSSWALK priority rules; return None to exclude."""
    if _is_truthy_one(crosswalk):
        return "crosswalk"

    desc = (sidewalk_description or "").strip().lower()
    if desc.startswith("roadway under development"):
        return None

    if any(
        token in desc
        for token in (
            "both sides",
            "city walkway",
            "recreational trail",
            "laneway with sidewalk on both sides",
        )
    ):
        return "both"

    if (
        "one side" in desc
        or (not desc.startswith("no sidewalk") and "side only" in desc)
        or "partially" in desc
        or desc.startswith("partial")
        or desc.startswith("laneway with ")
    ):
        return "one"

    if desc.startswith("no sidewalk"):
        return "none"

    if "laneway without any sidewalks" in desc or desc.startswith(
        "not applicable; may be outdated"
    ):
        return "none"

    if desc in {"not applicable", "n/a", ""} and road_type.strip().lower() in {
        "walkway",
        "pathway",
        "trail",
    }:
        return "both"

    return "none"


def parse_px_int(value: int | float | str | None) -> int | None:
    """Coerce a PX identifier (int, float string like '1234.0', etc.) to int if valid."""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value if value > 0 else None
    if isinstance(value, float):
        if not math.isfinite(value) or value <= 0 or not value.is_integer():
            return None
        return int(value)
    text = value.strip()
    if not text:
        return None
    try:
        parsed = float(text)
    except ValueError:
        return None
    if not math.isfinite(parsed) or parsed <= 0 or not parsed.is_integer():
        return None
    return int(parsed)


def build_aps_px_set(signals: Sequence[RawTrafficSignal]) -> set[int]:
    """Build the set of integer PX intersection IDs that have AUDIBLEPEDSIGNAL = 1."""
    aps_px: set[int] = set()
    for sig in signals:
        if not _is_truthy_one(sig.audible_ped_signal):
            continue
        px = parse_px_int(sig.px)
        if px is not None:
            aps_px.add(px)
    return aps_px


@dataclass(frozen=True)
class _CentrelineFeature:
    name: str
    line_mtm: LineString
    chord_bearing: float


class CentrelineIndex:
    """MTM10 spatial index over Toronto Centreline street segments."""

    def __init__(self, features: Sequence[_CentrelineFeature]) -> None:
        self._features: tuple[_CentrelineFeature, ...] = tuple(features)
        self._tree: STRtree | None = (
            STRtree([f.line_mtm for f in self._features]) if self._features else None
        )

    def match_street_name(self, seg_mtm: LineString, sw: SidewalkType) -> str:
        """Return closest parallel LINEAR_NAME_FULL within 20m and +/-20 deg, or fallback."""
        fallback = "crosswalk" if sw == "crosswalk" else "path"
        if self._tree is None or seg_mtm.length <= 0.01:
            return fallback

        p0 = (float(seg_mtm.coords[0][0]), float(seg_mtm.coords[0][1]))
        p1 = (float(seg_mtm.coords[-1][0]), float(seg_mtm.coords[-1][1]))
        seg_bearing = axial_bearing_deg(p0, p1)
        mid_pt = seg_mtm.interpolate(0.5, normalized=True)
        u_pt = Point(p0)
        v_pt = Point(p1)

        idxs = self._tree.query(seg_mtm, predicate="dwithin", distance=CENTRELINE_MATCH_RADIUS_M)
        best_score: tuple[float, float] | None = None
        best_name: str | None = None

        for idx_np in idxs:
            feat = self._features[int(idx_np)]
            local_bearing = _local_centreline_bearing(feat, u_pt, v_pt, mid_pt)
            angle_diff = axial_angle_diff_deg(seg_bearing, local_bearing)
            if angle_diff > CENTRELINE_MAX_ANGLE_DIFF_DEG:
                continue

            d_mid = float(mid_pt.distance(feat.line_mtm))
            d_u = float(u_pt.distance(feat.line_mtm))
            d_v = float(v_pt.distance(feat.line_mtm))
            if d_mid > CENTRELINE_MATCH_RADIUS_M:
                continue
            mean_dist = (d_u + d_mid + d_v) / 3.0
            score = (mean_dist, angle_diff)
            if best_score is None or score < best_score:
                best_score = score
                best_name = feat.name

        return best_name if best_name else fallback


def _local_centreline_bearing(
    feat: _CentrelineFeature,
    u_pt: Point,
    v_pt: Point,
    mid_pt: Point,
) -> float:
    d_u = float(feat.line_mtm.project(u_pt))
    d_v = float(feat.line_mtm.project(v_pt))
    if abs(d_v - d_u) > 1.0:
        q_u = feat.line_mtm.interpolate(d_u)
        q_v = feat.line_mtm.interpolate(d_v)
        return axial_bearing_deg((q_u.x, q_u.y), (q_v.x, q_v.y))

    total = float(feat.line_mtm.length)
    d_mid = float(feat.line_mtm.project(mid_pt))
    d_a = max(0.0, d_mid - 5.0)
    d_b = min(total, d_mid + 5.0)
    if d_b - d_a <= 0.5:
        return feat.chord_bearing
    q_a = feat.line_mtm.interpolate(d_a)
    q_b = feat.line_mtm.interpolate(d_b)
    return axial_bearing_deg((q_a.x, q_a.y), (q_b.x, q_b.y))


def build_centreline_index(segments: Sequence[RawCentrelineSegment]) -> CentrelineIndex:
    """Build MTM10 spatial index from named Toronto Centreline records."""
    features: list[_CentrelineFeature] = []
    for seg in segments:
        name = seg.linear_name_full.strip()
        if not name or len(seg.coords) < 2:
            continue
        line_mtm = coords_to_mtm10_linestring(seg.coords)
        if line_mtm.length <= 0.01:
            continue
        p0 = (float(line_mtm.coords[0][0]), float(line_mtm.coords[0][1]))
        p1 = (float(line_mtm.coords[-1][0]), float(line_mtm.coords[-1][1]))
        features.append(
            _CentrelineFeature(
                name=name,
                line_mtm=line_mtm,
                chord_bearing=axial_bearing_deg(p0, p1),
            )
        )
    return CentrelineIndex(features)
