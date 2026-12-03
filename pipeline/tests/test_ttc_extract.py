import json
import zipfile
from pathlib import Path
from typing import Any

import pytest

from levelto_pipeline.fetch.sources import CKAN_PACKAGE_SHOW_URL
from levelto_pipeline.ttc.__main__ import build_parser, run_cli
from levelto_pipeline.ttc.extract import extract_ttc_gtfs, normalize_stop_name
from levelto_pipeline.ttc.fetch import (
    TTC_GTFS_PACKAGE_SLUG,
    TTC_GTFS_RESOURCE_ID,
    fetch_ttc_gtfs,
    load_cached_ttc_gtfs,
)


def _write_gtfs_zip(zip_path: Path, tables: dict[str, str]) -> Path:
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for filename, content in tables.items():
            zf.writestr(filename, content)
    return zip_path


def test_extract_stops_ignores_parent_wheelchair_boarding_and_preserves_stop_values(
    tmp_path: Path,
) -> None:
    # ADR-0004 Bug #1: location_type=1 parents in completegtfs.zip all have
    # wheelchair_boarding=1 even for inaccessible stations like College.
    stops_csv = (
        "stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station,wheelchair_boarding\n"
        "PARENT_COL,College Station,43.661389,-79.383056,1,,1\n"
        "PLAT_COL_NB,College Station - Northbound Platform,43.661400,-79.383100,0,PARENT_COL,2\n"
        "PLAT_COL_SB,College Station - Southbound Platform,43.661350,-79.383000,0,PARENT_COL,2\n"
        "BUS_STOP_1,Yonge St & Bloor St West,43.670100,-79.386500,, ,1\n"
        "BUS_STOP_2,Queen St at Bay St,43.652000,-79.381000,0,,\n"
    )
    zip_path = _write_gtfs_zip(
        tmp_path / "completegtfs.zip",
        {
            "stops.txt": stops_csv,
            "routes.txt": "route_id,route_short_name,route_long_name,route_type\n",
            "trips.txt": "route_id,service_id,trip_id,trip_headsign,direction_id\n",
            "stop_times.txt": "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n",
        },
    )
    out_dir = tmp_path / "out"

    extract_ttc_gtfs(zip_path, out_dir)

    stops_data = json.loads((out_dir / "stops.json").read_text(encoding="utf-8"))
    assert stops_data["schemaVersion"] == 1

    # Parent must NEVER store wheelchairBoarding
    assert set(stops_data["parents"].keys()) == {"PARENT_COL"}
    parent = stops_data["parents"]["PARENT_COL"]
    assert "wheelchairBoarding" not in parent
    assert "wheelchair_boarding" not in parent
    assert parent == {
        "name": "College Station",
        "normalizedName": "college",
        "lat": 43.661389,
        "lng": -79.383056,
        "entrances": [],
    }

    # Platforms and surface stops preserve location_type=0 wheelchairBoarding
    assert stops_data["stops"]["PLAT_COL_NB"] == {
        "name": "College Station - Northbound Platform",
        "normalizedName": "college",
        "lat": 43.6614,
        "lng": -79.3831,
        "wheelchairBoarding": 2,
        "parentStationId": "PARENT_COL",
    }
    assert stops_data["stops"]["BUS_STOP_1"] == {
        "name": "Yonge St & Bloor St West",
        "normalizedName": "yonge st and bloor st west",
        "lat": 43.6701,
        "lng": -79.3865,
        "wheelchairBoarding": 1,
    }
    assert stops_data["stops"]["BUS_STOP_2"]["wheelchairBoarding"] == 0
    assert "parentStationId" not in stops_data["stops"]["BUS_STOP_2"]


def test_extract_entrances_filters_generic_dedups_and_excludes_location_type_3(
    tmp_path: Path,
) -> None:
    # Include an entrance BEFORE its parent row to verify row-order independence.
    stops_csv = (
        "stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station,wheelchair_boarding\n"
        "ENT_EARLY,Yonge St - East Side,43.670812,-79.386114,2,PARENT_BY,1\n"
        "ENT_DUP,Yonge St - East Side,43.670814,-79.386111,2,PARENT_BY,0\n"
        "ENT_STAIR,Bloor St W - South Side,43.670600,-79.386500,2,PARENT_BY,2\n"
        "ENT_GENERIC_1,Entrance,43.670700,-79.386200,2,PARENT_BY,1\n"
        "ENT_GENERIC_2,EXIT,43.670700,-79.386200,2,PARENT_BY,1\n"
        "ENT_GENERIC_3,Entrance/Exit,43.670700,-79.386200,2,PARENT_BY,1\n"
        "ENT_GENERIC_4,exit/entrance,43.670700,-79.386200,2,PARENT_BY,1\n"
        "ENT_ZERO_COORD,Valid Name Bad Coords,0.0,0.0,2,PARENT_BY,1\n"
        "ENT_NO_PARENT,Orphan Entrance,43.670500,-79.386000,2,,1\n"
        "ENT_UNKNOWN_PARENT,Ghost Entrance,43.670500,-79.386000,2,NO_SUCH_PARENT,1\n"
        "NODE_3,Concourse Node,43.670800,-79.386100,3,PARENT_BY,1\n"
        "PARENT_BY,Bloor-Yonge Station,43.670900,-79.385700,1,,1\n"
    )
    zip_path = _write_gtfs_zip(
        tmp_path / "completegtfs.zip",
        {
            "stops.txt": stops_csv,
            "routes.txt": "route_id,route_short_name,route_long_name,route_type\n",
            "trips.txt": "route_id,service_id,trip_id,trip_headsign,direction_id\n",
            "stop_times.txt": "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n",
        },
    )
    out_dir = tmp_path / "out"

    extract_ttc_gtfs(zip_path, out_dir)

    stops_data = json.loads((out_dir / "stops.json").read_text(encoding="utf-8"))
    # location_type=3 must not appear in stops or parents or entrances
    assert "NODE_3" not in stops_data["stops"]
    assert "NODE_3" not in stops_data["parents"]
    assert "ENT_EARLY" not in stops_data["stops"]

    entrances = stops_data["parents"]["PARENT_BY"]["entrances"]
    assert entrances == [
        {
            "name": "Yonge St - East Side",
            "lat": 43.670812,
            "lng": -79.386114,
            "wheelchairBoarding": 1,
        },
        {
            "name": "Bloor St W - South Side",
            "lat": 43.6706,
            "lng": -79.3865,
            "wheelchairBoarding": 2,
        },
    ]


def test_extract_patterns_dedups_orders_longest_first_and_writes_manifest(
    tmp_path: Path,
) -> None:
    stops_csv = (
        "stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station,wheelchair_boarding\n"
        "P_UNION,Union Station,43.6456,-79.3806,1,,1\n"
        "P_COL,College Station,43.6614,-79.3831,1,,1\n"
        "P_FINCH,Finch Station,43.7805,-79.4150,1,,1\n"
        "S_UNION_N,Union Station - NB Platform,43.6456,-79.3806,0,P_UNION,1\n"
        "S_COL_N,College Station - NB Platform,43.6614,-79.3831,0,P_COL,2\n"
        "S_FINCH_N,Finch Station - NB Platform,43.7805,-79.4150,0,P_FINCH,1\n"
        "E_UNION_1,Front St W - South,43.6455,-79.3807,2,P_UNION,1\n"
        "BUS_A,Eglinton Ave at Yonge,43.7066,-79.3983,0,,2\n"
        "BUS_B,Eglinton Ave at Avenue,43.7042,-79.4080,0,,1\n"
        "BUS_C,Eglinton Ave at Bathurst,43.7010,-79.4200,0,,1\n"
    )
    routes_csv = (
        "route_id,route_short_name,route_long_name,route_type\n"
        "R1,1,Line 1 (Yonge-University),1\n"
        "R32,32,Eglinton West,3\n"
    )
    trips_csv = (
        "route_id,service_id,trip_id,trip_headsign,direction_id\n"
        "R1,SVC,T_L1_FULL_1,Line 1 (Yonge-University) towards Finch,0\n"
        "R1,SVC,T_L1_FULL_2,Line 1 towards Finch Express,0\n"
        "R1,SVC,T_L1_SHORT,Line 1 towards College,0\n"
        "R32,SVC,T_32_WB,32A Westbound towards Renforth,\n"
    )
    # Intentionally interleave trips and put stop_sequence out of order.
    stop_times_csv = (
        "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"
        "T_L1_FULL_1,08:04:00,08:04:00,S_FINCH_N,3\n"
        "T_32_WB,09:00:00,09:00:00,BUS_A,1\n"
        "T_L1_FULL_1,08:00:00,08:00:00,S_UNION_N,1\n"
        "T_L1_FULL_2,08:10:00,08:10:00,S_UNION_N,1\n"
        "T_L1_SHORT,08:20:00,08:20:00,S_UNION_N,1\n"
        "T_L1_FULL_1,08:02:00,08:02:00,S_COL_N,2\n"
        "T_L1_FULL_2,08:12:00,08:12:00,S_COL_N,2\n"
        "T_L1_FULL_2,08:14:00,08:14:00,S_FINCH_N,3\n"
        "T_L1_SHORT,08:22:00,08:22:00,S_COL_N,2\n"
        "T_32_WB,09:05:00,09:05:00,BUS_B,2\n"
        "T_32_WB,09:10:00,09:10:00,BUS_C,3\n"
    )
    feed_info_csv = (
        "feed_publisher_name,feed_publisher_url,feed_lang,feed_start_date,feed_end_date,feed_version\n"
        "TTC,https://www.ttc.ca,en,20261115,20261226,2026.11\n"
    )
    zip_path = _write_gtfs_zip(
        tmp_path / "completegtfs.zip",
        {
            "stops.txt": stops_csv,
            "routes.txt": routes_csv,
            "trips.txt": trips_csv,
            "stop_times.txt": stop_times_csv,
            "feed_info.txt": feed_info_csv,
        },
    )
    out_dir = tmp_path / "out"

    extract_ttc_gtfs(zip_path, out_dir)

    patterns_data = json.loads((out_dir / "patterns.json").read_text(encoding="utf-8"))
    assert patterns_data["schemaVersion"] == 1
    assert patterns_data["routes"]["1"] == {
        "routeType": 1,
        "routeLongName": "Line 1 (Yonge-University)",
        "patterns": [
            {
                "directionId": 0,
                "headsigns": [
                    "Line 1 (Yonge-University) towards Finch",
                    "Line 1 towards Finch Express",
                ],
                "stopIds": ["S_UNION_N", "S_COL_N", "S_FINCH_N"],
            },
            {
                "directionId": 0,
                "headsigns": ["Line 1 towards College"],
                "stopIds": ["S_UNION_N", "S_COL_N"],
            },
        ],
    }
    assert patterns_data["routes"]["32"] == {
        "routeType": 3,
        "routeLongName": "Eglinton West",
        "patterns": [
            {
                "directionId": None,
                "headsigns": ["32A Westbound towards Renforth"],
                "stopIds": ["BUS_A", "BUS_B", "BUS_C"],
            }
        ],
    }

    manifest = json.loads((out_dir / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["schemaVersion"] == 1
    assert isinstance(manifest["generatedAt"], str) and manifest["generatedAt"].endswith("Z")
    assert manifest["feedVersion"] == "2026.11"
    assert manifest["feedStartDate"] == "2026-11-15"
    assert manifest["feedEndDate"] == "2026-12-26"
    assert manifest["counts"] == {
        "parents": 3,
        "stops": 6,
        "entrances": 1,
        "routes": 2,
        "patterns": 3,
        # Only S_COL_N is a subway platform (routeType=1) with wheelchairBoarding=2;
        # BUS_A (routeType=3, wheelchairBoarding=2) is NOT counted here.
        "subwayInaccessibleStops": 1,
    }


def test_extract_manifest_falls_back_to_calendar_dates_when_feed_info_missing(
    tmp_path: Path,
) -> None:
    zip_path = _write_gtfs_zip(
        tmp_path / "completegtfs.zip",
        {
            "stops.txt": (
                "stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station,wheelchair_boarding\n"
                "S1,Stop 1,43.65,-79.38,0,,1\n"
            ),
            "routes.txt": (
                "route_id,route_short_name,route_long_name,route_type\nR5,5,Avenue Rd,3\n"
            ),
            "trips.txt": (
                "route_id,service_id,trip_id,trip_headsign,direction_id\nR5,WKD,T1,North,0\n"
            ),
            "stop_times.txt": (
                "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"
                "T1,08:00:00,08:00:00,S1,1\n"
            ),
            "calendar.txt": (
                "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,"
                "start_date,end_date\n"
                "WKD,1,1,1,1,1,0,0,20261101,20261215\n"
                "SAT,0,0,0,0,0,1,0,20261107,20261220\n"
            ),
        },
    )
    out_dir = tmp_path / "out"

    extract_ttc_gtfs(zip_path, out_dir)

    manifest = json.loads((out_dir / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["feedVersion"] is None
    assert manifest["feedStartDate"] == "2026-11-01"
    assert manifest["feedEndDate"] == "2026-12-20"


class _FakeHttpResponse:
    def __init__(self, status_code: int, body: bytes | str) -> None:
        self.status_code = status_code
        self.content = body.encode("utf-8") if isinstance(body, str) else body

    @property
    def text(self) -> str:
        return self.content.decode("utf-8")

    def json(self) -> Any:
        return json.loads(self.text)


class _FakeHttpClient:
    def __init__(self, routes: dict[str, _FakeHttpResponse]) -> None:
        self.routes = routes
        self.calls: list[str] = []

    def get(
        self,
        url: str,
        *,
        params: dict[str, str] | None = None,
        timeout: float = 60.0,
    ) -> _FakeHttpResponse:
        del timeout
        key = f"{url}?id={params['id']}" if params and "id" in params else url
        self.calls.append(key)
        return self.routes[key]

    def post(
        self,
        url: str,
        *,
        data: dict[str, str] | str | None = None,
        timeout: float = 90.0,
    ) -> _FakeHttpResponse:
        raise AssertionError(f"Unexpected POST to {url}: {data!r} (timeout={timeout})")


def test_fetch_ttc_gtfs_downloads_official_completegtfs_caches_and_refreshes(
    tmp_path: Path,
) -> None:
    zip_v1 = _write_gtfs_zip(tmp_path / "src_v1.zip", {"stops.txt": "stop_id\n"})
    zip_v2 = _write_gtfs_zip(tmp_path / "src_v2.zip", {"stops.txt": "stop_id\nS2\n"})
    v1_bytes = zip_v1.read_bytes()
    v2_bytes = zip_v2.read_bytes()

    ckan_key = f"{CKAN_PACKAGE_SHOW_URL}?id={TTC_GTFS_PACKAGE_SLUG}"
    download_url = (
        "https://ckan0.cf.opendata.inter.prod-toronto.ca/dataset/merged-gtfs/completegtfs.zip"
    )
    package_payload = {
        "success": True,
        "result": {
            "id": "b811ead4-6eaf-4adb-8408-d389fb5a069c",
            "metadata_modified": "2026-11-25T00:00:00Z",
            "resources": [
                {
                    "id": "other-resource-id",
                    "name": "readme.txt",
                    "format": "TXT",
                    "url": "https://example.org/readme.txt",
                },
                {
                    "id": TTC_GTFS_RESOURCE_ID,
                    "name": "completegtfs.zip",
                    "format": "ZIP",
                    "url": download_url,
                    "last_modified": "2026-11-24T12:00:00",
                },
            ],
        },
    }
    client = _FakeHttpClient(
        {
            ckan_key: _FakeHttpResponse(200, json.dumps(package_payload)),
            download_url: _FakeHttpResponse(200, v1_bytes),
        }
    )

    raw_dir = tmp_path / "raw"
    cached_path = fetch_ttc_gtfs(raw_dir=raw_dir, http_client=client)

    assert cached_path == raw_dir / "ttc" / "completegtfs.zip"
    assert cached_path.read_bytes() == v1_bytes
    assert client.calls == [ckan_key, download_url]
    assert all(
        "ttc-routes-and-schedules" not in call or "merged-gtfs" in call for call in client.calls
    )

    # Warm cache makes zero HTTP calls
    client.calls.clear()
    assert fetch_ttc_gtfs(raw_dir=raw_dir, http_client=client) == cached_path
    assert client.calls == []
    assert load_cached_ttc_gtfs(raw_dir=raw_dir) == cached_path

    # force_refresh=True re-downloads
    client.routes[download_url] = _FakeHttpResponse(200, v2_bytes)
    refreshed_path = fetch_ttc_gtfs(raw_dir=raw_dir, http_client=client, force_refresh=True)
    assert refreshed_path.read_bytes() == v2_bytes
    assert client.calls == [ckan_key, download_url]


def test_fetch_ttc_gtfs_rejects_missing_completegtfs_resource_and_missing_cache(
    tmp_path: Path,
) -> None:
    ckan_key = f"{CKAN_PACKAGE_SHOW_URL}?id={TTC_GTFS_PACKAGE_SLUG}"
    client = _FakeHttpClient(
        {
            ckan_key: _FakeHttpResponse(
                200,
                json.dumps(
                    {
                        "success": True,
                        "result": {
                            "resources": [
                                {
                                    "id": "wrong-id",
                                    "name": "legacy.zip",
                                    "format": "ZIP",
                                    "url": "https://example.org/legacy.zip",
                                }
                            ]
                        },
                    }
                ),
            )
        }
    )

    with pytest.raises(RuntimeError, match="completegtfs"):
        fetch_ttc_gtfs(raw_dir=tmp_path / "raw", http_client=client)

    with pytest.raises(FileNotFoundError):
        load_cached_ttc_gtfs(raw_dir=tmp_path / "empty_raw")


def test_ttc_cli_supports_gtfs_zip_skip_fetch_force_refresh_and_out_dir(
    tmp_path: Path,
) -> None:
    zip_path = _write_gtfs_zip(
        tmp_path / "local.zip",
        {
            "stops.txt": (
                "stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station,wheelchair_boarding\n"
                "S1,Stop 1,43.65,-79.38,0,,1\n"
            ),
            "routes.txt": "route_id,route_short_name,route_long_name,route_type\nR1,1,Line 1,1\n",
            "trips.txt": (
                "route_id,service_id,trip_id,trip_headsign,direction_id\nR1,SVC,T1,Finch,0\n"
            ),
            "stop_times.txt": (
                "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"
                "T1,08:00:00,08:00:00,S1,1\n"
            ),
        },
    )

    # 1. --gtfs-zip skips fetcher and writes to --out-dir
    out_direct = tmp_path / "out_direct"
    fetch_calls: list[dict[str, Any]] = []

    def fake_fetcher(*, raw_dir: Path, force_refresh: bool = False) -> Path:
        fetch_calls.append({"raw_dir": raw_dir, "force_refresh": force_refresh})
        return zip_path

    run_cli(
        ["--gtfs-zip", str(zip_path), "--out-dir", str(out_direct)],
        source_fetcher=fake_fetcher,
    )
    assert fetch_calls == []
    assert (out_direct / "stops.json").is_file()
    assert (out_direct / "patterns.json").is_file()
    assert (out_direct / "manifest.json").is_file()

    # 2. --force-refresh forwards force_refresh=True and --raw-dir
    raw_dir = tmp_path / "raw"
    out_fetched = tmp_path / "out_fetched"
    run_cli(
        [
            "--raw-dir",
            str(raw_dir),
            "--out-dir",
            str(out_fetched),
            "--force-refresh",
        ],
        source_fetcher=fake_fetcher,
    )
    assert fetch_calls == [{"raw_dir": raw_dir, "force_refresh": True}]
    assert (out_fetched / "manifest.json").is_file()

    # 3. --skip-fetch fails when raw_dir/ttc/completegtfs.zip is absent, succeeds when present
    with pytest.raises(FileNotFoundError):
        run_cli(["--raw-dir", str(raw_dir), "--out-dir", str(tmp_path / "o3"), "--skip-fetch"])

    (raw_dir / "ttc").mkdir(parents=True)
    (raw_dir / "ttc" / "completegtfs.zip").write_bytes(zip_path.read_bytes())
    out_cached = tmp_path / "out_cached"
    run_cli(["--raw-dir", str(raw_dir), "--out-dir", str(out_cached), "--skip-fetch"])
    assert (out_cached / "manifest.json").is_file()

    # 4. Conflicting flags fail parser validation
    with pytest.raises(SystemExit):
        build_parser().parse_args(["--force-refresh", "--skip-fetch"])
    with pytest.raises(SystemExit):
        build_parser().parse_args(["--gtfs-zip", str(zip_path), "--force-refresh"])


def test_normalize_stop_name_strips_line_and_stacked_platform_modifiers() -> None:
    assert normalize_stop_name("Spadina Station - Line 1 Northbound Platform") == "spadina"
    assert (
        normalize_stop_name(
            "Union Station - Line 1 Subway Northbound Platform Towards Vaughan Metropolitan Centre"
        )
        == "union"
    )
    assert normalize_stop_name("Bloor-Yonge Station - Line 2 Eastbound Platform") == "bloor yonge"
