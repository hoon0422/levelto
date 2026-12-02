"""Command-line entry point for extracting static TTC GTFS indices."""

from __future__ import annotations

import argparse
import json
from collections.abc import Callable, Sequence
from pathlib import Path

from levelto_pipeline.ttc.extract import extract_ttc_gtfs
from levelto_pipeline.ttc.fetch import fetch_ttc_gtfs, load_cached_ttc_gtfs

REPO_ROOT = Path(__file__).resolve().parents[4]


def build_parser() -> argparse.ArgumentParser:
    """Construct CLI argument parser for TTC static GTFS extraction."""
    parser = argparse.ArgumentParser(
        prog="levelto_pipeline.ttc",
        description="Fetch and extract static TTC GTFS JSON indices (stops, patterns, manifest).",
    )
    parser.add_argument(
        "--raw-dir",
        type=Path,
        default=REPO_ROOT / "pipeline" / "raw",
        help="Local raw cache directory (TTC archive stored under <raw-dir>/ttc/).",
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=REPO_ROOT / "public" / "data" / "ttc",
        help="Output directory for stops.json, patterns.json, and manifest.json.",
    )
    source_group = parser.add_mutually_exclusive_group()
    source_group.add_argument(
        "--gtfs-zip",
        type=Path,
        default=None,
        help="Explicit local completegtfs.zip path (skips CKAN download).",
    )
    source_group.add_argument(
        "--force-refresh",
        action="store_true",
        help="Re-download completegtfs.zip from Open Toronto CKAN even if cached.",
    )
    source_group.add_argument(
        "--skip-fetch",
        action="store_true",
        help="Fail instead of fetching over HTTP if cached completegtfs.zip is missing.",
    )
    return parser


def run_cli(
    argv: Sequence[str] | None = None,
    *,
    source_fetcher: Callable[..., Path] = fetch_ttc_gtfs,
) -> dict[str, Path]:
    """Parse CLI arguments, acquire/resolve completegtfs.zip, and extract TTC JSON indices."""
    parser = build_parser()
    args = parser.parse_args(argv)

    if args.gtfs_zip is not None:
        zip_path = args.gtfs_zip
    elif args.skip_fetch:
        zip_path = load_cached_ttc_gtfs(raw_dir=args.raw_dir)
    else:
        zip_path = source_fetcher(raw_dir=args.raw_dir, force_refresh=args.force_refresh)

    outputs = extract_ttc_gtfs(zip_path, args.out_dir)
    manifest = json.loads(outputs["manifest"].read_text(encoding="utf-8"))
    counts = manifest["counts"]
    print(
        f"Extracted TTC GTFS -> {args.out_dir} "
        f"(parents={counts['parents']}, stops={counts['stops']}, "
        f"entrances={counts['entrances']}, routes={counts['routes']}, "
        f"patterns={counts['patterns']}, "
        f"subwayInaccessibleStops={counts['subwayInaccessibleStops']})"
    )
    return outputs


if __name__ == "__main__":
    run_cli()
