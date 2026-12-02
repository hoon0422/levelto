"""Download and cache Open Toronto's official merged TTC GTFS archive."""

from __future__ import annotations

import json
import os
from datetime import date
from pathlib import Path
from typing import Any

from levelto_pipeline.fetch.sources import (
    CKAN_PACKAGE_SHOW_URL,
    HttpClient,
    RequestsHttpClient,
)

TTC_GTFS_PACKAGE_SLUG = "merged-gtfs-ttc-routes-and-schedules"
TTC_GTFS_PACKAGE_ID = "b811ead4-6eaf-4adb-8408-d389fb5a069c"
TTC_GTFS_RESOURCE_ID = "c920e221-7a1c-488b-8c5b-6d8cd4e85eaf"
TTC_GTFS_FILENAME = "completegtfs.zip"


def _write_bytes_atomic(path: Path, data: bytes) -> None:
    tmp_path = path.with_name(f"{path.name}.tmp")
    tmp_path.write_bytes(data)
    os.replace(tmp_path, path)


def _select_completegtfs_resource(package_result: dict[str, Any]) -> dict[str, Any]:
    resources: list[dict[str, Any]] = package_result.get("resources", [])
    for res in resources:
        url = str(res.get("url") or "").strip()
        if not url.startswith(("http://", "https://")):
            continue
        if str(res.get("id") or "").strip() == TTC_GTFS_RESOURCE_ID:
            return res

    for res in resources:
        url = str(res.get("url") or "").strip()
        if not url.startswith(("http://", "https://")):
            continue
        fmt = str(res.get("format") or "").strip().upper()
        name_and_url = f"{res.get('name') or ''} {url}".lower()
        if fmt == "ZIP" and "completegtfs" in name_and_url:
            return res

    available = [f"{r.get('id')}:{r.get('name')} ({r.get('format')})" for r in resources]
    raise RuntimeError(
        f"Official {TTC_GTFS_FILENAME} resource ({TTC_GTFS_RESOURCE_ID}) not found in CKAN "
        f"package {TTC_GTFS_PACKAGE_SLUG}; available={available}"
    )


def _query_ttc_package(client: HttpClient) -> tuple[str, dict[str, Any]]:
    errors: list[str] = []
    for pkg_id in (TTC_GTFS_PACKAGE_SLUG, TTC_GTFS_PACKAGE_ID):
        resp = client.get(CKAN_PACKAGE_SHOW_URL, params={"id": pkg_id}, timeout=60.0)
        if resp.status_code >= 400:
            errors.append(f"{pkg_id}: HTTP {resp.status_code}")
            continue
        payload = resp.json()
        if not isinstance(payload, dict) or not payload.get("success"):
            errors.append(f"{pkg_id}: CKAN success=false")
            continue
        return pkg_id, payload["result"]
    raise RuntimeError(
        f"Failed to query Open Toronto CKAN package {TTC_GTFS_PACKAGE_SLUG}: {'; '.join(errors)}"
    )


def load_cached_ttc_gtfs(*, raw_dir: Path) -> Path:
    """Return the locally cached completegtfs.zip path or raise FileNotFoundError."""
    zip_path = raw_dir / "ttc" / TTC_GTFS_FILENAME
    if not zip_path.is_file():
        raise FileNotFoundError(f"Cached TTC GTFS ZIP missing for --skip-fetch: {zip_path}")
    return zip_path


def fetch_ttc_gtfs(
    *,
    raw_dir: Path,
    http_client: HttpClient | None = None,
    force_refresh: bool = False,
) -> Path:
    """Fetch or reuse cached official Open Toronto completegtfs.zip under raw_dir/ttc/."""
    ttc_dir = raw_dir / "ttc"
    zip_path = ttc_dir / TTC_GTFS_FILENAME
    meta_path = ttc_dir / "metadata.json"

    if not force_refresh and zip_path.is_file():
        return zip_path

    client = http_client or RequestsHttpClient()
    ttc_dir.mkdir(parents=True, exist_ok=True)

    used_pkg, pkg_result = _query_ttc_package(client)
    resource = _select_completegtfs_resource(pkg_result)
    download_url = str(resource["url"]).strip()

    resp = client.get(download_url, timeout=300.0)
    if resp.status_code >= 400:
        raise RuntimeError(
            f"Failed downloading {TTC_GTFS_FILENAME} from {download_url}: HTTP {resp.status_code}"
        )

    _write_bytes_atomic(zip_path, resp.content)
    meta_payload = {
        "package": used_pkg,
        "resource_id": resource.get("id"),
        "url": download_url,
        "last_modified": resource.get("last_modified") or pkg_result.get("metadata_modified"),
        "fetched_date": date.today().isoformat(),
        "size_bytes": len(resp.content),
    }
    _write_bytes_atomic(meta_path, json.dumps(meta_payload, indent=2).encode("utf-8"))
    return zip_path
