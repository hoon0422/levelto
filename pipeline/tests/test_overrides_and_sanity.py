import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from levelto_pipeline import (
    BBox,
    CallableElevationSampler,
    OverrideMatcher,
    OverridePatch,
    OverrideRule,
    RawDatasetBundle,
    RawOsmWay,
    RawPedestrianSegment,
    build_tiles,
    load_overrides,
)


def test_override_validation_rejects_object_id_empty_spatial_and_google_sources() -> None:
    # Volatile OBJECTID / edge_id keys must be rejected.
    with pytest.raises(ValidationError):
        OverrideRule.model_validate(
            {
                "id": "bad_oid",
                "matcher": {
                    "object_id": "1234",
                    "center_lat": 43.67,
                    "center_lng": -79.38,
                    "radius_m": 15.0,
                },
                "patch": {"stairs": True},
                "reason": "Fix steps",
                "source": "OSM field survey",
            }
        )

    # Google Street View / Photorealistic 3D Tiles sources violate Terms 3.2.3.
    for forbidden_source in (
        "Google Street View 2025",
        "Google Photorealistic 3D Tiles",
        "StreetView inspection",
        "GSV snapshot",
        "Street-View check",
    ):
        with pytest.raises(ValidationError):
            OverrideRule(
                id="bad_src",
                matcher=OverrideMatcher(center_lat=43.67, center_lng=-79.38, radius_m=15.0),
                patch=OverridePatch(g_fwd=4.5),
                reason="Verified arch crest",
                source=forbidden_source,
            )

    # Missing spatial bounds must also fail validation.
    with pytest.raises(ValidationError):
        OverrideRule(
            id="bad_spatial",
            matcher=OverrideMatcher(bearing_deg=90.0),
            patch=OverridePatch(stairs=True),
            reason="Missing coords",
            source="Mapillary imagery #abc",
        )


def test_declarative_override_patches_matching_segment_and_flags_stale_rule(
    tmp_path: Path,
) -> None:
    bbox = BBox(min_lat=43.668, min_lng=-79.390, max_lat=43.673, max_lng=-79.382)
    # East-west ~80m arched overpass whose ends are both at 100m, midpoint ~43.670000, -79.385500
    arch_ped = RawPedestrianSegment(
        object_id="arch_1",
        coords=((43.670000, -79.386000), (43.670000, -79.385000)),
        sidewalk_description="Sidewalk on both sides",
    )
    # Crossing north-south segment sharing the same center point -> must NOT match east-west rule!
    perp_ped = RawPedestrianSegment(
        object_id="perp_1",
        coords=((43.669500, -79.385500), (43.670500, -79.385500)),
        sidewalk_description="Sidewalk on both sides",
    )
    bundle = RawDatasetBundle(pedestrian_segments=(arch_ped, perp_ped))

    overrides_file = tmp_path / "overrides.json"
    overrides_file.write_text(
        json.dumps(
            [
                {
                    "id": "arch_rail_overpass",
                    "matcher": {
                        "center_lat": 43.670000,
                        "center_lng": -79.385500,
                        "radius_m": 15.0,
                        "bearing_deg": 90.0,
                        "bearing_tolerance_deg": 15.0,
                    },
                    "patch": {
                        "g_fwd": 5.5,
                        "max_g": 7.2,
                        "climb_fwd": 4.4,
                        "bridge_override": True,
                    },
                    "reason": "Arched rail overpass verified via Mapillary",
                    "source": "Mapillary image 987654",
                },
                {
                    "id": "stale_rule_nowhere",
                    "matcher": {
                        "bbox": [43.750, -79.500, 43.751, -79.499],
                    },
                    "patch": {"stairs": False},
                    "reason": "Historic staircase removed",
                    "source": "City of Toronto aerial orthophoto 2025",
                },
            ]
        ),
        encoding="utf-8",
    )

    rules = load_overrides(overrides_file)
    report_path = tmp_path / "reports" / "sanity-report.json"

    result = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(lambda _lat, _lng: 100.0),
        build_date="2026-11-28",
        overrides=rules,
        report_path=report_path,
    )

    edges = {e.id: e for e in result.tiles["r0_c0"].edges}
    assert edges["arch_1"].g_fwd == pytest.approx(5.5)
    assert edges["arch_1"].max_g == pytest.approx(7.2)
    assert edges["arch_1"].climb_fwd == pytest.approx(4.4)
    assert edges["perp_1"].g_fwd == pytest.approx(0.0)

    assert result.report is not None
    audits = {a.rule_id: a for a in result.report.override_audit}
    assert audits["arch_rail_overpass"].match_count == 1
    assert audits["arch_rail_overpass"].stale is False
    assert audits["stale_rule_nowhere"].match_count == 0
    assert audits["stale_rule_nowhere"].stale is True
    assert "stale=1" in result.report.format_summary()
    assert report_path.is_file()


def test_override_z_endpoint_updates_recompute_g_fwd_when_not_specified() -> None:
    bbox = BBox(min_lat=43.668, min_lng=-79.390, max_lat=43.673, max_lng=-79.382)
    seg = RawPedestrianSegment(
        object_id="ramp_1",
        coords=((43.670000, -79.386000), (43.670000, -79.385000)),
        sidewalk_description="Sidewalk on both sides",
    )
    bundle = RawDatasetBundle(pedestrian_segments=(seg,))
    rule = OverrideRule(
        id="ramp_z_fix",
        matcher=OverrideMatcher(center_lat=43.670000, center_lng=-79.385500, radius_m=15.0),
        patch=OverridePatch(z_u=100.0, z_v=104.03),
        reason="Measured ramp elevation delta",
        source="City field survey 2026",
    )

    result = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(lambda _lat, _lng: 100.0),
        build_date="2026-11-28",
        overrides=(rule,),
    )

    edge = result.tiles["r0_c0"].edges[0]
    assert result.tiles["r0_c0"].nodes[edge.v].z == pytest.approx(104.03, abs=0.01)
    assert edge.g_fwd == pytest.approx((4.03 / edge.len) * 100.0, abs=0.1)


def test_sanity_check_detects_all_six_categories_read_only() -> None:
    bbox = BBox(min_lat=43.660, min_lng=-79.400, max_lat=43.675, max_lng=-79.380)

    # Bridge across a valley at lat=43.670000, valley center at lng=-79.385500
    osm_bridge = RawOsmWay(
        osm_id="b_main",
        coords=((43.670000, -79.386200), (43.670000, -79.384800)),
        tags={"bridge": "yes", "name": "Viaduct Test Bridge"},
    )
    bridge_deck = RawPedestrianSegment(
        object_id="edge_bridge",
        coords=((43.670000, -79.386200), (43.670000, -79.384800)),
        sidewalk_description="Sidewalk on both sides",
    )
    # Category 5: steep >8.33% abutment 1-hop non-bridge neighbor starting at west abutment
    abutment_steep = RawPedestrianSegment(
        object_id="edge_abutment_steep",
        coords=((43.670000, -79.386500), (43.670000, -79.386200)),
        sidewalk_description="Sidewalk on both sides",
    )
    # Category 4: wide viaduct outer sidewalk 10m north (> 4m, <= 25m) -> unmatched & steep!
    wide_bridge_edge = RawPedestrianSegment(
        object_id="edge_wide_unmatched",
        coords=((43.670090, -79.386000), (43.670090, -79.385500)),
        sidewalk_description="Sidewalk on both sides",
    )
    # Category 1 & 2: sawtooth DTM spike elsewhere (|gFwd|=0%, maxG > 25%, climb sum - |dz| > 3m)
    sawtooth_seg = RawPedestrianSegment(
        object_id="edge_sawtooth",
        coords=((43.666000, -79.390000), (43.666000, -79.389500)),
        sidewalk_description="Sidewalk on both sides",
    )

    def elevation_fn(lat: float, lng: float) -> float:
        # Sawtooth oscillation near lat=43.666000: spikes of +/- 2.5m every 10m (~50% maxG!)
        if abs(lat - 43.666000) < 0.0002:
            if -79.389850 < lng < -79.389650:
                return 103.5
            return 100.0
        # West abutment steep approach (-79.3865 -> -79.3862, ~24m): rises 96m -> 100m (~16%)
        if lng <= -79.386200:
            t = max(0.0, (-79.386200 - lng) / 0.000300)
            return 100.0 - 4.0 * t
        # Valley plunge for bridge & wide viaduct edge: 100m at ends, 82m at center -79.385500
        dist = abs(lng - (-79.385500))
        if dist < 0.000700:
            return 82.0 + 18.0 * (dist / 0.000700)
        return 100.0

    stale_rule = OverrideRule(
        id="unused_rule",
        matcher=OverrideMatcher(center_lat=43.661, center_lng=-79.395, radius_m=10.0),
        patch=OverridePatch(stairs=True),
        reason="Test stale audit",
        source="Field survey 2026",
    )

    bundle = RawDatasetBundle(
        pedestrian_segments=(bridge_deck, abutment_steep, wide_bridge_edge, sawtooth_seg),
        osm_bridges=(osm_bridge,),
    )
    baseline = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(elevation_fn),
        build_date="2026-11-28",
        overrides=(stale_rule,),
    )

    report = baseline.report
    assert report is not None

    # 1. Average grade outliers (>8.33% for sidewalk, >10% for non-stairs)
    cat1_ids = {item.edge_id for item in report.high_grade_outliers}
    assert "edge_abutment_steep" in cat1_ids
    assert "edge_wide_unmatched" in cat1_ids

    # 2. Peak grade / sawtooth DTM spikes
    cat2_ids = {item.edge_id for item in report.peak_grade_spikes}
    assert "edge_sawtooth" in cat2_ids

    # 3. Full bridge cluster audit (shows dramatic pre-bridge vs interpolated drop)
    cat3 = {item.edge_id: item for item in report.bridge_cluster_audit}
    assert "edge_bridge" in cat3
    assert cat3["edge_bridge"].pre_bridge is not None
    assert cat3["edge_bridge"].pre_bridge.max_g > 20.0
    assert cat3["edge_bridge"].max_g < 1.0
    assert cat3["edge_bridge"].nearest_bridge_name == "Viaduct Test Bridge"

    # 4. Unmatched near-bridge steep segment (wide viaduct sidewalk outside 4m buffer)
    cat4_ids = {item.edge_id for item in report.unmatched_near_bridge_steep}
    assert "edge_wide_unmatched" in cat4_ids

    # 5. Abutment 1-hop steep neighbor
    cat5_ids = {item.edge_id for item in report.bridge_abutment_steep_neighbors}
    assert "edge_abutment_steep" in cat5_ids
    assert "edge_sawtooth" not in cat5_ids

    # 6. Stale override audit + read-only graph preservation
    assert report.override_audit[0].stale is True
    assert "stairsAudit=0" in report.format_summary()
    sawtooth_edge = next(e for e in baseline.tiles["r0_c0"].edges if e.id == "edge_sawtooth")
    assert sawtooth_edge.max_g > 25.0  # read-only report never mutates graph metrics!


def test_sanity_check_stairs_audit_flags_flat_street_bridge_and_low_overlap() -> None:
    bbox = BBox(min_lat=43.660, min_lng=-79.400, max_lat=43.675, max_lng=-79.380)
    # 1. Flat Pathway >= 40m with 6m stair (cov=100% of stair, but flat + low overlap <25% of edge)
    flat_stair = RawOsmWay(
        osm_id="st_flat",
        coords=((43.665000, -79.390000), (43.665000, -79.389925)),
        tags={"highway": "steps"},
    )
    flat_pathway = RawPedestrianSegment(
        object_id="seg_flat_pathway",
        coords=((43.665015, -79.390400), (43.665015, -79.389700)),
        sidewalk_description="Sidewalk on both sides",
        road_type="Pathway",
    )
    # 2. Steep Local street matched to stairs -> still flagged in stairsAudit as street-class
    street_stair = RawOsmWay(
        osm_id="st_street",
        coords=((43.668000, -79.390050), (43.668000, -79.389900)),
        tags={"highway": "steps"},
    )
    steep_local = RawPedestrianSegment(
        object_id="seg_steep_local",
        coords=((43.668003, -79.390120), (43.668003, -79.389880)),
        sidewalk_description="No sidewalk on either side",
        road_type="Local",
    )
    # 3. Steep Trail matching full staircase -> legitimate trail stairs, NOT flagged in stairsAudit
    trail_stair = RawOsmWay(
        osm_id="st_trail",
        coords=((43.671000, -79.390050), (43.671000, -79.389900)),
        tags={"highway": "steps"},
    )
    steep_trail = RawPedestrianSegment(
        object_id="seg_steep_trail",
        coords=((43.671005, -79.390060), (43.671005, -79.389890)),
        sidewalk_description="Recreational Trail",
        road_type="Trail",
    )
    # 4. Bridge-matched segment overridden to stairs=True -> flagged as bridge + street-class
    bridge_way = RawOsmWay(
        osm_id="br_test",
        coords=((43.673000, -79.390400), (43.673000, -79.389800)),
        tags={"bridge": "yes"},
    )
    bridge_seg = RawPedestrianSegment(
        object_id="seg_bridge_stairs",
        coords=((43.673000, -79.390400), (43.673000, -79.389800)),
        sidewalk_description="Sidewalk on both sides",
        road_type="Major Arterial",
    )
    bridge_rule = OverrideRule(
        id="force_bridge_stairs",
        matcher=OverrideMatcher(center_lat=43.673000, center_lng=-79.390100, radius_m=15.0),
        patch=OverridePatch(stairs=True),
        reason="Test bridge stair audit",
        source="Field survey 2026",
    )

    def elev_fn(lat: float, lng: float) -> float:
        if abs(lat - 43.668003) < 0.0002 or abs(lat - 43.671005) < 0.0002:
            return 100.0 + ((-79.389880 - lng) / 0.000240) * 5.0
        return 100.0

    bundle = RawDatasetBundle(
        pedestrian_segments=(flat_pathway, steep_local, steep_trail, bridge_seg),
        osm_steps=(flat_stair, street_stair, trail_stair),
        osm_bridges=(bridge_way,),
    )
    result = build_tiles(
        bboxes=[bbox],
        bundle=bundle,
        elevation_sampler=CallableElevationSampler(elev_fn),
        build_date="2026-11-28",
        overrides=(bridge_rule,),
    )

    assert result.report is not None
    audit_by_id = {entry.edge_id: entry for entry in result.report.stairs_audit}
    assert set(audit_by_id.keys()) == {"seg_flat_pathway", "seg_steep_local", "seg_bridge_stairs"}
    assert "seg_steep_trail" not in audit_by_id

    flat_payload = audit_by_id["seg_flat_pathway"].to_dict()
    assert flat_payload["roadType"] == "Pathway"
    assert flat_payload["matchedStairOsmId"] == "st_flat"
    assert flat_payload["stairOverlapM"] > 5.0
    assert flat_payload["stairLenM"] > 5.0
    assert flat_payload["stairDistanceM"] < 3.0
    assert any("flat stairs" in reason for reason in flat_payload["reasons"])
    assert any("low stair overlap" in reason for reason in flat_payload["reasons"])

    report_dict = result.report.to_dict()
    assert report_dict["summary"]["stairsAudit"] == 3
    assert len(report_dict["stairsAudit"]) == 3
    assert "stairsAudit=3" in result.report.format_summary()
