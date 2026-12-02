"""Upload extracted TTC GTFS JSON files in ../public/data/ttc/ to Supabase Storage."""

from __future__ import annotations

import argparse
import os
import sys
import time
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

import requests

BUCKET = "pedestrian-tiles"
TTC_PREFIX = "ttc"
ROOT = Path(__file__).resolve().parents[2]
DATA_CACHE_CONTROL = "3600"
MANIFEST_CACHE_CONTROL = "60"
MAX_RETRY_ATTEMPTS = 3
RETRY_BASE_DELAY_S = 0.5
REQUEST_TIMEOUT_S = 60.0


def load_env(path: Path) -> dict[str, str]:
    """Parse KEY=VALUE pairs from a dotenv file if it exists."""
    if not path.is_file():
        return {}
    env: dict[str, str] = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            k, v = line.split("=", 1)
            env[k.strip()] = v.strip().strip("'\"")
    return env


def build_parser() -> argparse.ArgumentParser:
    """Build the CLI argument parser for TTC GTFS bundle uploads."""
    parser = argparse.ArgumentParser(
        description="Upload LevelTO static TTC GTFS JSON files to Supabase Storage (ttc/ prefix)."
    )
    parser.add_argument(
        "ttc_dir",
        nargs="?",
        type=Path,
        default=ROOT / "public/data/ttc",
        help="Directory containing stops.json, patterns.json, and manifest.json.",
    )
    return parser


def collect_ttc_files(ttc_dir: Path) -> tuple[Path, Path, Path]:
    """Validate and return (stops.json, patterns.json, manifest.json) under ttc_dir."""
    if not ttc_dir.is_dir():
        raise RuntimeError(f"TTC directory does not exist: {ttc_dir}")

    stops_path = ttc_dir / "stops.json"
    patterns_path = ttc_dir / "patterns.json"
    manifest_path = ttc_dir / "manifest.json"
    for required_path in (stops_path, patterns_path, manifest_path):
        if not required_path.is_file():
            raise RuntimeError(f"Missing required TTC file {required_path.name} under {ttc_dir}")
    return stops_path, patterns_path, manifest_path


def _create_session(service_role_key: str) -> requests.Session:
    session = requests.Session()
    session.headers.update(
        {
            "Authorization": f"Bearer {service_role_key}",
            "apikey": service_role_key,
        }
    )
    return session


def _request_with_retry(
    session: Any,
    method: str,
    url: str,
    *,
    action: str,
    retry_delay_s: float = RETRY_BASE_DELAY_S,
    **kwargs: Any,
) -> Any:
    kwargs.setdefault("timeout", REQUEST_TIMEOUT_S)
    for attempt in range(MAX_RETRY_ATTEMPTS + 1):
        try:
            resp = session.request(method, url, **kwargs)
        except requests.RequestException as exc:
            if attempt >= MAX_RETRY_ATTEMPTS:
                raise RuntimeError(f"FAILED {action}: {exc}") from exc
        else:
            if resp.ok:
                return resp
            if resp.status_code < 500 or attempt >= MAX_RETRY_ATTEMPTS:
                raise RuntimeError(f"FAILED {action}: {resp.status_code} {resp.text}")
        if retry_delay_s > 0:
            time.sleep(retry_delay_s * (2**attempt))
    raise RuntimeError(f"FAILED {action}: exhausted retries")


def upload_object(
    session: Any,
    base_url: str,
    object_name: str,
    path: Path,
    *,
    cache_control: str,
    retry_delay_s: float = RETRY_BASE_DELAY_S,
) -> str:
    """Upload one JSON object to Supabase Storage with upsert and explicit cache-control."""
    url = f"{base_url.rstrip('/')}/storage/v1/object/{BUCKET}/{object_name}"
    headers = {
        "Content-Type": "application/json",
        "x-upsert": "true",
        "cache-control": cache_control,
    }
    _request_with_retry(
        session,
        "POST",
        url,
        action=object_name,
        retry_delay_s=retry_delay_s,
        data=path.read_bytes(),
        headers=headers,
    )
    return object_name


def upload_ttc_bundle(
    session: Any,
    base_url: str,
    ttc_dir: Path,
    *,
    retry_delay_s: float = RETRY_BASE_DELAY_S,
) -> list[str]:
    """Upload ttc/stops.json and ttc/patterns.json first, then ttc/manifest.json last."""
    stops_path, patterns_path, manifest_path = collect_ttc_files(ttc_dir)

    uploaded: list[str] = []
    for rel_name, path in (
        (f"{TTC_PREFIX}/stops.json", stops_path),
        (f"{TTC_PREFIX}/patterns.json", patterns_path),
    ):
        uploaded.append(
            upload_object(
                session,
                base_url,
                rel_name,
                path,
                cache_control=DATA_CACHE_CONTROL,
                retry_delay_s=retry_delay_s,
            )
        )
        print(f"uploaded {rel_name}")

    manifest_name = f"{TTC_PREFIX}/manifest.json"
    uploaded.append(
        upload_object(
            session,
            base_url,
            manifest_name,
            manifest_path,
            cache_control=MANIFEST_CACHE_CONTROL,
            retry_delay_s=retry_delay_s,
        )
    )
    print(f"uploaded {manifest_name}")
    return uploaded


def main(
    argv: Sequence[str] | None = None,
    *,
    session_factory: Callable[[str], Any] = _create_session,
) -> None:
    """CLI entrypoint: upload stops.json + patterns.json first, manifest.json last."""
    args = build_parser().parse_args(argv)
    try:
        collect_ttc_files(args.ttc_dir)
    except RuntimeError as exc:
        sys.exit(str(exc))

    env = {**load_env(ROOT / ".env"), **os.environ}
    try:
        base_url = env["NEXT_PUBLIC_SUPABASE_URL"].rstrip("/")
        key = env["SUPABASE_SERVICE_ROLE_KEY"]
    except KeyError as exc:
        sys.exit(f"Missing required environment variable: {exc.args[0]}")

    try:
        with session_factory(key) as session:
            uploaded = upload_ttc_bundle(session, base_url, args.ttc_dir)
    except RuntimeError as exc:
        sys.exit(str(exc))

    print(
        f"{len(uploaded)} TTC files -> {base_url}/storage/v1/object/public/{BUCKET}/{TTC_PREFIX}/"
    )


if __name__ == "__main__":
    main()
