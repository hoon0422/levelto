"""Endpoint clustering, 1m T-junction splitting, bridge/ground isolation, and node IDs."""

from __future__ import annotations

import hashlib
from collections import Counter, defaultdict
from collections.abc import Sequence
from dataclasses import dataclass

from shapely import STRtree
from shapely.geometry import LineString, Point

from levelto_pipeline.graph.bridges import (
    BridgeIndex,
    is_abutment_coord,
    match_segment_bridge,
)
from levelto_pipeline.graph.geometry import (
    coords_to_mtm10_linestring,
    from_mtm10,
    to_mtm10,
)
from levelto_pipeline.models import Coord, RawPedestrianSegment, SidewalkType

T_JUNCTION_SNAP_M = 1.0
ENDPOINT_SNAP_TOL_M = 0.05
SPLIT_MERGE_TOL_M = 0.1


@dataclass
class ClusterNode:
    """Internal node generated during graph construction before tiling."""

    node_id: str
    lat: float
    lng: float


@dataclass
class WorkingSegment:
    """Segment carrying resolved topology and attributes during pipeline assembly."""

    edge_id: str
    object_id: str
    coords: tuple[Coord, ...]
    line_mtm: LineString
    length_m: float
    u_id: str
    v_id: str
    sw: SidewalkType
    trail: bool
    laneway: bool
    px: int | float | str | None
    matched_bridge_id: str | None = None
    road_type: str = ""


def quantize_coord(lat: float, lng: float) -> tuple[float, float]:
    """Round (lat, lng) to 1e-6 degrees (~0.1m) avoiding negative zero."""
    return round(lat, 6) + 0.0, round(lng, 6) + 0.0


def node_id_from_key(key: str) -> str:
    """Generate a deterministic short global node ID from a canonical key."""
    digest = hashlib.sha1(key.encode("utf-8")).hexdigest()[:10]
    return f"n{digest}"


def _vertex_cumulative_distances(line_mtm: LineString) -> list[float]:
    coords_xy = list(line_mtm.coords)
    distances = [0.0]
    for (x0, y0), (x1, y1) in zip(coords_xy, coords_xy[1:], strict=False):
        step = ((x1 - x0) ** 2 + (y1 - y0) ** 2) ** 0.5
        distances.append(distances[-1] + step)
    return distances


def _split_segment_with_nodes(
    seg: WorkingSegment,
    nodes: dict[str, ClusterNode],
    split_specs: Sequence[tuple[float, ClusterNode]],
) -> list[WorkingSegment]:
    """Split a segment at re-projected (distance_m, split_node) points along u -> v."""
    reprojected: list[tuple[float, ClusterNode]] = []
    for _, sn in split_specs:
        if sn.node_id in (seg.u_id, seg.v_id):
            continue
        proj = float(seg.line_mtm.project(Point(to_mtm10(sn.lat, sn.lng))))
        if ENDPOINT_SNAP_TOL_M < proj < seg.length_m - ENDPOINT_SNAP_TOL_M:
            reprojected.append((proj, sn))

    if not reprojected:
        return [seg]
    reprojected.sort(key=lambda item: item[0])

    vertex_dists = _vertex_cumulative_distances(seg.line_mtm)
    breakpoints: list[tuple[float, ClusterNode]] = [
        (0.0, nodes[seg.u_id]),
        *reprojected,
        (seg.length_m, nodes[seg.v_id]),
    ]

    raw_pieces: list[tuple[tuple[Coord, ...], LineString, float, str, str]] = []
    for (d_start, n_start), (d_end, n_end) in zip(breakpoints, breakpoints[1:], strict=False):
        interior_coords = [
            coord
            for coord, v_dist in zip(seg.coords[1:-1], vertex_dists[1:-1], strict=True)
            if d_start + 1e-6 < v_dist < d_end - 1e-6
        ]
        piece_coords: tuple[Coord, ...] = (
            (n_start.lat, n_start.lng),
            *interior_coords,
            (n_end.lat, n_end.lng),
        )
        if n_start.node_id == n_end.node_id and len(piece_coords) == 2:
            continue
        piece_mtm = coords_to_mtm10_linestring(piece_coords)
        piece_len = float(piece_mtm.length)
        if piece_len <= 0.01:
            continue
        raw_pieces.append((piece_coords, piece_mtm, piece_len, n_start.node_id, n_end.node_id))

    if len(raw_pieces) == 1 and raw_pieces[0][3] == seg.u_id and raw_pieces[0][4] == seg.v_id:
        return [seg]

    return [
        WorkingSegment(
            edge_id=f"{seg.object_id}:{idx}",
            object_id=seg.object_id,
            coords=piece_coords,
            line_mtm=piece_mtm,
            length_m=piece_len,
            u_id=u_id,
            v_id=v_id,
            sw=seg.sw,
            trail=seg.trail,
            laneway=seg.laneway,
            px=seg.px,
            matched_bridge_id=seg.matched_bridge_id,
            road_type=seg.road_type,
        )
        for idx, (piece_coords, piece_mtm, piece_len, u_id, v_id) in enumerate(raw_pieces)
    ]


def build_topology(
    segments: Sequence[tuple[RawPedestrianSegment, SidewalkType]],
    bridge_index: BridgeIndex | None = None,
) -> tuple[dict[str, ClusterNode], list[WorkingSegment]]:
    """Build topology with bridge/ground separation, 1e-6 deg clustering, and 1m T-splits."""
    nodes: dict[str, ClusterNode] = {}
    working: list[WorkingSegment] = []

    def get_or_create_node(coord: Coord, *, is_bridge_layer: bool) -> ClusterNode:
        q_lat, q_lng = quantize_coord(coord[0], coord[1])
        layer_suffix = ":bridge" if is_bridge_layer else ""
        key = f"{q_lat:.6f},{q_lng:.6f}{layer_suffix}"
        nid = node_id_from_key(key)
        existing = nodes.get(nid)
        if existing is None:
            existing = ClusterNode(node_id=nid, lat=q_lat, lng=q_lng)
            nodes[nid] = existing
        return existing

    for raw_seg, sw in segments:
        if len(raw_seg.coords) < 2:
            continue
        raw_mtm = coords_to_mtm10_linestring(raw_seg.coords)
        if raw_mtm.length <= 0.01:
            continue

        matched_bridge_id = (
            match_segment_bridge(raw_mtm, bridge_index) if bridge_index is not None else None
        )
        matched_bridge = (
            bridge_index.by_id[matched_bridge_id]
            if bridge_index is not None and matched_bridge_id is not None
            else None
        )

        u_is_bridge = matched_bridge is not None and not is_abutment_coord(
            raw_seg.coords[0], matched_bridge
        )
        v_is_bridge = matched_bridge is not None and not is_abutment_coord(
            raw_seg.coords[-1], matched_bridge
        )

        u_node = get_or_create_node(raw_seg.coords[0], is_bridge_layer=u_is_bridge)
        v_node = get_or_create_node(raw_seg.coords[-1], is_bridge_layer=v_is_bridge)
        if u_node.node_id == v_node.node_id and len(raw_seg.coords) == 2:
            continue

        snapped_coords = (
            (u_node.lat, u_node.lng),
            *(quantize_coord(lat, lng) for lat, lng in raw_seg.coords[1:-1]),
            (v_node.lat, v_node.lng),
        )
        line_mtm = coords_to_mtm10_linestring(snapped_coords)
        length_m = float(line_mtm.length)
        if length_m <= 0.01:
            continue

        working.append(
            WorkingSegment(
                edge_id=str(raw_seg.object_id),
                object_id=str(raw_seg.object_id),
                coords=snapped_coords,
                line_mtm=line_mtm,
                length_m=length_m,
                u_id=u_node.node_id,
                v_id=v_node.node_id,
                sw=sw,
                trail=raw_seg.road_type.strip().lower() == "trail",
                laneway=raw_seg.road_type.strip().lower() == "laneway",
                px=raw_seg.px,
                matched_bridge_id=matched_bridge_id,
                road_type=raw_seg.road_type.strip(),
            )
        )

    if len(working) < 2:
        return nodes, working

    # Identify dead-end endpoints (degree == 1) and snap/split targets within 1m (MTM10).
    # Bridge-matched and non-bridge segments must NEVER merge or T-split with each other.
    degree: Counter[str] = Counter()
    for seg in working:
        degree[seg.u_id] += 1
        degree[seg.v_id] += 1

    tree = STRtree([seg.line_mtm for seg in working])
    pending_interior_hits: dict[int, list[tuple[float, int, bool]]] = defaultdict(list)
    endpoint_remaps: dict[tuple[int, bool], ClusterNode] = {}

    for seg_idx, seg in enumerate(working):
        seg_is_bridge = seg.matched_bridge_id is not None
        for is_u, nid in ((True, seg.u_id), (False, seg.v_id)):
            if degree[nid] != 1:
                continue
            node = nodes[nid]
            pt_mtm = Point(to_mtm10(node.lat, node.lng))
            candidate_indices = tree.query(pt_mtm, predicate="dwithin", distance=T_JUNCTION_SNAP_M)

            best_target: int | None = None
            best_dist = T_JUNCTION_SNAP_M + 1e-9
            for cand_idx_np in candidate_indices:
                cand_idx = int(cand_idx_np)
                if cand_idx == seg_idx:
                    continue
                target = working[cand_idx]
                if seg_is_bridge != (target.matched_bridge_id is not None):
                    continue
                if nid in (target.u_id, target.v_id):
                    continue
                d = float(target.line_mtm.distance(pt_mtm))
                if d <= T_JUNCTION_SNAP_M and d < best_dist:
                    best_dist = d
                    best_target = cand_idx

            if best_target is None:
                continue

            target = working[best_target]
            proj_dist = float(target.line_mtm.project(pt_mtm))
            if proj_dist <= ENDPOINT_SNAP_TOL_M:
                # Break ties on facing dead-ends so only one remaps onto the other (never swap).
                if degree[target.u_id] > 1 or nid > target.u_id:
                    endpoint_remaps[(seg_idx, is_u)] = nodes[target.u_id]
            elif proj_dist >= target.length_m - ENDPOINT_SNAP_TOL_M:
                if degree[target.v_id] > 1 or nid > target.v_id:
                    endpoint_remaps[(seg_idx, is_u)] = nodes[target.v_id]
            else:
                pending_interior_hits[best_target].append((proj_dist, seg_idx, is_u))

    target_split_specs: dict[int, list[tuple[float, ClusterNode]]] = {}
    for target_idx, hits in pending_interior_hits.items():
        hits.sort(key=lambda item: item[0])
        target = working[target_idx]
        target_bridge = (
            bridge_index.by_id[target.matched_bridge_id]
            if bridge_index is not None and target.matched_bridge_id is not None
            else None
        )
        groups: list[list[tuple[float, int, bool]]] = []
        for hit in hits:
            if not groups or abs(hit[0] - groups[-1][0][0]) > SPLIT_MERGE_TOL_M:
                groups.append([hit])
            else:
                groups[-1].append(hit)

        specs: list[tuple[float, ClusterNode]] = []
        for group in groups:
            rep_dist = sum(h[0] for h in group) / len(group)
            proj_pt = target.line_mtm.interpolate(rep_dist)
            split_lat, split_lng = from_mtm10(proj_pt.x, proj_pt.y)
            split_is_bridge = target_bridge is not None and not is_abutment_coord(
                (split_lat, split_lng), target_bridge
            )
            split_node = get_or_create_node((split_lat, split_lng), is_bridge_layer=split_is_bridge)
            if split_node.node_id in (target.u_id, target.v_id):
                snap_target = (
                    nodes[target.u_id] if split_node.node_id == target.u_id else nodes[target.v_id]
                )
                for _, d_seg_idx, d_is_u in group:
                    endpoint_remaps[(d_seg_idx, d_is_u)] = snap_target
                continue
            specs.append((rep_dist, split_node))
            for _, d_seg_idx, d_is_u in group:
                endpoint_remaps[(d_seg_idx, d_is_u)] = split_node
        if specs:
            target_split_specs[target_idx] = specs

    remapped_working: list[WorkingSegment] = []
    for seg_idx, seg in enumerate(working):
        new_u = endpoint_remaps.get((seg_idx, True))
        new_v = endpoint_remaps.get((seg_idx, False))
        if new_u is None and new_v is None:
            remapped_working.append(seg)
            continue

        coords_list = list(seg.coords)
        u_id = seg.u_id
        v_id = seg.v_id
        if new_u is not None:
            u_id = new_u.node_id
            coords_list[0] = (new_u.lat, new_u.lng)
        if new_v is not None:
            v_id = new_v.node_id
            coords_list[-1] = (new_v.lat, new_v.lng)
        new_coords = tuple(coords_list)
        new_mtm = coords_to_mtm10_linestring(new_coords)
        remapped_working.append(
            WorkingSegment(
                edge_id=seg.edge_id,
                object_id=seg.object_id,
                coords=new_coords,
                line_mtm=new_mtm,
                length_m=float(new_mtm.length),
                u_id=u_id,
                v_id=v_id,
                sw=seg.sw,
                trail=seg.trail,
                laneway=seg.laneway,
                px=seg.px,
                matched_bridge_id=seg.matched_bridge_id,
                road_type=seg.road_type,
            )
        )

    final_segments: list[WorkingSegment] = []
    for seg_idx, seg in enumerate(remapped_working):
        splits = target_split_specs.get(seg_idx)
        if not splits:
            if seg.length_m > 0.01 and not (seg.u_id == seg.v_id and len(seg.coords) == 2):
                final_segments.append(seg)
            continue
        final_segments.extend(_split_segment_with_nodes(seg, nodes, splits))

    used_node_ids = {s.u_id for s in final_segments} | {s.v_id for s in final_segments}
    pruned_nodes = {nid: n for nid, n in nodes.items() if nid in used_node_ids}
    return pruned_nodes, final_segments
