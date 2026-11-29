"""High-recall read-only Sanity Check report across 7 structural QA categories."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from levelto_pipeline.graph.bridges import BridgeIndex, PreBridgeMetrics
from levelto_pipeline.graph.geometry import from_mtm10
from levelto_pipeline.graph.overrides import OverrideAuditEntry
from levelto_pipeline.graph.stairs import STREET_ROAD_TYPES, StairsMatch
from levelto_pipeline.graph.topology import WorkingSegment
from levelto_pipeline.models import GraphEdge, SidewalkType

HIGH_GRADE_NON_STAIRS_PCT = 10.0
HIGH_GRADE_SIDEWALK_PCT = 8.33
PEAK_SPIKE_MAX_G_PCT = 25.0
PEAK_SPIKE_AVG_G_PCT = 5.0
SAWTOOTH_EXCESS_CLIMB_M = 3.0
NEAR_BRIDGE_SEARCH_M = 25.0
NEAR_BRIDGE_AVG_GRADE_PCT = 6.0
NEAR_BRIDGE_PEAK_GRADE_PCT = 12.0
ABUTMENT_NEIGHBOR_GRADE_PCT = 8.33
STAIRS_FLAT_AVG_GRADE_PCT = 3.0
STAIRS_FLAT_MAX_GRADE_PCT = 5.0
STAIRS_LOW_OVERLAP_MIN_LEN_M = 40.0
STAIRS_LOW_OVERLAP_MAX_RATIO = 0.25


@dataclass(frozen=True)
class SanityCheckEntry:
    """Self-contained edge QA entry suitable for human QA or AI triage."""

    category: str
    edge_id: str
    name: str
    u: str
    v: str
    len_m: float
    sw: SidewalkType
    trail: bool
    laneway: bool
    stairs: bool
    midpoint: tuple[float, float]
    pts: tuple[tuple[float, float], ...]
    g_fwd: float
    max_g: float
    z_u: float
    z_v: float
    climb_fwd: float
    climb_rev: float
    reasons: tuple[str, ...]
    pre_bridge: PreBridgeMetrics | None = None
    matched_bridge_id: str | None = None
    nearest_bridge_name: str | None = None
    nearest_bridge_dist_m: float | None = None
    bridge_span_m: float | None = None
    bridge_override: bool = False
    road_type: str | None = None
    matched_stair_osm_id: str | None = None
    stair_overlap_m: float | None = None
    stair_len_m: float | None = None
    stair_distance_m: float | None = None

    def to_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "category": self.category,
            "edgeId": self.edge_id,
            "name": self.name,
            "u": self.u,
            "v": self.v,
            "lenM": round(self.len_m, 2),
            "sw": self.sw,
            "trail": self.trail,
            "laneway": self.laneway,
            "stairs": self.stairs,
            "midpoint": [round(self.midpoint[0], 6), round(self.midpoint[1], 6)],
            "pts": [[round(lat, 6), round(lng, 6)] for lat, lng in self.pts],
            "gFwd": round(self.g_fwd, 2),
            "maxG": round(self.max_g, 2),
            "zU": round(self.z_u, 2),
            "zV": round(self.z_v, 2),
            "climbFwd": round(self.climb_fwd, 2),
            "climbRev": round(self.climb_rev, 2),
            "reasons": list(self.reasons),
            "bridgeOverride": self.bridge_override,
        }
        if self.pre_bridge is not None:
            payload["preBridge"] = {
                "gFwd": round(self.pre_bridge.g_fwd, 2),
                "maxG": round(self.pre_bridge.max_g, 2),
                "climbFwd": round(self.pre_bridge.climb_fwd, 2),
                "climbRev": round(self.pre_bridge.climb_rev, 2),
                "zU": round(self.pre_bridge.z_u, 2),
                "zV": round(self.pre_bridge.z_v, 2),
            }
        if self.matched_bridge_id is not None:
            payload["matchedBridgeId"] = self.matched_bridge_id
        if self.nearest_bridge_name is not None:
            payload["nearestBridgeName"] = self.nearest_bridge_name
        if self.nearest_bridge_dist_m is not None:
            payload["nearestBridgeDistM"] = round(self.nearest_bridge_dist_m, 2)
        if self.bridge_span_m is not None:
            payload["bridgeSpanM"] = round(self.bridge_span_m, 2)
        if self.road_type is not None:
            payload["roadType"] = self.road_type
        if self.matched_stair_osm_id is not None:
            payload["matchedStairOsmId"] = self.matched_stair_osm_id
        if self.stair_overlap_m is not None:
            payload["stairOverlapM"] = round(self.stair_overlap_m, 2)
        if self.stair_len_m is not None:
            payload["stairLenM"] = round(self.stair_len_m, 2)
        if self.stair_distance_m is not None:
            payload["stairDistanceM"] = round(self.stair_distance_m, 2)
        return payload


@dataclass(frozen=True)
class SanityCheckReport:
    """Seven-category high-recall QA audit generated alongside built tiles."""

    total_nodes: int
    total_edges: int
    high_grade_outliers: tuple[SanityCheckEntry, ...]
    peak_grade_spikes: tuple[SanityCheckEntry, ...]
    bridge_cluster_audit: tuple[SanityCheckEntry, ...]
    unmatched_near_bridge_steep: tuple[SanityCheckEntry, ...]
    bridge_abutment_steep_neighbors: tuple[SanityCheckEntry, ...]
    override_audit: tuple[OverrideAuditEntry, ...]
    stairs_audit: tuple[SanityCheckEntry, ...] = ()

    def to_dict(self) -> dict[str, Any]:
        return {
            "summary": {
                "totalNodes": self.total_nodes,
                "totalEdges": self.total_edges,
                "highGradeOutliers": len(self.high_grade_outliers),
                "peakGradeSpikes": len(self.peak_grade_spikes),
                "bridgeClusterAudit": len(self.bridge_cluster_audit),
                "unmatchedNearBridgeSteep": len(self.unmatched_near_bridge_steep),
                "bridgeAbutmentSteepNeighbors": len(self.bridge_abutment_steep_neighbors),
                "overridesTotal": len(self.override_audit),
                "overridesStale": sum(1 for a in self.override_audit if a.stale),
                "stairsAudit": len(self.stairs_audit),
            },
            "highGradeOutliers": [e.to_dict() for e in self.high_grade_outliers],
            "peakGradeSpikes": [e.to_dict() for e in self.peak_grade_spikes],
            "bridgeClusterAudit": [e.to_dict() for e in self.bridge_cluster_audit],
            "unmatchedNearBridgeSteep": [e.to_dict() for e in self.unmatched_near_bridge_steep],
            "bridgeAbutmentSteepNeighbors": [
                e.to_dict() for e in self.bridge_abutment_steep_neighbors
            ],
            "overrideAudit": [a.to_dict() for a in self.override_audit],
            "stairsAudit": [e.to_dict() for e in self.stairs_audit],
        }

    def format_summary(self) -> str:
        stale = sum(1 for a in self.override_audit if a.stale)
        return (
            f"Sanity Check ({self.total_edges} edges, {self.total_nodes} nodes): "
            f"gradeOutliers={len(self.high_grade_outliers)}, "
            f"peakSpikes={len(self.peak_grade_spikes)}, "
            f"bridgeAudit={len(self.bridge_cluster_audit)}, "
            f"unmatchedNearBridge={len(self.unmatched_near_bridge_steep)}, "
            f"abutmentSteep={len(self.bridge_abutment_steep_neighbors)}, "
            f"stairsAudit={len(self.stairs_audit)}, "
            f"overrides={len(self.override_audit)} (stale={stale})"
        )


def _make_entry(
    category: str,
    seg: WorkingSegment,
    edge: GraphEdge,
    node_z_map: dict[str, float],
    reasons: Sequence[str],
    *,
    pre_bridge: PreBridgeMetrics | None = None,
    nearest_bridge_name: str | None = None,
    nearest_bridge_dist_m: float | None = None,
    bridge_span_m: float | None = None,
    bridge_override: bool = False,
    road_type: str | None = None,
    matched_stair_osm_id: str | None = None,
    stair_overlap_m: float | None = None,
    stair_len_m: float | None = None,
    stair_distance_m: float | None = None,
) -> SanityCheckEntry:
    mid_pt = seg.line_mtm.interpolate(0.5, normalized=True)
    midpoint = from_mtm10(mid_pt.x, mid_pt.y)
    return SanityCheckEntry(
        category=category,
        edge_id=edge.id,
        name=edge.name,
        u=edge.u,
        v=edge.v,
        len_m=edge.len,
        sw=edge.sw,
        trail=edge.trail,
        laneway=edge.laneway,
        stairs=edge.stairs,
        midpoint=midpoint,
        pts=edge.pts,
        g_fwd=edge.g_fwd,
        max_g=edge.max_g,
        z_u=node_z_map[edge.u],
        z_v=node_z_map[edge.v],
        climb_fwd=edge.climb_fwd,
        climb_rev=edge.climb_rev,
        reasons=tuple(reasons),
        pre_bridge=pre_bridge,
        matched_bridge_id=seg.matched_bridge_id,
        nearest_bridge_name=nearest_bridge_name,
        nearest_bridge_dist_m=nearest_bridge_dist_m,
        bridge_span_m=bridge_span_m,
        bridge_override=bridge_override,
        road_type=road_type,
        matched_stair_osm_id=matched_stair_osm_id,
        stair_overlap_m=stair_overlap_m,
        stair_len_m=stair_len_m,
        stair_distance_m=stair_distance_m,
    )


def generate_sanity_report(
    *,
    total_nodes: int,
    working_segments: Sequence[WorkingSegment],
    edges: Sequence[GraphEdge],
    node_z_map: dict[str, float],
    bridge_index: BridgeIndex,
    pre_bridge_by_edge: dict[str, PreBridgeMetrics],
    partial_bridge_by_edge: dict[str, str] | None = None,
    stair_match_by_edge: dict[str, StairsMatch] | None = None,
    override_audits: Sequence[OverrideAuditEntry],
    bridge_overridden_ids: set[str],
) -> SanityCheckReport:
    """Build a read-only 7-category SanityCheckReport without modifying graph data."""
    high_grade: list[SanityCheckEntry] = []
    peak_spikes: list[SanityCheckEntry] = []
    bridge_audit: list[SanityCheckEntry] = []
    unmatched_near_bridge: list[SanityCheckEntry] = []
    abutment_steep: list[SanityCheckEntry] = []
    stairs_audit: list[SanityCheckEntry] = []

    bridge_endpoints: set[str] = set()
    for seg in working_segments:
        if seg.matched_bridge_id is not None:
            bridge_endpoints.add(seg.u_id)
            bridge_endpoints.add(seg.v_id)

    for seg, edge in zip(working_segments, edges, strict=True):
        z_u = node_z_map[edge.u]
        z_v = node_z_map[edge.v]
        abs_g = abs(edge.g_fwd)
        has_override = edge.id in bridge_overridden_ids

        # Category 1: Average Grade outliers
        cat1_reasons: list[str] = []
        if not edge.stairs and abs_g > HIGH_GRADE_NON_STAIRS_PCT:
            cat1_reasons.append(f"non-stairs |gFwd|={abs_g:.2f}% > {HIGH_GRADE_NON_STAIRS_PCT}%")
        if edge.sw in {"both", "one"} and abs_g > HIGH_GRADE_SIDEWALK_PCT:
            cat1_reasons.append(
                f"sidewalk ({edge.sw}) |gFwd|={abs_g:.2f}% > {HIGH_GRADE_SIDEWALK_PCT}%"
            )
        if cat1_reasons:
            high_grade.append(
                _make_entry(
                    "high_grade_outlier",
                    seg,
                    edge,
                    node_z_map,
                    cat1_reasons,
                    bridge_override=has_override,
                )
            )

        # Category 2: Peak Grade and sawtooth DTM spikes
        sawtooth_excess = (edge.climb_fwd + edge.climb_rev) - abs(z_v - z_u)
        cat2_reasons: list[str] = []
        if edge.max_g > PEAK_SPIKE_MAX_G_PCT and abs_g <= PEAK_SPIKE_AVG_G_PCT:
            cat2_reasons.append(
                f"maxG={edge.max_g:.2f}% > {PEAK_SPIKE_MAX_G_PCT}% "
                f"with |gFwd|={abs_g:.2f}% <= {PEAK_SPIKE_AVG_G_PCT}%"
            )
        if sawtooth_excess > SAWTOOTH_EXCESS_CLIMB_M:
            cat2_reasons.append(
                f"sawtooth climb excess {sawtooth_excess:.2f}m > {SAWTOOTH_EXCESS_CLIMB_M}m"
            )
        if cat2_reasons:
            peak_spikes.append(
                _make_entry(
                    "peak_grade_spike",
                    seg,
                    edge,
                    node_z_map,
                    cat2_reasons,
                    bridge_override=has_override,
                )
            )

        # Category 3: Full bridge cluster audit (pre vs post interpolation, incl. partial spans)
        audit_bridge_id = seg.matched_bridge_id or (
            partial_bridge_by_edge.get(edge.id) if partial_bridge_by_edge else None
        )
        if audit_bridge_id is not None:
            bridge = bridge_index.by_id.get(audit_bridge_id)
            bridge_name = (bridge.name or bridge.osm_id) if bridge else audit_bridge_id
            span_m = bridge.length_m if bridge else None
            bridge_audit.append(
                _make_entry(
                    "bridge_cluster_audit",
                    seg,
                    edge,
                    node_z_map,
                    [
                        "bridge-matched segment audit"
                        if seg.matched_bridge_id is not None
                        else "partial bridge-matched segment audit"
                    ],
                    pre_bridge=pre_bridge_by_edge.get(edge.id),
                    nearest_bridge_name=bridge_name,
                    nearest_bridge_dist_m=0.0,
                    bridge_span_m=span_m,
                    bridge_override=has_override,
                )
            )
        if seg.matched_bridge_id is None:
            # Category 4: Unmatched steep edges within 25m of any OSM bridge=*
            near_bridges = bridge_index.query_near(seg.line_mtm, NEAR_BRIDGE_SEARCH_M)
            if near_bridges and (
                abs_g > NEAR_BRIDGE_AVG_GRADE_PCT or edge.max_g > NEAR_BRIDGE_PEAK_GRADE_PCT
            ):
                closest_b = min(
                    near_bridges,
                    key=lambda b: float(seg.line_mtm.distance(b.line_mtm)),
                )
                dist_m = float(seg.line_mtm.distance(closest_b.line_mtm))
                unmatched_near_bridge.append(
                    _make_entry(
                        "unmatched_near_bridge_steep",
                        seg,
                        edge,
                        node_z_map,
                        [
                            f"within {dist_m:.1f}m of bridge "
                            f"with |gFwd|={abs_g:.2f}% / maxG={edge.max_g:.2f}%"
                        ],
                        nearest_bridge_name=closest_b.name or closest_b.osm_id,
                        nearest_bridge_dist_m=dist_m,
                        bridge_span_m=closest_b.length_m,
                        bridge_override=has_override,
                    )
                )

            # Category 5: Abutment 1-hop non-bridge neighbors > 8.33%
            if (
                edge.u in bridge_endpoints or edge.v in bridge_endpoints
            ) and abs_g > ABUTMENT_NEIGHBOR_GRADE_PCT:
                abutment_steep.append(
                    _make_entry(
                        "bridge_abutment_steep_neighbor",
                        seg,
                        edge,
                        node_z_map,
                        [
                            f"1-hop non-bridge abutment neighbor with "
                            f"|gFwd|={abs_g:.2f}% > {ABUTMENT_NEIGHBOR_GRADE_PCT}%"
                        ],
                        bridge_override=has_override,
                    )
                )

        # Category 7: Suspicious stairs=True audit (flat, street-class, bridge, low overlap ratio)
        if edge.stairs:
            stair_match = stair_match_by_edge.get(edge.id) if stair_match_by_edge else None
            cat7_reasons: list[str] = []
            if abs_g < STAIRS_FLAT_AVG_GRADE_PCT and edge.max_g < STAIRS_FLAT_MAX_GRADE_PCT:
                cat7_reasons.append(
                    f"flat stairs |gFwd|={abs_g:.2f}% < {STAIRS_FLAT_AVG_GRADE_PCT}% "
                    f"and maxG={edge.max_g:.2f}% < {STAIRS_FLAT_MAX_GRADE_PCT}%"
                )
            if seg.road_type.strip().lower() in STREET_ROAD_TYPES:
                cat7_reasons.append(f"street-class ({seg.road_type}) marked as stairs")
            if seg.matched_bridge_id is not None or (
                partial_bridge_by_edge is not None and edge.id in partial_bridge_by_edge
            ):
                cat7_reasons.append("bridge-matched segment marked as stairs")
            if (
                edge.len >= STAIRS_LOW_OVERLAP_MIN_LEN_M
                and stair_match is not None
                and (stair_match.overlap_m / edge.len) < STAIRS_LOW_OVERLAP_MAX_RATIO
            ):
                ov_pct = (stair_match.overlap_m / edge.len) * 100.0
                cat7_reasons.append(
                    f"low stair overlap {stair_match.overlap_m:.1f}m / {edge.len:.1f}m "
                    f"({ov_pct:.1f}% < 25%)"
                )
            if cat7_reasons:
                stairs_audit.append(
                    _make_entry(
                        "stairs_audit",
                        seg,
                        edge,
                        node_z_map,
                        cat7_reasons,
                        bridge_override=has_override,
                        road_type=seg.road_type or None,
                        matched_stair_osm_id=stair_match.osm_id if stair_match else None,
                        stair_overlap_m=stair_match.overlap_m if stair_match else None,
                        stair_len_m=stair_match.stair_len_m if stair_match else None,
                        stair_distance_m=stair_match.distance_m if stair_match else None,
                    )
                )

    return SanityCheckReport(
        total_nodes=total_nodes,
        total_edges=len(edges),
        high_grade_outliers=tuple(high_grade),
        peak_grade_spikes=tuple(peak_spikes),
        bridge_cluster_audit=tuple(bridge_audit),
        unmatched_near_bridge_steep=tuple(unmatched_near_bridge),
        bridge_abutment_steep_neighbors=tuple(abutment_steep),
        override_audit=tuple(override_audits),
        stairs_audit=tuple(stairs_audit),
    )
