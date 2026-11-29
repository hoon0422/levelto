"""Endpoint clustering and deterministic global node ID generation."""

from __future__ import annotations

import hashlib
from collections.abc import Sequence
from dataclasses import dataclass

from shapely.geometry import LineString

from levelto_pipeline.graph.geometry import coords_to_mtm10_linestring
from levelto_pipeline.models import Coord, RawPedestrianSegment, SidewalkType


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
    name: str
    trail: bool
    laneway: bool
    px: int | float | str | None


def quantize_coord(lat: float, lng: float) -> tuple[float, float]:
    """Round (lat, lng) to 1e-6 degrees (~0.1m) avoiding negative zero."""
    return round(lat, 6) + 0.0, round(lng, 6) + 0.0


def node_id_from_key(key: str) -> str:
    """Generate a deterministic short global node ID from a canonical key."""
    digest = hashlib.sha1(key.encode("utf-8")).hexdigest()[:10]
    return f"n{digest}"


def build_topology(
    segments: Sequence[tuple[RawPedestrianSegment, SidewalkType]],
) -> tuple[dict[str, ClusterNode], list[WorkingSegment]]:
    """Cluster endpoints to 1e-6 degrees and produce zero-length-filtered WorkingSegments."""
    nodes: dict[str, ClusterNode] = {}
    working: list[WorkingSegment] = []

    def get_or_create_node(coord: Coord) -> ClusterNode:
        q_lat, q_lng = quantize_coord(coord[0], coord[1])
        key = f"{q_lat:.6f},{q_lng:.6f}"
        nid = node_id_from_key(key)
        existing = nodes.get(nid)
        if existing is None:
            existing = ClusterNode(node_id=nid, lat=q_lat, lng=q_lng)
            nodes[nid] = existing
        return existing

    for raw_seg, sw in segments:
        if len(raw_seg.coords) < 2:
            continue
        u_node = get_or_create_node(raw_seg.coords[0])
        v_node = get_or_create_node(raw_seg.coords[-1])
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
                name="crosswalk" if sw == "crosswalk" else "path",
                trail=raw_seg.road_type.strip().lower() == "trail",
                laneway=raw_seg.road_type.strip().lower() == "laneway",
                px=raw_seg.px,
            )
        )

    return nodes, working
