from levelto_pipeline import (
    BBox,
    CallableElevationSampler,
    RawDatasetBundle,
    RawPedestrianSegment,
    build_tiles,
)


def test_dead_end_within_1m_splits_target_segment_into_u_to_v_ids() -> None:
    bbox = BBox(min_lat=43.668, min_lng=-79.390, max_lat=43.673, max_lng=-79.382)
    main_street = RawPedestrianSegment(
        object_id="10",
        coords=((43.670000, -79.386000), (43.670000, -79.384000)),
        sidewalk_description="Sidewalk on both sides",
    )
    # 0.000007 deg north is ~0.78m away from main_street (within 1m T-junction snap).
    side_street = RawPedestrianSegment(
        object_id="20",
        coords=((43.670007, -79.385000), (43.670200, -79.385000)),
        sidewalk_description="Sidewalk on both sides",
    )
    bundle = RawDatasetBundle(pedestrian_segments=(main_street, side_street))

    result = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(lambda _lat, _lng: 100.0),
        build_date="2026-11-28",
    )

    edges = {e.id: e for e in result.tiles["r0_c0"].edges}
    assert set(edges.keys()) == {"10:0", "10:1", "20"}

    split_node_id = edges["10:0"].v
    assert edges["10:1"].u == split_node_id
    assert edges["20"].u == split_node_id
    # u -> v geometric ordering: 10:0 goes west -> middle, 10:1 goes middle -> east
    nodes = result.tiles["r0_c0"].nodes
    assert nodes[edges["10:0"].u].lng < nodes[split_node_id].lng < nodes[edges["10:1"].v].lng


def test_multiple_splits_preserve_vertices_and_order_u_to_v() -> None:
    bbox = BBox(min_lat=43.668, min_lng=-79.390, max_lat=43.673, max_lng=-79.382)
    # Polyline bends north slightly at -79.385000, staying continuous across both splits.
    corridor = RawPedestrianSegment(
        object_id="30",
        coords=(
            (43.670000, -79.386000),
            (43.670100, -79.385000),
            (43.670000, -79.384000),
        ),
    )
    west_stub = RawPedestrianSegment(
        object_id="31",
        coords=((43.670055, -79.385500), (43.670500, -79.385500)),
    )
    east_stub = RawPedestrianSegment(
        object_id="32",
        coords=((43.670045, -79.384500), (43.670500, -79.384500)),
    )
    bundle = RawDatasetBundle(pedestrian_segments=(corridor, west_stub, east_stub))

    result = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(lambda _lat, _lng: 105.0),
        build_date="2026-11-28",
    )

    edges = {e.id: e for e in result.tiles["r0_c0"].edges}
    assert set(edges.keys()) == {"30:0", "30:1", "30:2", "31", "32"}
    assert edges["30:0"].v == edges["31"].u
    assert edges["30:1"].u == edges["31"].u
    assert edges["30:1"].v == edges["32"].u
    assert edges["30:2"].u == edges["32"].u
    # Middle piece retains the interior bend vertex (43.670100, -79.385000).
    assert any(abs(lat - 43.670100) < 1e-6 for lat, _lng in edges["30:1"].pts)


def test_dead_end_beyond_1m_threshold_does_not_split() -> None:
    bbox = BBox(min_lat=43.668, min_lng=-79.390, max_lat=43.673, max_lng=-79.382)
    main_street = RawPedestrianSegment(
        object_id="50",
        coords=((43.670000, -79.386000), (43.670000, -79.384000)),
    )
    # 0.000014 deg north is ~1.56m away (> 1m): no T-junction split or snap.
    far_stub = RawPedestrianSegment(
        object_id="51",
        coords=((43.670014, -79.385000), (43.670200, -79.385000)),
    )
    bundle = RawDatasetBundle(pedestrian_segments=(main_street, far_stub))

    result = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(lambda _lat, _lng: 90.0),
        build_date="2026-11-28",
    )

    edges = {e.id: e for e in result.tiles["r0_c0"].edges}
    assert set(edges.keys()) == {"50", "51"}
    assert edges["51"].u not in {edges["50"].u, edges["50"].v}


def test_facing_dead_ends_within_1m_connect_once_instead_of_swapping() -> None:
    bbox = BBox(min_lat=43.668, min_lng=-79.390, max_lat=43.673, max_lng=-79.382)
    west_seg = RawPedestrianSegment(
        object_id="w_face",
        coords=((43.670000, -79.386000), (43.670000, -79.385000)),
    )
    # Gap of ~0.56m east between free dead-ends (endpoint-to-endpoint projection within 0.05m)
    east_seg = RawPedestrianSegment(
        object_id="e_face",
        coords=((43.670005, -79.385000), (43.670100, -79.385000)),
    )
    bundle = RawDatasetBundle(pedestrian_segments=(west_seg, east_seg))

    result = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(lambda _lat, _lng: 100.0),
        build_date="2026-11-28",
    )

    edges = {e.id: e for e in result.tiles["r0_c0"].edges}
    assert edges["w_face"].v == edges["e_face"].u
