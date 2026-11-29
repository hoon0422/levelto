# 도보 경로 탐색 (`routeWalk`) v1 명세

합의일: 2026-11-27. 구현 전 합의 문서이며, 결정 과정은 [decisions.md](decisions.md)에 있다. 담당: Dev A. 소비자: Dev B (UI, TTC 하이브리드). 입력 타일의 형식과 생성 규칙은 [파이프라인 명세](pipeline-spec.md)에 있다.
용어는 [GLOSSARY.md](../../GLOSSARY.md)를, 경사와 계단 정책의 근거는 [ADR-0001](../adr/0001-grade-limit-and-stairs-policy.md)을 따른다.

## 1. 범위

- **포함**: 타일 소스(`TileSource`), `routeWalk`.
- **v1 제외**: 장벽(공사, 사용자 제보), `edgesNear`.

## 2. 함수 계약

```ts
// src/lib/tiles
interface TileSource {
  index: TileIndex;
  getTile(id: string): Promise<GraphTile | null>; // 캐시 포함. 인덱스에 없는 타일은 null
}
createTileSource(index: TileIndex, fetchTile: (id: string) => Promise<GraphTile>): TileSource
// src/lib/routing (DOM 의존 없음, 비동기)
routeWalk(source: TileSource, req: WalkRouteRequest): Promise<WalkRouteResult>
```

타일 로딩은 `routeWalk` 안에서 한다([ADR-0002](../adr/0002-lazy-tile-loading-in-astar.md)).

1. 출발지와 도착지를 감싸는 bbox에 500 m 여유를 더한 범위의 타일을 병렬로 미리 받는다.
2. 미리 받은 타일에서 출발지와 도착지를 Snap한다.
3. A*가 노드를 꺼냈을 때 그 노드의 `edgeTiles`([파이프라인 명세 §2](pipeline-spec.md#2-타일-스키마-초안-대비-변경점)) 중 아직 받지 않은 타일이 있으면, 그 타일을 받아 그래프에 합친 뒤에 그 노드를 확장한다. 노드를 확장하는 시점에 그 노드에 붙은 간선이 모두 그래프에 있으므로 A*의 최적성이 유지된다.
4. **거리 상한**: `haversine(O, n) + haversine(n, D) > haversine(O, D) + 2000 m`인 노드 n은 확장하지 않는다(O, D를 초점으로 하는 타원). 받는 타일 수의 상한이 된다. 2000 m는 기본값이고 상수 하나로 둔다.

- 같은 `TileSource`를 여러 번의 `routeWalk`(예: 주변 장소 카드)가 공유해서 캐시를 재사용한다.
- `OUT_OF_COVERAGE`는 "미리 받은 타일에서 `snapRadiusM` 안에 간선이 없음"이라는 뜻이다.
- `DISCONNECTED`는 "거리 상한 안에서 경사를 무시해도 출발지와 도착지가 이어지지 않음"이라는 뜻이다.

### 요청

```ts
interface WalkRouteRequest {
  origin: LatLng;
  destination: LatLng;
  preset: MobilityPresetId; // 'manual' | 'power' | 'mobility_aid'
  mode?: "recommended" | "shortest"; // 기본값 'recommended'
  snapRadiusM?: number; // 기본값 100
}
```

### 결과: 초안 대비 변경점

- `segments[].flags`는 `{ stairsSuspected, apsSignal, unpavedPossible }`이다. `roadRestriction`과 `userReported`는 v1에서 삭제했다.
- `UNROUTABLE_UNDER_PRESET.reason`은 `'SLOPE_LIMIT_EXCEEDED'`만 쓴다(장벽 관련 reason은 v1에서 삭제).
- 상태에 `DISCONNECTED`를 추가한다(§2). 이때 앱은 Google Maps 경로로 대체한다(§5).
- `diagnostic.minRequiredGradePct`는 minimax 경로에서 구한 값이다. 즉 이 출발지와 도착지를 잇는 데 필요한 최소 Grade Limit이다. `diagnostic`은 `recommended`가 실패하면 항상 채운다.
- `steps[].instruction`은 영어로 쓴다. 예: `"Continue on Baldwin St for 280 m (gentle, 1.7%)"`.
- 나머지 필드는 초안(`src/lib/routing/types.ts`)과 같다.

## 3. 라우팅 규칙

### Mobility Preset

프로토타입 `PRESETS`와 `getSpeedMs`를 그대로 쓴다. 속도값은 사용자 검증을 거치지 않은 가정치이며, 이 사실을 README의 한계 항목에 적는다.

| preset       | Grade Limit (오르막·내리막 공통) | flatnessWeight | stairPenaltySec | nonApsCrossingPenaltySec |
| ------------ | -------------------------------- | -------------- | --------------- | ------------------------ |
| manual       | 8.33                             | 2.2            | 600             | 0                        |
| power        | 12.5                             | 1.2            | 900             | 0                        |
| mobility_aid | 6.0                              | 1.8            | 360             | 20                       |

속도(m/s), `g`는 방향별 평균 Grade:

- manual: 오르막 ≤2 / ≤5 / ≤8.33 / 그 이상 → 1.00 / 0.75 / 0.45 / 0.25. 내리막 ≥-2 / ≥-5 / ≥-8.33 / 그 이하 → 1.00 / 1.05 / 0.70 / 0.35.
- power: 오르막 ≤2 / ≤5 / ≤8.33 / ≤12.5 / 그 이상 → 1.35 / 1.15 / 0.90 / 0.65 / 0.40. 내리막 ≥-5 / ≥-8.33 / ≥-12.5 / 그 이하 → 1.35 / 1.15 / 0.90 / 0.40.
- mobility_aid: 오르막 ≤2 / ≤5 / ≤6 / 그 이상 → 0.85 / 0.65 / 0.45 / 0.25. 내리막 ≥-2 / ≥-5 / ≥-6 / 그 이하 → 0.85 / 0.75 / 0.55 / 0.25.

### 간선 비용 (`recommended`)

1. `|g| > Grade Limit`이면 그 간선은 사용 불가. Peak Grade로는 자르지 않는다.
2. `cost = (len / speed) × (1 + w·(|g|/10)^1.4)`
3. `sw === 'none'`이면 ×1.5, `laneway`이면 ×1.2(골목은 ×1.5 대신 이 값), `trail`이면 ×1.1.
4. `stairs`이면 `+ stairPenaltySec`.
5. `sw === 'crosswalk'`이고 `aps`가 아니면 `+ nonApsCrossingPenaltySec`. APS 선호를 "APS 횡단보도 보너스"가 아니라 "APS 없는 횡단보도 벌점"으로 표현한다. 벌점은 비용을 올리기만 하므로 모든 간선 비용이 `len/vmax` 이상으로 유지되고, 휴리스틱이 admissible하다. 앞으로 선호를 추가할 때도 같은 원칙(보너스 대신 벌점)을 따른다.

- 휴리스틱은 `haversine / vmax`(프리셋 최고속도)이고, 우선순위 큐는 바이너리 힙으로 구현한다.
- `durationSec`는 벌점과 가중치를 뺀 순수 `Σ len/speed`이다.

### 모드

- `shortest`는 비용을 `len`만으로 계산하고 Grade Limit을 무시한다. 계단과 경사는 warnings(`STAIR_SUSPECTED`, `OVER_GRADE_LIMIT`, `STEEP_DOWNHILL`)로만 알린다.
- `recommended`가 실패하면 minimax(누적값 = `max |g|`) 탐색을 한 번 더 돌려 `UNROUTABLE_UNDER_PRESET` + `diagnostic`을 반환한다.

### Snap

- 반경 안에서 가장 가까운 간선 위의 투영점에 붙이고, 그 간선을 임시로 분할한다.
- snap 거리가 30m를 넘으면 `SNAP_FAR`(info) 경고를 낸다.

### 분류와 경고

- `slopeTier`는 평균 Grade 절대값 기준으로 ≤5 `flat`, ≤8.33 `moderate`, 그 초과 `steep`이다.
- `STEEP_DOWNHILL`: `g < -5`이면 warn, `|g| > 0.8 × Grade Limit`이면 critical.
- `STAIR_SUSPECTED`: 경로에 계단 간선이 포함되면 critical.
- `NO_SIDEWALK`: warn. 골목(`laneway`)에는 띄우지 않는다.
- `PEAK_GRADE`: info. 경로 간선의 `maxG`가 Grade Limit을 넘을 때(평균은 한도 이내). DTM 노이즈로 자주 나오므로 info로 둔다. 위치는 간선 중간점이다(Peak 위치는 타일에 저장하지 않는다). UI는 고도 단면에 표시한다.
- `OVER_GRADE_LIMIT`: critical. `shortest` 경로에서 방향별 평균 Grade 절대값이 Grade Limit을 넘는 간선. 오르막과 내리막 모두 해당한다. 내리막이면 `STEEP_DOWNHILL`도 함께 낸다.
- 경고 코드는 이 6개다: `STAIR_SUSPECTED`, `STEEP_DOWNHILL`, `NO_SIDEWALK`, `SNAP_FAR`, `PEAK_GRADE`, `OVER_GRADE_LIMIT`.

### Step 생성

- 진행 방위 변화가 30° 미만이면 `straight`, 그 이상이면 `left`/`right`.
- 횡단보도 간선은 `crosswalk` Step으로 따로 분리하고, APS가 있으면 문구에 적는다.
- 같은 도로명의 연속 간선은 하나로 병합한다. 이름이 없는 20m 미만 간선은 앞 Step에 흡수한다.

### 고도 프로파일

- polyline의 각 꼭짓점마다 한 점을 둔다.
- 고도는 양 끝 노드의 `z` 사이를 길이 비율로 선형 보간한다.

## 4. 수용 시나리오

기대 숫자는 실제 타일이 나온 뒤 고정한다. 단위 테스트는 이와 별도로 가짜 `TileSource`와 합성 fixture로 TDD한다. 프로토타입에서 찾은 다음 경우는 단위 테스트에 반드시 넣는다.

- 유일한 우회로가 미리 받은 범위 밖에 있음 → 지연 로드로 찾음
- 거리 상한 밖에서만 이어짐 → `DISCONNECTED`
- APS 없는 횡단보도 벌점은 `cost`에만 들어가고 `durationSec`에는 안 들어감

| ID   | 출발 → 도착                               | 기대                                                   |
| ---- | ----------------------------------------- | ------------------------------------------------------ |
| BY-1 | Bloor-Yonge역 → Toronto Reference Library | 3개 프리셋 모두 OK, recommended ≈ shortest             |
| BY-2 | Bloor-Yonge역 → Rosedale Valley Rd 바닥   | manual은 우회 또는 UNROUTABLE + diagnostic, power는 OK |
| BY-3 | Bloor-Yonge역 → Sherbourne역              | 다리 구간이 steep으로 나오지 않음                      |
| HP-1 | High Park역 → Grenadier Café              | shortest ≠ recommended, recommended의 max Grade ≤ 한도 |
| HP-2 | High Park역 → Grenadier Pond 서쪽 물가    | manual UNROUTABLE 가능, diagnostic 출력                |
| X-1  | 호수 위 좌표                              | OUT_OF_COVERAGE                                        |

## 5. 미결정

- **`DISCONNECTED`일 때의 Google Maps 대체 흐름**: 상태 코드는 정했다(§2). 앱이 어떻게 대체 경로를 보여줄지는 나중에 정한다.
