"""NRCan HRDEM 1m DTM STAC discovery and spatial windowed COG ElevationSampler."""

from __future__ import annotations

import hashlib
import math
import os
import queue
import struct
import threading
import time
import zlib
from collections import defaultdict
from collections.abc import Sequence
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import UTC, datetime
from pathlib import Path
from types import TracebackType
from typing import Any

import numpy as np
import rasterio
from pyproj import CRS, Transformer
from rasterio._err import CPLE_BaseError
from rasterio.errors import RasterioError
from rasterio.transform import rowcol
from rasterio.windows import Window

from levelto_pipeline.fetch.sources import HttpClient, RequestsHttpClient
from levelto_pipeline.models import BBox, Coord

HRDEM_STAC_ITEMS_URL = "https://datacube.services.geo.ca/stac/api/collections/hrdem-mosaic-1m/items"

_GDAL_ENV_OPTIONS: dict[str, str] = {
    "GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR",
    "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif,.tiff",
    "GDAL_HTTP_MAX_RETRY": "5",
    "GDAL_HTTP_RETRY_DELAY": "2",
    "GDAL_HTTP_TIMEOUT": "30",
    "GDAL_HTTP_MULTIPLEX": "NO",
    "VSI_CACHE": "FALSE",
    "CPL_VSIL_CURL_NON_CACHED": "/vsicurl/",
}

_BlockSpec = tuple[int, int, int, int, int, int, list[tuple[int, int, int]]]


def _stac_datetime_sort_key(feature: dict[str, Any]) -> tuple[int, float, str]:
    props = feature.get("properties")
    if not isinstance(props, dict):
        return (0, 0.0, "")
    raw = props.get("datetime")
    if not isinstance(raw, str):
        return (0, 0.0, "")
    dt_str = raw.strip()
    if not dt_str:
        return (0, 0.0, "")
    try:
        parsed = datetime.fromisoformat(dt_str)
    except ValueError:
        return (1, 0.0, dt_str)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return (2, parsed.timestamp(), "")


def discover_hrdem_dtm_cogs(
    bboxes: Sequence[BBox],
    *,
    http_client: HttpClient | None = None,
) -> list[str]:
    """Query NRCan STAC API for unique DTM COG asset URLs intersecting bboxes."""
    if not bboxes:
        return []
    client = http_client or RequestsHttpClient()
    candidates: list[tuple[tuple[int, float, str], int, str]] = []
    seq_idx = 0

    for bbox in bboxes:
        exp = bbox.expand_m(100.0)
        next_url: str | None = HRDEM_STAC_ITEMS_URL
        params: dict[str, str] | None = {
            "bbox": f"{exp.min_lng:.6f},{exp.min_lat:.6f},{exp.max_lng:.6f},{exp.max_lat:.6f}",
            "limit": "50",
        }
        while next_url is not None:
            resp = client.get(next_url, params=params, timeout=60.0)
            if resp.status_code >= 400:
                raise RuntimeError(
                    f"NRCan STAC request failed ({next_url}): HTTP {resp.status_code}"
                )
            payload: dict[str, Any] = resp.json()
            for feat in payload.get("features", []):
                dtm_asset = (feat.get("assets") or {}).get("dtm")
                if not isinstance(dtm_asset, dict):
                    continue
                href = str(dtm_asset.get("href") or "").strip()
                if href:
                    candidates.append((_stac_datetime_sort_key(feat), seq_idx, href))
                    seq_idx += 1

            next_href: str | None = None
            for link in payload.get("links", []):
                if link.get("rel") == "next" and link.get("href"):
                    next_href = str(link["href"])
                    break
            next_url = next_href
            params = None

    candidates.sort(key=lambda item: item[0], reverse=True)
    seen: set[str] = set()
    urls: list[str] = []
    for _, _, href in candidates:
        if href not in seen:
            seen.add(href)
            urls.append(href)

    return urls


def _is_valid_value(val: float, nodata: float | int | None) -> bool:
    if not math.isfinite(val):
        return False
    if nodata is None:
        return True
    nodata_f = float(nodata)
    if math.isnan(nodata_f):
        return True
    return not math.isclose(val, nodata_f, rel_tol=1e-6, abs_tol=1e-6)


def _cog_cache_subdir(cache_dir: Path, uri: str, block_size_px: int) -> Path:
    digest = hashlib.sha1(uri.encode("utf-8")).hexdigest()[:12]
    return cache_dir / f"{digest}_b{block_size_px}"


def _block_cache_path(cog_cache_dir: Path, br: int, bc: int) -> Path:
    return cog_cache_dir / f"r{br}_c{bc}.zblk"


def _load_cached_block(
    cog_cache_dir: Path,
    br: int,
    bc: int,
    height: int,
    width: int,
) -> np.ndarray | None:
    blk_path = _block_cache_path(cog_cache_dir, br, bc)
    try:
        compressed = blk_path.read_bytes()
        raw = zlib.decompress(compressed)
        if len(raw) < 8:
            return None
        cached_h, cached_w = struct.unpack_from("<II", raw, 0)
        if cached_h != height or cached_w != width:
            return None
        if len(raw) - 8 != cached_h * cached_w * 4:
            return None
        return np.frombuffer(raw, dtype=np.float32, offset=8).reshape((cached_h, cached_w))
    except (OSError, zlib.error, struct.error, ValueError):
        return None


def _save_cached_block(
    cog_cache_dir: Path,
    br: int,
    bc: int,
    height: int,
    width: int,
    band: np.ndarray,
) -> None:
    cog_cache_dir.mkdir(parents=True, exist_ok=True)
    blk_path = _block_cache_path(cog_cache_dir, br, bc)
    tmp_path = cog_cache_dir / f".r{br}_c{bc}.{os.getpid()}.{threading.get_ident()}.tmp"
    payload = zlib.compress(
        struct.pack("<II", height, width) + np.asarray(band, dtype=np.float32).tobytes(),
        level=1,
    )
    try:
        with open(tmp_path, "wb") as fh:
            fh.write(payload)
        os.replace(tmp_path, blk_path)
    finally:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)


def _extract_block_values(
    band: np.ndarray,
    items: list[tuple[int, int, int]],
    row_off: int,
    col_off: int,
    nodata: float | int | None,
) -> list[tuple[int, float]]:
    valid_samples: list[tuple[int, float]] = []
    for orig_idx, row_i, col_i in items:
        val = float(band[row_i - row_off, col_i - col_off])
        if _is_valid_value(val, nodata):
            valid_samples.append((orig_idx, val))
    return valid_samples


class HrdemElevationSampler:
    """ElevationSampler reading only required spatial blocks from EPSG:3979 HRDEM DTM COGs."""

    def __init__(
        self,
        cog_uris: Sequence[str | Path],
        *,
        block_size_px: int = 512,
        cache_dir: Path | None = None,
        max_workers: int = 8,
        max_retries: int = 5,
        progress: bool = False,
    ) -> None:
        if block_size_px <= 0:
            raise ValueError(f"block_size_px must be positive, got {block_size_px}")
        if max_workers < 1:
            raise ValueError(f"max_workers must be >= 1, got {max_workers}")
        if max_retries < 1:
            raise ValueError(f"max_retries must be >= 1, got {max_retries}")
        self._cog_uris: tuple[str, ...] = tuple(str(uri) for uri in cog_uris)
        self._block_size_px = block_size_px
        self._cache_dir = Path(cache_dir) if cache_dir is not None else None
        self._max_workers = max_workers
        self._max_retries = max_retries
        self._progress = progress
        self._env: rasterio.Env | None = None
        self._datasets: list[rasterio.DatasetReader] | None = None
        self._transformers: dict[str, Transformer] = {}
        self.last_sample_stats: dict[str, int] = {}

    def __enter__(self) -> HrdemElevationSampler:
        self._ensure_open()
        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc_val: BaseException | None,
        exc_tb: TracebackType | None,
    ) -> None:
        self.close()

    def _ensure_open(self) -> list[rasterio.DatasetReader]:
        if self._datasets is not None:
            return self._datasets
        self._env = rasterio.Env(**_GDAL_ENV_OPTIONS)
        self._env.__enter__()
        opened: list[rasterio.DatasetReader] = []
        try:
            for uri in self._cog_uris:
                opened.append(rasterio.open(uri))
        except Exception:
            for ds in opened:
                ds.close()
            self._env.__exit__(None, None, None)
            self._env = None
            raise
        self._datasets = opened
        return self._datasets

    def close(self) -> None:
        """Close open COG dataset handles and GDAL environment."""
        if self._datasets is not None:
            for ds in self._datasets:
                ds.close()
            self._datasets = None
        if self._env is not None:
            self._env.__exit__(None, None, None)
            self._env = None

    def _transformer_for_crs(self, crs: CRS | None) -> Transformer:
        target = crs if crs is not None else CRS.from_epsg(3979)
        key = target.to_string()
        transformer = self._transformers.get(key)
        if transformer is None:
            transformer = Transformer.from_crs("EPSG:4326", target, always_xy=True)
            self._transformers[key] = transformer
        return transformer

    def _read_window_with_retry(
        self,
        ds_getter: Any,
        window: Window,
        fill_value: float,
        *,
        on_retry: Any = None,
    ) -> np.ndarray:
        for attempt in range(self._max_retries):
            try:
                ds = ds_getter() if callable(ds_getter) else ds_getter
                in_bounds = (
                    window.col_off >= 0
                    and window.row_off >= 0
                    and window.col_off + window.width <= ds.width
                    and window.row_off + window.height <= ds.height
                )
                if in_bounds:
                    band = ds.read(1, window=window)
                else:
                    band = ds.read(1, window=window, boundless=True, fill_value=fill_value)
                return np.asarray(band, dtype=np.float32)
            except (RasterioError, CPLE_BaseError, OSError, RuntimeError):
                if attempt == self._max_retries - 1:
                    raise
                if callable(on_retry):
                    on_retry()
                time.sleep(min(8.0, 1.0 * (2**attempt)))
        raise RuntimeError("Unreachable retry state")

    def _read_block_with_retry(
        self,
        ds_getter: Any,
        cog_cache_dir: Path | None,
        br: int,
        bc: int,
        row_off: int,
        col_off: int,
        height: int,
        width: int,
        fill_value: float,
        *,
        on_retry: Any = None,
    ) -> np.ndarray:
        window = Window(col_off=col_off, row_off=row_off, width=width, height=height)
        band = self._read_window_with_retry(ds_getter, window, fill_value, on_retry=on_retry)
        if cog_cache_dir is not None:
            _save_cached_block(cog_cache_dir, br, bc, height, width, band)
        return band

    def _print_cog_progress(
        self,
        cog_idx: int,
        num_cogs: int,
        cog_fetched: int,
        cog_fetch_total: int,
    ) -> None:
        pct = 100.0 * cog_fetched / cog_fetch_total
        print(
            f"[HRDEM cog {cog_idx + 1}/{num_cogs}] "
            f"fetched {cog_fetched}/{cog_fetch_total} blocks ({pct:.1f}%)",
            flush=True,
        )

    def _fetch_blocks_sequential(
        self,
        *,
        ds: rasterio.DatasetReader,
        cog_idx: int,
        num_cogs: int,
        cog_cache_dir: Path | None,
        uncached_blocks: list[_BlockSpec],
        fill_value: float,
        nodata: float | int | None,
        results: list[float | None],
        report_every: int,
    ) -> int:
        cog_fetched = 0
        cog_fetch_total = len(uncached_blocks)
        for br, bc, row_off, col_off, height, width, items in uncached_blocks:
            band = self._read_block_with_retry(
                ds,
                cog_cache_dir,
                br,
                bc,
                row_off,
                col_off,
                height,
                width,
                fill_value,
            )
            for orig_idx, val in _extract_block_values(band, items, row_off, col_off, nodata):
                results[orig_idx] = val
            cog_fetched += 1
            if self._progress and (
                cog_fetched % report_every == 0 or cog_fetched == cog_fetch_total
            ):
                self._print_cog_progress(cog_idx, num_cogs, cog_fetched, cog_fetch_total)
        return cog_fetched

    def _fetch_blocks_parallel(
        self,
        *,
        uri: str,
        cog_idx: int,
        num_cogs: int,
        cog_cache_dir: Path | None,
        uncached_blocks: list[_BlockSpec],
        fill_value: float,
        nodata: float | int | None,
        results: list[float | None],
        report_every: int,
    ) -> int:
        work_queue: queue.Queue[_BlockSpec] = queue.Queue()
        for block in uncached_blocks:
            work_queue.put(block)

        stop_event = threading.Event()
        state_lock = threading.Lock()
        worker_local = threading.local()
        opened_resources: list[tuple[rasterio.Env, rasterio.DatasetReader, list[bool]]] = []
        cog_fetched = 0
        cog_fetch_total = len(uncached_blocks)

        def _close_worker_local() -> None:
            entry: tuple[rasterio.Env, rasterio.DatasetReader, list[bool]] | None = getattr(
                worker_local, "entry", None
            )
            worker_local.entry = None
            if entry is None:
                return
            env, worker_ds, closed_flag = entry
            if closed_flag[0]:
                return
            closed_flag[0] = True
            try:
                worker_ds.close()
            finally:
                env.__exit__(None, None, None)

        def _get_worker_ds() -> rasterio.DatasetReader:
            entry: tuple[rasterio.Env, rasterio.DatasetReader, list[bool]] | None = getattr(
                worker_local, "entry", None
            )
            if entry is not None:
                return entry[1]
            env = rasterio.Env(**_GDAL_ENV_OPTIONS)
            env.__enter__()
            try:
                worker_ds = rasterio.open(uri)
            except Exception:
                env.__exit__(None, None, None)
                raise
            new_entry = (env, worker_ds, [False])
            worker_local.entry = new_entry
            with state_lock:
                opened_resources.append(new_entry)
            return worker_ds

        def _worker_run() -> None:
            nonlocal cog_fetched
            try:
                while not stop_event.is_set():
                    try:
                        br, bc, row_off, col_off, height, width, items = work_queue.get_nowait()
                    except queue.Empty:
                        break
                    band = self._read_block_with_retry(
                        _get_worker_ds,
                        cog_cache_dir,
                        br,
                        bc,
                        row_off,
                        col_off,
                        height,
                        width,
                        fill_value,
                        on_retry=_close_worker_local,
                    )
                    samples = _extract_block_values(band, items, row_off, col_off, nodata)
                    with state_lock:
                        for orig_idx, val in samples:
                            results[orig_idx] = val
                        cog_fetched += 1
                        if self._progress and (
                            cog_fetched % report_every == 0 or cog_fetched == cog_fetch_total
                        ):
                            self._print_cog_progress(
                                cog_idx, num_cogs, cog_fetched, cog_fetch_total
                            )
            except BaseException:
                stop_event.set()
                raise
            finally:
                _close_worker_local()

        worker_count = min(self._max_workers, cog_fetch_total)
        try:
            with ThreadPoolExecutor(max_workers=worker_count) as executor:
                futures = [executor.submit(_worker_run) for _ in range(worker_count)]
                for future in as_completed(futures):
                    future.result()
        finally:
            stop_event.set()
            with state_lock:
                remaining_open = [entry for entry in opened_resources if not entry[2][0]]
            for _env, worker_ds, closed_flag in remaining_open:
                closed_flag[0] = True
                try:
                    worker_ds.close()
                except Exception:
                    pass

        return cog_fetched

    def sample(self, points: Sequence[Coord]) -> list[float | None]:
        """Batch-sample elevations in meters for WGS84 (lat, lng) coordinates."""
        started_at = time.monotonic()
        total_points = len(points)
        if not points:
            self.last_sample_stats = {
                "total_points": 0,
                "valid_points": 0,
                "nodata_points": 0,
                "blocks_cached": 0,
                "blocks_fetched": 0,
            }
            return []

        datasets = self._ensure_open()
        results: list[float | None] = [None] * total_points
        if not datasets:
            self.last_sample_stats = {
                "total_points": total_points,
                "valid_points": 0,
                "nodata_points": total_points,
                "blocks_cached": 0,
                "blocks_fetched": 0,
            }
            return results

        blocks_cached = 0
        blocks_fetched = 0
        remaining = list(range(total_points))
        num_cogs = len(datasets)

        for cog_idx, (uri, ds) in enumerate(zip(self._cog_uris, datasets, strict=True)):
            if not remaining:
                break
            transformer = self._transformer_for_crs(ds.crs)
            rem_lngs = [points[i][1] for i in remaining]
            rem_lats = [points[i][0] for i in remaining]
            xs, ys = transformer.transform(rem_lngs, rem_lats)

            bounds = ds.bounds
            in_bounds_indices: list[int] = []
            in_xs: list[float] = []
            in_ys: list[float] = []
            for idx, x, y in zip(remaining, xs, ys, strict=True):
                if bounds.left <= x <= bounds.right and bounds.bottom <= y <= bounds.top:
                    in_bounds_indices.append(idx)
                    in_xs.append(float(x))
                    in_ys.append(float(y))

            if not in_bounds_indices:
                continue

            rows_arr, cols_arr = rowcol(ds.transform, in_xs, in_ys)
            chunks: dict[tuple[int, int], list[tuple[int, int, int]]] = defaultdict(list)
            for orig_idx, r, c in zip(in_bounds_indices, rows_arr, cols_arr, strict=True):
                row_i, col_i = int(r), int(c)
                if 0 <= row_i < ds.height and 0 <= col_i < ds.width:
                    chunks[(row_i // self._block_size_px, col_i // self._block_size_px)].append(
                        (orig_idx, row_i, col_i)
                    )

            if not chunks:
                continue

            cog_cache_dir = (
                _cog_cache_subdir(self._cache_dir, uri, self._block_size_px)
                if self._cache_dir is not None
                else None
            )
            fill_value = float(ds.nodata) if ds.nodata is not None else 0.0
            uncached_blocks: list[_BlockSpec] = []

            for (br, bc), items in chunks.items():
                row_off = br * self._block_size_px
                col_off = bc * self._block_size_px
                height = min(self._block_size_px, ds.height - row_off)
                width = min(self._block_size_px, ds.width - col_off)
                if cog_cache_dir is not None:
                    cached_band = _load_cached_block(cog_cache_dir, br, bc, height, width)
                    if cached_band is not None:
                        blocks_cached += 1
                        for orig_idx, val in _extract_block_values(
                            cached_band, items, row_off, col_off, ds.nodata
                        ):
                            results[orig_idx] = val
                        continue
                uncached_blocks.append((br, bc, row_off, col_off, height, width, items))

            cog_total = len(chunks)
            cog_cached = cog_total - len(uncached_blocks)
            cog_fetch_total = len(uncached_blocks)
            if self._progress:
                print(
                    f"[HRDEM cog {cog_idx + 1}/{num_cogs}] "
                    f"blocks: total={cog_total}, cached={cog_cached}, fetch={cog_fetch_total}",
                    flush=True,
                )

            if cog_fetch_total > 0:
                if cog_cache_dir is not None:
                    cog_cache_dir.mkdir(parents=True, exist_ok=True)
                report_every = max(1, min(100, max(1, cog_fetch_total // 10)))

                if self._max_workers > 1 and cog_fetch_total > 1:
                    cog_fetched = self._fetch_blocks_parallel(
                        uri=uri,
                        cog_idx=cog_idx,
                        num_cogs=num_cogs,
                        cog_cache_dir=cog_cache_dir,
                        uncached_blocks=uncached_blocks,
                        fill_value=fill_value,
                        nodata=ds.nodata,
                        results=results,
                        report_every=report_every,
                    )
                else:
                    cog_fetched = self._fetch_blocks_sequential(
                        ds=ds,
                        cog_idx=cog_idx,
                        num_cogs=num_cogs,
                        cog_cache_dir=cog_cache_dir,
                        uncached_blocks=uncached_blocks,
                        fill_value=fill_value,
                        nodata=ds.nodata,
                        results=results,
                        report_every=report_every,
                    )
                blocks_fetched += cog_fetched

            remaining = [i for i in remaining if results[i] is None]

        valid_points = sum(1 for v in results if v is not None)
        nodata_points = total_points - valid_points
        self.last_sample_stats = {
            "total_points": total_points,
            "valid_points": valid_points,
            "nodata_points": nodata_points,
            "blocks_cached": blocks_cached,
            "blocks_fetched": blocks_fetched,
        }
        if self._progress:
            elapsed = time.monotonic() - started_at
            print(
                f"[HRDEM] done in {elapsed:.2f}s: points={total_points}, valid={valid_points}, "
                f"nodata={nodata_points}, blocks_cached={blocks_cached}, "
                f"blocks_fetched={blocks_fetched}",
                flush=True,
            )

        return results
