from levelto_pipeline import (
    BBox,
    CallableElevationSampler,
    RawCentrelineSegment,
    RawDatasetBundle,
    RawPedestrianSegment,
    RawTrafficSignal,
    build_tiles,
)


def test_sidewalk_seven_tier_rules_and_laneway_prefix_guard() -> None:
    bbox = BBox(min_lat=43.660, min_lng=-79.400, max_lat=43.675, max_lng=-79.380)
    segments = (
        RawPedestrianSegment(
            object_id="s_cw",
            coords=((43.665000, -79.390000), (43.665100, -79.390000)),
            sidewalk_description="No sidewalk on either side",
            crosswalk=1,
            road_type="Major Arterial",
        ),
        RawPedestrianSegment(
            object_id="s_dev",
            coords=((43.665200, -79.390000), (43.665300, -79.390000)),
            sidewalk_description="Roadway under development - future phase",
            road_type="Pending",
        ),
        RawPedestrianSegment(
            object_id="s_pending_ok",
            coords=((43.665400, -79.390000), (43.665500, -79.390000)),
            sidewalk_description="Sidewalk on both sides",
            road_type="Pending",
        ),
        RawPedestrianSegment(
            object_id="s_lane_none",
            coords=((43.665600, -79.390000), (43.665700, -79.390000)),
            sidewalk_description="Laneway without any sidewalks",
            road_type="Laneway",
        ),
        RawPedestrianSegment(
            object_id="s_lane_one",
            coords=((43.665800, -79.390000), (43.665900, -79.390000)),
            sidewalk_description="Laneway with sidewalk on one side",
            road_type="Laneway",
        ),
        RawPedestrianSegment(
            object_id="s_lane_both",
            coords=((43.666000, -79.390000), (43.666100, -79.390000)),
            sidewalk_description="Laneway with sidewalk on both sides",
            road_type="Laneway",
        ),
        RawPedestrianSegment(
            object_id="s_partial",
            coords=((43.666200, -79.390000), (43.666300, -79.390000)),
            sidewalk_description="Partial sidewalk on east side",
            road_type="Local",
        ),
        RawPedestrianSegment(
            object_id="s_trail_na",
            coords=((43.666400, -79.390000), (43.666500, -79.390000)),
            sidewalk_description="Not applicable",
            road_type="Trail",
        ),
        RawPedestrianSegment(
            object_id="s_outdated",
            coords=((43.666600, -79.390000), (43.666700, -79.390000)),
            sidewalk_description="Not applicable; may be outdated",
            road_type="Walkway",
        ),
    )
    bundle = RawDatasetBundle(pedestrian_segments=segments)

    result = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(lambda _lat, _lng: 100.0),
        build_date="2026-11-28",
    )

    edges = {e.id: e for e in result.tiles["r0_c0"].edges}
    assert "s_dev" not in edges
    assert edges["s_cw"].sw == "crosswalk"
    assert edges["s_pending_ok"].sw == "both"
    assert edges["s_lane_none"].sw == "none"
    assert edges["s_lane_none"].laneway is True
    assert edges["s_lane_one"].sw == "one"
    assert edges["s_lane_one"].laneway is True
    assert edges["s_lane_both"].sw == "both"
    assert edges["s_partial"].sw == "one"
    assert edges["s_trail_na"].sw == "both"
    assert edges["s_trail_na"].trail is True
    assert edges["s_outdated"].sw == "none"


def test_aps_integer_px_join_and_centreline_street_name_matching() -> None:
    bbox = BBox(min_lat=43.660, min_lng=-79.400, max_lat=43.675, max_lng=-79.380)
    # Crosswalk matching PX=1234 (AUDIBLEPEDSIGNAL=1) near parallel Bloor St W
    cw_aps = RawPedestrianSegment(
        object_id="e_aps",
        coords=((43.670000, -79.390000), (43.670000, -79.389800)),
        crosswalk=1,
        px="1234.0",
    )
    # Crosswalk with PX=5678 where AUDIBLEPEDSIGNAL=0, > 25m away from Centreline -> "crosswalk"
    cw_silent_far = RawPedestrianSegment(
        object_id="e_silent",
        coords=((43.670500, -79.390000), (43.670500, -79.389800)),
        crosswalk=1,
        px=5678,
    )
    # Sidewalk matching PX=1234 must still have aps=False (not a crosswalk); perpendicular -> "path"
    non_cw_with_px = RawPedestrianSegment(
        object_id="e_perp",
        coords=((43.670000, -79.389500), (43.670200, -79.389500)),
        sidewalk_description="Sidewalk on both sides",
        px=1234,
    )
    centreline_bloor = RawCentrelineSegment(
        linear_name_full="Bloor St W",
        coords=((43.670050, -79.390200), (43.670050, -79.389200)),
    )
    signals = (
        RawTrafficSignal(px="1234", audible_ped_signal=1),
        RawTrafficSignal(px=5678.0, audible_ped_signal=0),
    )
    bundle = RawDatasetBundle(
        pedestrian_segments=(cw_aps, cw_silent_far, non_cw_with_px),
        centreline_segments=(centreline_bloor,),
        traffic_signals=signals,
    )

    result = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(lambda _lat, _lng: 100.0),
        build_date="2026-11-28",
    )

    edges = {e.id: e for e in result.tiles["r0_c0"].edges}
    assert edges["e_aps"].aps is True
    assert edges["e_aps"].name == "Bloor St W"

    assert edges["e_silent"].aps is False
    assert edges["e_silent"].name == "crosswalk"

    assert edges["e_perp"].aps is False
    assert edges["e_perp"].name == "path"


def test_centreline_20deg_angle_cutoff_and_walkway_empty_na_fallbacks() -> None:
    bbox = BBox(min_lat=43.660, min_lng=-79.400, max_lat=43.675, max_lng=-79.380)
    # 10 deg off east-west axis, ~15m south of Yonge St -> matched
    angled_ok = RawPedestrianSegment(
        object_id="w_ok",
        coords=((43.669870, -79.390000), (43.669905, -79.389800)),
        sidewalk_description="",
        road_type="Walkway",
    )
    # ~35 deg off east-west axis, 10m south -> rejected (> 20 deg)
    angled_too_wide = RawPedestrianSegment(
        object_id="w_steep_angle",
        coords=((43.669910, -79.390000), (43.670020, -79.389850)),
        sidewalk_description="N/A",
        road_type="Pathway",
    )
    no_sw_walkway = RawPedestrianSegment(
        object_id="w_no_sw",
        coords=((43.669000, -79.390000), (43.669000, -79.389800)),
        sidewalk_description="No sidewalk on either side",
        road_type="Walkway",
    )
    major_na = RawPedestrianSegment(
        object_id="m_na",
        coords=((43.668500, -79.390000), (43.668500, -79.389800)),
        sidewalk_description="N/A",
        road_type="Major Arterial",
    )
    yonge = RawCentrelineSegment(
        linear_name_full="Yonge St",
        coords=((43.670000, -79.390200), (43.670000, -79.389500)),
    )
    bundle = RawDatasetBundle(
        pedestrian_segments=(angled_ok, angled_too_wide, no_sw_walkway, major_na),
        centreline_segments=(yonge,),
    )

    result = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(lambda _lat, _lng: 100.0),
        build_date="2026-11-28",
    )

    edges = {e.id: e for e in result.tiles["r0_c0"].edges}
    assert edges["w_ok"].sw == "both"
    assert edges["w_ok"].name == "Yonge St"
    assert edges["w_steep_angle"].sw == "both"
    assert edges["w_steep_angle"].name == "path"
    assert edges["w_no_sw"].sw == "none"
    assert edges["m_na"].sw == "none"


def test_sidewalk_directional_one_side_only_and_case_variants() -> None:
    bbox = BBox(min_lat=43.660, min_lng=-79.400, max_lat=43.675, max_lng=-79.380)
    segments = (
        RawPedestrianSegment(
            object_id="s_north",
            coords=((43.665000, -79.390000), (43.665100, -79.390000)),
            sidewalk_description="Sidewalk on north side only",
            road_type="Major Arterial",
        ),
        RawPedestrianSegment(
            object_id="s_south",
            coords=((43.665200, -79.390000), (43.665300, -79.390000)),
            sidewalk_description="Sidewalk on south side only",
            road_type="Minor Arterial",
        ),
        RawPedestrianSegment(
            object_id="s_east",
            coords=((43.665400, -79.390000), (43.665500, -79.390000)),
            sidewalk_description="Sidewalk on east side only",
            road_type="Collector",
        ),
        RawPedestrianSegment(
            object_id="s_west",
            coords=((43.665600, -79.390000), (43.665700, -79.390000)),
            sidewalk_description="Sidewalk on west side only",
            road_type="Local",
        ),
        RawPedestrianSegment(
            object_id="s_no_mixed",
            coords=((43.665800, -79.390000), (43.665900, -79.390000)),
            sidewalk_description="No Sidewalk on either side",
            road_type="Local",
        ),
        RawPedestrianSegment(
            object_id="s_dev_partial",
            coords=((43.666000, -79.390000), (43.666100, -79.390000)),
            sidewalk_description="Roadway under development; some sidewalk present",
            road_type="Pending",
        ),
    )
    bundle = RawDatasetBundle(pedestrian_segments=segments)

    result = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(lambda _lat, _lng: 100.0),
        build_date="2026-11-28",
    )

    edges = {e.id: e for e in result.tiles["r0_c0"].edges}
    assert edges["s_north"].sw == "one"
    assert edges["s_south"].sw == "one"
    assert edges["s_east"].sw == "one"
    assert edges["s_west"].sw == "one"
    assert edges["s_no_mixed"].sw == "none"
    assert "s_dev_partial" not in edges
