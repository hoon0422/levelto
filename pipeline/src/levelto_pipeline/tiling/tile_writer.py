"""2km x 2km WGS84 tiling, u-only edge placement, edgeTiles propagation, and JSON serialization."""

from __future__ import annotations

import json
import math
import re
from collections import defaultdict
from collections.abc import Sequence
from pathlib import Path

from levelto_pipeline.models import (
    TILE_LAT_DEG,
    TILE_LNG_DEG,
    BuildTilesResult,
    Coord,
    GraphEdge,
    GraphNode,
    GraphTile,
    TileIndex,
    TileIndexEntry,
)

_TILE_FILENAME_RE = re.compile(r"^r-?\d+_c-?\d+\.json$")


def tile_id_for_coord(lat: float, lng: float, origin_lat: float, origin_lng: float) -> str:
    """Compute the r{row}_c{col} tile ID containing (lat, lng)."""
    row = math.floor((lat - origin_lat) / TILE_LAT_DEG + 1e-12)
    col = math.floor((lng - origin_lng) / TILE_LNG_DEG + 1e-12)
    return f"r{row}_c{col}"


def assemble_and_write_tiles(
    nodes: dict[str, tuple[float, float, float]],
    edges: Sequence[GraphEdge],
    *,
    origin_lat: float,
    origin_lng: float,
    source_updated: str,
    build_date: str,
    output_dir: Path | None = None,
) -> BuildTilesResult:
    """Partition edges into u-tiles, copy referenced nodes, set edgeTiles, and serialize."""
    incident_tiles: dict[str, set[str]] = defaultdict(set)
    tile_edges: dict[str, list[GraphEdge]] = defaultdict(list)

    for edge in edges:
        u_lat, u_lng, _ = nodes[edge.u]
        tid = tile_id_for_coord(u_lat, u_lng, origin_lat, origin_lng)
        tile_edges[tid].append(edge)
        incident_tiles[edge.u].add(tid)
        incident_tiles[edge.v].add(tid)

    tiles: dict[str, GraphTile] = {}
    index_entries: dict[str, TileIndexEntry] = {}

    if output_dir is not None:
        output_dir.mkdir(parents=True, exist_ok=True)
        for existing in output_dir.iterdir():
            if (
                existing.is_file()
                and _TILE_FILENAME_RE.match(existing.name)
                and existing.stem not in tile_edges
            ):
                existing.unlink()

    for tid in sorted(tile_edges):
        edges_in_tile = tuple(tile_edges[tid])
        referenced_ids: set[str] = set()
        for edge in edges_in_tile:
            referenced_ids.add(edge.u)
            referenced_ids.add(edge.v)

        tile_nodes: dict[str, GraphNode] = {}
        for nid in sorted(referenced_ids):
            lat, lng, z = nodes[nid]
            node_edge_tiles = sorted(incident_tiles[nid])
            edge_tiles_val = tuple(node_edge_tiles) if len(node_edge_tiles) >= 2 else None
            tile_nodes[nid] = GraphNode(
                lat=round(lat, 6) + 0.0,
                lng=round(lng, 6) + 0.0,
                z=round(z, 2) + 0.0,
                edge_tiles=edge_tiles_val,
            )

        rounded_edges = tuple(
            GraphEdge(
                id=e.id,
                u=e.u,
                v=e.v,
                len=round(e.len, 2) + 0.0,
                name=e.name,
                sw=e.sw,
                g_fwd=round(e.g_fwd, 2) + 0.0,
                max_g=round(e.max_g, 2) + 0.0,
                climb_fwd=round(e.climb_fwd, 2) + 0.0,
                climb_rev=round(e.climb_rev, 2) + 0.0,
                stairs=e.stairs,
                aps=e.aps,
                trail=e.trail,
                laneway=e.laneway,
                pts=_round_pts(e.pts),
            )
            for e in edges_in_tile
        )

        tile = GraphTile(tile_id=tid, nodes=tile_nodes, edges=rounded_edges)
        raw_bytes = json.dumps(tile.to_dict(), separators=(",", ":"), ensure_ascii=False).encode(
            "utf-8"
        )
        tiles[tid] = tile
        index_entries[tid] = TileIndexEntry(
            nodes=len(tile_nodes),
            edges=len(rounded_edges),
            bytes=len(raw_bytes),
        )
        if output_dir is not None:
            (output_dir / f"{tid}.json").write_bytes(raw_bytes)

    index = TileIndex(
        version=f"{source_updated}+{build_date}",
        origin={"lat": round(origin_lat, 6) + 0.0, "lng": round(origin_lng, 6) + 0.0},
        tile_size_deg={"lat": TILE_LAT_DEG, "lng": TILE_LNG_DEG},
        tiles=index_entries,
    )
    if output_dir is not None:
        index_bytes = json.dumps(index.to_dict(), indent=2, ensure_ascii=False).encode("utf-8")
        (output_dir / "index.json").write_bytes(index_bytes)

    return BuildTilesResult(index=index, tiles=tiles)


def _round_pts(pts: Sequence[Coord]) -> tuple[Coord, ...]:
    return tuple((round(lat, 6) + 0.0, round(lng, 6) + 0.0) for lat, lng in pts)
