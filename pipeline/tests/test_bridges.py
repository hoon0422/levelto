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


def test_bridge_segment_extending_beyond_osm_abutment_connects_to_ground() -> None:
    bbox = BBox(min_lat=43.668, min_lng=-79.388, max_lat=43.672, max_lng=-79.383)
    # 100m OSM bridge (-79.386000 to -79.384760) spanning the valley; deck starts 12m west of it.
    osm_bridge = RawOsmWay(
        osm_id="b_ext",
        coords=((43.670000, -79.386000), (43.670000, -79.384760)),
        tags={"bridge": "yes", "layer": "1"},
    )
    west_approach = RawPedestrianSegment(
        object_id="ext_west",
        coords=((43.670000, -79.386800), (43.670000, -79.386150)),
    )
    bridge_seg = RawPedestrianSegment(
        object_id="ext_deck",
        coords=((43.670000, -79.386150), (43.670000, -79.384880)),
    )
    east_approach = RawPedestrianSegment(
        object_id="ext_east",
        coords=((43.670000, -79.384880), (43.670000, -79.384200)),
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
    assert edges["ext_west"].v == edges["ext_deck"].u
    assert edges["ext_deck"].v == edges["ext_east"].u
    assert edges["ext_deck"].max_g < 1.0


def test_short_bridge_between_partial_approaches_isolates_underpasses() -> None:
    bbox = BBox(min_lat=43.668, min_lng=-79.388, max_lat=43.672, max_lng=-79.383)
    # 100m OSM bridge (-79.386000 to -79.384760) over a steep-walled valley.
    osm_bridge = RawOsmWay(
        osm_id="b_short",
        coords=((43.670000, -79.386000), (43.670000, -79.384760)),
        tags={"bridge": "yes", "layer": "1"},
    )
    # Short overlap (~6.5m inside bridge, <10m partial threshold) + 43m deck + 50m partial approach
    west_approach = RawPedestrianSegment(
        object_id="ov_west",
        coords=((43.670000, -79.386800), (43.670000, -79.385920)),
    )
    short_deck = RawPedestrianSegment(
        object_id="ov_deck",
        coords=((43.670000, -79.385920), (43.670000, -79.385380)),
    )
    east_approach = RawPedestrianSegment(
        object_id="ov_east",
        coords=((43.670000, -79.385380), (43.670000, -79.384200)),
    )
    # Two perpendicular through-underpasses sharing 2D vertices at -79.385920 and -79.385380
    under1_s = RawPedestrianSegment(
        object_id="u1_s",
        coords=((43.669500, -79.385920), (43.670000, -79.385920)),
    )
    under1_n = RawPedestrianSegment(
        object_id="u1_n",
        coords=((43.670000, -79.385920), (43.670500, -79.385920)),
    )
    under2_s = RawPedestrianSegment(
        object_id="u2_s",
        coords=((43.669500, -79.385380), (43.670000, -79.385380)),
    )
    under2_n = RawPedestrianSegment(
        object_id="u2_n",
        coords=((43.670000, -79.385380), (43.670500, -79.385380)),
    )

    def steep_walled_valley(_lat: float, lng: float) -> float:
        dist = abs(lng - (-79.385380))
        if dist >= 0.000590:
            return 100.0
        if dist <= 0.000520:
            return 80.0
        return 80.0 + 20.0 * ((dist - 0.000520) / 0.000070)

    bundle = RawDatasetBundle(
        pedestrian_segments=(
            west_approach,
            short_deck,
            east_approach,
            under1_s,
            under1_n,
            under2_s,
            under2_n,
        ),
        osm_bridges=(osm_bridge,),
    )

    result = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(steep_walled_valley),
        build_date="2026-11-28",
    )

    tile = result.tiles["r0_c0"]
    edges = {e.id: e for e in tile.edges}
    assert edges["ov_west"].v == edges["ov_deck"].u
    assert edges["ov_deck"].v == edges["ov_east"].u
    assert tile.nodes[edges["ov_deck"].u].z == pytest.approx(100.0, abs=0.2)
    assert tile.nodes[edges["ov_deck"].v].z == pytest.approx(100.0, abs=0.2)
    assert edges["ov_west"].max_g < 2.0
    assert edges["ov_deck"].max_g < 2.0
    assert edges["ov_east"].max_g < 2.0

    assert edges["u1_s"].v == edges["u1_n"].u
    assert edges["u1_s"].v != edges["ov_deck"].u
    assert tile.nodes[edges["u1_s"].v].z < 90.0

    assert edges["u2_s"].v == edges["u2_n"].u
    assert edges["u2_s"].v != edges["ov_deck"].v
    assert tile.nodes[edges["u2_s"].v].z == pytest.approx(80.0, abs=0.2)


def test_two_partial_bridge_segments_isolate_from_underpass_and_preserve_deck_z() -> None:
    bbox = BBox(min_lat=43.668, min_lng=-79.388, max_lat=43.672, max_lng=-79.383)
    # 100m bridge spanning valley (-79.386000 to -79.384760), split mid-span across two approaches
    osm_bridge = RawOsmWay(
        osm_id="b_two_partial",
        coords=((43.670000, -79.386000), (43.670000, -79.384760)),
        tags={"bridge": "yes", "layer": "1"},
    )
    deck_west = RawPedestrianSegment(
        object_id="pb_w",
        coords=((43.670000, -79.387000), (43.670000, -79.385380)),
    )
    deck_east = RawPedestrianSegment(
        object_id="pb_e",
        coords=((43.670000, -79.385380), (43.670000, -79.383800)),
    )
    under_s = RawPedestrianSegment(
        object_id="pb_under_s",
        coords=((43.669500, -79.385380), (43.670000, -79.385380)),
    )
    under_n = RawPedestrianSegment(
        object_id="pb_under_n",
        coords=((43.670000, -79.385380), (43.670500, -79.385380)),
    )
    bundle = RawDatasetBundle(
        pedestrian_segments=(deck_west, deck_east, under_s, under_n),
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
    assert edges["pb_w"].v == edges["pb_e"].u
    assert edges["pb_under_s"].v == edges["pb_under_n"].u
    assert edges["pb_w"].v != edges["pb_under_s"].v
    assert tile.nodes[edges["pb_w"].v].z == pytest.approx(100.0, abs=0.2)
    assert tile.nodes[edges["pb_under_s"].v].z == pytest.approx(80.0, abs=0.2)
    assert edges["pb_w"].max_g < 2.0
    assert edges["pb_e"].max_g < 2.0


def test_bridge_terminal_switchback_ramp_boardwalk_and_one_sided_partial_t_stay_connected() -> None:
    bbox = BBox(min_lat=43.668, min_lng=-79.388, max_lat=43.673, max_lng=-79.383)
    # 1. Terminal switchback ramp ending inside OSM bridge span (no opposite bridge segment)
    osm_ramp_br = RawOsmWay(
        osm_id="b_ramp",
        coords=((43.671000, -79.386000), (43.671000, -79.385000)),
        tags={"bridge": "yes", "layer": "1"},
    )
    ramp_deck = RawPedestrianSegment(
        object_id="ramp_deck",
        coords=((43.671000, -79.386000), (43.671000, -79.385200)),
    )
    ramp_turn = RawPedestrianSegment(
        object_id="ramp_turn",
        coords=((43.671000, -79.385200), (43.670600, -79.385200)),
    )

    # 2. Ground-level boardwalk (bridge=boardwalk, no positive layer) meeting perpendicular trail
    osm_boardwalk = RawOsmWay(
        osm_id="b_bw",
        coords=((43.669000, -79.386000), (43.669000, -79.385000)),
        tags={"bridge": "boardwalk"},
    )
    bw_west = RawPedestrianSegment(
        object_id="bw_w",
        coords=((43.669000, -79.386000), (43.669000, -79.385500)),
    )
    bw_east = RawPedestrianSegment(
        object_id="bw_e",
        coords=((43.669000, -79.385500), (43.669000, -79.385000)),
    )
    bw_trail = RawPedestrianSegment(
        object_id="bw_trail",
        coords=((43.669000, -79.385500), (43.668600, -79.385500)),
    )

    # 3. Partial bridge corridor meeting a 1-sided perpendicular T-junction (no opposite underpass)
    osm_partial_t = RawOsmWay(
        osm_id="b_pt",
        coords=((43.670000, -79.386000), (43.670000, -79.385000)),
        tags={"bridge": "yes", "layer": "1"},
    )
    pt_west = RawPedestrianSegment(
        object_id="pt_w",
        coords=((43.670000, -79.386800), (43.670000, -79.385500)),
    )
    pt_east = RawPedestrianSegment(
        object_id="pt_e",
        coords=((43.670000, -79.385500), (43.670000, -79.384200)),
    )
    pt_side = RawPedestrianSegment(
        object_id="pt_side",
        coords=((43.670000, -79.385500), (43.670300, -79.385500)),
    )

    bundle = RawDatasetBundle(
        pedestrian_segments=(
            ramp_deck,
            ramp_turn,
            bw_west,
            bw_east,
            bw_trail,
            pt_west,
            pt_east,
            pt_side,
        ),
        osm_bridges=(osm_ramp_br, osm_boardwalk, osm_partial_t),
    )

    result = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(lambda _lat, _lng: 100.0),
        build_date="2026-11-28",
    )

    edges = {e.id: e for e in result.tiles["r0_c0"].edges}
    assert edges["ramp_deck"].v == edges["ramp_turn"].u
    assert edges["bw_w"].v == edges["bw_e"].u == edges["bw_trail"].u
    assert edges["pt_w"].v == edges["pt_e"].u == edges["pt_side"].u
