import json
import math
from pathlib import Path
from typing import Any

import geopandas as gpd
import pytest
from shapely.geometry import LineString, MultiLineString, Point

from levelto_pipeline import BBox
from levelto_pipeline.fetch.sources import (
    OVERPASS_ENDPOINTS,
    RawSourcePaths,
    _select_ckan_resource,
    _split_large_bboxes,
    fetch_all_sources,
    fetch_open_toronto_sources,
    fetch_osm_sources,
    load_cached_source_paths,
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


def test_select_ckan_resource_skips_beacons_and_prefers_traffic_signals() -> None:
    package_without_csv = {
        "resources": [
            {
                "name": "traffic-beacon-4326.csv",
                "format": "CSV",
                "url": "https://example.org/traffic-beacon-4326.csv",
            },
            {
                "name": "traffic-beacon-2952.gpkg",
                "format": "GPKG",
                "url": "https://example.org/traffic-beacon-2952.gpkg",
            },
            {
                "name": "traffic-signal-2952.gpkg",
                "format": "GPKG",
                "url": "https://example.org/traffic-signal-2952.gpkg",
            },
            {
                "name": "traffic-signal-4326.gpkg",
                "format": "GPKG",
                "url": "https://example.org/traffic-signal-4326.gpkg",
            },
        ]
    }
    chosen_gpkg = _select_ckan_resource(
        package_without_csv,
        ("CSV", "GPKG", "JSON", "GEOJSON"),
        exclude_name_substrings=("beacon",),
        prefer_name_substrings=("traffic-signal", "traffic_signal", "signal"),
    )
    assert chosen_gpkg["name"] == "traffic-signal-4326.gpkg"

    package_with_csv = {
        "resources": [
            *package_without_csv["resources"],
            {
                "name": "other-metadata-4326.csv",
                "format": "CSV",
                "url": "https://example.org/other-metadata-4326.csv",
            },
            {
                "name": "traffic-signal-4326.csv",
                "format": "CSV",
                "url": "https://example.org/traffic-signal-4326.csv",
            },
        ]
    }
    chosen_csv = _select_ckan_resource(
        package_with_csv,
        ("CSV", "GPKG", "JSON", "GEOJSON"),
        exclude_name_substrings=("beacon",),
        prefer_name_substrings=("traffic-signal", "traffic_signal", "signal"),
    )
    assert chosen_csv["name"] == "traffic-signal-4326.csv"


def test_fetch_open_toronto_sources_invalidates_beacon_cache_and_reads_gpkg_signals(
    tmp_path: Path,
) -> None:
    ckan_base = "https://ckan0.cf.opendata.inter.prod-toronto.ca/api/3/action/package_show"
    ot_dir = tmp_path / "open_toronto"
    ot_dir.mkdir(parents=True)
    ped_geojson = json.dumps({"type": "FeatureCollection", "features": []})
    cl_geojson = json.dumps({"type": "FeatureCollection", "features": []})

    (ot_dir / "pedestrian_network.geojson").write_text(ped_geojson, encoding="utf-8")
    (ot_dir / "centreline.geojson").write_text(cl_geojson, encoding="utf-8")
    (ot_dir / "traffic_signals.csv").write_text("PX,AUDIBLEPEDSIGNAL\n1,0\n", encoding="utf-8")
    (ot_dir / "metadata.json").write_text(
        json.dumps(
            {
                "source_updated": "2026-11-01",
                "files": {
                    "pedestrian_network": "pedestrian_network.geojson",
                    "centreline": "centreline.geojson",
                    "traffic_signals": "traffic_signals.csv",
                },
                "resources": {
                    "traffic_signals": {
                        "url": "https://example.org/traffic-beacon-4326.csv",
                    }
                },
            }
        ),
        encoding="utf-8",
    )

    gpkg_source_path = tmp_path / "source_signals.gpkg"
    gpd.GeoDataFrame(
        {"PX": [1234, 5678], "AUDIBLEPEDSIGNAL": [1, 0]},
        geometry=[Point(-79.386, 43.670), Point(-79.385, 43.670)],
        crs="EPSG:4326",
    ).to_file(gpkg_source_path, driver="GPKG")
    signals_gpkg_bytes = gpkg_source_path.read_bytes()

    get_routes = {
        f"{ckan_base}?id=pedestrian-network": _FakeResponse(
            200,
            json.dumps(
                {
                    "success": True,
                    "result": {
                        "metadata_modified": "2026-11-20T00:00:00Z",
                        "resources": [
                            {
                                "name": "ped.geojson",
                                "format": "GeoJSON",
                                "url": "https://example.org/ped.geojson",
                            }
                        ],
                    },
                }
            ),
        ),
        f"{ckan_base}?id=toronto-centreline-tcl": _FakeResponse(
            200,
            json.dumps(
                {
                    "success": True,
                    "result": {
                        "metadata_modified": "2026-11-20T00:00:00Z",
                        "resources": [
                            {
                                "name": "cl.geojson",
                                "format": "GeoJSON",
                                "url": "https://example.org/cl.geojson",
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
                        "metadata_modified": "2026-11-21T00:00:00Z",
                        "resources": [
                            {
                                "name": "traffic-beacon-4326.csv",
                                "format": "CSV",
                                "url": "https://example.org/traffic-beacon-4326.csv",
                            },
                            {
                                "name": "traffic-signal-4326.gpkg",
                                "format": "GPKG",
                                "url": "https://example.org/traffic-signal-4326.gpkg",
                            },
                        ],
                    },
                }
            ),
        ),
        "https://example.org/ped.geojson": _FakeResponse(200, ped_geojson),
        "https://example.org/cl.geojson": _FakeResponse(200, cl_geojson),
        "https://example.org/traffic-signal-4326.gpkg": _FakeResponse(200, signals_gpkg_bytes),
    }

    client = _FakeHttpClient(
        get_routes=get_routes,
        post_responder=lambda _url, _data: _FakeResponse(500, "unused"),
    )
    ped, cl, sig, source_updated = fetch_open_toronto_sources(raw_dir=tmp_path, http_client=client)

    assert sig.name == "traffic_signals.gpkg"
    assert source_updated == "2026-11-21"
    assert "https://example.org/traffic-signal-4326.gpkg" in client.get_calls

    osm_path = tmp_path / "overpass.json"
    osm_path.write_text(json.dumps({"elements": []}), encoding="utf-8")
    bundle = load_raw_bundle(
        RawSourcePaths(
            pedestrian_network=ped,
            centreline=cl,
            traffic_signals=sig,
            osm_json=osm_path,
            source_updated=source_updated,
        ),
        [BBox(min_lat=43.668, min_lng=-79.390, max_lat=43.672, max_lng=-79.380)],
    )
    assert [(s.px, s.audible_ped_signal) for s in bundle.traffic_signals] == [
        (1234, 1),
        (5678, 0),
    ]

    # Subsequent warm call uses refreshed cache with zero HTTP calls.
    client.get_calls.clear()
    ped2, cl2, sig2, updated2 = fetch_open_toronto_sources(raw_dir=tmp_path, http_client=client)
    assert client.get_calls == []
    assert (ped2, cl2, sig2, updated2) == (ped, cl, sig, source_updated)


def test_load_raw_bundle_filters_excluded_centreline_feature_descs(tmp_path: Path) -> None:
    ped_gdf = gpd.GeoDataFrame(
        {"OBJECTID": [1], "SIDEWALK_DESCRIPTION": ["Sidewalk on both sides"]},
        geometry=[LineString([(-79.386, 43.670), (-79.384, 43.670)])],
        crs="EPSG:4326",
    )
    ped_path = tmp_path / "ped.geojson"
    ped_gdf.to_file(ped_path, driver="GeoJSON")

    rows = [
        ("Hydro Corridor", "Hydro Line", -79.386, 43.6701),
        ("Don River", "River", -79.386, 43.6702),
        ("Gardiner Expy", "Expressway", -79.386, 43.6703),
        ("CN Rail Corridor", "Major Railway", -79.386, 43.6704),
        ("Queen St W", "Major Arterial", -79.386, 43.6705),
        ("Elm Ave", "Local", -79.386, 43.6706),
        ("Beltline Trail", "Trail", -79.386, 43.6707),
    ]
    cl_gdf = gpd.GeoDataFrame(
        {
            "CENTRELINE_ID": list(range(1, len(rows) + 1)),
            "LINEAR_NAME_FULL": [name for name, _, _, _ in rows],
            "FEATURE_CODE_DESC": [desc for _, desc, _, _ in rows],
        },
        geometry=[LineString([(lng, lat), (lng + 0.001, lat)]) for _, _, lng, lat in rows],
        crs="EPSG:4326",
    )
    cl_path = tmp_path / "cl.geojson"
    cl_gdf.to_file(cl_path, driver="GeoJSON")

    sig_path = tmp_path / "signals.csv"
    sig_path.write_text("px,audiblepedsignal\n", encoding="utf-8")
    osm_path = tmp_path / "overpass.json"
    osm_path.write_text(json.dumps({"elements": []}), encoding="utf-8")

    bundle = load_raw_bundle(
        RawSourcePaths(
            pedestrian_network=ped_path,
            centreline=cl_path,
            traffic_signals=sig_path,
            osm_json=osm_path,
            source_updated="2026-11-21",
        ),
        [BBox(min_lat=43.668, min_lng=-79.390, max_lat=43.672, max_lng=-79.380)],
    )

    assert [seg.linear_name_full for seg in bundle.centreline_segments] == [
        "Queen St W",
        "Elm Ave",
        "Beltline Trail",
    ]


def test_fetch_osm_sources_rejects_http_200_error_remark_and_fails_over(tmp_path: Path) -> None:
    timeout_payload = {
        "version": 0.6,
        "remark": 'runtime error: Query timed out in "query" at line 3.',
        "elements": [],
    }
    valid_payload = {
        "elements": [
            {
                "type": "way",
                "id": 77,
                "tags": {"highway": "steps"},
                "geometry": [
                    {"lat": 43.670, "lon": -79.385},
                    {"lat": 43.671, "lon": -79.385},
                ],
            }
        ]
    }

    def post_responder(url: str, _data: Any) -> _FakeResponse:
        if url == OVERPASS_ENDPOINTS[0]:
            return _FakeResponse(200, json.dumps(timeout_payload))
        return _FakeResponse(200, json.dumps(valid_payload))

    client = _FakeHttpClient(get_routes={}, post_responder=post_responder)
    bbox = BBox(min_lat=43.668, min_lng=-79.390, max_lat=43.672, max_lng=-79.380)

    out_path = fetch_osm_sources([bbox], raw_dir=tmp_path, http_client=client)

    assert client.post_calls == [OVERPASS_ENDPOINTS[0], OVERPASS_ENDPOINTS[1]]
    saved = json.loads(out_path.read_text(encoding="utf-8"))
    assert len(saved["elements"]) == 1
    assert saved["elements"][0]["id"] == 77


def test_fetch_osm_sources_splits_citywide_bbox_merges_and_resolves_cached_paths(
    tmp_path: Path,
) -> None:
    city_bbox = BBox(min_lat=43.58, min_lng=-79.64, max_lat=43.86, max_lng=-79.11)
    chunks = _split_large_bboxes([city_bbox])
    expected_rows = math.ceil((city_bbox.max_lat - city_bbox.min_lat) / 0.14)
    expected_cols = math.ceil((city_bbox.max_lng - city_bbox.min_lng) / 0.20)
    assert len(chunks) == expected_rows * expected_cols
    assert len(chunks) > 1
    assert min(b.min_lat for b in chunks) == city_bbox.min_lat
    assert max(b.max_lat for b in chunks) == city_bbox.max_lat
    assert min(b.min_lng for b in chunks) == city_bbox.min_lng
    assert max(b.max_lng for b in chunks) == city_bbox.max_lng

    call_idx = 0
    seen_queries: list[str] = []

    def post_responder(_url: str, data: Any) -> _FakeResponse:
        nonlocal call_idx
        query_str = str(data["data"])
        seen_queries.append(query_str)
        if call_idx == 0:
            elements: list[dict[str, Any]] = [
                {"type": "way", "id": 1001, "tags": {"highway": "steps"}},
                {"type": "node", "lat": 43.65, "lon": -79.38},
            ]
        elif call_idx == 1:
            elements = [
                {"type": "way", "id": 1001, "tags": {"highway": "steps"}},
                {"type": "way", "id": 1002, "tags": {"bridge": "yes"}},
            ]
        elif call_idx == 2:
            elements = [
                {"type": "node", "id": 2001, "lat": 43.66, "lon": -79.39},
            ]
        else:
            elements = []
        call_idx += 1
        return _FakeResponse(200, json.dumps({"elements": elements}))

    client = _FakeHttpClient(get_routes={}, post_responder=post_responder)
    merged_path = fetch_osm_sources([city_bbox], raw_dir=tmp_path, http_client=client)

    assert len(client.post_calls) == len(chunks)
    assert all("[timeout:120]" in q for q in seen_queries)
    chunk_files = list((tmp_path / "osm").glob("chunk_*.json"))
    assert len(chunk_files) == len(chunks)

    merged_payload = json.loads(merged_path.read_text(encoding="utf-8"))
    assert len(merged_payload["elements"]) == 4
    assert [(el.get("type"), el.get("id")) for el in merged_payload["elements"]] == [
        ("way", 1001),
        ("node", None),
        ("way", 1002),
        ("node", 2001),
    ]

    # Set up Open Toronto cache files and verify load_cached_source_paths finds merged_path.
    ot_dir = tmp_path / "open_toronto"
    ot_dir.mkdir(parents=True)
    (ot_dir / "pedestrian_network.geojson").write_text("{}", encoding="utf-8")
    (ot_dir / "centreline.geojson").write_text("{}", encoding="utf-8")
    (ot_dir / "traffic_signals.gpkg").write_text("{}", encoding="utf-8")
    (ot_dir / "metadata.json").write_text(
        json.dumps(
            {
                "source_updated": "2026-11-21",
                "files": {
                    "pedestrian_network": "pedestrian_network.geojson",
                    "centreline": "centreline.geojson",
                    "traffic_signals": "traffic_signals.gpkg",
                },
            }
        ),
        encoding="utf-8",
    )

    cached_paths = load_cached_source_paths([city_bbox], raw_dir=tmp_path)
    assert cached_paths.osm_json == merged_path
    assert cached_paths.osm_json.is_file()

    # Subsequent fetch_osm_sources reuses merged cache with zero HTTP calls.
    client.post_calls.clear()
    assert fetch_osm_sources([city_bbox], raw_dir=tmp_path, http_client=client) == merged_path
    assert client.post_calls == []


def test_fetch_osm_sources_retries_transient_502_and_subsplits_failing_chunk(
    tmp_path: Path,
) -> None:
    # BBox splits into 2x1 = 2 chunks (lat span 0.20 > 0.14, lng span 0.10 <= 0.20).
    tall_bbox = BBox(min_lat=43.60, min_lng=-79.45, max_lat=43.80, max_lng=-79.35)
    chunks = _split_large_bboxes([tall_bbox])
    assert len(chunks) == 2

    first_chunk_attempts = 0
    subchunk_hits = 0

    def post_responder(url: str, data: Any) -> _FakeResponse:
        nonlocal first_chunk_attempts, subchunk_hits
        query_str = str(data["data"])
        if "[timeout:120]" in query_str and "43.598" in query_str:
            # First chunk: fail once with transient 502 on primary, succeed on retry.
            first_chunk_attempts += 1
            if first_chunk_attempts == 1 and url == OVERPASS_ENDPOINTS[0]:
                return _FakeResponse(502, "Bad Gateway")
            return _FakeResponse(
                200,
                json.dumps({"elements": [{"type": "way", "id": 501, "tags": {"bridge": "yes"}}]}),
            )
        if "[timeout:120]" in query_str:
            # Second chunk: fail on all mirrors to force 2x2 sub-split fallback.
            if url == OVERPASS_ENDPOINTS[2]:
                raise ConnectionError("NameResolutionError: Failed to resolve 'maps.mail.ru'")
            return _FakeResponse(502, "Overloaded")
        # Sub-chunks use [timeout:90]
        subchunk_hits += 1
        return _FakeResponse(
            200,
            json.dumps(
                {
                    "elements": [
                        {"type": "way", "id": 600 + subchunk_hits, "tags": {"highway": "steps"}},
                        {"type": "way", "id": 501, "tags": {"bridge": "yes"}},
                    ]
                }
            ),
        )

    client = _FakeHttpClient(get_routes={}, post_responder=post_responder)
    merged_path = fetch_osm_sources([tall_bbox], raw_dir=tmp_path, http_client=client)

    assert first_chunk_attempts == 2
    assert subchunk_hits == 4
    merged = json.loads(merged_path.read_text(encoding="utf-8"))
    ids = sorted(el["id"] for el in merged["elements"])
    assert ids == [501, 601, 602, 603, 604]
    # DNS error on third mirror must not retry twice (only 1 call for chunk 2).
    assert client.post_calls.count(OVERPASS_ENDPOINTS[2]) == 1
