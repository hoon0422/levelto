"""Upload generated tiles in ../public/data/tiles/ to the public Supabase Storage bucket."""

from __future__ import annotations

import argparse
import os
import re
import sys
import threading
import time
from collections.abc import Sequence
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any

import requests

BUCKET = "pedestrian-tiles"
ROOT = Path(__file__).resolve().parents[2]
TILE_NAME_RE = re.compile(r"^r-?\d+_c-?\d+\.json$")
TILE_CACHE_CONTROL = "3600"
INDEX_CACHE_CONTROL = "60"
MAX_RETRY_ATTEMPTS = 3
RETRY_BASE_DELAY_S = 0.5
REQUEST_TIMEOUT_S = 60.0
LIST_PAGE_LIMIT = 1000
DELETE_BATCH_SIZE = 500


def load_env(path: Path) -> dict[str, str]:
    """Parse KEY=VALUE pairs from a dotenv file if it exists."""
    if not path.is_file():
        return {}
    env: dict[str, str] = {}
    for line in path.read_text().splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            k, v = line.split("=", 1)
            env[k.strip()] = v.strip().strip("'\"")
    return env


def build_parser() -> argparse.ArgumentParser:
    """Build the CLI argument parser for tile uploads."""
    parser = argparse.ArgumentParser(
        description="Upload LevelTO pedestrian tiles to Supabase Storage."
    )
    parser.add_argument(
        "tiles_dir",
        nargs="?",
        type=Path,
        default=ROOT / "public/data/tiles",
        help="Directory containing index.json and r{row}_c{col}.json tiles.",
    )
    parser.add_argument(
        "--prune",
        action="store_true",
        help="Delete orphaned r{row}_c{col}.json tiles from the bucket after index.json succeeds.",
    )
    parser.add_argument(
        "--workers",
        type=int,
        default=6,
        help="Maximum concurrent tile uploads (default: 6).",
    )
    return parser


def collect_tile_files(tiles_dir: Path) -> tuple[Path, list[tuple[str, Path]]]:
    """Separate index.json from non-index JSON tile files under tiles_dir."""
    if not tiles_dir.is_dir():
        raise RuntimeError(f"Tiles directory does not exist: {tiles_dir}")

    all_json = sorted(p for p in tiles_dir.rglob("*.json") if p.is_file())
    index_path: Path | None = None
    tiles: list[tuple[str, Path]] = []
    for path in all_json:
        rel_name = path.relative_to(tiles_dir).as_posix()
        if rel_name == "index.json":
            index_path = path
        else:
            tiles.append((rel_name, path))

    if index_path is None:
        raise RuntimeError(f"Missing index.json under {tiles_dir}")
    if not tiles:
        raise RuntimeError(f"No .json tile files under {tiles_dir}")
    return index_path, tiles


def _create_session(service_role_key: str) -> requests.Session:
    """Create a requests.Session preconfigured with Supabase Storage auth headers."""
    session = requests.Session()
    session.headers.update(
        {
            "Authorization": f"Bearer {service_role_key}",
            "apikey": service_role_key,
        }
    )
    return session


def _request_with_retry(
    session: requests.Session,
    method: str,
    url: str,
    *,
    action: str,
    **kwargs: Any,
) -> requests.Response:
    """Run an HTTP request with exponential backoff on 5xx responses and RequestExceptions."""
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
        time.sleep(RETRY_BASE_DELAY_S * (2**attempt))
    raise RuntimeError(f"FAILED {action}: exhausted retries")


def upload_object(
    session: requests.Session,
    base_url: str,
    name: str,
    path: Path,
    *,
    cache_control: str,
) -> str:
    """Upload one JSON object to Supabase Storage with upsert and explicit cache-control."""
    url = f"{base_url}/storage/v1/object/{BUCKET}/{name}"
    headers = {
        "Content-Type": "application/json",
        "x-upsert": "true",
        "cache-control": cache_control,
    }
    _request_with_retry(
        session,
        "POST",
        url,
        action=name,
        data=path.read_bytes(),
        headers=headers,
    )
    return name


def upload_tiles_parallel(
    base_url: str,
    service_role_key: str,
    tiles: list[tuple[str, Path]],
    *,
    workers: int,
) -> set[str]:
    """Upload all non-index tile files concurrently using thread-local HTTP sessions."""
    thread_local = threading.local()
    sessions: list[requests.Session] = []
    sessions_lock = threading.Lock()

    def get_session() -> requests.Session:
        session = getattr(thread_local, "session", None)
        if session is None:
            session = _create_session(service_role_key)
            thread_local.session = session
            with sessions_lock:
                sessions.append(session)
        return session

    def worker(name: str, path: Path) -> str:
        return upload_object(
            get_session(),
            base_url,
            name,
            path,
            cache_control=TILE_CACHE_CONTROL,
        )

    uploaded: set[str] = set()
    failures: list[str] = []
    try:
        with ThreadPoolExecutor(max_workers=workers) as executor:
            future_to_name = {executor.submit(worker, name, path): name for name, path in tiles}
            for future in as_completed(future_to_name):
                name = future_to_name[future]
                try:
                    uploaded_name = future.result()
                except Exception as exc:
                    failures.append(f"{name}: {exc}")
                else:
                    uploaded.add(uploaded_name)
                    print(f"uploaded {uploaded_name}")
    finally:
        for session in sessions:
            session.close()

    if failures:
        sample = "; ".join(failures[:5])
        extra = f" (+{len(failures) - 5} more)" if len(failures) > 5 else ""
        raise RuntimeError(
            f"{len(failures)} tile upload(s) failed; skipping index.json: {sample}{extra}"
        )
    return uploaded


def list_bucket_tile_names(session: requests.Session, base_url: str) -> list[str]:
    """List existing r{row}_c{col}.json object names in BUCKET via paginated storage queries."""
    url = f"{base_url}/storage/v1/object/list/{BUCKET}"
    tile_names: list[str] = []
    offset = 0
    while True:
        resp = _request_with_retry(
            session,
            "POST",
            url,
            action=f"list {BUCKET} (offset={offset})",
            json={"prefix": "", "limit": LIST_PAGE_LIMIT, "offset": offset},
        )
        items = resp.json()
        if not isinstance(items, list):
            raise RuntimeError(f"Unexpected list response from {BUCKET}: {items!r}")
        if not items:
            break
        for item in items:
            if not isinstance(item, dict):
                continue
            if "id" in item and item["id"] is None:
                continue
            name = item.get("name")
            if isinstance(name, str) and TILE_NAME_RE.match(name):
                tile_names.append(name)
        if len(items) < LIST_PAGE_LIMIT:
            break
        offset += len(items)
    return sorted(set(tile_names))


def prune_orphaned_tiles(
    session: requests.Session,
    base_url: str,
    uploaded_names: set[str],
) -> int:
    """Delete orphaned r{row}_c{col}.json objects from BUCKET not in uploaded_names."""
    existing_names = list_bucket_tile_names(session, base_url)
    orphans = [name for name in existing_names if name not in uploaded_names]
    if orphans:
        url = f"{base_url}/storage/v1/object/{BUCKET}"
        for start in range(0, len(orphans), DELETE_BATCH_SIZE):
            batch = orphans[start : start + DELETE_BATCH_SIZE]
            _request_with_retry(
                session,
                "DELETE",
                url,
                action=f"prune batch {start // DELETE_BATCH_SIZE + 1}",
                json={"prefixes": batch},
            )
    print(f"pruned {len(orphans)} orphaned tiles")
    return len(orphans)


def main(argv: Sequence[str] | None = None) -> None:
    """CLI entrypoint: upload tile JSONs first, index.json last, and optionally prune orphans."""
    args = build_parser().parse_args(argv)
    if args.workers < 1:
        sys.exit("--workers must be >= 1")

    try:
        index_path, tiles = collect_tile_files(args.tiles_dir)
    except RuntimeError as exc:
        sys.exit(str(exc))

    env = {**load_env(ROOT / ".env"), **os.environ}
    try:
        base_url = env["NEXT_PUBLIC_SUPABASE_URL"].rstrip("/")
        key = env["SUPABASE_SERVICE_ROLE_KEY"]
    except KeyError as exc:
        sys.exit(f"Missing required environment variable: {exc.args[0]}")

    try:
        uploaded_names = upload_tiles_parallel(base_url, key, tiles, workers=args.workers)
        with _create_session(key) as session:
            upload_object(
                session,
                base_url,
                "index.json",
                index_path,
                cache_control=INDEX_CACHE_CONTROL,
            )
            print("uploaded index.json")
            print(
                f"{len(uploaded_names)} tiles + index.json -> "
                f"{base_url}/storage/v1/object/public/{BUCKET}/"
            )
            if args.prune:
                prune_orphaned_tiles(session, base_url, uploaded_names)
    except RuntimeError as exc:
        sys.exit(str(exc))


if __name__ == "__main__":
    main()
