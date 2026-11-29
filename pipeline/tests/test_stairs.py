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
