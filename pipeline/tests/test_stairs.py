from levelto_pipeline import (
    BBox,
    CallableElevationSampler,
    RawDatasetBundle,
    RawOsmWay,
    RawPedestrianSegment,
    build_tiles,
)


def test_outdoor_stairs_parallel_overlap_sets_stairs_true_and_filters_short_or_cross() -> None:
    bbox = BBox(min_lat=43.660, min_lng=-79.400, max_lat=43.675, max_lng=-79.380)
    # 12m east-west outdoor stairs near lat 43.670000
    outdoor_stairs = RawOsmWay(
        osm_id="st_out",
        coords=((43.670000, -79.390000), (43.670000, -79.389850)),
        tags={"highway": "steps", "indoor": "no", "level": "0"},
    )
    # Parallel sidewalk 3m north overlapping ~12m (>= 5m, <= 8m) -> stairs=True
    parallel_match = RawPedestrianSegment(
        object_id="seg_stairs",
        coords=((43.670027, -79.390050), (43.670027, -79.389800)),
        sidewalk_description="Sidewalk on both sides",
    )
    # Perpendicular crossing right through stairs (within 8m, ~0m parallel overlap) -> stairs=False
    perpendicular = RawPedestrianSegment(
        object_id="seg_perp",
        coords=((43.669950, -79.389925), (43.670050, -79.389925)),
        sidewalk_description="Sidewalk on both sides",
    )
    # Parallel sidewalk 3m south overlapping only ~3m of stairs (< 5m) -> stairs=False
    short_overlap = RawPedestrianSegment(
        object_id="seg_short",
        coords=((43.669973, -79.390200), (43.669973, -79.389965)),
        sidewalk_description="Sidewalk on both sides",
    )
    # Parallel sidewalk ~10m north (> 8m) -> stairs=False
    far_parallel = RawPedestrianSegment(
        object_id="seg_far",
        coords=((43.670095, -79.390050), (43.670095, -79.389800)),
        sidewalk_description="Sidewalk on both sides",
    )
    bundle = RawDatasetBundle(
        pedestrian_segments=(parallel_match, perpendicular, short_overlap, far_parallel),
        osm_steps=(outdoor_stairs,),
    )

    result = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(lambda _lat, _lng: 100.0),
        build_date="2026-11-28",
    )

    edges = {e.id: e for e in result.tiles["r0_c0"].edges}
    assert edges["seg_stairs"].stairs is True
    assert edges["seg_perp"].stairs is False
    assert edges["seg_short"].stairs is False
    assert edges["seg_far"].stairs is False


def test_excluded_indoor_underground_conveying_and_private_stairs_are_ignored() -> None:
    bbox = BBox(min_lat=43.660, min_lng=-79.400, max_lat=43.675, max_lng=-79.380)
    excluded_tag_cases = [
        {"highway": "steps", "indoor": "yes"},
        {"highway": "steps", "level": "-1"},
        {"highway": "steps", "level": "0;1"},
        {"highway": "steps", "level": "0-1"},
        {"highway": "steps", "layer": "-1"},
        {"highway": "steps", "tunnel": "yes"},
        {"highway": "steps", "location": "underground"},
        {"highway": "steps", "location": "indoor"},
        {"highway": "steps", "conveying": "yes"},
        {"highway": "steps", "access": "private"},
    ]

    steps_ways: list[RawOsmWay] = []
    ped_segments: list[RawPedestrianSegment] = []
    for idx, tags in enumerate(excluded_tag_cases):
        lat = 43.665000 + idx * 0.000500
        steps_ways.append(
            RawOsmWay(
                osm_id=f"ex_{idx}",
                coords=((lat, -79.390000), (lat, -79.389800)),
                tags=tags,
            )
        )
        ped_segments.append(
            RawPedestrianSegment(
                object_id=f"seg_{idx}",
                coords=((lat + 0.00002, -79.390020), (lat + 0.00002, -79.389780)),
                sidewalk_description="Sidewalk on both sides",
            )
        )

    bundle = RawDatasetBundle(
        pedestrian_segments=tuple(ped_segments),
        osm_steps=tuple(steps_ways),
    )

    result = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(lambda _lat, _lng: 100.0),
        build_date="2026-11-28",
    )

    edges = {e.id: e for e in result.tiles["r0_c0"].edges}
    assert len(edges) == len(excluded_tag_cases)
    for idx in range(len(excluded_tag_cases)):
        assert edges[f"seg_{idx}"].stairs is False


def test_short_1m_outdoor_stairs_matched_and_glancing_overlap_ignored() -> None:
    bbox = BBox(min_lat=43.660, min_lng=-79.400, max_lat=43.675, max_lng=-79.380)
    # ~1.8m short outdoor steps along a Park Trail (100% stair coverage -> stairs=True)
    short_stair = RawOsmWay(
        osm_id="st_short_1m",
        coords=((43.670000, -79.390000), (43.670000, -79.389977)),
        tags={"highway": "steps"},
    )
    trail_with_short_stair = RawPedestrianSegment(
        object_id="seg_trail_1m",
        coords=((43.670013, -79.390100), (43.670013, -79.389850)),
        sidewalk_description="Recreational Trail",
        road_type="Trail",
    )
    # 12m outdoor stair whose tail overlaps a flat Pathway by only ~1.6m (13% coverage -> False)
    long_stair = RawOsmWay(
        osm_id="st_long_glancing",
        coords=((43.667000, -79.390000), (43.667000, -79.389850)),
        tags={"highway": "steps"},
    )
    glancing_path = RawPedestrianSegment(
        object_id="seg_glancing",
        coords=((43.667013, -79.390200), (43.667013, -79.389980)),
        sidewalk_description="Sidewalk on both sides",
        road_type="Pathway",
    )
    bundle = RawDatasetBundle(
        pedestrian_segments=(trail_with_short_stair, glancing_path),
        osm_steps=(short_stair, long_stair),
    )

    result = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(lambda _lat, _lng: 100.0),
        build_date="2026-11-28",
    )

    edges = {e.id: e for e in result.tiles["r0_c0"].edges}
    assert edges["seg_trail_1m"].stairs is True
    assert edges["seg_glancing"].stairs is False


def test_bent_l_shaped_outdoor_stairs_matched_on_parallel_stem() -> None:
    bbox = BBox(min_lat=43.660, min_lng=-79.400, max_lat=43.675, max_lng=-79.380)
    # L-shaped stairs: ~10m north stem then ~8m east leg (Morley Callaghan Footbridge regression)
    l_stair = RawOsmWay(
        osm_id="st_l_shape",
        coords=(
            (43.670000, -79.390000),
            (43.670090, -79.390000),
            (43.670090, -79.389900),
        ),
        tags={"highway": "steps", "step_count": "19"},
    )
    trail_seg = RawPedestrianSegment(
        object_id="seg_footbridge",
        coords=((43.669900, -79.390000), (43.670250, -79.390000)),
        sidewalk_description="Recreational Trail",
        road_type="Trail",
    )
    bundle = RawDatasetBundle(pedestrian_segments=(trail_seg,), osm_steps=(l_stair,))

    result = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(lambda _lat, _lng: 100.0),
        build_date="2026-11-28",
    )

    edges = {e.id: e for e in result.tiles["r0_c0"].edges}
    assert edges["seg_footbridge"].stairs is True


def test_asymmetric_street_vs_bridge_vs_steep_local_stairs_matching() -> None:
    bbox = BBox(min_lat=43.660, min_lng=-79.400, max_lat=43.675, max_lng=-79.380)
    # 1. Flat 80m Major Arterial sidewalk next to a 9m off-street stair (439 University regression)
    univ_stair = RawOsmWay(
        osm_id="st_univ",
        coords=((43.665000, -79.390000), (43.665000, -79.389888)),
        tags={"highway": "steps"},
    )
    univ_sidewalk = RawPedestrianSegment(
        object_id="seg_univ",
        coords=((43.665016, -79.390500), (43.665016, -79.389500)),
        sidewalk_description="Sidewalk on both sides",
        road_type="Major Arterial",
    )
    # 2. Flat 100m Major Arterial bridge deck with 10m valley steps 2m beside (Viaduct regression)
    bridge_way = RawOsmWay(
        osm_id="br_viaduct",
        coords=((43.668000, -79.390600), (43.668000, -79.389400)),
        tags={"bridge": "yes"},
    )
    viaduct_stair = RawOsmWay(
        osm_id="st_viaduct",
        coords=((43.668018, -79.390050), (43.668018, -79.389900)),
        tags={"highway": "steps"},
    )
    viaduct_deck = RawPedestrianSegment(
        object_id="seg_viaduct",
        coords=((43.668000, -79.390600), (43.668000, -79.389400)),
        sidewalk_description="Sidewalk on both sides",
        road_type="Major Arterial",
    )
    # 3. Steep ~20m Local dead-end stairs (Ridge Dr regression) -> grade confirms -> stairs=True
    ridge_stair = RawOsmWay(
        osm_id="st_ridge",
        coords=((43.671000, -79.390050), (43.671000, -79.389900)),
        tags={"highway": "steps"},
    )
    ridge_local = RawPedestrianSegment(
        object_id="seg_ridge",
        coords=((43.671003, -79.390120), (43.671003, -79.389880)),
        sidewalk_description="No sidewalk on either side",
        road_type="Local",
    )

    def elev_fn(lat: float, lng: float) -> float:
        if abs(lat - 43.671003) < 0.0002:
            # Drops ~6m across 20m (-30% grade)
            return 100.0 + ((-79.389880 - lng) / 0.000240) * 6.0
        return 100.0

    bundle = RawDatasetBundle(
        pedestrian_segments=(univ_sidewalk, viaduct_deck, ridge_local),
        osm_steps=(univ_stair, viaduct_stair, ridge_stair),
        osm_bridges=(bridge_way,),
    )

    result = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(elev_fn),
        build_date="2026-11-28",
    )

    edges = {e.id: e for e in result.tiles["r0_c0"].edges}
    assert edges["seg_univ"].stairs is False
    assert edges["seg_viaduct"].stairs is False
    assert edges["seg_ridge"].stairs is True


def test_crosswalk_and_subway_entrance_steps_are_excluded() -> None:
    bbox = BBox(min_lat=43.660, min_lng=-79.400, max_lat=43.675, max_lng=-79.380)
    stair_near_subway = RawOsmWay(
        osm_id="st_subway",
        coords=((43.669000, -79.390000), (43.669000, -79.389880)),
        tags={"highway": "steps"},
    )
    pathway_near_subway = RawPedestrianSegment(
        object_id="seg_near_subway",
        coords=((43.669009, -79.390020), (43.669009, -79.389860)),
        sidewalk_description="Sidewalk on both sides",
        road_type="Pathway",
    )
    stair_at_crosswalk = RawOsmWay(
        osm_id="st_cw",
        coords=((43.671000, -79.390000), (43.671000, -79.389880)),
        tags={"highway": "steps"},
    )
    crosswalk_seg = RawPedestrianSegment(
        object_id="seg_crosswalk",
        coords=((43.671000, -79.390020), (43.671000, -79.389860)),
        crosswalk=1,
        road_type="Pathway",
    )
    bundle = RawDatasetBundle(
        pedestrian_segments=(pathway_near_subway, crosswalk_seg),
        osm_steps=(stair_near_subway, stair_at_crosswalk),
        osm_subway_entrances=((43.668991, -79.389950),),
    )

    result = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(lambda _lat, _lng: 100.0),
        build_date="2026-11-28",
    )

    edges = {e.id: e for e in result.tiles["r0_c0"].edges}
    assert edges["seg_near_subway"].stairs is False
    assert edges["seg_crosswalk"].stairs is False
