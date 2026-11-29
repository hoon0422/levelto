import json
from pathlib import Path

import pytest

from levelto_pipeline import (
    BBox,
    CallableElevationSampler,
    RawDatasetBundle,
    RawPedestrianSegment,
)
from levelto_pipeline.cli import (
    PILOT_BLOOR_YONGE_BBOX,
    PILOT_HIGH_PARK_BBOX,
    TORONTO_CITYWIDE_BBOX,
    build_parser,
    run_cli,
)
from levelto_pipeline.fetch.sources import RawSourcePaths


def test_cli_defaults_to_two_pilot_bboxes_and_separates_sanity_report_from_tiles(
    tmp_path: Path,
) -> None:
    captured_bboxes: list[BBox] = []
    out_dir = tmp_path / "public" / "data" / "tiles"
    raw_dir = tmp_path / "pipeline" / "raw"

    def fake_fetcher(bboxes: list[BBox], **_kwargs: object) -> RawSourcePaths:
        captured_bboxes.extend(bboxes)
        return RawSourcePaths(
            pedestrian_network=tmp_path / "ped.gpkg",
            centreline=tmp_path / "cl.gpkg",
            traffic_signals=tmp_path / "sig.csv",
            osm_json=tmp_path / "osm.json",
            source_updated="2026-11-22",
        )

    def fake_loader(_paths: RawSourcePaths, _bboxes: list[BBox]) -> RawDatasetBundle:
        return RawDatasetBundle(
            pedestrian_segments=(
                RawPedestrianSegment(
                    object_id="p_by",
                    coords=((43.670900, -79.385700), (43.671000, -79.385700)),
                    sidewalk_description="Sidewalk on both sides",
                ),
                RawPedestrianSegment(
                    object_id="p_hp",
                    coords=((43.653700, -79.466700), (43.653800, -79.466700)),
                    sidewalk_description="Sidewalk on both sides",
                ),
            ),
            source_updated="2026-11-22",
        )

    report_out = tmp_path / "pipeline" / "raw" / "sanity-report.json"
    result = run_cli(
        [
            "--raw-dir",
            str(raw_dir),
            "--out-dir",
            str(out_dir),
            "--report-out",
            str(report_out),
            "--dtm-uri",
            "dummy.tif",
        ],
        source_fetcher=fake_fetcher,
        bundle_loader=fake_loader,
        sampler_factory=lambda _uris: CallableElevationSampler(lambda _lat, _lng: 100.0),
    )

    assert captured_bboxes == [PILOT_BLOOR_YONGE_BBOX, PILOT_HIGH_PARK_BBOX]
    assert (out_dir / "index.json").is_file()
    assert report_out.is_file()
    # Report must live outside out_dir so tile uploader never uploads it as a tile.
    assert out_dir not in report_out.parents
    assert sum(entry.edges for entry in result.index.tiles.values()) == 2

    # Default parser paths should place sanity-report outside public/data/tiles as well.
    default_args = build_parser().parse_args([])
    assert default_args.out_dir.name == "tiles"
    assert default_args.out_dir not in default_args.report_out.parents


def test_cli_accepts_multiple_bbox_flags_and_overrides_file(tmp_path: Path) -> None:
    captured_bboxes: list[BBox] = []
    out_dir = tmp_path / "tiles"
    raw_dir = tmp_path / "raw"
    report_out = tmp_path / "report.json"
    overrides_file = tmp_path / "overrides.json"
    overrides_file.write_text(
        json.dumps(
            [
                {
                    "id": "manual_ramp",
                    "matcher": {
                        "center_lat": 43.655000,
                        "center_lng": -79.465000,
                        "radius_m": 20.0,
                    },
                    "patch": {"g_fwd": 4.0},
                    "reason": "Measured gradient",
                    "source": "Field survey 2026",
                }
            ]
        ),
        encoding="utf-8",
    )

    def fake_fetcher(bboxes: list[BBox], **_kwargs: object) -> RawSourcePaths:
        captured_bboxes.extend(bboxes)
        return RawSourcePaths(
            pedestrian_network=tmp_path / "ped.gpkg",
            centreline=tmp_path / "cl.gpkg",
            traffic_signals=tmp_path / "sig.csv",
            osm_json=tmp_path / "osm.json",
            source_updated="2026-11-22",
        )

    def fake_loader(_paths: RawSourcePaths, _bboxes: list[BBox]) -> RawDatasetBundle:
        return RawDatasetBundle(
            pedestrian_segments=(
                RawPedestrianSegment(
                    object_id="seg_b1",
                    coords=((43.654950, -79.465000), (43.655050, -79.465000)),
                    sidewalk_description="Sidewalk on both sides",
                ),
            ),
            source_updated="2026-11-22",
        )

    result = run_cli(
        [
            "--bbox",
            "43.65, -79.47, 43.66, -79.46",
            "--bbox",
            "43.67, -79.39, 43.68, -79.38",
            "--raw-dir",
            str(raw_dir),
            "--out-dir",
            str(out_dir),
            "--report-out",
            str(report_out),
            "--overrides",
            str(overrides_file),
            "--dtm-uri",
            "dummy.tif",
        ],
        source_fetcher=fake_fetcher,
        bundle_loader=fake_loader,
        sampler_factory=lambda _uris: CallableElevationSampler(lambda _lat, _lng: 100.0),
    )

    assert len(captured_bboxes) == 2
    assert result.report is not None
    assert result.report.override_audit[0].match_count == 1
    tile = next(iter(result.tiles.values()))
    assert tile.edges[0].g_fwd == 4.0


def test_cli_citywide_selects_toronto_bbox_and_rejects_bbox_combination(tmp_path: Path) -> None:
    captured_bboxes: list[BBox] = []
    out_dir = tmp_path / "tiles"
    raw_dir = tmp_path / "raw"
    report_out = tmp_path / "report.json"

    def fake_fetcher(bboxes: list[BBox], **_kwargs: object) -> RawSourcePaths:
        captured_bboxes.extend(bboxes)
        return RawSourcePaths(
            pedestrian_network=tmp_path / "ped.gpkg",
            centreline=tmp_path / "cl.gpkg",
            traffic_signals=tmp_path / "sig.csv",
            osm_json=tmp_path / "osm.json",
            source_updated="2026-11-28",
        )

    def fake_loader(_paths: RawSourcePaths, _bboxes: list[BBox]) -> RawDatasetBundle:
        return RawDatasetBundle(
            pedestrian_segments=(
                RawPedestrianSegment(
                    object_id="seg_city",
                    coords=((43.650000, -79.380000), (43.650500, -79.380000)),
                    sidewalk_description="Sidewalk on both sides",
                ),
            ),
            source_updated="2026-11-28",
        )

    result = run_cli(
        [
            "--citywide",
            "--raw-dir",
            str(raw_dir),
            "--out-dir",
            str(out_dir),
            "--report-out",
            str(report_out),
            "--dtm-uri",
            "dummy.tif",
        ],
        source_fetcher=fake_fetcher,
        bundle_loader=fake_loader,
        sampler_factory=lambda _uris: CallableElevationSampler(lambda _lat, _lng: 100.0),
    )

    assert captured_bboxes == [TORONTO_CITYWIDE_BBOX]
    assert result.index.origin == {"lat": 43.58, "lng": -79.64}

    with pytest.raises(SystemExit):
        build_parser().parse_args(["--citywide", "--bbox", "43.65,-79.47,43.66,-79.46"])
