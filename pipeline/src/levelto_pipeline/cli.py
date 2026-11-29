"""Command-line entry point for building LevelTO pilot and citywide graph tiles."""

from __future__ import annotations

import argparse
from collections.abc import Callable, Sequence
from pathlib import Path

from levelto_pipeline.build import build_tiles
from levelto_pipeline.fetch.hrdem import HrdemElevationSampler, discover_hrdem_dtm_cogs
from levelto_pipeline.fetch.sources import (
    RawSourcePaths,
    fetch_all_sources,
    load_cached_source_paths,
    load_raw_bundle,
)
from levelto_pipeline.graph.overrides import OverrideRule, load_overrides
from levelto_pipeline.models import BBox, BuildTilesResult, ElevationSampler, RawDatasetBundle

REPO_ROOT = Path(__file__).resolve().parents[3]

PILOT_BLOOR_YONGE_BBOX = BBox.from_center_radius_m(43.6709, -79.3857, 2000.0)
PILOT_HIGH_PARK_BBOX = BBox.from_center_radius_m(43.6537, -79.4667, 2000.0)
DEFAULT_PILOT_BBOXES: tuple[BBox, ...] = (PILOT_BLOOR_YONGE_BBOX, PILOT_HIGH_PARK_BBOX)
TORONTO_CITYWIDE_BBOX = BBox(min_lat=43.58, min_lng=-79.64, max_lat=43.86, max_lng=-79.11)


def build_parser() -> argparse.ArgumentParser:
    """Construct CLI argument parser."""
    parser = argparse.ArgumentParser(
        prog="levelto_pipeline",
        description="Build static 2km x 2km LevelTO pedestrian graph tiles and sanity report.",
    )
    bbox_group = parser.add_mutually_exclusive_group()
    bbox_group.add_argument(
        "--bbox",
        dest="bboxes",
        action="append",
        help=(
            "Target bounding box 'min_lat,min_lng,max_lat,max_lng' (repeatable). "
            "Defaults to Bloor-Yonge & High Park 2km pilot boxes."
        ),
    )
    bbox_group.add_argument(
        "--citywide",
        action="store_true",
        help=(
            "Build tiles across the full City of Toronto bounding box "
            "(43.58,-79.64,43.86,-79.11). Cannot be combined with --bbox."
        ),
    )
    parser.add_argument(
        "--raw-dir",
        type=Path,
        default=REPO_ROOT / "pipeline" / "raw",
        help="Local cache directory for Open Toronto and Overpass raw sources.",
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=REPO_ROOT / "public" / "data" / "tiles",
        help="Output directory for Tile v1 index.json and r{row}_c{col}.json files.",
    )
    parser.add_argument(
        "--report-out",
        type=Path,
        default=REPO_ROOT / "pipeline" / "raw" / "sanity-report.json",
        help="Output JSON path for the 6-category Sanity Check report (outside --out-dir).",
    )
    parser.add_argument(
        "--overrides",
        type=Path,
        default=None,
        help="Optional JSON file containing declarative spatial + bearing override rules.",
    )
    parser.add_argument(
        "--dtm-uri",
        dest="dtm_uris",
        action="append",
        help="Explicit HRDEM DTM COG URI or local GeoTIFF path (repeatable; skips STAC query).",
    )
    parser.add_argument(
        "--force-refresh",
        action="store_true",
        help="Re-download Open Toronto and Overpass sources even if local cache exists.",
    )
    parser.add_argument(
        "--skip-fetch",
        action="store_true",
        help="Fail instead of fetching over HTTP if local raw caches are missing.",
    )
    return parser


def run_cli(
    argv: Sequence[str] | None = None,
    *,
    source_fetcher: Callable[..., RawSourcePaths] = fetch_all_sources,
    bundle_loader: Callable[[RawSourcePaths, Sequence[BBox]], RawDatasetBundle] = load_raw_bundle,
    cog_discoverer: Callable[[Sequence[BBox]], Sequence[str]] = discover_hrdem_dtm_cogs,
    sampler_factory: Callable[[Sequence[str]], ElevationSampler] | None = None,
) -> BuildTilesResult:
    """Parse CLI args, acquire/load datasets, build tiles, and emit the sanity report."""
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.citywide and args.bboxes:
        parser.error("--citywide cannot be combined with --bbox")

    if args.citywide:
        bboxes = [TORONTO_CITYWIDE_BBOX]
    elif args.bboxes:
        bboxes = [BBox.parse(raw) for raw in args.bboxes]
    else:
        bboxes = list(DEFAULT_PILOT_BBOXES)

    if args.skip_fetch:
        raw_paths = load_cached_source_paths(bboxes, raw_dir=args.raw_dir)
    else:
        raw_paths = source_fetcher(
            bboxes,
            raw_dir=args.raw_dir,
            force_refresh=args.force_refresh,
        )

    bundle = bundle_loader(raw_paths, bboxes)
    overrides: Sequence[OverrideRule] = (
        load_overrides(args.overrides) if args.overrides is not None else ()
    )

    dtm_uris: Sequence[str] = args.dtm_uris if args.dtm_uris else cog_discoverer(bboxes)
    if not dtm_uris:
        raise RuntimeError("No HRDEM DTM COG assets found for target bounding boxes")

    sampler: ElevationSampler = (
        sampler_factory(dtm_uris)
        if sampler_factory is not None
        else HrdemElevationSampler(
            dtm_uris,
            cache_dir=args.raw_dir / "hrdem",
            progress=True,
        )
    )
    try:
        result = build_tiles(
            bboxes=bboxes,
            bundle=bundle,
            elevation_sampler=sampler,
            output_dir=args.out_dir,
            overrides=overrides,
            report_path=args.report_out,
        )
    finally:
        close_fn = getattr(sampler, "close", None)
        if callable(close_fn):
            close_fn()

    summary = result.report.format_summary() if result.report is not None else "No report"
    print(f"Built {len(result.tiles)} tiles -> {args.out_dir} (version={result.index.version})")
    print(summary)
    print(f"Sanity report -> {args.report_out}")
    return result
