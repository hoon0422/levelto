# 1km 이상 하이브리드 경로는 서버 Transit 프록시와 순수 조합 함수로 나누고, 도보만 보행망으로 대체한다

> **부분 대체(Partially superseded)**: 1,000m 이상에서 도보 전용 경로를 함께 계산·노출하는 정책과 3,000m 도보 폴백 상한 제거는 [ADR-0005](0005-walk-option-alongside-hybrid-transit.md)로 대체되었다.

출발지–도착지 직선거리(haversine)가 1,000m 이상이면 Google Routes API v2(`computeRoutes`, `TRANSIT`, `LESS_WALKING`, `computeAlternativeRoutes: true`)로 최대 3개 대중교통 후보를 받은 뒤, 각 후보의 도보 구간(Walk Leg)을 LevelTO의 `routeWalk`로 대체한다. 1,000m 미만은 Google API를 호출하지 않고 기존 `routeWalk`만 실행한다. ([0001-scope.md](0001-scope.md)의 1차 도보 전용 범위에서 하이브리드 라우팅으로 확장한 결정이다.)

구현은 **두 계층**으로 분리한다. 서버 Route Handler(`POST /api/routes/transit`)는 API 키·일일/월간 할당량(`300/day, 9000/month`)·최소 `X-Goog-FieldMask`·`cache: "no-store"`를 보호하며 정규화된 대중교통 후보만 반환하고, 하이브리드 조합 로직(`src/lib/routing/`)은 `TransitProvider`와 `TileSource`를 주입받는 환경 무관 순수 비동기 함수로 둔다. 이렇게 하면 백엔드 테스트에서 바로 실행할 수 있으면서, 프론트엔드 연동 시 브라우저의 공유 `TileSource` 캐시([ADR-0002](0002-lazy-tile-loading-in-astar.md))도 그대로 유지할 수 있다.

도보 구간 대체에는 두 가지 경계 정책을 둔다. 앞뒤가 모두 `Transit Leg`이고 직선거리 100m 미만인 환승은 역사 내 환승으로 간주해 야외 보행망으로 대체하지 않고 Google 원본을 미검증(`INDOOR_TRANSFER`)으로 유지한다. `routeWalk`가 실패할 때는 데이터 커버리지 한계(`OUT_OF_COVERAGE`, `DISCONNECTED`)만 Google 원본 도보로 경고 포함 부분 폴백하고, 실제 경사 한도 초과(`UNROUTABLE_UNDER_PRESET`)는 진단 정보(`minRequiredGradePct`)와 함께 차단(`blocked`) 상태로 명시한다.

## 검토한 대안

- **단일 서버 엔드포인트에서 타일 로딩과 `routeWalk`까지 일괄 실행**: 프론트 호출은 1회로 단순해지지만, 서버리스 인스턴스마다 Supabase Storage에서 정적 타일을 다시 받아야 해 정적 타일 + 클라이언트 캐시 아키텍처와 어긋난다.
- **실제 도보 거리 기준 1km 분기**: 타일 커버리지 밖에서는 거리 측정 자체가 불가능하고, 대중교통을 쓸 장거리 요청에서도 불필요한 타일 로드가 선행된다.
- **모든 `routeWalk` 실패를 동일하게 Google 폴백 처리**: 경사 한도를 넘어 실제로 통과할 수 없는 구간이 단순 커버리지 부족과 섞여 휠체어 이용자에게 안전하지 않은 경로를 노출하게 된다.

## Consequences

- Google Routes API v2는 역·차량의 휠체어 접근성 정보를 제공하지 않으므로 v1에서 모든 `Transit Leg`는 `accessibility: "unknown"`으로 표시한다.
- 휠체어 도보 시간으로 대체하면 원래 배차와의 접속이 달라질 수 있지만, v1은 Google 원본 대기시간을 보존한 추정 총 소요시간만 계산하고 실시간 배차 재조정은 하지 않는다.
- 후보 정렬은 `accessible` → `partial` → `blocked` 순으로 두고, 같은 등급 안에서는 `STAIR_SUSPECTED`가 없는 후보를 총 소요시간보다 우선한다(`durationSec`에 계단 벌점이 빠지기 때문).
- 1,000m 이상에서 대중교통 경로가 없거나 Google API가 실패한 경우, 직선거리 3,000m 이하일 때만 `routeWalk` 도보 폴백을 실행하고 초과 시 `unavailable`을 반환해 장거리 타일 폭주를 막는다.
