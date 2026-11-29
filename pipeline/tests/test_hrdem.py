import json
from pathlib import Path
from typing import Any

import numpy as np
import pytest
import rasterio
from pyproj import Transformer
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
