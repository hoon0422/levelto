"""NRCan HRDEM 1m DTM STAC discovery and spatial windowed COG ElevationSampler."""

from __future__ import annotations

import math
from collections import defaultdict
from collections.abc import Sequence
from pathlib import Path
from types import TracebackType
from typing import Any

import rasterio
from pyproj import CRS, Transformer
from rasterio.transform import rowcol
from rasterio.windows import Window

from levelto_pipeline.fetch.sources import HttpClient, RequestsHttpClient
from levelto_pipeline.models import BBox, Coord

HRDEM_STAC_ITEMS_URL = "https://datacube.services.geo.ca/stac/api/collections/hrdem-mosaic-1m/items"


def discover_hrdem_dtm_cogs(
    bboxes: Sequence[BBox],
    *,
    http_client: HttpClient | None = None,
) -> list[str]:
    """Query NRCan STAC API for unique DTM COG asset URLs intersecting bboxes."""
    if not bboxes:
        return []
    client = http_client or RequestsHttpClient()
    seen: set[str] = set()
    urls: list[str] = []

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
                if href and href not in seen:
                    seen.add(href)
                    urls.append(href)

            next_href: str | None = None
            for link in payload.get("links", []):
                if link.get("rel") == "next" and link.get("href"):
                    next_href = str(link["href"])
                    break
            next_url = next_href
            params = None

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


class HrdemElevationSampler:
    """ElevationSampler reading only required spatial blocks from EPSG:3979 HRDEM DTM COGs."""

    def __init__(
        self,
        cog_uris: Sequence[str | Path],
        *,
        block_size_px: int = 512,
    ) -> None:
        if block_size_px <= 0:
            raise ValueError(f"block_size_px must be positive, got {block_size_px}")
        self._cog_uris: tuple[str, ...] = tuple(str(uri) for uri in cog_uris)
        self._block_size_px = block_size_px
        self._env: rasterio.Env | None = None
        self._datasets: list[rasterio.DatasetReader] | None = None
        self._transformers: dict[str, Transformer] = {}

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
        self._env = rasterio.Env(
            GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",
            CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif,.tiff",
        )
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

    def sample(self, points: Sequence[Coord]) -> list[float | None]:
        """Batch-sample elevations in meters for WGS84 (lat, lng) coordinates."""
        if not points:
            return []
        datasets = self._ensure_open()
        results: list[float | None] = [None] * len(points)
        if not datasets:
            return results

        remaining = list(range(len(points)))
        for ds in datasets:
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

            fill_value = ds.nodata if ds.nodata is not None else 0.0
            for items in chunks.values():
                r_min = min(item[1] for item in items)
                r_max = max(item[1] for item in items)
                c_min = min(item[2] for item in items)
                c_max = max(item[2] for item in items)
                window = Window(
                    col_off=c_min,
                    row_off=r_min,
                    width=c_max - c_min + 1,
                    height=r_max - r_min + 1,
                )
                band = ds.read(1, window=window, boundless=True, fill_value=fill_value)
                for orig_idx, row_i, col_i in items:
                    val = float(band[row_i - r_min, col_i - c_min])
                    if _is_valid_value(val, ds.nodata):
                        results[orig_idx] = val

            remaining = [i for i in remaining if results[i] is None]

        return results
