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


def test_closed_bridge_area_polygon_is_ignored() -> None:
    bbox = BBox(min_lat=43.668, min_lng=-79.388, max_lat=43.672, max_lng=-79.383)
    closed_ring = RawOsmWay(
        osm_id="b_poly",
        coords=(
            (43.670000, -79.386000),
            (43.670000, -79.384760),
            (43.670050, -79.384760),
            (43.670050, -79.386000),
            (43.670000, -79.386000),
        ),
        tags={"bridge": "yes", "man_made": "bridge"},
    )
    area_bridge = RawOsmWay(
        osm_id="b_area",
        coords=((43.670100, -79.386000), (43.670100, -79.384760)),
        tags={"bridge": "yes", "area": "yes"},
    )
    seg = RawPedestrianSegment(
        object_id="poly_seg",
        coords=((43.670000, -79.386000), (43.670000, -79.385380)),
    )
    bundle = RawDatasetBundle(pedestrian_segments=(seg,), osm_bridges=(closed_ring, area_bridge))

    result = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(_valley_dtm_z),
        build_date="2026-11-28",
    )

    tile = result.tiles["r0_c0"]
    assert tile.nodes[tile.edges[0].v].z == pytest.approx(80.0, abs=0.2)


def test_bridge_abutment_bevel_erosion_uses_outward_probe() -> None:
    bbox = BBox(min_lat=43.668, min_lng=-79.388, max_lat=43.672, max_lng=-79.383)
    # 25m east-west overpass from -79.386000 to -79.385690
    osm_bridge = RawOsmWay(
        osm_id="b_bevel",
        coords=((43.670000, -79.386000), (43.670000, -79.385690)),
        tags={"bridge": "yes"},
    )
    seg = RawPedestrianSegment(
        object_id="bevel_seg",
        coords=((43.670000, -79.386000), (43.670000, -79.385690)),
        sidewalk_description="Sidewalk on both sides",
    )

    def eroded_abutment_dtm(_lat: float, lng: float) -> float:
        # Beyond 2.5m outside either end, ground plateau is flat 115.0m;
        # inside bridge span, wall bevel dips to 111.0m at west abutment edge & 109.0m mid-span.
        if lng <= -79.386035 or lng >= -79.385655:
            return 115.0
        if lng <= -79.385990:
            return 111.0
        if lng >= -79.385700:
            return 115.0
        return 109.0

    bundle = RawDatasetBundle(pedestrian_segments=(seg,), osm_bridges=(osm_bridge,))
    result = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(eroded_abutment_dtm),
        build_date="2026-11-28",
    )

    edge = result.tiles["r0_c0"].edges[0]
    assert abs(edge.g_fwd) < 1.0
    assert edge.max_g < 1.0


def test_partial_bridge_segment_interpolates_bridge_portion_without_endpoint_cliff() -> None:
    bbox = BBox(min_lat=43.668, min_lng=-79.388, max_lat=43.672, max_lng=-79.383)
    # 64m east-west bridge spanning valley centered at -79.385100 (edges at -79.385500 & -79.384700)
    osm_bridge = RawOsmWay(
        osm_id="b_viaduct",
        coords=((43.670000, -79.385500), (43.670000, -79.384700)),
        tags={"bridge": "viaduct"},
    )
    # Segment runs 96m: ~64m on flat 100m plateau west, ~32m onto the viaduct center.
    partial_seg = RawPedestrianSegment(
        object_id="partial_seg",
        coords=((43.670000, -79.386300), (43.670000, -79.385100)),
        sidewalk_description="Sidewalk on both sides",
    )
    # Segment covers full bridge (~2.2m north, <= 4m) PLUS 10m ground beyond east abutment.
    overshoot_seg = RawPedestrianSegment(
        object_id="overshoot_seg",
        coords=((43.670020, -79.385500), (43.670020, -79.384580)),
        sidewalk_description="Sidewalk on both sides",
    )

    def viaduct_valley_dtm(_lat: float, lng: float) -> float:
        # Outside [-79.38548, -79.38472] plateau is flat 100.0m; valley drops to 82.0m at -79.38510.
        dist = abs(lng - (-79.385100))
        if dist >= 0.000380:
            return 100.0
        return 82.0 + 18.0 * (dist / 0.000380)

    bundle = RawDatasetBundle(
        pedestrian_segments=(partial_seg, overshoot_seg),
        osm_bridges=(osm_bridge,),
    )
    result = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(viaduct_valley_dtm),
        build_date="2026-11-28",
    )

    edges = {e.id: e for e in result.tiles["r0_c0"].edges}
    assert result.tiles["r0_c0"].nodes[edges["partial_seg"].v].z == pytest.approx(100.0, abs=0.2)
    assert abs(edges["partial_seg"].g_fwd) < 1.0
    assert edges["partial_seg"].max_g < 2.0
    assert edges["overshoot_seg"].max_g < 2.0
    assert result.report is not None
    assert "partial_seg" in {e.edge_id for e in result.report.bridge_cluster_audit}


def test_open_man_made_bridge_way_is_still_matched() -> None:
    bbox = BBox(min_lat=43.668, min_lng=-79.388, max_lat=43.672, max_lng=-79.383)
    open_bridge = RawOsmWay(
        osm_id="b_open_mm",
        coords=((43.670000, -79.386000), (43.670000, -79.384760)),
        tags={"bridge": "yes", "man_made": "bridge"},
    )
    seg = RawPedestrianSegment(
        object_id="mm_seg",
        coords=((43.670000, -79.386000), (43.670000, -79.385380)),
    )
    bundle = RawDatasetBundle(pedestrian_segments=(seg,), osm_bridges=(open_bridge,))

    result = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(_valley_dtm_z),
        build_date="2026-11-28",
    )

    tile = result.tiles["r0_c0"]
    assert tile.nodes[tile.edges[0].v].z == pytest.approx(100.0, abs=0.2)
