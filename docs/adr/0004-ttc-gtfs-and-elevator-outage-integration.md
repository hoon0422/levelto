# TTC 정적 GTFS와 실시간 엘리베이터 장애는 공식 Open Toronto 데이터로 서버에서 조인 보강한다

`POST /api/routes/transit`가 반환하는 Google Routes API v2의 `Transit Leg`에 TTC 정적 휠체어 승하차 가능 여부, 중간 정류장, 역사 출입구(`Station Entrance`), 그리고 실시간 `Elevator Outage`를 서버에서 조인 보강한다. Toronto Open Data Awards 2026의 공식 데이터 출처 원칙을 지키기 위해 정적 데이터는 Open Toronto 공식 통합 GTFS(`merged-gtfs-ttc-routes-and-schedules` / `completegtfs.zip`)를, 실시간 장애는 공식 GTFS-RT 접근성 피드(`https://gtfsrt.ttc.ca/alerts/accessibility?format=binary`)를 단독 사용한다. Google Maps Platform Terms 3.2.3 준수를 위해 Google 응답은 캐시·저장하지 않고(`cache: "no-store"`), Open Toronto TTC 데이터만 서버 메모리에 캐시해 매 요청의 신선한 응답에 조인한다.

실측으로 확인된 TTC 공식 데이터의 치명적 버그 두 가지를 코드 계약으로 방어한다. 첫째, `completegtfs.zip`의 `location_type=1` 부모 역 114개 전부가 오류로 `wheelchair_boarding=1`로 표기돼 있어(비접근 5개 역 포함) 부모 행은 무시하고 반드시 `location_type=0` 승강장·정류장 행만 평가한다. 둘째, 실시간 GTFS-RT 피드는 엘리베이터·에스컬레이터를 모두 `ACCESSIBILITY_ISSUE`로만 내려주고 `Finch:` 장애에 `Jane and Finch`가, `Museum:` 장애에 `Aga Khan Park & Museum`이 같이 태그되는 부분 문자열 오매칭이 발생하므로 `header_text`의 `Elevator` 필터링과 `<Station>:` 접두사–`parent_station` 교차 검증을 강제한다.

`pipeline/`에서 `completegtfs.zip`을 경량 JSON(`ttc/manifest.json`, `ttc/stops.json`, `ttc/patterns.json`)으로 오프라인 전처리해 기존 `pedestrian-tiles` Supabase Storage 버킷의 `ttc/` 프리픽스에 올리고(`public/data/ttc/` 로컬 개발 폴백), 실시간 Protobuf는 무의존성 최소 wire 디코더로 2분 TTL 캐시한다. `location_type=2` 출입구는 계단 전용 출구가 섞여 있을 수 있어 `Walk Leg` 앵커를 바꾸지 않고 `TransitStopInfo.entrances` 메타데이터로만 노출한다.

## 검토한 대안

- **구형 `ttc-routes-and-schedules`(29MB) 및 `bustime.ttc.ca/gtfsrt/alerts` 사용**: 구형 GTFS는 `parent_station`·`location_type=2`가 없고 Greenwood 등 접근 가능 역 17개 승강장에 구버전 `wheelchair_boarding=2` 오탐이 있으며, 구형 RT 피드는 `stop_id` 누락과 32자 잘림이 있어 배제했다.
- **비공식 `alerts.ttc.ca/api/alerts/live-alerts` JSON 사용 또는 폴백 병행**: 구조화된 필드와 오매칭 0건의 장점이 있으나 Open Toronto 등재 및 SLA가 없어 어워드 공식 출처 원칙상 코드에서 제외했다.
- **전처리 TTC JSON을 Git 저장소에 커밋**: 콜드스타트 네트워크 호출은 없지만 약 6주 주기의 TTC 스케줄 갱신마다 코드 커밋·재배포가 필요하고 보행 타일의 Supabase Storage 아키텍처와 어긋난다.
- **`elevator_outage`를 `blocked`로 처리**: 실시간 알림 원문만으로는 단일 엘리베이터 전면 차단인지 Union/Bloor-Yonge 같은 복수 엘리베이터 역의 일부 출구 장애인지 판별할 수 없다. 무조건 차단하면 통과 가능한 대안까지 숨기므로 `partial`로 강등하되 같은 `partial` 내에서 후순위로 배치하고 원문 경고를 함께 노출한다.
- **`Walk Leg` 앵커를 최근접 `location_type=2` 출입구로 자동 변경**: `location_type=2` 행 중 계단 전용 출구와 엘리베이터 출구를 신뢰성 있게 분리할 수 없어 휠체어 이용자를 계단 출구로 유도할 위험이 있다.

## Consequences

- `TransitLeg.accessibility`는 `"accessible" | "not_accessible" | "elevator_outage" | "unknown"` 4상태를 가지며, `not_accessible`은 후보를 `blocked`로, `elevator_outage`는 `partial`(같은 등급 내 후순위)로 분류한다.
- 실시간 GTFS-RT 조회·파싱이 실패하면 빈 장애 목록으로 가정하지 않고 `parent_station`을 가진 정류장(지하철·LRT·역사 내 터미널)의 접근성을 `"unknown"`으로 fail-safe한다(이미 정적으로 `"not_accessible"`인 경우는 유지).
- 에스컬레이터 알림은 1차에서 제외해 휠체어 이용자 오경고를 방지한다.
- 버스/스트리트카 분기 패턴이 모호할 때는 `intermediateStops`를 추측하지 않고 생략(`undefined`)한다.
