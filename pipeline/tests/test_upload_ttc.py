import importlib.util
from pathlib import Path
from types import ModuleType
from typing import Any

import pytest
import requests

_SCRIPT_PATH = Path(__file__).resolve().parents[1] / "scripts" / "upload_ttc.py"


def _load_upload_ttc() -> ModuleType:
    spec = importlib.util.spec_from_file_location("upload_ttc", _SCRIPT_PATH)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class _FakeStorageResponse:
    def __init__(self, status_code: int, text: str = "") -> None:
        self.status_code = status_code
        self.text = text

    @property
    def ok(self) -> bool:
        return 200 <= self.status_code < 400


class _FakeStorageSession:
    def __init__(self, responder: Any) -> None:
        self._responder = responder
        self.calls: list[dict[str, Any]] = []

    def request(self, method: str, url: str, **kwargs: Any) -> _FakeStorageResponse:
        call = {"method": method, "url": url, **kwargs}
        self.calls.append(call)
        return self._responder(method, url, kwargs)


def _create_ttc_dir(base: Path) -> Path:
    ttc_dir = base / "ttc"
    ttc_dir.mkdir(parents=True, exist_ok=True)
    (ttc_dir / "stops.json").write_text(
        '{"schemaVersion":1,"parents":{},"stops":{}}', encoding="utf-8"
    )
    (ttc_dir / "patterns.json").write_text('{"schemaVersion":1,"routes":{}}', encoding="utf-8")
    (ttc_dir / "manifest.json").write_text('{"schemaVersion":1}', encoding="utf-8")
    return ttc_dir


def test_upload_ttc_bundle_uploads_data_files_before_manifest_with_cache_control(
    tmp_path: Path,
) -> None:
    upload_ttc = _load_upload_ttc()
    ttc_dir = _create_ttc_dir(tmp_path)
    session = _FakeStorageSession(lambda _m, _u, _kw: _FakeStorageResponse(200, '{"Key":"ok"}'))

    uploaded = upload_ttc.upload_ttc_bundle(
        session,
        "https://proj.supabase.co",
        ttc_dir,
        retry_delay_s=0.0,
    )

    assert uploaded == ["ttc/stops.json", "ttc/patterns.json", "ttc/manifest.json"]
    assert [c["url"] for c in session.calls] == [
        "https://proj.supabase.co/storage/v1/object/pedestrian-tiles/ttc/stops.json",
        "https://proj.supabase.co/storage/v1/object/pedestrian-tiles/ttc/patterns.json",
        "https://proj.supabase.co/storage/v1/object/pedestrian-tiles/ttc/manifest.json",
    ]
    assert [c["headers"]["cache-control"] for c in session.calls] == ["3600", "3600", "60"]
    assert all(c["headers"]["x-upsert"] == "true" for c in session.calls)
    assert all(c["headers"]["Content-Type"] == "application/json" for c in session.calls)
    assert all(c["method"] == "POST" for c in session.calls)


def test_upload_ttc_bundle_skips_manifest_when_patterns_or_stops_fail(
    tmp_path: Path,
) -> None:
    upload_ttc = _load_upload_ttc()
    ttc_dir = _create_ttc_dir(tmp_path)

    def fail_patterns(_method: str, url: str, _kwargs: dict[str, Any]) -> _FakeStorageResponse:
        if url.endswith("/ttc/patterns.json"):
            return _FakeStorageResponse(400, "Bad Request")
        return _FakeStorageResponse(200, "ok")

    session = _FakeStorageSession(fail_patterns)
    with pytest.raises(RuntimeError, match="ttc/patterns.json"):
        upload_ttc.upload_ttc_bundle(
            session,
            "https://proj.supabase.co",
            ttc_dir,
            retry_delay_s=0.0,
        )

    urls = [c["url"] for c in session.calls]
    assert not any(u.endswith("/ttc/manifest.json") for u in urls)


def test_upload_ttc_bundle_retries_transient_errors_and_validates_missing_files(
    tmp_path: Path,
) -> None:
    upload_ttc = _load_upload_ttc()

    # Missing manifest.json aborts before any HTTP call
    incomplete_dir = tmp_path / "incomplete"
    incomplete_dir.mkdir()
    (incomplete_dir / "stops.json").write_text("{}", encoding="utf-8")
    (incomplete_dir / "patterns.json").write_text("{}", encoding="utf-8")

    session = _FakeStorageSession(lambda _m, _u, _kw: _FakeStorageResponse(200, "ok"))
    with pytest.raises(RuntimeError, match="manifest.json"):
        upload_ttc.upload_ttc_bundle(session, "https://proj.supabase.co", incomplete_dir)
    assert session.calls == []

    # Transient RequestException and 503 on stops.json recover on retry
    ttc_dir = _create_ttc_dir(tmp_path)
    attempts = 0

    def flaky_responder(_method: str, url: str, _kwargs: dict[str, Any]) -> _FakeStorageResponse:
        nonlocal attempts
        if url.endswith("/ttc/stops.json"):
            attempts += 1
            if attempts == 1:
                raise requests.ConnectionError("transient reset")
            if attempts == 2:
                return _FakeStorageResponse(503, "Service Unavailable")
        return _FakeStorageResponse(200, "ok")

    retry_session = _FakeStorageSession(flaky_responder)
    uploaded = upload_ttc.upload_ttc_bundle(
        retry_session,
        "https://proj.supabase.co",
        ttc_dir,
        retry_delay_s=0.0,
    )
    assert attempts == 3
    assert uploaded == ["ttc/stops.json", "ttc/patterns.json", "ttc/manifest.json"]


def test_upload_ttc_main_reads_env_and_uploads(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    upload_ttc = _load_upload_ttc()
    ttc_dir = _create_ttc_dir(tmp_path)

    class _ContextFakeSession(_FakeStorageSession):
        def __enter__(self) -> "_ContextFakeSession":
            return self

        def __exit__(self, *_args: object) -> None:
            return None

    created: list[_ContextFakeSession] = []

    def fake_factory(_key: str) -> _ContextFakeSession:
        sess = _ContextFakeSession(lambda _m, _u, _kw: _FakeStorageResponse(200, "ok"))
        created.append(sess)
        return sess

    monkeypatch.setenv("NEXT_PUBLIC_SUPABASE_URL", "https://proj.supabase.co/")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "test-service-key")

    upload_ttc.main([str(ttc_dir)], session_factory=fake_factory)

    assert len(created) == 1
    assert [c["url"] for c in created[0].calls] == [
        "https://proj.supabase.co/storage/v1/object/pedestrian-tiles/ttc/stops.json",
        "https://proj.supabase.co/storage/v1/object/pedestrian-tiles/ttc/patterns.json",
        "https://proj.supabase.co/storage/v1/object/pedestrian-tiles/ttc/manifest.json",
    ]
