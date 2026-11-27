# 도보 경로 탐색 (`routeWalk`) + 보행망 타일 v1 명세

합의일: 2026-11-27. 구현 전 합의 문서이며, 결정 과정은 [decisions.md](decisions.md)에 있다. 담당: Dev A (파이프라인, 타일, 라우터). 소비자: Dev B (UI, TTC 하이브리드).
용어는 [GLOSSARY.md](../../GLOSSARY.md)를, 경사와 계단 정책의 근거는 [ADR-0001](../adr/0001-grade-limit-and-stairs-policy.md)을 따른다.

## 1. 범위

- **포함**: 파이프라인(두 파일럿 지역 타일 생성), 타일 소스(`TileSource`), `routeWalk`.
- **v1 제외**: 장벽(공사, 사용자 제보), `edgesNear`, 벤치, 시 전역 타일. 시 전역 타일은 같은 코드에 `--bbox`만 바꿔 나중에 생성한다.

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
3. A*가 노드를 꺼냈을 때 그 노드의 `edgeTiles`(§4) 중 아직 받지 않은 타일이 있으면, 그 타일을 받아 그래프에 합친 뒤에 그 노드를 확장한다. 노드를 확장하는 시점에 그 노드에 붙은 간선이 모두 그래프에 있으므로 A*의 최적성이 유지된다.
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
- 상태에 `DISCONNECTED`를 추가한다(§2). 이때 앱은 Google Maps 경로로 대체한다(§7).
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
3. `sw === 'none'`이면 ×1.5, `laneway`이면 ×1.2(골목은 ×1.5 대신 이 값), `trail`이면 ×1.3.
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

## 4. 타일 스키마 (초안 대비 변경점)

- **격자**: 경위도 격자, 타일 크기 `lat 0.018° × lng 0.025°`(약 2km × 2km). 타일 ID는 `r{row}_c{col}`.
- **`TileIndex.version`**: 원본 갱신일과 빌드일을 함께 담는다.
- **간선 배치**: 각 간선은 u 노드가 속한 타일 하나에만 넣는다. 노드는 전역 ID를 쓰고, 그 노드를 참조하는 모든 타일에 중복해서 넣는다.
- **`GraphEdge` 필드 변경**:
  - `steps` → `stairs`로 이름 변경.
  - `aps: boolean`, `trail: boolean`, `laneway: boolean`을 추가.
  - `id`는 원본 `OBJECTID`(문자열). 파이프라인이 선분을 잘랐으면 `{OBJECTID}:{n}`(n은 0부터, u 쪽부터). 이 ID는 갱신 후 바뀔 수 있으므로 **DB에 저장하지 않는다**.
- **`GraphNode` 필드 변경**: `aps`를 삭제. `bench`는 필드만 남기고 채우지 않는다.
- **`GraphNode.edgeTiles`** 추가: 그 노드에 붙은 간선들이 저장된 타일이 둘 이상이면 그 타일 ID 목록을 넣는다. 하나뿐이면 생략한다. 노드를 복사해 넣는 모든 타일에 같은 값을 넣는다. 라우터는 이 필드로 다음에 받을 타일을 정한다(§2).

```json
"n3fa9c1": { "lat": 43.67, "lng": -79.38, "z": 110.3, "edgeTiles": ["r0_c0", "r0_c1"] }
```

## 5. 파이프라인 규칙

### 원본 데이터

- Pedestrian Network: GPKG, EPSG:4326, 87,105행.
- HRDEM `hrdem-mosaic-1m` DTM COG: HTTP로 부분 읽기(EPSG:3979).
- Toronto Centreline: 도로명.
- Traffic Signals: APS.
- OSM Overpass: steps와 bridge. 주 서버가 실패하면 미러를 쓰고, 받은 원본은 `pipeline/raw/`에 캐시한다.

### 처리 규칙

- **노드**: 끝점을 1e-6°(약 0.1m) 단위로 묶는다. 1m 이내에서 다른 선분 중간에 닿는 막다른 끝점은 그 선분을 분할해 연결한다. 노드 ID는 반올림한 좌표의 해시다. 분할된 선분의 간선 ID는 §4의 `{OBJECTID}:{n}` 규칙을 따른다.
- **길이와 경사**:
  - 길이는 MTM10(EPSG:2952) 기준이다.
  - 5m 간격으로 DTM을 샘플링해서 `maxG`, `climbFwd`, `climbRev`를 구한다.
  - `gFwd`는 `(z_v − z_u) / len`이다.
- **다리**: bare-earth DTM에서는 다리 상판이 지워져 있어서 다리 위 간선이 계곡 바닥을 따라간다. 그래서 OSM `bridge=*` 선을 기준으로 고친다.
  - 다리 선 양 끝(교대)의 DTM 고도 사이를 다리 선을 따라 직선 보간한다.
  - 다리 선에서 4 m 이내의 노드는 `z`를 이 보간값으로 바꾼다.
  - 2 m 간격 샘플의 80% 이상이 다리 선 4 m 이내이고 방위 차가 20° 이내인 간선은 샘플 고도를 모두 이 보간값으로 바꾼 뒤 `gFwd`, `maxG`, `climb*`를 다시 계산한다.
  - 간선 양 끝 노드 고도로만 보간하면 안 된다. 다리 중간에 노드가 있으면 그 노드 고도가 계곡 바닥 값이라 경사가 그대로 남는다(프로토타입에서 확인).
- **계단**:
  - 실내·지하 계단을 먼저 제외한다. 제외 조건은 `indoor`, `level`이 음수이거나 범위 값, `layer` < 0, `tunnel`, `location=underground|indoor`, `conveying`, `access=private`이다.
  - 남은 계단 선형에서 8m 이내에 있고 나란히 겹치는 길이가 5m 이상인 간선에 `stairs=true`를 표시한다.
- **APS**: 횡단보도 간선의 `PX`와 신호등 `PX`를 정수로 바꿔 조인한다. `AUDIBLEPEDSIGNAL = 1`이면 `aps=true`다.
- **도로명**: 20m 이내에 있고 방위가 ±20° 안에서 나란한 Centreline의 `LINEAR_NAME_FULL`을 붙인다. 매칭되지 않으면 `"path"` 또는 `"crosswalk"`로 둔다.
- **`trail`**: `ROAD_TYPE = Trail`이면 `true`다.
- **`laneway`**: `ROAD_TYPE = Laneway`이면 `true`다.

### `sidewalk` 매핑

`SIDEWALK_DESCRIPTION` 기준으로 매핑하고 `SIDEWALK_CODE`는 무시한다. 위에서부터 차례로 적용한다.

1. `CROSSWALK = 1` → `crosswalk`
2. "Roadway under development…" → 간선에서 제외한다. `ROAD_TYPE=Pending`이라는 이유만으로는 제외하지 않는다.
3. both sides, City walkway, Recreational Trail, Laneway with sidewalk on both sides → `both`
4. 한쪽만 있음, partially, Partial…, 한쪽 보도가 있는 Laneway → `one`. 접두어를 `Laneway with `(공백 포함)로 검사해야 "Laneway without any sidewalks"가 여기에 걸리지 않는다. 단위 테스트에 넣는다.
5. No sidewalk… → `none`
6. Laneway without any sidewalks, Not applicable; may be outdated → `none`. 대신 `laneway=true`라서 비용은 ×1.2이고 경고는 없다.
7. Not applicable, N/A, 빈 값 → `ROAD_TYPE`이 Walkway/Pathway/Trail이면 `both`, 아니면 `none`

### CLI

`--bbox`로 영역을 지정한다. 파일럿은 Bloor-Yonge역(43.6709, -79.3857)과 High Park역(43.6537, -79.4667) 각각의 반경 약 2km다.

## 6. 수용 시나리오

기대 숫자는 실제 타일이 나온 뒤 고정한다. 단위 테스트는 이와 별도로 합성 fixture로 TDD한다. 프로토타입에서 찾은 다음 경우는 단위 테스트에 반드시 넣는다.

- 다리 중간에 노드가 있는 다리 → 보정 후 평지
- "Laneway without any sidewalks" → `none` + `laneway`
- T자 분할된 선분의 간선 ID `{OBJECTID}:{n}`
- 타일 경계를 넘는 간선 → u 타일에만 저장, 경계 노드에 `edgeTiles`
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

## 7. 미결정

- **`DISCONNECTED`일 때의 Google Maps 대체 흐름**: 상태 코드는 정했다(§2). 앱이 어떻게 대체 경로를 보여줄지는 나중에 정한다.
- **알려진 한계(v1에서 다루지 않음)**: 횡단보도가 건너는 도로가 아니라 나란한 도로의 이름을 받는다. 작은 각도로 갈라지는 길이 옆 도로 이름을 받을 수 있다. README 한계 항목에 적는다.

## 8. 프로토타입

합성 지도로 §4–5의 파이프라인과 §2의 타일 로딩을 단계별로 돌려 보는 버리는 HTML 프로토타입을 만들었다. 다리, APS, 경고, 간선 ID, 지연 로드 결정이 여기서 나왔다. 결정을 이 문서에 옮긴 뒤 삭제했다.

## 9. 워크트리

- `pipeline/raw`, `public/data/tiles`, `.env`는 메인 워크트리를 가리키는 심볼릭 링크로 둔다. 링크는 `worktree/on_create.sh`가 만든다.
- 두 폴더의 `.gitkeep`은 git 추적에서 제거한다. `.gitignore`에는 끝에 `/`를 붙이지 않고 적는다.
- `pipeline/.venv`는 링크하지 않는다.
