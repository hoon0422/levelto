import pytest

from levelto_pipeline import (
    BBox,
    CallableElevationSampler,
    RawDatasetBundle,
    RawOsmWay,
    RawPedestrianSegment,
    build_tiles,
)


def _valley_dtm_z(_lat: float, lng: float) -> float:
    """100m plateau outside valley, plunging smoothly to 80m at valley center (-79.385380)."""
    valley_center = -79.385380
    half_width = 0.000500
    dist = abs(lng - valley_center)
    if dist >= half_width:
        return 100.0
    t = dist / half_width
    return 80.0 + 20.0 * t


def test_bridge_with_mid_node_interpolates_deck_and_mid_node_z() -> None:
    bbox = BBox(min_lat=43.668, min_lng=-79.388, max_lat=43.672, max_lng=-79.383)
    osm_bridge = RawOsmWay(
        osm_id="b1",
        coords=((43.670000, -79.386000), (43.670000, -79.384760)),
        tags={"bridge": "yes"},
    )
    bridge_west = RawPedestrianSegment(
        object_id="101",
        coords=((43.670000, -79.386000), (43.670000, -79.385380)),
        sidewalk_description="Sidewalk on both sides",
    )
    bridge_east = RawPedestrianSegment(
        object_id="102",
        coords=((43.670000, -79.385380), (43.670000, -79.384760)),
        sidewalk_description="Sidewalk on both sides",
    )
    bundle = RawDatasetBundle(
        pedestrian_segments=(bridge_west, bridge_east),
        osm_bridges=(osm_bridge,),
    )

    result = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(_valley_dtm_z),
        build_date="2026-11-28",
    )

    tile = result.tiles["r0_c0"]
    edges = {e.id: e for e in tile.edges}
    mid_node_id = edges["101"].v
    assert edges["102"].u == mid_node_id
    assert tile.nodes[mid_node_id].z == pytest.approx(100.0, abs=0.2)
    assert abs(edges["101"].g_fwd) < 0.5
    assert abs(edges["102"].g_fwd) < 0.5
    assert edges["101"].max_g < 0.5
    assert edges["102"].max_g < 0.5


def test_bridge_and_underpass_isolate_2d_overlap_t_splits_and_elevation() -> None:
    bbox = BBox(min_lat=43.668, min_lng=-79.388, max_lat=43.672, max_lng=-79.383)
    osm_bridge = RawOsmWay(
        osm_id="b1",
        coords=((43.670000, -79.386000), (43.670000, -79.384760)),
        tags={"bridge": "viaduct"},
    )
    bridge_west = RawPedestrianSegment(
        object_id="201",
        coords=((43.670000, -79.386000), (43.670000, -79.385380)),
    )
    bridge_east = RawPedestrianSegment(
        object_id="202",
        coords=((43.670000, -79.385380), (43.670000, -79.384760)),
    )
    # Coincident 2D endpoint with bridge mid-node: must NOT merge into the bridge deck!
    underpass_south = RawPedestrianSegment(
        object_id="203",
        coords=((43.670000, -79.385380), (43.669500, -79.385380)),
    )
    # Dead-end within 0.6m of bridge deck mid-span: must NOT T-split the bridge!
    underpass_stub = RawPedestrianSegment(
        object_id="204",
        coords=((43.670006, -79.385100), (43.670400, -79.385100)),
    )
    bundle = RawDatasetBundle(
        pedestrian_segments=(bridge_west, bridge_east, underpass_south, underpass_stub),
        osm_bridges=(osm_bridge,),
    )

    result = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(_valley_dtm_z),
        build_date="2026-11-28",
    )

    tile = result.tiles["r0_c0"]
    edges = {e.id: e for e in tile.edges}
    assert set(edges.keys()) == {"201", "202", "203", "204"}
    bridge_mid_id = edges["201"].v
    underpass_start_id = edges["203"].u
    assert bridge_mid_id != underpass_start_id
    assert tile.nodes[bridge_mid_id].z == pytest.approx(100.0, abs=0.2)
    assert tile.nodes[underpass_start_id].z == pytest.approx(80.0, abs=0.2)


def test_bridge_abutment_connects_cleanly_to_ground_approaches() -> None:
    bbox = BBox(min_lat=43.668, min_lng=-79.388, max_lat=43.672, max_lng=-79.383)
    osm_bridge = RawOsmWay(
        osm_id="b1",
        coords=((43.670000, -79.386000), (43.670000, -79.384760)),
        tags={"bridge": "yes"},
    )
    west_approach = RawPedestrianSegment(
        object_id="300",
        coords=((43.670000, -79.386600), (43.670000, -79.386000)),
    )
    bridge_seg = RawPedestrianSegment(
        object_id="301",
        coords=((43.670000, -79.386000), (43.670000, -79.384760)),
    )
    east_approach = RawPedestrianSegment(
        object_id="302",
        coords=((43.670000, -79.384760), (43.670000, -79.384100)),
    )
    bundle = RawDatasetBundle(
        pedestrian_segments=(west_approach, bridge_seg, east_approach),
        osm_bridges=(osm_bridge,),
    )

    result = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(_valley_dtm_z),
        build_date="2026-11-28",
    )

    edges = {e.id: e for e in result.tiles["r0_c0"].edges}
    assert edges["300"].v == edges["301"].u
    assert edges["301"].v == edges["302"].u


def test_perpendicular_short_segment_under_bridge_is_not_matched() -> None:
    bbox = BBox(min_lat=43.668, min_lng=-79.388, max_lat=43.672, max_lng=-79.383)
    osm_bridge = RawOsmWay(
        osm_id="b1",
        coords=((43.670000, -79.386000), (43.670000, -79.384760)),
        tags={"bridge": "yes"},
    )
    # 6m north-south segment wholly inside 4m buffer of bridge, but 90 deg angle diff.
    cross_under = RawPedestrianSegment(
        object_id="401",
        coords=((43.669975, -79.385380), (43.670025, -79.385380)),
    )
    bundle = RawDatasetBundle(pedestrian_segments=(cross_under,), osm_bridges=(osm_bridge,))

    result = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(_valley_dtm_z),
        build_date="2026-11-28",
    )

    tile = result.tiles["r0_c0"]
    edge = tile.edges[0]
    assert tile.nodes[edge.u].z == pytest.approx(80.0, abs=0.2)


def test_osm_bridge_no_tag_is_ignored() -> None:
    bbox = BBox(min_lat=43.668, min_lng=-79.388, max_lat=43.672, max_lng=-79.383)
    not_a_bridge = RawOsmWay(
        osm_id="b_no",
        coords=((43.670000, -79.386000), (43.670000, -79.384760)),
        tags={"bridge": "no"},
    )
    seg = RawPedestrianSegment(
        object_id="501",
        coords=((43.670000, -79.386000), (43.670000, -79.385380)),
    )
    bundle = RawDatasetBundle(pedestrian_segments=(seg,), osm_bridges=(not_a_bridge,))

    result = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(_valley_dtm_z),
        build_date="2026-11-28",
    )

    tile = result.tiles["r0_c0"]
    assert tile.nodes[tile.edges[0].v].z == pytest.approx(80.0, abs=0.2)
