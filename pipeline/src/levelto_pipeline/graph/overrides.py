"""Declarative spatial + bearing override table validation and application."""

from __future__ import annotations

import json
import re
from collections.abc import Sequence
from dataclasses import dataclass, replace
from pathlib import Path

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from shapely.geometry import Point

from levelto_pipeline.graph.geometry import (
    axial_angle_diff_deg,
    axial_bearing_deg,
    from_mtm10,
    grade_pct,
    to_mtm10,
)
from levelto_pipeline.graph.topology import WorkingSegment
from levelto_pipeline.models import GraphEdge

_FORBIDDEN_SOURCE_PATTERN = re.compile(
    r"\bgsv\b|google\s*(street[\s_-]*view|maps|earth)|street[\s_-]*view|streetview|photorealistic|3d\s*tiles",
    re.IGNORECASE,
)


class OverrideMatcher(BaseModel):
    """Spatial + axial-bearing matcher (volatile OBJECTID / edge_id keys are forbidden)."""

    model_config = ConfigDict(extra="forbid")

    bbox: tuple[float, float, float, float] | None = None
    center_lat: float | None = None
    center_lng: float | None = None
    radius_m: float = Field(default=15.0, gt=0.0)
    bearing_deg: float | None = Field(default=None, ge=0.0, lt=180.0)
    bearing_tolerance_deg: float = Field(default=20.0, ge=0.0, le=90.0)
    street_name: str | None = None

    @model_validator(mode="after")
    def _validate_spatial_bounds(self) -> OverrideMatcher:
        if (self.center_lat is None) != (self.center_lng is None):
            raise ValueError("center_lat and center_lng must be provided together")
        if self.bbox is not None:
            min_lat, min_lng, max_lat, max_lng = self.bbox
            if min_lat >= max_lat or min_lng >= max_lng:
                raise ValueError(f"Invalid override matcher bbox: {self.bbox}")
        if self.bbox is None and self.center_lat is None:
            raise ValueError("OverrideMatcher requires bbox and/or (center_lat, center_lng)")
        return self


class OverridePatch(BaseModel):
    """Target attributes to overwrite on matched edges."""

    model_config = ConfigDict(extra="forbid")

    z_u: float | None = None
    z_v: float | None = None
    g_fwd: float | None = None
    max_g: float | None = None
    climb_fwd: float | None = None
    climb_rev: float | None = None
    stairs: bool | None = None
    bridge_override: bool | None = None

    @model_validator(mode="after")
    def _validate_non_empty(self) -> OverridePatch:
        if all(
            v is None
            for v in (
                self.z_u,
                self.z_v,
                self.g_fwd,
                self.max_g,
                self.climb_fwd,
                self.climb_rev,
                self.stairs,
                self.bridge_override,
            )
        ):
            raise ValueError("OverridePatch must specify at least one field to update")
        return self


class OverrideRule(BaseModel):
    """Single audited override entry backed by open-license or field-survey evidence."""

    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1)
    matcher: OverrideMatcher
    patch: OverridePatch
    reason: str = Field(min_length=1)
    source: str = Field(min_length=1)

    @field_validator("id", "reason")
    @classmethod
    def _require_non_blank(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("Field must not be blank")
        return stripped

    @field_validator("source")
    @classmethod
    def _validate_open_source(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("source must not be blank")
        if _FORBIDDEN_SOURCE_PATTERN.search(stripped):
            raise ValueError(
                "Override source violates Google Maps Platform Terms 3.2.3 "
                "(Google Street View / Photorealistic 3D Tiles are prohibited)"
            )
        return stripped


@dataclass(frozen=True)
class OverrideAuditEntry:
    """Audit summary for one declarative override rule."""

    rule_id: str
    matched_edge_ids: tuple[str, ...]
    match_count: int
    stale: bool
    reason: str
    source: str

    def to_dict(self) -> dict[str, object]:
        return {
            "ruleId": self.rule_id,
            "matchedEdgeIds": list(self.matched_edge_ids),
            "matchCount": self.match_count,
            "stale": self.stale,
            "reason": self.reason,
            "source": self.source,
        }


def load_overrides(path: Path) -> list[OverrideRule]:
    """Load and validate a JSON declarative override file."""
    raw = json.loads(path.read_text(encoding="utf-8"))
    if isinstance(raw, dict):
        items = raw.get("overrides", [])
    elif isinstance(raw, list):
        items = raw
    else:
        raise ValueError(f"Expected JSON array or object with 'overrides' key in {path}")
    return [OverrideRule.model_validate(item) for item in items]


def _matches_rule(
    seg: WorkingSegment,
    edge: GraphEdge,
    rule: OverrideRule,
) -> bool:
    matcher = rule.matcher
    mid_pt = seg.line_mtm.interpolate(0.5, normalized=True)
    mid_lat, mid_lng = from_mtm10(mid_pt.x, mid_pt.y)

    if matcher.bbox is not None:
        min_lat, min_lng, max_lat, max_lng = matcher.bbox
        mid_in = min_lat <= mid_lat <= max_lat and min_lng <= mid_lng <= max_lng
        u_lat, u_lng = edge.pts[0]
        v_lat, v_lng = edge.pts[-1]
        ends_in = (
            min_lat <= u_lat <= max_lat
            and min_lng <= u_lng <= max_lng
            and min_lat <= v_lat <= max_lat
            and min_lng <= v_lng <= max_lng
        )
        if not (mid_in or ends_in):
            return False

    if matcher.center_lat is not None and matcher.center_lng is not None:
        cx, cy = to_mtm10(matcher.center_lat, matcher.center_lng)
        if float(mid_pt.distance(Point(cx, cy))) > matcher.radius_m:
            return False

    if matcher.bearing_deg is not None:
        p0 = (float(seg.line_mtm.coords[0][0]), float(seg.line_mtm.coords[0][1]))
        p1 = (float(seg.line_mtm.coords[-1][0]), float(seg.line_mtm.coords[-1][1]))
        edge_bearing = axial_bearing_deg(p0, p1)
        if axial_angle_diff_deg(edge_bearing, matcher.bearing_deg) > matcher.bearing_tolerance_deg:
            return False

    if matcher.street_name is not None:
        if edge.name.strip().lower() != matcher.street_name.strip().lower():
            return False

    return True


def apply_overrides(
    working_segments: Sequence[WorkingSegment],
    edges: Sequence[GraphEdge],
    node_z_map: dict[str, float],
    rules: Sequence[OverrideRule],
) -> tuple[list[GraphEdge], list[OverrideAuditEntry], set[str]]:
    """Apply declarative overrides to matching edges/nodes and return audit entries."""
    if not rules:
        return list(edges), [], set()

    updated_edges = list(edges)
    audits: list[OverrideAuditEntry] = []
    bridge_overridden_ids: set[str] = set()
    modified_nodes: set[str] = set()
    explicit_g_fwd_ids: set[str] = set()

    for rule in rules:
        matched_ids: list[str] = []
        patch = rule.patch
        for idx, (seg, edge) in enumerate(zip(working_segments, updated_edges, strict=True)):
            if not _matches_rule(seg, edge, rule):
                continue
            matched_ids.append(edge.id)

            if patch.z_u is not None:
                node_z_map[edge.u] = float(patch.z_u)
                modified_nodes.add(edge.u)
            if patch.z_v is not None:
                node_z_map[edge.v] = float(patch.z_v)
                modified_nodes.add(edge.v)

            if patch.g_fwd is not None:
                new_g_fwd = float(patch.g_fwd)
                explicit_g_fwd_ids.add(edge.id)
            elif patch.z_u is not None or patch.z_v is not None:
                new_g_fwd = grade_pct(node_z_map[edge.u], node_z_map[edge.v], edge.len)
            else:
                new_g_fwd = edge.g_fwd

            if patch.bridge_override:
                bridge_overridden_ids.add(edge.id)

            updated_edges[idx] = replace(
                edge,
                g_fwd=new_g_fwd,
                max_g=float(patch.max_g) if patch.max_g is not None else edge.max_g,
                climb_fwd=float(patch.climb_fwd) if patch.climb_fwd is not None else edge.climb_fwd,
                climb_rev=float(patch.climb_rev) if patch.climb_rev is not None else edge.climb_rev,
                stairs=patch.stairs if patch.stairs is not None else edge.stairs,
            )

        audits.append(
            OverrideAuditEntry(
                rule_id=rule.id,
                matched_edge_ids=tuple(matched_ids),
                match_count=len(matched_ids),
                stale=len(matched_ids) == 0,
                reason=rule.reason,
                source=rule.source,
            )
        )

    # Keep Grade consistent on neighboring edges whose endpoint node z changed without g_fwd patch.
    if modified_nodes:
        for idx, edge in enumerate(updated_edges):
            if edge.id in explicit_g_fwd_ids:
                continue
            if edge.u in modified_nodes or edge.v in modified_nodes:
                updated_edges[idx] = replace(
                    edge,
                    g_fwd=grade_pct(node_z_map[edge.u], node_z_map[edge.v], edge.len),
                )

    return updated_edges, audits, bridge_overridden_ids
