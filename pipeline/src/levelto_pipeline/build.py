"""Deep module entry point (`build_tiles`) assembling pedestrian graph tiles."""

from __future__ import annotations

import json
import math
from collections.abc import Sequence
from datetime import date
from pathlib import Path

from levelto_pipeline.graph.attributes import (
    build_aps_px_set,
    build_centreline_index,
    map_sidewalk,
    parse_px_int,
)
from levelto_pipeline.graph.bridges import (
    ABUTMENT_PROBE_OFFSETS_M,
    BRIDGE_BUFFER_M,
    BridgeFeature,
    PreBridgeMetrics,
    bridge_abutment_probe_coords,
    build_bridge_index,
    interpolate_bridge_z,
    match_partial_bridge,
)
from levelto_pipeline.graph.geometry import (
    GradeMetrics,
    compute_grade_metrics,
    grade_pct,
    sample_polyline_points,
)
from levelto_pipeline.graph.overrides import OverrideRule, apply_overrides
from levelto_pipeline.graph.sanity import generate_sanity_report
from levelto_pipeline.graph.stairs import StairsMatch, build_stairs_index
from levelto_pipeline.graph.topology import build_topology
from levelto_pipeline.models import (
    BBox,
    BuildTilesResult,
    Coord,
    ElevationSampler,
    GraphEdge,
    RawDatasetBundle,
    RawPedestrianSegment,
    SidewalkType,
)
from levelto_pipeline.tiling.tile_writer import assemble_and_write_tiles


def build_tiles(
    bboxes: Sequence[BBox],
    bundle: RawDatasetBundle,
    elevation_sampler: ElevationSampler,
    *,
    source_updated: str | None = None,
    build_date: str | None = None,
    origin: tuple[float, float] | None = None,
    output_dir: Path | None = None,
    overrides: Sequence[OverrideRule] = (),
    report_path: Path | None = None,
) -> BuildTilesResult:
    """Build Tile v1 JSON tiles, TileIndex, and read-only SanityCheckReport."""
    if not bboxes:
        raise ValueError("At least one BBox is required")

    origin_lat = origin[0] if origin is not None else min(b.min_lat for b in bboxes)
    origin_lng = origin[1] if origin is not None else min(b.min_lng for b in bboxes)
    resolved_source_updated = source_updated or bundle.source_updated
    resolved_build_date = build_date or date.today().isoformat()

    filtered_inputs: list[tuple[RawPedestrianSegment, SidewalkType]] = []
    for raw_seg in bundle.pedestrian_segments:
        if not any(bbox.intersects_coords(raw_seg.coords) for bbox in bboxes):
            continue
        sw = map_sidewalk(raw_seg.sidewalk_description, raw_seg.crosswalk, raw_seg.road_type)
        if sw is None:
            continue
        filtered_inputs.append((raw_seg, sw))

    bridge_index = build_bridge_index(bundle.osm_bridges)
    aps_px_set = build_aps_px_set(bundle.traffic_signals)
    centreline_index = build_centreline_index(bundle.centreline_segments)
    stairs_index = build_stairs_index(bundle.osm_steps, bundle.osm_subway_entrances)
    cluster_nodes, working_segments = build_topology(filtered_inputs, bridge_index=bridge_index)

    node_ids = list(cluster_nodes.keys())
    node_points: list[Coord] = [
        (cluster_nodes[nid].lat, cluster_nodes[nid].lng) for nid in node_ids
    ]
    seg_samples = [sample_polyline_points(seg.line_mtm, step_m=5.0) for seg in working_segments]

    all_points: list[Coord] = list(node_points)
    seg_slices: list[tuple[int, int]] = []
    for pts, _ in seg_samples:
        start = len(all_points)
        all_points.extend(pts)
        seg_slices.append((start, len(all_points)))

    bridge_ids = list(bridge_index.by_id.keys())
    probe_count = len(ABUTMENT_PROBE_OFFSETS_M)
    bridge_end_start = len(all_points)
    for bid in bridge_ids:
        b = bridge_index.by_id[bid]
        start_probes, end_probes = bridge_abutment_probe_coords(b)
        all_points.extend(start_probes)
        all_points.extend(end_probes)

    all_elevations = elevation_sampler.sample(all_points) if all_points else []
    raw_node_z: dict[str, float | None] = {
        nid: z for nid, z in zip(node_ids, all_elevations[: len(node_ids)], strict=True)
    }
    node_z_map: dict[str, float] = {nid: float(z) for nid, z in raw_node_z.items() if z is not None}

    bridge_endpoints_z: dict[str, tuple[float, float]] = {}
    stride = 2 * probe_count
    for idx, bid in enumerate(bridge_ids):
        base = bridge_end_start + idx * stride
        start_vals = [
            float(v)
            for v in all_elevations[base : base + probe_count]
            if v is not None and math.isfinite(v)
        ]
        end_vals = [
            float(v)
            for v in all_elevations[base + probe_count : base + stride]
            if v is not None and math.isfinite(v)
        ]
        if start_vals and end_vals:
            bridge_endpoints_z[bid] = (max(start_vals), max(end_vals))

    # Match long segments overlapping a parallel bridge partially (or touching a :bridge node).
    partial_bridge_by_edge: dict[str, str] = {}
    for seg in working_segments:
        if seg.matched_bridge_id is None:
            partial_id = match_partial_bridge(seg.line_mtm, bridge_index)
            if partial_id is None:
                partial_id = cluster_nodes[seg.u_id].bridge_id or cluster_nodes[seg.v_id].bridge_id
            if partial_id is not None:
                partial_bridge_by_edge[seg.edge_id] = partial_id

    # Compute raw DTM metrics first and snapshot pre-bridge values for audit.
    pre_bridge_by_edge: dict[str, PreBridgeMetrics] = {}
    initial_metrics: list[GradeMetrics] = []
    for seg, (_, distances), (start, end) in zip(
        working_segments, seg_samples, seg_slices, strict=True
    ):
        sample_z = all_elevations[start:end]
        metrics = compute_grade_metrics(
            sample_z,
            distances,
            raw_node_z[seg.u_id],
            raw_node_z[seg.v_id],
            seg.length_m,
        )
        initial_metrics.append(metrics)
        node_z_map.setdefault(seg.u_id, metrics.z_u)
        node_z_map.setdefault(seg.v_id, metrics.z_v)
        if seg.matched_bridge_id is not None or seg.edge_id in partial_bridge_by_edge:
            pre_bridge_by_edge[seg.edge_id] = PreBridgeMetrics(
                g_fwd=metrics.g_fwd,
                max_g=metrics.max_g,
                climb_fwd=metrics.climb_fwd,
                climb_rev=metrics.climb_rev,
                z_u=metrics.z_u,
                z_v=metrics.z_v,
            )

    # Track non-bridge incident edges per node so partial bridges never hijack shared ground nodes.
    non_bridge_incident: set[str] = set()
    for seg in working_segments:
        if seg.matched_bridge_id is None and seg.edge_id not in partial_bridge_by_edge:
            non_bridge_incident.add(seg.u_id)
            non_bridge_incident.add(seg.v_id)

    bridge_matched_nodes: dict[str, tuple[float, BridgeFeature]] = {}
    for nid, node in cluster_nodes.items():
        if node.bridge_id is None or node.bridge_id not in bridge_endpoints_z:
            continue
        bridge = bridge_index.by_id[node.bridge_id]
        dist = bridge.distance_to_coord((node.lat, node.lng))
        bridge_matched_nodes[nid] = (dist, bridge)

    for seg in working_segments:
        is_full_bridge = seg.matched_bridge_id is not None
        eff_bid = seg.matched_bridge_id or partial_bridge_by_edge.get(seg.edge_id)
        if eff_bid is None or eff_bid not in bridge_endpoints_z:
            continue
        bridge = bridge_index.by_id[eff_bid]
        for nid in (seg.u_id, seg.v_id):
            if cluster_nodes[nid].bridge_id is not None:
                continue
            if not is_full_bridge and nid in non_bridge_incident:
                continue
            node = cluster_nodes[nid]
            dist = bridge.distance_to_coord((node.lat, node.lng))
            if dist <= BRIDGE_BUFFER_M:
                existing = bridge_matched_nodes.get(nid)
                if existing is None or dist < existing[0]:
                    bridge_matched_nodes[nid] = (dist, bridge)

    for nid, (_, bridge) in bridge_matched_nodes.items():
        node = cluster_nodes[nid]
        z_s, z_e = bridge_endpoints_z[bridge.osm_id]
        node_z_map[nid] = interpolate_bridge_z(bridge, z_s, z_e, (node.lat, node.lng))

    graph_edges: list[GraphEdge] = []
    stair_match_by_edge: dict[str, StairsMatch] = {}
    for seg, (sample_pts, distances), (start, end), initial in zip(
        working_segments, seg_samples, seg_slices, initial_metrics, strict=True
    ):
        incident_bridge_ids: list[str] = []
        for bid in (
            seg.matched_bridge_id,
            partial_bridge_by_edge.get(seg.edge_id),
            cluster_nodes[seg.u_id].bridge_id,
            cluster_nodes[seg.v_id].bridge_id,
        ):
            if bid is not None and bid in bridge_endpoints_z and bid not in incident_bridge_ids:
                incident_bridge_ids.append(bid)

        eff_bid = seg.matched_bridge_id or partial_bridge_by_edge.get(seg.edge_id)
        if incident_bridge_ids:
            incident_bridges = [bridge_index.by_id[bid] for bid in incident_bridge_ids]
            raw_samples = all_elevations[start:end]
            adjusted_samples: list[float | None] = []
            for pt, raw_z in zip(sample_pts, raw_samples, strict=True):
                best_bridge: BridgeFeature | None = None
                best_dist = BRIDGE_BUFFER_M + 1e-9
                for bridge in incident_bridges:
                    d = bridge.distance_to_coord(pt)
                    if d <= BRIDGE_BUFFER_M and d < best_dist:
                        best_dist = d
                        best_bridge = bridge
                if best_bridge is not None:
                    z_s, z_e = bridge_endpoints_z[best_bridge.osm_id]
                    adjusted_samples.append(interpolate_bridge_z(best_bridge, z_s, z_e, pt))
                else:
                    adjusted_samples.append(raw_z)
            computed = compute_grade_metrics(
                adjusted_samples,
                distances,
                node_z_map[seg.u_id],
                node_z_map[seg.v_id],
                seg.length_m,
            )
            g_fwd, max_g, climb_fwd, climb_rev = (
                computed.g_fwd,
                computed.max_g,
                computed.climb_fwd,
                computed.climb_rev,
            )
        else:
            z_u_curr = node_z_map[seg.u_id]
            z_v_curr = node_z_map[seg.v_id]
            if abs(z_u_curr - initial.z_u) > 1e-6 or abs(z_v_curr - initial.z_v) > 1e-6:
                g_fwd = grade_pct(z_u_curr, z_v_curr, seg.length_m)
            else:
                g_fwd = initial.g_fwd
            max_g, climb_fwd, climb_rev = initial.max_g, initial.climb_fwd, initial.climb_rev

        seg_px = parse_px_int(seg.px)
        is_aps = seg.sw == "crosswalk" and seg_px is not None and seg_px in aps_px_set
        street_name = centreline_index.match_street_name(seg.line_mtm, seg.sw)
        stair_match = stairs_index.match(
            seg.line_mtm,
            sw=seg.sw,
            road_type=seg.road_type,
            g_fwd=g_fwd,
            max_g=max_g,
            is_bridge=eff_bid is not None,
        )
        has_stairs = stair_match is not None
        if stair_match is not None:
            stair_match_by_edge[seg.edge_id] = stair_match

        graph_edges.append(
            GraphEdge(
                id=seg.edge_id,
                u=seg.u_id,
                v=seg.v_id,
                len=seg.length_m,
                name=street_name,
                sw=seg.sw,
                g_fwd=g_fwd,
                max_g=max_g,
                climb_fwd=climb_fwd,
                climb_rev=climb_rev,
                stairs=has_stairs,
                aps=is_aps,
                trail=seg.trail,
                laneway=seg.laneway,
                pts=seg.coords,
            )
        )

    graph_edges, override_audits, bridge_overridden_ids = apply_overrides(
        working_segments,
        graph_edges,
        node_z_map,
        overrides,
    )

    report = generate_sanity_report(
        total_nodes=len(cluster_nodes),
        working_segments=working_segments,
        edges=graph_edges,
        node_z_map=node_z_map,
        bridge_index=bridge_index,
        pre_bridge_by_edge=pre_bridge_by_edge,
        partial_bridge_by_edge=partial_bridge_by_edge,
        stair_match_by_edge=stair_match_by_edge,
        override_audits=override_audits,
        bridge_overridden_ids=bridge_overridden_ids,
    )
    if report_path is not None:
        report_path.parent.mkdir(parents=True, exist_ok=True)
        report_path.write_text(
            json.dumps(report.to_dict(), indent=2, ensure_ascii=False),
            encoding="utf-8",
        )

    tiles_nodes = {
        nid: (node.lat, node.lng, node_z_map[nid]) for nid, node in cluster_nodes.items()
    }
    tiled = assemble_and_write_tiles(
        tiles_nodes,
        graph_edges,
        origin_lat=origin_lat,
        origin_lng=origin_lng,
        source_updated=resolved_source_updated,
        build_date=resolved_build_date,
        output_dir=output_dir,
    )
    return BuildTilesResult(index=tiled.index, tiles=tiled.tiles, report=report)
