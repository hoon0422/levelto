import json
from pathlib import Path

import pytest

from levelto_pipeline import (
    BBox,
    CallableElevationSampler,
    RawDatasetBundle,
    RawPedestrianSegment,
    build_tiles,
)


def _piecewise_profile_z(lat: float, _lng: float) -> float:
    """Deterministic elevation profile along 43.670000 -> 43.670180 (~20m north)."""
    t = max(0.0, min(1.0, (lat - 43.670000) / 0.000180))
    knots = [(0.0, 100.0), (0.25, 101.0), (0.5, 100.5), (0.75, 100.5), (1.0, 101.0)]
    for (t0, z0), (t1, z1) in zip(knots, knots[1:], strict=True):
        if t <= t1:
            alpha = (t - t0) / (t1 - t0)
            return z0 + alpha * (z1 - z0)
    return 101.0


def test_single_segment_metrics_and_tile_index(tmp_path: Path) -> None:
    bbox = BBox(min_lat=43.665, min_lng=-79.390, max_lat=43.675, max_lng=-79.380)
    seg = RawPedestrianSegment(
        object_id="1001",
        coords=((43.670000, -79.385000), (43.670180, -79.385000)),
        sidewalk_description="Sidewalk on both sides",
        road_type="Major Arterial",
    )
    bundle = RawDatasetBundle(pedestrian_segments=(seg,), source_updated="2026-11-20")
    out_dir = tmp_path / "tiles"

    result = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(_piecewise_profile_z),
        build_date="2026-11-28",
        output_dir=out_dir,
    )

    assert result.index.version == "2026-11-20+2026-11-28"
    assert result.index.origin == {"lat": 43.665, "lng": -79.390}
    assert result.index.tile_size_deg == {"lat": 0.018, "lng": 0.025}
    assert "r0_c0" in result.tiles

    tile = result.tiles["r0_c0"]
    assert len(tile.edges) == 1
    assert len(tile.nodes) == 2

    edge = tile.edges[0]
    assert edge.id == "1001"
    assert edge.len == pytest.approx(20.0, abs=0.05)
    assert edge.g_fwd == pytest.approx(5.0, abs=0.05)
    assert edge.max_g == pytest.approx(20.0, abs=0.2)
    assert edge.climb_fwd == pytest.approx(1.5, abs=0.05)
    assert edge.climb_rev == pytest.approx(0.5, abs=0.05)
    assert (out_dir / "index.json").is_file()
    assert len((out_dir / "r0_c0.json").read_bytes()) == result.index.tiles["r0_c0"].bytes


def test_endpoint_clustering_within_microdegree_and_nodata_handling() -> None:
    bbox = BBox(min_lat=43.665, min_lng=-79.390, max_lat=43.675, max_lng=-79.380)
    # Endpoints differ by < 0.5e-6 deg so both round to 43.670100, -79.385000.
    seg_a = RawPedestrianSegment(
        object_id="2001",
        coords=((43.670000, -79.385000), (43.6701001, -79.3850004)),
    )
    seg_b = RawPedestrianSegment(
        object_id="2002",
        coords=((43.6701004, -79.3849996), (43.670200, -79.385000)),
    )
    # Zero-length segment collapses and should be omitted.
    degenerate = RawPedestrianSegment(
        object_id="2003",
        coords=((43.670000, -79.384000), (43.6700001, -79.3840001)),
    )
    bundle = RawDatasetBundle(pedestrian_segments=(seg_a, seg_b, degenerate))

    def sampler_with_interior_nodata(lat: float, _lng: float) -> float | None:
        if 43.670030 < lat < 43.670070:
            return None
        return 100.0 + (lat - 43.670000) / 0.000200 * 2.0

    res_first = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(sampler_with_interior_nodata),
        build_date="2026-11-28",
    )
    res_second = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(sampler_with_interior_nodata),
        build_date="2026-11-28",
    )

    tile = res_first.tiles["r0_c0"]
    edges = {e.id: e for e in tile.edges}
    assert set(edges.keys()) == {"2001", "2002"}
    assert edges["2001"].v == edges["2002"].u
    assert edges["2001"].v in tile.nodes
    assert tile.nodes[edges["2001"].v].z == pytest.approx(101.0, abs=0.05)
    # Deterministic node IDs across repeated builds
    assert edges["2001"].v == next(e.v for e in res_second.tiles["r0_c0"].edges if e.id == "2001")


def test_cross_tile_edge_placed_in_u_tile_only_and_edge_tiles_propagated(tmp_path: Path) -> None:
    origin_lat, origin_lng = 43.650, -79.400
    bbox = BBox(min_lat=43.650, min_lng=-79.400, max_lat=43.668, max_lng=-79.350)
    # r0_c0 covers lng [-79.400, -79.375), r0_c1 covers lng [-79.375, -79.350)
    seg_internal = RawPedestrianSegment(
        object_id="3001",
        coords=((43.655000, -79.390000), (43.655000, -79.380000)),
        sidewalk_description="Sidewalk on both sides",
    )
    seg_crossing = RawPedestrianSegment(
        object_id="3002",
        coords=((43.655000, -79.380000), (43.655000, -79.370000)),
        sidewalk_description="Sidewalk on both sides",
    )
    seg_east = RawPedestrianSegment(
        object_id="3003",
        coords=((43.655000, -79.370000), (43.655000, -79.365000)),
        sidewalk_description="Sidewalk on both sides",
    )
    bundle = RawDatasetBundle(
        pedestrian_segments=(seg_internal, seg_crossing, seg_east),
        source_updated="2026-11-25",
    )
    out_dir = tmp_path / "tiles"

    result = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(lambda _lat, _lng: 95.0),
        origin=(origin_lat, origin_lng),
        build_date="2026-11-28",
        output_dir=out_dir,
    )

    assert set(result.tiles.keys()) == {"r0_c0", "r0_c1"}
    r0_c0 = result.tiles["r0_c0"]
    r0_c1 = result.tiles["r0_c1"]

    # Edge 3002 starts in r0_c0 (u) and ends in r0_c1 (v): stored ONLY in r0_c0.
    assert [e.id for e in r0_c0.edges] == ["3001", "3002"]
    assert [e.id for e in r0_c1.edges] == ["3003"]

    crossing_edge = next(e for e in r0_c0.edges if e.id == "3002")
    boundary_v = crossing_edge.v
    west_u = crossing_edge.u

    # Both u and v exist in r0_c0, and boundary_v is duplicated in r0_c1 with identical edgeTiles.
    assert west_u in r0_c0.nodes
    assert boundary_v in r0_c0.nodes
    assert boundary_v in r0_c1.nodes
    assert r0_c0.nodes[boundary_v].edge_tiles == ("r0_c0", "r0_c1")
    assert r0_c1.nodes[boundary_v].edge_tiles == ("r0_c0", "r0_c1")

    # Nodes incident to edges in only one tile omit edgeTiles.
    assert r0_c0.nodes[west_u].edge_tiles is None

    # Validate JSON wire contract keys directly on disk
    r0_c0_json = json.loads((out_dir / "r0_c0.json").read_text(encoding="utf-8"))
    assert r0_c0_json["tileId"] == "r0_c0"
    assert r0_c0_json["nodes"][boundary_v]["edgeTiles"] == ["r0_c0", "r0_c1"]
    assert "edgeTiles" not in r0_c0_json["nodes"][west_u]
    assert "aps" not in r0_c0_json["nodes"][west_u]
    edge_wire = r0_c0_json["edges"][0]
    expected_keys = (
        "gFwd",
        "maxG",
        "climbFwd",
        "climbRev",
        "stairs",
        "aps",
        "trail",
        "laneway",
    )
    for expected_key in expected_keys:
        assert expected_key in edge_wire
    assert "steps" not in edge_wire


def test_build_tiles_prunes_stale_tile_files_in_output_dir(tmp_path: Path) -> None:
    bbox = BBox(min_lat=43.665, min_lng=-79.390, max_lat=43.675, max_lng=-79.380)
    seg = RawPedestrianSegment(
        object_id="9001",
        coords=((43.670000, -79.385000), (43.670100, -79.385000)),
    )
    bundle = RawDatasetBundle(pedestrian_segments=(seg,))
    out_dir = tmp_path / "tiles"
    out_dir.mkdir(parents=True)
    stale_tile = out_dir / "r99_c99.json"
    stale_tile.write_text('{"tileId":"r99_c99"}', encoding="utf-8")
    gitkeep = out_dir / ".gitkeep"
    gitkeep.write_text("", encoding="utf-8")

    build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(lambda _lat, _lng: 100.0),
        build_date="2026-11-28",
        output_dir=out_dir,
    )

    assert not stale_tile.exists()
    assert gitkeep.exists()
    assert (out_dir / "r0_c0.json").is_file()
    assert (out_dir / "index.json").is_file()
