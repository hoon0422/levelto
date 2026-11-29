# 보행망 데이터 전처리 파이프라인 + 타일 v1 명세

합의일: 2026-11-27. 구현 전 합의 문서이며, 결정 과정은 [decisions.md](decisions.md)에 있다. 담당: Dev A. 이 타일을 읽는 쪽은 [경로 탐색 명세](routing-spec.md)의 `routeWalk`다.
용어는 [GLOSSARY.md](../../GLOSSARY.md)를, 경사와 계단 정책의 근거는 [ADR-0001](../adr/0001-grade-limit-and-stairs-policy.md)을 따른다.

## 1. 범위

- **포함**: 원본 데이터 수집, 그래프 생성(노드, 경사, 다리, 계단, APS, 도로명, `sidewalk`), 두 파일럿 지역의 타일 생성, Supabase Storage 업로드(`pipeline/scripts/upload_tiles.py`).
- **v1 제외**: 장벽(공사, 사용자 제보), 벤치, 시 전역 타일. 시 전역 타일은 같은 코드에 `--bbox`만 바꿔 나중에 생성한다.

## 2. 타일 스키마 (초안 대비 변경점)

초안은 `src/lib/routing/types.ts`에 있다. 이 절이 파이프라인과 라우터 사이의 계약이다.

- **격자**: 경위도 격자, 타일 크기 `lat 0.018° × lng 0.025°`(약 2km × 2km). 타일 ID는 `r{row}_c{col}`.
- **`TileIndex.version`**: 원본 갱신일과 빌드일을 함께 담는다.
- **간선 배치**: 각 간선은 u 노드가 속한 타일 하나에만 넣는다. 노드는 전역 ID를 쓰고, 그 노드를 참조하는 모든 타일에 중복해서 넣는다.
- **`GraphEdge` 필드 변경**:
  - `steps` → `stairs`로 이름 변경.
  - `aps: boolean`, `trail: boolean`, `laneway: boolean`을 추가.
  - `id`는 원본 `OBJECTID`(문자열). 파이프라인이 선분을 잘랐으면 `{OBJECTID}:{n}`(n은 0부터, u 쪽부터). 이 ID는 갱신 후 바뀔 수 있으므로 **DB에 저장하지 않는다**.
- **`GraphNode` 필드 변경**: `aps`를 삭제. `bench`는 필드만 남기고 채우지 않는다.
- **`GraphNode.edgeTiles`** 추가: 그 노드에 붙은 간선들이 저장된 타일이 둘 이상이면 그 타일 ID 목록을 넣는다. 하나뿐이면 생략한다. 노드를 복사해 넣는 모든 타일에 같은 값을 넣는다. 라우터는 이 필드로 다음에 받을 타일을 정한다([경로 탐색 명세 §2](routing-spec.md#2-함수-계약)).

```json
"n3fa9c1": { "lat": 43.67, "lng": -79.38, "z": 110.3, "edgeTiles": ["r0_c0", "r0_c1"] }
```

## 3. 원본 데이터

- Pedestrian Network: GPKG, EPSG:4326, 87,105행.
- HRDEM `hrdem-mosaic-1m` DTM COG: HTTP로 부분 읽기(EPSG:3979).
- Toronto Centreline: 도로명.
- Traffic Signals: APS.
- OSM Overpass: steps와 bridge. 주 서버가 실패하면 미러를 쓰고, 받은 원본은 `pipeline/raw/`에 캐시한다.

## 4. 처리 규칙

- **노드**: 끝점을 1e-6°(약 0.1m) 단위로 묶는다. 1m 이내에서 다른 선분 중간에 닿는 막다른 끝점은 그 선분을 분할해 연결한다. 노드 ID는 반올림한 좌표의 해시다. 분할된 선분의 간선 ID는 §2의 `{OBJECTID}:{n}` 규칙을 따른다.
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
  - 실내·지하 계단(`indoor`, `level`이 음수이거나 범위 값, `layer` < 0, `tunnel`, `location=underground|indoor`, `conveying`, `access=private`)과 지하철 출입구(`railway=subway_entrance` 노드 3m 이내의 30m 이하 계단)를 제외한다.
  - 횡단보도(`crosswalk`)는 제외하고, 1.0m 이상의 단거리 실외 계단까지 포착하되 계단 전체 길이 대비 나란한 겹침 비율(`>= 50%`)과 Open Toronto `ROAD_TYPE` 기반 비대칭 버퍼(`Trail`/`Walkway`/`Pathway` 5m, `Laneway` 4m, 차도 보도 3m + 70% 계단 커버리지 + 간선 점유율 `>= 40%` 또는 급경사 확인)·교량 제외 규칙을 결합해 `stairs=true`를 표시한다.
  - 보정·정합 결과는 Sanity Check 리포트의 `stairsAudit` 카테고리로 함께 감사한다.
- **APS**: 횡단보도 간선의 `PX`와 신호등 `PX`를 정수로 바꿔 조인한다. `AUDIBLEPEDSIGNAL = 1`이면 `aps=true`다.
- **도로명**: 20m 이내에 있고 방위가 ±20° 안에서 나란한 Centreline의 `LINEAR_NAME_FULL`을 붙인다. 매칭되지 않으면 `"path"` 또는 `"crosswalk"`로 둔다.
- **`trail`**: `ROAD_TYPE = Trail`이면 `true`다.
- **`laneway`**: `ROAD_TYPE = Laneway`이면 `true`다.

## 5. `sidewalk` 매핑

`SIDEWALK_DESCRIPTION` 기준으로 매핑하고 `SIDEWALK_CODE`는 무시한다. 위에서부터 차례로 적용한다.

1. `CROSSWALK = 1` → `crosswalk`
2. "Roadway under development…" → 간선에서 제외한다. `ROAD_TYPE=Pending`이라는 이유만으로는 제외하지 않는다.
3. both sides, City walkway, Recreational Trail, Laneway with sidewalk on both sides → `both`
4. 한쪽만 있음, partially, Partial…, 한쪽 보도가 있는 Laneway → `one`. 접두어를 `Laneway with `(공백 포함)로 검사해야 "Laneway without any sidewalks"가 여기에 걸리지 않는다. 단위 테스트에 넣는다.
5. No sidewalk… → `none`
6. Laneway without any sidewalks, Not applicable; may be outdated → `none`. 대신 `laneway=true`라서 비용은 ×1.2이고 경고는 없다.
7. Not applicable, N/A, 빈 값 → `ROAD_TYPE`이 Walkway/Pathway/Trail이면 `both`, 아니면 `none`

## 6. CLI

`--bbox`로 영역을 지정한다. 파일럿은 Bloor-Yonge역(43.6709, -79.3857)과 High Park역(43.6537, -79.4667) 각각의 반경 약 2km다.

## 7. 테스트

단위 테스트는 합성 fixture로 TDD한다. 프로토타입에서 찾은 다음 경우는 반드시 넣는다.

- 다리 중간에 노드가 있는 다리 → 보정 후 평지
- "Laneway without any sidewalks" → `none` + `laneway`
- T자 분할된 선분의 간선 ID `{OBJECTID}:{n}`
- 타일 경계를 넘는 간선 → u 타일에만 저장, 경계 노드에 `edgeTiles`

실제 타일로 하는 수용 시나리오는 [경로 탐색 명세 §4](routing-spec.md#4-수용-시나리오)에 있다.

## 8. 알려진 한계 (v1에서 다루지 않음)

횡단보도가 건너는 도로가 아니라 나란한 도로의 이름을 받는다. 작은 각도로 갈라지는 길이 옆 도로 이름을 받을 수 있다. README 한계 항목에 적는다.

## 9. 워크트리

- `pipeline/raw`, `public/data/tiles`, `.env`는 메인 워크트리를 가리키는 심볼릭 링크로 둔다. 링크는 `worktree/on_create.sh`가 만든다.
- 두 폴더의 `.gitkeep`은 git 추적에서 제거한다. `.gitignore`에는 끝에 `/`를 붙이지 않고 적는다.
- `pipeline/.venv`는 링크하지 않는다.

## 10. 프로토타입

합성 지도로 §2–5의 파이프라인과 라우터의 타일 로딩을 단계별로 돌려 보는 버리는 HTML 프로토타입을 만들었다. 다리, APS, 경고, 간선 ID, 지연 로드 결정이 여기서 나왔다. 결정을 두 명세에 옮긴 뒤 삭제했다.
