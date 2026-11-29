import json
import threading
import time
from pathlib import Path
from typing import Any

import numpy as np
import pytest
import rasterio
from pyproj import Transformer
from rasterio._err import CPLE_AppDefinedError
from rasterio.errors import RasterioIOError
from rasterio.io import DatasetReader
from rasterio.transform import from_origin

from levelto_pipeline import BBox
from levelto_pipeline.fetch.hrdem import HrdemElevationSampler, discover_hrdem_dtm_cogs


class _FakeStacResponse:
    def __init__(self, status_code: int, payload: Any) -> None:
        self.status_code = status_code
        self.content = json.dumps(payload).encode("utf-8")

    @property
    def text(self) -> str:
        return self.content.decode("utf-8")

    def json(self) -> Any:
        return json.loads(self.text)


class _FakeStacHttpClient:
    def __init__(self, responses: list[_FakeStacResponse]) -> None:
        self._responses = list(responses)
        self.calls: list[tuple[str, dict[str, str] | None]] = []

    def get(
        self,
        url: str,
        *,
        params: dict[str, str] | None = None,
        timeout: float = 60.0,
    ) -> _FakeStacResponse:
        del timeout
        self.calls.append((url, params))
        return self._responses.pop(0)

    def post(
        self,
        url: str,
        *,
        data: dict[str, str] | str | None = None,
        timeout: float = 90.0,
    ) -> _FakeStacResponse:
        raise AssertionError(f"Unexpected POST to {url}: {data}, {timeout}")


def test_discover_hrdem_dtm_cogs_deduplicates_across_bboxes() -> None:
    tile_url = "https://canelevation.example/trca_2023_dtm.tif"
    second_url = "https://canelevation.example/trca_2023_east_dtm.tif"
    client = _FakeStacHttpClient(
        [
            _FakeStacResponse(
                200,
                {
                    "features": [
                        {"id": "tile_1", "assets": {"dtm": {"href": tile_url}}},
                        {"id": "tile_2", "assets": {"dsm": {"href": "ignore_dsm.tif"}}},
                    ]
                },
            ),
            _FakeStacResponse(
                200,
                {
                    "features": [
                        {"id": "tile_1", "assets": {"dtm": {"href": tile_url}}},
                        {"id": "tile_3", "assets": {"dtm": {"href": second_url}}},
                    ]
                },
            ),
        ]
    )

    bboxes = [
        BBox(min_lat=43.65, min_lng=-79.48, max_lat=43.66, max_lng=-79.46),
        BBox(min_lat=43.66, min_lng=-79.40, max_lat=43.68, max_lng=-79.38),
    ]
    uris = discover_hrdem_dtm_cogs(bboxes, http_client=client)

    assert uris == [tile_url, second_url]
    assert len(client.calls) == 2


def test_hrdem_sampler_transforms_4326_to_3979_handles_nodata_and_fallback_cogs(
    tmp_path: Path,
) -> None:
    to_3979 = Transformer.from_crs("EPSG:4326", "EPSG:3979", always_xy=True)
    to_4326 = Transformer.from_crs("EPSG:3979", "EPSG:4326", always_xy=True)

    # Place tile 1 centered around High Park (-79.4667, 43.6537) in EPSG:3979.
    x0, y0 = to_3979.transform(-79.4667, 43.6537)
    origin_x = round(x0) - 20.0
    origin_y = round(y0) + 20.0

    # 40x40 grid at 1m resolution: elevation = 100.0 + col_idx * 0.5, except row 5 col 5 is nodata.
    arr1 = np.zeros((40, 40), dtype=np.float32)
    for col in range(40):
        arr1[:, col] = 100.0 + col * 0.5
    arr1[5, 5] = -9999.0

    cog1 = tmp_path / "tile1_dtm.tif"
    with rasterio.open(
        cog1,
        "w",
        driver="GTiff",
        height=40,
        width=40,
        count=1,
        dtype="float32",
        crs="EPSG:3979",
        transform=from_origin(origin_x, origin_y, 1.0, 1.0),
        nodata=-9999.0,
    ) as dst:
        dst.write(arr1, 1)

    # Place tile 2 disjointly near Bloor-Yonge (-79.3857, 43.6709), flat 125.25m.
    x2, y2 = to_3979.transform(-79.3857, 43.6709)
    cog2 = tmp_path / "tile2_dtm.tif"
    arr2 = np.full((30, 30), 125.25, dtype=np.float32)
    with rasterio.open(
        cog2,
        "w",
        driver="GTiff",
        height=30,
        width=30,
        count=1,
        dtype="float32",
        crs="EPSG:3979",
        transform=from_origin(round(x2) - 15.0, round(y2) + 15.0, 1.0, 1.0),
        nodata=-9999.0,
    ) as dst:
        dst.write(arr2, 1)

    # Pick exact pixel centers in 3979 converted back to WGS84 (lat, lng).
    lng_valid, lat_valid = to_4326.transform(origin_x + 12.5, origin_y - 8.5)
    lng_nodata, lat_nodata = to_4326.transform(origin_x + 5.5, origin_y - 5.5)
    lng_tile2, lat_tile2 = to_4326.transform(round(x2), round(y2))
    out_of_bounds = (43.5000, -79.2000)

    with HrdemElevationSampler([cog1, cog2], block_size_px=16) as sampler:
        sampled = sampler.sample(
            [
                (lat_valid, lng_valid),
                (lat_nodata, lng_nodata),
                (lat_tile2, lng_tile2),
                out_of_bounds,
            ]
        )

    assert sampled[0] == pytest.approx(106.0, abs=0.05)  # col=12 -> 100 + 12*0.5 = 106.0
    assert sampled[1] is None
    assert sampled[2] == pytest.approx(125.25, abs=0.05)
    assert sampled[3] is None


def _write_test_cog(
    path: Path,
    arr: np.ndarray,
    *,
    origin_x: float,
    origin_y: float,
    nodata: float = -9999.0,
) -> None:
    height, width = arr.shape
    with rasterio.open(
        path,
        "w",
        driver="GTiff",
        height=height,
        width=width,
        count=1,
        dtype="float32",
        crs="EPSG:3979",
        transform=from_origin(origin_x, origin_y, 1.0, 1.0),
        nodata=nodata,
    ) as dst:
        dst.write(arr, 1)


def _make_multiblock_grid(
    tmp_path: Path,
    *,
    rows: int = 40,
    cols: int = 40,
) -> tuple[Path, list[tuple[float, float]]]:
    to_3979 = Transformer.from_crs("EPSG:4326", "EPSG:3979", always_xy=True)
    to_4326 = Transformer.from_crs("EPSG:3979", "EPSG:4326", always_xy=True)
    x0, y0 = to_3979.transform(-79.40, 43.66)
    origin_x = round(x0) - cols / 2.0
    origin_y = round(y0) + rows / 2.0

    arr = np.zeros((rows, cols), dtype=np.float32)
    for r in range(rows):
        for c in range(cols):
            arr[r, c] = 80.0 + r * 0.25 + c * 0.5
    arr[5, 5] = -9999.0
    arr[35, 37] = -9999.0

    cog = tmp_path / "multiblock_dtm.tif"
    _write_test_cog(cog, arr, origin_x=origin_x, origin_y=origin_y)

    points: list[tuple[float, float]] = []
    for r in (2, 5, 15, 16, 23, 35, 39):
        for c in (1, 5, 15, 16, 27, 37, 39):
            lng, lat = to_4326.transform(origin_x + c + 0.5, origin_y - (r + 0.5))
            points.append((lat, lng))
    points.append((43.5000, -79.2000))  # out-of-bounds sentinel
    return cog, points


def test_discover_hrdem_dtm_cogs_orders_newest_first_by_datetime() -> None:
    old_url = "https://canelevation.example/trca_2018_dtm.tif"
    mid_url = "https://canelevation.example/trca_2021_dtm.tif"
    new_url = "https://canelevation.example/trca_2024_dtm.tif"
    undated_url = "https://canelevation.example/trca_undated_dtm.tif"

    client = _FakeStacHttpClient(
        [
            _FakeStacResponse(
                200,
                {
                    "features": [
                        {
                            "id": "old",
                            "properties": {"datetime": "2018-05-01T00:00:00Z"},
                            "assets": {"dtm": {"href": old_url}},
                        },
                        {
                            "id": "undated",
                            "properties": {},
                            "assets": {"dtm": {"href": undated_url}},
                        },
                        {
                            "id": "mid",
                            "properties": {"datetime": "2021-09-15T12:30:00Z"},
                            "assets": {"dtm": {"href": mid_url}},
                        },
                    ],
                    "links": [
                        {"rel": "next", "href": "https://datacube.services.geo.ca/stac/page2"}
                    ],
                },
            ),
            _FakeStacResponse(
                200,
                {
                    "features": [
                        {
                            "id": "new",
                            "properties": {"datetime": "2024-06-20T08:00:00+00:00"},
                            "assets": {"dtm": {"href": new_url}},
                        },
                        {
                            "id": "dup_old_newer_entry",
                            "properties": {"datetime": "2023-01-01T00:00:00Z"},
                            "assets": {"dtm": {"href": old_url}},
                        },
                    ],
                    "links": [],
                },
            ),
        ]
    )

    bboxes = [BBox(min_lat=43.65, min_lng=-79.48, max_lat=43.66, max_lng=-79.46)]
    uris = discover_hrdem_dtm_cogs(bboxes, http_client=client)

    assert uris == [new_url, old_url, mid_url, undated_url]
    assert len(client.calls) == 2


def test_hrdem_sampler_block_cache_populates_and_reuses_zblk(tmp_path: Path) -> None:
    cog, points = _make_multiblock_grid(tmp_path)
    cache_dir = tmp_path / "cache"

    with HrdemElevationSampler(
        [cog], block_size_px=16, cache_dir=cache_dir, max_workers=2
    ) as sampler1:
        first_vals = sampler1.sample(points)
        stats1 = dict(sampler1.last_sample_stats)

    zblk_files = sorted(cache_dir.rglob("*.zblk"))
    assert len(zblk_files) == 9
    assert stats1["total_points"] == len(points)
    assert stats1["blocks_fetched"] == 9
    assert stats1["blocks_cached"] == 0
    assert stats1["valid_points"] + stats1["nodata_points"] == len(points)
    assert stats1["nodata_points"] == 3  # two nodata pixels + one out-of-bounds point

    with HrdemElevationSampler(
        [cog], block_size_px=16, cache_dir=cache_dir, max_workers=2
    ) as sampler2:
        second_vals = sampler2.sample(points)
        stats2 = dict(sampler2.last_sample_stats)

    assert second_vals == first_vals
    assert stats2["blocks_cached"] == 9
    assert stats2["blocks_fetched"] == 0

    # Corrupted cache block falls back cleanly to re-fetch and heals the cache.
    zblk_files[0].write_bytes(b"corrupt-zblk-payload")
    with HrdemElevationSampler(
        [cog], block_size_px=16, cache_dir=cache_dir, max_workers=1
    ) as sampler3:
        healed_vals = sampler3.sample(points)
        stats3 = dict(sampler3.last_sample_stats)

    assert healed_vals == first_vals
    assert stats3["blocks_cached"] == 8
    assert stats3["blocks_fetched"] == 1


def test_hrdem_sampler_parallel_matches_sequential_bit_for_bit(tmp_path: Path) -> None:
    cog, points = _make_multiblock_grid(tmp_path)

    with HrdemElevationSampler([cog], block_size_px=16, max_workers=1) as seq_sampler:
        seq_vals = seq_sampler.sample(points)
        seq_stats = dict(seq_sampler.last_sample_stats)

    with HrdemElevationSampler([cog], block_size_px=16, max_workers=4) as par_sampler:
        par_vals = par_sampler.sample(points)
        par_stats = dict(par_sampler.last_sample_stats)

    assert par_vals == seq_vals
    assert par_stats == seq_stats
    assert par_stats["blocks_fetched"] == 9


def test_hrdem_sampler_retries_transient_rasterio_io_error(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    cog, points = _make_multiblock_grid(tmp_path)
    sleep_calls: list[float] = []
    monkeypatch.setattr(time, "sleep", lambda seconds: sleep_calls.append(seconds))

    orig_read = DatasetReader.read
    lock = threading.Lock()
    failed_once: set[tuple[int, int]] = set()

    def flaky_read(self: DatasetReader, *args: Any, **kwargs: Any) -> Any:
        window = kwargs.get("window")
        key = (int(window.row_off), int(window.col_off)) if window is not None else (-1, -1)
        with lock:
            if key not in failed_once:
                failed_once.add(key)
                raise RasterioIOError("Simulated transient VSICURL read error")
        return orig_read(self, *args, **kwargs)

    monkeypatch.setattr(DatasetReader, "read", flaky_read)

    with HrdemElevationSampler([cog], block_size_px=16, max_workers=2, max_retries=3) as sampler:
        sampled = sampler.sample(points)

    assert len(failed_once) == 9
    assert sleep_calls == [1.0] * 9
    assert sampler.last_sample_stats["blocks_fetched"] == 9
    assert sampled[-1] is None
    assert sampled[0] == pytest.approx(80.0 + 2 * 0.25 + 1 * 0.5, abs=0.05)

    # Exhausting retries raises the underlying error.
    def always_failing_read(self: DatasetReader, *args: Any, **kwargs: Any) -> Any:
        raise RasterioIOError("Permanent read failure")

    sleep_calls.clear()
    monkeypatch.setattr(DatasetReader, "read", always_failing_read)
    with HrdemElevationSampler(
        [cog], block_size_px=16, max_workers=1, max_retries=2
    ) as failing_sampler:
        with pytest.raises(RasterioIOError, match="Permanent read failure"):
            failing_sampler.sample([points[0]])
    assert sleep_calls == [1.0]


def test_hrdem_sampler_validation_and_progress_output(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    with pytest.raises(ValueError, match="block_size_px"):
        HrdemElevationSampler([], block_size_px=0)
    with pytest.raises(ValueError, match="max_workers"):
        HrdemElevationSampler([], max_workers=0)
    with pytest.raises(ValueError, match="max_retries"):
        HrdemElevationSampler([], max_retries=0)

    cog, points = _make_multiblock_grid(tmp_path)
    with HrdemElevationSampler([cog], block_size_px=16, max_workers=2, progress=True) as sampler:
        sampler.sample(points)

    out = capsys.readouterr().out
    assert "[HRDEM cog 1/1] blocks: total=9, cached=0, fetch=9" in out
    assert "[HRDEM cog 1/1] fetched 9/9 blocks (100.0%)" in out
    assert "[HRDEM] done in " in out


def test_hrdem_sampler_retries_cple_app_defined_error(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    cog, points = _make_multiblock_grid(tmp_path)
    sleep_calls: list[float] = []
    monkeypatch.setattr(time, "sleep", lambda seconds: sleep_calls.append(seconds))

    orig_read = DatasetReader.read
    lock = threading.Lock()
    failed_once: set[tuple[int, int]] = set()

    def flaky_cple_read(self: DatasetReader, *args: Any, **kwargs: Any) -> Any:
        window = kwargs.get("window")
        key = (int(window.row_off), int(window.col_off)) if window is not None else (-1, -1)
        with lock:
            if key not in failed_once:
                failed_once.add(key)
                raise CPLE_AppDefinedError(1, 1, "TIFFReadEncodedTile() failed.")
        return orig_read(self, *args, **kwargs)

    monkeypatch.setattr(DatasetReader, "read", flaky_cple_read)

    with HrdemElevationSampler([cog], block_size_px=16, max_workers=2, max_retries=3) as sampler:
        sampled = sampler.sample(points)

    assert len(failed_once) == 9
    assert sleep_calls == [1.0] * 9
    assert sampler.last_sample_stats["blocks_fetched"] == 9
    assert sampled[0] == pytest.approx(80.0 + 2 * 0.25 + 1 * 0.5, abs=0.05)
