"""Endpoint clustering, 1m T-junction splitting, bridge/ground isolation, and node IDs."""

from __future__ import annotations

import hashlib
from collections import Counter, defaultdict
from collections.abc import Sequence
from dataclasses import dataclass

from shapely import STRtree
from shapely.geometry import LineString, Point

from levelto_pipeline.graph.bridges import (
    BRIDGE_BUFFER_M,
    BridgeFeature,
    BridgeIndex,
    bridge_tangent_bearing,
    is_point_in_bridge_span,
    match_partial_bridge,
    match_segment_bridge,
)
from levelto_pipeline.graph.geometry import (
    axial_angle_diff_deg,
    axial_bearing_deg,
    coords_to_mtm10_linestring,
    from_mtm10,
    to_mtm10,
)
from levelto_pipeline.models import Coord, RawPedestrianSegment, SidewalkType

T_JUNCTION_SNAP_M = 1.0
ENDPOINT_SNAP_TOL_M = 0.05
SPLIT_MERGE_TOL_M = 0.1
BRIDGE_CROSSING_ALIGN_DEG = 25.0


@dataclass
class ClusterNode:
    """Internal node generated during graph construction before tiling."""

    node_id: str
    lat: float
    lng: float
    bridge_id: str | None = None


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
    partial_bridge_id: str | None = None
    road_type: str = ""


@dataclass(frozen=True)
class _PreSegment:
    edge_id: str
    object_id: str
    coords: tuple[Coord, ...]
    line_mtm: LineString
    length_m: float
    q_u: Coord
    q_v: Coord
    sw: SidewalkType
    trail: bool
    laneway: bool
    px: int | float | str | None
    matched_bridge_id: str | None
    partial_bridge_id: str | None
    road_type: str


def _outgoing_vector(line_mtm: LineString, is_u: bool) -> tuple[float, float]:
    """Return outgoing MTM10 direction vector from segment start (is_u=True) or end."""
    coords = list(line_mtm.coords)
    if is_u:
        x0, y0 = float(coords[0][0]), float(coords[0][1])
        for cx, cy, *_ in coords[1:]:
            dx, dy = float(cx) - x0, float(cy) - y0
            if dx * dx + dy * dy > 1e-6:
                return dx, dy
    else:
        x0, y0 = float(coords[-1][0]), float(coords[-1][1])
        for cx, cy, *_ in reversed(coords[:-1]):
            dx, dy = float(cx) - x0, float(cy) - y0
            if dx * dx + dy * dy > 1e-6:
                return dx, dy
    return 0.0, 0.0


def _has_opposite_pair(vectors: Sequence[tuple[float, float]]) -> bool:
    """Return True iff any two outgoing vectors point in opposite directions."""
    for i, (vx1, vy1) in enumerate(vectors):
        for vx2, vy2 in vectors[i + 1 :]:
            if vx1 * vx2 + vy1 * vy2 < 0.0:
                return True
    return False


def _elevated_bridge_at_segment_point(
    seg: WorkingSegment,
    pt_mtm: Point,
    nodes: dict[str, ClusterNode],
    bridge_index: BridgeIndex | None,
) -> str | None:
    """Return the closest elevated bridge ID containing pt_mtm on seg, or None."""
    if bridge_index is None:
        return None
    candidate_ids: list[str] = []
    for bid in (
        seg.matched_bridge_id,
        seg.partial_bridge_id,
        nodes[seg.u_id].bridge_id,
        nodes[seg.v_id].bridge_id,
    ):
        if bid is not None and bid not in candidate_ids:
            candidate_ids.append(bid)

    best_bid: str | None = None
    best_dist = float("inf")
    for bid in candidate_ids:
        bridge = bridge_index.by_id.get(bid)
        if bridge is None or not bridge.separates_layers:
            continue
        in_span, dist_m, _ = is_point_in_bridge_span(pt_mtm, bridge)
        if in_span and dist_m < best_dist:
            best_dist = dist_m
            best_bid = bid
    return best_bid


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
            partial_bridge_id=seg.partial_bridge_id,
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

    def get_or_create_node(coord: Coord, *, bridge_id: str | None) -> ClusterNode:
        q_lat, q_lng = quantize_coord(coord[0], coord[1])
        layer_suffix = ":bridge" if bridge_id is not None else ""
        key = f"{q_lat:.6f},{q_lng:.6f}{layer_suffix}"
        nid = node_id_from_key(key)
        existing = nodes.get(nid)
        if existing is None:
            existing = ClusterNode(node_id=nid, lat=q_lat, lng=q_lng, bridge_id=bridge_id)
            nodes[nid] = existing
        elif existing.bridge_id is None and bridge_id is not None:
            existing.bridge_id = bridge_id
        return existing

    # Pass 1: Quantize coordinates, match bridges, and group incident endpoints per 2D vertex.
    pre_segments: list[_PreSegment] = []
    coord_incidents: dict[Coord, list[tuple[int, bool]]] = defaultdict(list)
    for raw_seg, sw in segments:
        if len(raw_seg.coords) < 2:
            continue
        raw_mtm = coords_to_mtm10_linestring(raw_seg.coords)
        if raw_mtm.length <= 0.01:
            continue

        matched_bridge_id = (
            match_segment_bridge(raw_mtm, bridge_index) if bridge_index is not None else None
        )
        partial_bridge_id = (
            match_partial_bridge(raw_mtm, bridge_index)
            if bridge_index is not None and matched_bridge_id is None
            else None
        )

        q_u = quantize_coord(*raw_seg.coords[0])
        q_v = quantize_coord(*raw_seg.coords[-1])
        snapped_coords = (
            q_u,
            *(quantize_coord(lat, lng) for lat, lng in raw_seg.coords[1:-1]),
            q_v,
        )
        line_mtm = coords_to_mtm10_linestring(snapped_coords)
        length_m = float(line_mtm.length)
        if length_m <= 0.01:
            continue

        seg_idx = len(pre_segments)
        pre_segments.append(
            _PreSegment(
                edge_id=str(raw_seg.object_id),
                object_id=str(raw_seg.object_id),
                coords=snapped_coords,
                line_mtm=line_mtm,
                length_m=length_m,
                q_u=q_u,
                q_v=q_v,
                sw=sw,
                trail=raw_seg.road_type.strip().lower() == "trail",
                laneway=raw_seg.road_type.strip().lower() == "laneway",
                px=raw_seg.px,
                matched_bridge_id=matched_bridge_id,
                partial_bridge_id=partial_bridge_id,
                road_type=raw_seg.road_type.strip(),
            )
        )
        coord_incidents[q_u].append((seg_idx, True))
        coord_incidents[q_v].append((seg_idx, False))

    # Pass 2: Assign :bridge vs ground layer per endpoint from vertex-level crossing topology.
    endpoint_bridge_id: dict[tuple[int, bool], str | None] = {}
    if bridge_index is not None and bridge_index.features:
        for q_coord, incidents in coord_incidents.items():
            pt_mtm = Point(to_mtm10(q_coord[0], q_coord[1]))
            candidates: list[tuple[float, BridgeFeature, float]] = []
            for bridge in bridge_index.query_near(pt_mtm, BRIDGE_BUFFER_M):
                if not bridge.separates_layers:
                    continue
                in_span, dist_m, proj_m = is_point_in_bridge_span(pt_mtm, bridge)
                if in_span:
                    candidates.append((dist_m, bridge, proj_m))
            if not candidates:
                continue
            candidates.sort(key=lambda item: (item[0], item[1].osm_id))

            for _, bridge, proj_m in candidates:
                btan = bridge_tangent_bearing(bridge, proj_m)
                aligned: list[tuple[int, bool, tuple[float, float]]] = []
                non_aligned: list[tuple[int, bool, tuple[float, float]]] = []
                for seg_idx, is_u in incidents:
                    pre = pre_segments[seg_idx]
                    vec = _outgoing_vector(pre.line_mtm, is_u)
                    seg_bearing = axial_bearing_deg((0.0, 0.0), vec)
                    if axial_angle_diff_deg(seg_bearing, btan) <= BRIDGE_CROSSING_ALIGN_DEG:
                        aligned.append((seg_idx, is_u, vec))
                    else:
                        non_aligned.append((seg_idx, is_u, vec))

                th_deck = _has_opposite_pair([vec for _, _, vec in aligned])
                th_under = _has_opposite_pair([vec for _, _, vec in non_aligned])
                any_fb = any(
                    pre_segments[idx].matched_bridge_id == bridge.osm_id for idx, _, _ in aligned
                )
                any_pb = any(
                    pre_segments[idx].partial_bridge_id == bridge.osm_id for idx, _, _ in aligned
                )

                # Case 1: Grade-separated crossing (through-deck meets crossing underpass).
                if th_deck and non_aligned and (any_fb or (any_pb and th_under)):
                    for idx, is_u, _ in aligned:
                        endpoint_bridge_id[(idx, is_u)] = bridge.osm_id
                    for idx, is_u, _ in non_aligned:
                        endpoint_bridge_id[(idx, is_u)] = None
                    break
                # Case 2: Pure mid-span bridge vertex without crossing streets.
                if aligned and not non_aligned and (any_fb or (any_pb and th_deck)):
                    for idx, is_u, _ in aligned:
                        endpoint_bridge_id[(idx, is_u)] = bridge.osm_id
                    break

    working: list[WorkingSegment] = []
    for seg_idx, pre in enumerate(pre_segments):
        u_node = get_or_create_node(
            pre.q_u,
            bridge_id=endpoint_bridge_id.get((seg_idx, True)),
        )
        v_node = get_or_create_node(
            pre.q_v,
            bridge_id=endpoint_bridge_id.get((seg_idx, False)),
        )
        if u_node.node_id == v_node.node_id and len(pre.coords) == 2:
            continue
        working.append(
            WorkingSegment(
                edge_id=pre.edge_id,
                object_id=pre.object_id,
                coords=pre.coords,
                line_mtm=pre.line_mtm,
                length_m=pre.length_m,
                u_id=u_node.node_id,
                v_id=v_node.node_id,
                sw=pre.sw,
                trail=pre.trail,
                laneway=pre.laneway,
                px=pre.px,
                matched_bridge_id=pre.matched_bridge_id,
                partial_bridge_id=pre.partial_bridge_id,
                road_type=pre.road_type,
            )
        )

    if len(working) < 2:
        return nodes, working

    # Pass 3: Identify dead-end endpoints (degree == 1) and snap/split targets within 1m (MTM10).
    # Elevated :bridge and ground layers must NEVER merge or T-split with each other.
    degree: Counter[str] = Counter()
    for seg in working:
        degree[seg.u_id] += 1
        degree[seg.v_id] += 1

    tree = STRtree([seg.line_mtm for seg in working])
    pending_interior_hits: dict[int, list[tuple[float, int, bool]]] = defaultdict(list)
    endpoint_remaps: dict[tuple[int, bool], ClusterNode] = {}

    for seg_idx, seg in enumerate(working):
        for is_u, nid in ((True, seg.u_id), (False, seg.v_id)):
            if degree[nid] != 1:
                continue
            node = nodes[nid]
            node_is_bridge = node.bridge_id is not None
            pt_mtm = Point(to_mtm10(node.lat, node.lng))
            candidate_indices = tree.query(pt_mtm, predicate="dwithin", distance=T_JUNCTION_SNAP_M)

            best_target: int | None = None
            best_dist = T_JUNCTION_SNAP_M + 1e-9
            best_proj_dist = 0.0
            for cand_idx_np in candidate_indices:
                cand_idx = int(cand_idx_np)
                if cand_idx == seg_idx:
                    continue
                target = working[cand_idx]
                if nid in (target.u_id, target.v_id):
                    continue
                d = float(target.line_mtm.distance(pt_mtm))
                if d > T_JUNCTION_SNAP_M or d >= best_dist:
                    continue
                proj_dist = float(target.line_mtm.project(pt_mtm))
                if proj_dist <= ENDPOINT_SNAP_TOL_M:
                    target_is_bridge = nodes[target.u_id].bridge_id is not None
                elif proj_dist >= target.length_m - ENDPOINT_SNAP_TOL_M:
                    target_is_bridge = nodes[target.v_id].bridge_id is not None
                else:
                    proj_pt = target.line_mtm.interpolate(proj_dist)
                    target_is_bridge = (
                        _elevated_bridge_at_segment_point(target, proj_pt, nodes, bridge_index)
                        is not None
                    )
                if node_is_bridge != target_is_bridge:
                    continue
                best_dist = d
                best_target = cand_idx
                best_proj_dist = proj_dist

            if best_target is None:
                continue

            target = working[best_target]
            if best_proj_dist <= ENDPOINT_SNAP_TOL_M:
                # Break ties on facing dead-ends so only one remaps onto the other (never swap).
                if degree[target.u_id] > 1 or nid > target.u_id:
                    endpoint_remaps[(seg_idx, is_u)] = nodes[target.u_id]
            elif best_proj_dist >= target.length_m - ENDPOINT_SNAP_TOL_M:
                if degree[target.v_id] > 1 or nid > target.v_id:
                    endpoint_remaps[(seg_idx, is_u)] = nodes[target.v_id]
            else:
                pending_interior_hits[best_target].append((best_proj_dist, seg_idx, is_u))

    target_split_specs: dict[int, list[tuple[float, ClusterNode]]] = {}
    for target_idx, hits in pending_interior_hits.items():
        hits.sort(key=lambda item: item[0])
        target = working[target_idx]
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
            split_bid = _elevated_bridge_at_segment_point(target, proj_pt, nodes, bridge_index)
            split_node = get_or_create_node((split_lat, split_lng), bridge_id=split_bid)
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
                partial_bridge_id=seg.partial_bridge_id,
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
