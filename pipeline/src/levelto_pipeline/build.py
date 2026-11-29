"""Deep module entry point (`build_tiles`) assembling pedestrian graph tiles."""

from __future__ import annotations

import math
from collections.abc import Sequence
from datetime import date
from pathlib import Path

from shapely.geometry import Point

from levelto_pipeline.graph.attributes import (
    build_aps_px_set,
    build_centreline_index,
    map_sidewalk,
    parse_px_int,
)
from levelto_pipeline.graph.bridges import (
    BRIDGE_BUFFER_M,
    BridgeFeature,
    build_bridge_index,
    interpolate_bridge_z,
)
from levelto_pipeline.graph.geometry import compute_grade_metrics, sample_polyline_points, to_mtm10
from levelto_pipeline.graph.stairs import build_stairs_index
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
) -> BuildTilesResult:
    """Build Tile v1 JSON tiles and TileIndex for the specified bounding boxes."""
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
    stairs_index = build_stairs_index(bundle.osm_steps)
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
    bridge_end_start = len(all_points)
    for bid in bridge_ids:
        b = bridge_index.by_id[bid]
        all_points.append(b.start_coord)
        all_points.append(b.end_coord)

    all_elevations = elevation_sampler.sample(all_points) if all_points else []
    raw_node_z: dict[str, float | None] = {
        nid: z for nid, z in zip(node_ids, all_elevations[: len(node_ids)], strict=True)
    }
    node_z_map: dict[str, float] = {nid: float(z) for nid, z in raw_node_z.items() if z is not None}

    bridge_endpoints_z: dict[str, tuple[float, float]] = {}
    for idx, bid in enumerate(bridge_ids):
        z_s = all_elevations[bridge_end_start + 2 * idx]
        z_e = all_elevations[bridge_end_start + 2 * idx + 1]
        if z_s is not None and z_e is not None and math.isfinite(z_s) and math.isfinite(z_e):
            bridge_endpoints_z[bid] = (float(z_s), float(z_e))

    # Compute raw DTM metrics first.
    initial_metrics: list[tuple[float, float, float, float, float, float]] = []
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
        node_z_map.setdefault(seg.u_id, metrics[4])
        node_z_map.setdefault(seg.v_id, metrics[5])

    # Interpolate bridge-matched nodes (<= 4m) without altering non-bridge ground nodes.
    bridge_matched_nodes: dict[str, BridgeFeature] = {}
    for seg in working_segments:
        if seg.matched_bridge_id is None or seg.matched_bridge_id not in bridge_endpoints_z:
            continue
        bridge = bridge_index.by_id[seg.matched_bridge_id]
        for nid in (seg.u_id, seg.v_id):
            node = cluster_nodes[nid]
            if Point(to_mtm10(node.lat, node.lng)).distance(bridge.line_mtm) <= BRIDGE_BUFFER_M:
                bridge_matched_nodes.setdefault(nid, bridge)

    for nid, bridge in bridge_matched_nodes.items():
        node = cluster_nodes[nid]
        z_s, z_e = bridge_endpoints_z[bridge.osm_id]
        node_z_map[nid] = interpolate_bridge_z(bridge, z_s, z_e, (node.lat, node.lng))

    graph_edges: list[GraphEdge] = []
    for seg, (sample_pts, distances), initial in zip(
        working_segments, seg_samples, initial_metrics, strict=True
    ):
        if seg.matched_bridge_id is not None and seg.matched_bridge_id in bridge_endpoints_z:
            bridge = bridge_index.by_id[seg.matched_bridge_id]
            z_s, z_e = bridge_endpoints_z[bridge.osm_id]
            interp_samples = [interpolate_bridge_z(bridge, z_s, z_e, pt) for pt in sample_pts]
            g_fwd, max_g, climb_fwd, climb_rev, _, _ = compute_grade_metrics(
                interp_samples,
                distances,
                node_z_map[seg.u_id],
                node_z_map[seg.v_id],
                seg.length_m,
            )
        else:
            z_u_curr = node_z_map[seg.u_id]
            z_v_curr = node_z_map[seg.v_id]
            if abs(z_u_curr - initial[4]) > 1e-6 or abs(z_v_curr - initial[5]) > 1e-6:
                g_fwd = (
                    ((z_v_curr - z_u_curr) / seg.length_m) * 100.0 if seg.length_m > 1e-6 else 0.0
                )
                max_g, climb_fwd, climb_rev = initial[1], initial[2], initial[3]
            else:
                g_fwd, max_g, climb_fwd, climb_rev = initial[0], initial[1], initial[2], initial[3]

        seg_px = parse_px_int(seg.px)
        is_aps = seg.sw == "crosswalk" and seg_px is not None and seg_px in aps_px_set
        street_name = centreline_index.match_street_name(seg.line_mtm, seg.sw)
        has_stairs = stairs_index.matches(seg.line_mtm)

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

    tiles_nodes = {
        nid: (node.lat, node.lng, node_z_map[nid]) for nid, node in cluster_nodes.items()
    }
    return assemble_and_write_tiles(
        tiles_nodes,
        graph_edges,
        origin_lat=origin_lat,
        origin_lng=origin_lng,
        source_updated=resolved_source_updated,
        build_date=resolved_build_date,
        output_dir=output_dir,
    )
