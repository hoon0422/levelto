import json
from pathlib import Path
from typing import Any

import geopandas as gpd
import pytest
from shapely.geometry import LineString, MultiLineString

from levelto_pipeline import BBox
from levelto_pipeline.fetch.sources import (
    OVERPASS_ENDPOINTS,
    RawSourcePaths,
    fetch_all_sources,
    fetch_osm_sources,
    load_raw_bundle,
)


class _FakeResponse:
    def __init__(self, status_code: int, body: bytes | str) -> None:
        self.status_code = status_code
        self.content = body.encode("utf-8") if isinstance(body, str) else body

    @property
    def text(self) -> str:
        return self.content.decode("utf-8")

    def json(self) -> Any:
        return json.loads(self.text)


class _FakeHttpClient:
    def __init__(
        self,
        get_routes: dict[str, _FakeResponse],
        post_responder: Any,
    ) -> None:
        self.get_routes = get_routes
        self.post_responder = post_responder
        self.get_calls: list[str] = []
        self.post_calls: list[str] = []

    def get(
        self,
        url: str,
        *,
        params: dict[str, str] | None = None,
        timeout: float = 60.0,
    ) -> _FakeResponse:
        del timeout
        key = f"{url}?id={params['id']}" if params and "id" in params else url
        self.get_calls.append(key)
        return self.get_routes[key]

    def post(
        self,
        url: str,
        *,
        data: dict[str, str] | str | None = None,
        timeout: float = 90.0,
    ) -> _FakeResponse:
        del timeout
        self.post_calls.append(url)
        return self.post_responder(url, data)


def test_fetch_sources_caches_open_toronto_metadata_and_fails_over_overpass(
    tmp_path: Path,
) -> None:
    ckan_base = "https://ckan0.cf.opendata.inter.prod-toronto.ca/api/3/action/package_show"
    ped_geojson = json.dumps({"type": "FeatureCollection", "features": []})
    cl_geojson = json.dumps({"type": "FeatureCollection", "features": []})
    signals_csv = "PX,AUDIBLEPEDSIGNAL\n1234,1\n"

    get_routes = {
        f"{ckan_base}?id=pedestrian-network": _FakeResponse(
            200,
            json.dumps(
                {
                    "success": True,
                    "result": {
                        "metadata_modified": "2026-11-10T12:00:00Z",
                        "resources": [
                            {
                                "name": "ped.geojson",
                                "format": "GeoJSON",
                                "url": "https://example.org/ped.geojson",
                                "last_modified": "2026-11-18T08:30:00",
                            }
                        ],
                    },
                }
            ),
        ),
        f"{ckan_base}?id=toronto-centreline-tcl": _FakeResponse(404, '{"success":false}'),
        f"{ckan_base}?id=toronto-centreline": _FakeResponse(
            200,
            json.dumps(
                {
                    "success": True,
                    "result": {
                        "metadata_modified": "2026-11-22T01:00:00Z",
                        "resources": [
                            {
                                "name": "centreline.geojson",
                                "format": "GeoJSON",
                                "url": "https://example.org/cl.geojson",
                                "last_modified": "2026-11-21T00:00:00",
                            }
                        ],
                    },
                }
            ),
        ),
        f"{ckan_base}?id=traffic-signals-tabular": _FakeResponse(
            200,
            json.dumps(
                {
                    "success": True,
                    "result": {
                        "metadata_modified": "2026-11-15T00:00:00Z",
                        "resources": [
                            {
                                "name": "signals.csv",
                                "format": "CSV",
                                "url": "https://example.org/signals.csv",
                            }
                        ],
                    },
                }
            ),
        ),
        "https://example.org/ped.geojson": _FakeResponse(200, ped_geojson),
        "https://example.org/cl.geojson": _FakeResponse(200, cl_geojson),
        "https://example.org/signals.csv": _FakeResponse(200, signals_csv),
    }

    overpass_payload = {
        "elements": [
            {
                "type": "way",
                "id": 999,
                "tags": {"bridge": "yes", "name": "Bloor Viaduct"},
                "geometry": [
                    {"lat": 43.671, "lon": -79.380},
                    {"lat": 43.672, "lon": -79.378},
                ],
            }
        ]
    }

    def post_responder(url: str, _data: Any) -> _FakeResponse:
        if url == OVERPASS_ENDPOINTS[0]:
            return _FakeResponse(503, "Primary overloaded")
        return _FakeResponse(200, json.dumps(overpass_payload))

    client = _FakeHttpClient(get_routes=get_routes, post_responder=post_responder)
    bbox = BBox(min_lat=43.66, min_lng=-79.40, max_lat=43.68, max_lng=-79.37)

    paths = fetch_all_sources([bbox], raw_dir=tmp_path, http_client=client)

    assert paths.source_updated == "2026-11-21"
    assert paths.pedestrian_network.is_file()
    assert paths.centreline.is_file()
    assert paths.traffic_signals.is_file()
    assert paths.osm_json.is_file()
    assert client.post_calls == [OVERPASS_ENDPOINTS[0], OVERPASS_ENDPOINTS[1]]

    # Second call with warm cache makes zero HTTP requests.
    client.get_calls.clear()
    client.post_calls.clear()
    cached_paths = fetch_all_sources([bbox], raw_dir=tmp_path, http_client=client)
    assert client.get_calls == []
    assert client.post_calls == []
    assert cached_paths == paths


def test_load_raw_bundle_normalizes_multilinestrings_crs_csv_and_overpass(tmp_path: Path) -> None:
    # Write pedestrian network in MTM10 (EPSG:2952) including MultiLineString to test reprojection.
    ped_gdf = gpd.GeoDataFrame(
        {
            "OBJECTID": [101],
            "SIDEWALK_DESCRIPTION": ["Sidewalk on both sides"],
            "CROSSWALK": [0],
            "ROAD_TYPE": ["Major Arterial"],
            "PX": ["42"],
        },
        geometry=[
            MultiLineString(
                [
                    [(-79.386, 43.670), (-79.385, 43.670)],
                    [(-79.385, 43.670), (-79.384, 43.670)],
                ]
            )
        ],
        crs="EPSG:4326",
    ).to_crs("EPSG:2952")
    ped_path = tmp_path / "ped.gpkg"
    ped_gdf.to_file(ped_path, driver="GPKG")

    cl_gdf = gpd.GeoDataFrame(
        {"LINEAR_NAME_FULL": ["Bloor St E"]},
        geometry=[LineString([(-79.386, 43.670), (-79.384, 43.670)])],
        crs="EPSG:4326",
    )
    cl_path = tmp_path / "cl.geojson"
    cl_gdf.to_file(cl_path, driver="GeoJSON")

    sig_path = tmp_path / "signals.csv"
    sig_path.write_text("px,audiblepedsignal\n42,1\n99,0\n", encoding="utf-8")

    osm_path = tmp_path / "overpass.json"
    osm_path.write_text(
        json.dumps(
            {
                "elements": [
                    {
                        "type": "way",
                        "id": 10,
                        "tags": {"highway": "steps", "indoor": "no"},
                        "geometry": [
                            {"lat": 43.6701, "lon": -79.3855},
                            {"lat": 43.6701, "lon": -79.3852},
                        ],
                    },
                    {
                        "type": "node",
                        "id": 1,
                        "lat": 43.6700,
                        "lon": -79.3860,
                    },
                    {
                        "type": "node",
                        "id": 2,
                        "lat": 43.6700,
                        "lon": -79.3850,
                    },
                    {
                        "type": "way",
                        "id": 20,
                        "tags": {"bridge": "yes"},
                        "nodes": [1, 2],
                    },
                    {
                        "type": "node",
                        "id": 3,
                        "lat": 43.6705,
                        "lon": -79.3855,
                        "tags": {"railway": "subway_entrance", "name": "St. Patrick"},
                    },
                ]
            }
        ),
        encoding="utf-8",
    )

    paths = RawSourcePaths(
        pedestrian_network=ped_path,
        centreline=cl_path,
        traffic_signals=sig_path,
        osm_json=osm_path,
        source_updated="2026-11-21",
    )
    bbox = BBox(min_lat=43.668, min_lng=-79.390, max_lat=43.672, max_lng=-79.380)

    bundle = load_raw_bundle(paths, [bbox])

    assert bundle.source_updated == "2026-11-21"
    assert len(bundle.pedestrian_segments) == 2
    assert abs(bundle.pedestrian_segments[0].coords[0][0] - 43.670) < 1e-4
    assert len(bundle.centreline_segments) == 1
    assert bundle.centreline_segments[0].linear_name_full == "Bloor St E"
    assert len(bundle.traffic_signals) == 2
    assert len(bundle.osm_steps) == 1
    assert len(bundle.osm_bridges) == 1
    assert bundle.osm_bridges[0].coords == ((43.6700, -79.3860), (43.6700, -79.3850))
    assert bundle.osm_subway_entrances == ((43.6705, -79.3855),)


def test_overpass_raises_when_all_endpoints_fail(tmp_path: Path) -> None:
    client = _FakeHttpClient(
        get_routes={},
        post_responder=lambda _url, _data: _FakeResponse(502, "Bad Gateway"),
    )
    bbox = BBox(min_lat=43.668, min_lng=-79.390, max_lat=43.672, max_lng=-79.380)

    with pytest.raises(RuntimeError, match="All Overpass endpoints failed"):
        fetch_osm_sources([bbox], raw_dir=tmp_path, http_client=client)

    assert len(client.post_calls) == len(OVERPASS_ENDPOINTS)
