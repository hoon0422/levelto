"""Deep module entry point (`build_tiles`) assembling pedestrian graph tiles."""

from __future__ import annotations

from collections.abc import Sequence
from datetime import date
from pathlib import Path

from levelto_pipeline.graph.geometry import compute_grade_metrics, sample_polyline_points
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


def _default_sidewalk(seg: RawPedestrianSegment) -> SidewalkType | None:
    if seg.crosswalk in (1, True, "1"):
        return "crosswalk"
    desc = seg.sidewalk_description.strip().lower()
    if desc.startswith("roadway under development"):
        return None
    if "both sides" in desc:
        return "both"
    return "none"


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
        sw = _default_sidewalk(raw_seg)
        if sw is None:
            continue
        filtered_inputs.append((raw_seg, sw))

    cluster_nodes, working_segments = build_topology(filtered_inputs)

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

    all_elevations = elevation_sampler.sample(all_points) if all_points else []
    raw_node_z: dict[str, float | None] = {
        nid: z for nid, z in zip(node_ids, all_elevations[: len(node_ids)], strict=True)
    }
    node_z_map: dict[str, float] = {nid: float(z) for nid, z in raw_node_z.items() if z is not None}

    graph_edges: list[GraphEdge] = []
    for seg, (_, distances), (start, end) in zip(
        working_segments, seg_samples, seg_slices, strict=True
    ):
        sample_z = all_elevations[start:end]
        g_fwd, max_g, climb_fwd, climb_rev, resolved_u, resolved_v = compute_grade_metrics(
            sample_z,
            distances,
            raw_node_z[seg.u_id],
            raw_node_z[seg.v_id],
            seg.length_m,
        )
        node_z_map.setdefault(seg.u_id, resolved_u)
        node_z_map.setdefault(seg.v_id, resolved_v)
        graph_edges.append(
            GraphEdge(
                id=seg.edge_id,
                u=seg.u_id,
                v=seg.v_id,
                len=seg.length_m,
                name=seg.name,
                sw=seg.sw,
                g_fwd=g_fwd,
                max_g=max_g,
                climb_fwd=climb_fwd,
                climb_rev=climb_rev,
                stairs=False,
                aps=False,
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
