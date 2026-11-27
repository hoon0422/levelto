# 도보 경로 탐색: 결정 기록

2026-11-27에 grilling 세션에서 정했다. 최종 계약과 규칙은 [spec.md](spec.md)에 있고, 이 문서는 각 결정의 이유를 남긴다. 용어는 [GLOSSARY.md](../../GLOSSARY.md), 경사와 계단 정책은 [ADR-0001](../adr/0001-grade-limit-and-stairs-policy.md)을 본다.

## 출발점

- Pedestrian Network에는 **도로명, 노드 ID, 다리 필드가 없다.** 그래서 도로명은 Centreline에서, 노드는 선분 끝점에서, 다리는 OSM에서 가져온다(Q20, Q24, Q29).
- HRDEM 1m DTM은 HTTP로 COG를 부분 읽기할 수 있다. 두 지역 모두 TRCA 2023 데이터가 덮고 있어서 대용량 다운로드가 필요 없다.
- 프로토타입은 SVG 좌표로 된 장난감 그래프다. 스냅, 휴리스틱, 길안내가 없다. 이름은 A*지만 실제로는 매번 정렬하는 Dijkstra다. 그래서 가져온 것은 프리셋 수치와 비용 공식뿐이다.

## 결정

| #       | 주제              | 결정                                                                                                              | 이유                                                               |
| ------- | ----------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Q1      | 범위              | 라우터와 두 파일럿 지역 타일 생성까지 Dev A가 맡는다                                                              | 실제 타일이 없으면 수용 검증을 할 수 없다                          |
| Q2      | `graph` 인자      | 미리 병합한 `WalkGraph`를 받는 동기 순수 함수. 타일 로드는 별도 모듈                                              | 순수 함수 원칙을 지키고 테스트하기 쉽다                            |
| Q3      | `OUT_OF_COVERAGE` | 주어진 graph에서 스냅 반경 안에 간선이 없음. 타일 미로드는 호출자 책임                                            | `routeWalk`는 로드 상태를 알 수 없다                               |
| Q4      | mode              | `recommended` / `shortest`. `diagnostic` 모드는 삭제하고 실패 시 자동 계산                                        | 모드와 필드가 겹쳤다                                               |
| Q5      | 스냅              | 가장 가까운 간선의 투영점에 붙이고 그 간선을 임시 분할                                                            | 블록이 길면 노드 스냅 결과가 눈에 띄게 틀린다                      |
| Q6      | 용어              | 물리적 계단은 Stairs, 길안내 단계는 Step                                                                          | 같은 단어가 두 가지 뜻으로 쓰이고 있었다                           |
| Q7, Q12 | 장벽 입력과 정책  | 설계했지만 Q31에서 v1 제외                                                                                        | 데이터가 아직 없다                                                 |
| Q8      | 안내 문구         | 영어 문장과 구조화 필드를 함께 제공                                                                               | 심사 대상이 토론토다                                               |
| Q9      | 하드 컷           | 방향별 평균 Grade의 절대값으로만 자른다                                                                           | DTM 노이즈 (ADR-0001)                                              |
| Q10     | 프리셋            | 프로토타입 값을 그대로 쓰고 mobility_aid는 6.0%. `durationSec`는 벌점 제외                                        | 검증된 프로토타입과 일관성을 유지한다                              |
| Q11     | 계단              | 차단하지 않고 벌점과 critical 경고                                                                                | OSM 계단은 신뢰도가 낮다 (ADR-0001)                                |
| Q13     | 보도 없음 / APS   | 보도 없음은 ×1.5에 경고, APS 보너스에는 `len/vmax` 하한                                                           | 휴리스틱이 admissible해야 한다                                     |
| Q14     | diagnostic        | minimax로 `minRequiredGradePct`를 구한다                                                                          | 필드 이름이 그 값을 약속한다                                       |
| Q15     | 등급과 내리막     | tier는 ≤5 / ≤8.33 / 초과. 내리막은 -5%부터 warn, 한도의 80%부터 critical                                          | 수동 휠체어는 내리막에서 제동이 위험하다                           |
| Q16     | Step 생성         | 방위 변화 30° 기준, 횡단보도는 분리, 같은 도로명은 병합, 20m 미만 무명 간선은 흡수                                | 프로토타입에 없던 기능이라 새로 정했다                             |
| Q17     | 타일 격자         | 경위도 0.018° × 0.025°, ID는 `r{row}_c{col}`                                                                      | 클라이언트에서 투영 계산이 필요 없다                               |
| Q18     | 경계 간선         | u 노드가 속한 타일에만 넣고 노드는 전역 ID, 로더는 500m 여유를 둔다                                               | 병합이 ID 합치기만으로 끝난다                                      |
| Q19     | 생성 범위         | `--bbox`로 파일럿 두 지역부터                                                                                     | 남은 일정이 7일이다                                                |
| Q20     | 다리              | OSM `bridge`와 겹치는 간선은 양 끝 고도를 직선 보간                                                               | bare-earth DTM은 다리 상판을 지운다 (Rosedale Valley)              |
| Q21     | 계단 매칭         | 8m 이내이면서 나란히 5m 이상 겹칠 때                                                                              | 교차로 주변의 오탐을 막는다                                        |
| Q22     | 벤치              | v1 제외                                                                                                           | 라우터가 쓰는 곳이 없다                                            |
| Q23     | 수용 테스트       | 시나리오 6개 (spec §6), 단위 테스트는 합성 fixture                                                                | 두 지역에서 동작을 직접 확인한다                                   |
| Q24     | 도로명            | Centreline에서 20m 이내, 방위 ±20° 안에서 매칭                                                                    | 보행망에 도로명 필드가 없다                                        |
| Q25     | sidewalk 매핑     | spec §5 표. 횡단보도를 먼저 판정하고, "Roadway under development"만 제외                                          | 원본 25종을 전수 확인했다. Pending 유형에도 정상 보도가 301개 있다 |
| Q25-b   | 골목              | `sidewalk`는 `none`으로 정직하게 표시하고, `laneway` 플래그로 ×1.2, 경고 없음                                     | 차량이 적지만 배수로와 노면이 나쁘다                               |
| Q26     | APS 위치          | 노드가 아니라 간선에 두고 `PX` 정수 조인, `AUDIBLEPEDSIGNAL=1`만 인정                                             | 근접 매칭보다 정확하다                                             |
| Q27     | 트레일            | ×1.3 벌점과 `unpavedPossible` 플래그                                                                              | 노면 데이터가 없다 (High Park)                                     |
| Q28     | 간선 ID           | `OBJECTID`를 쓰고 DB 저장은 금지. `TileIndex.version`에 원본 갱신일                                               | 갱신 후에도 ID가 유지된다는 보장이 없다                            |
| Q29     | 노드              | 끝점을 0.1m 단위로 묶고, 1m 이내 T자 접점은 분할. ID는 좌표 해시                                                  | 원본에 노드 ID가 없다                                              |
| Q30     | OSM 수집          | Overpass 주 서버, 실패하면 미러, 원본은 `pipeline/raw` 캐시                                                       | 계단과 다리는 거의 바뀌지 않는다                                   |
| Q31     | 장벽              | v1에서 계약째 제외 (`barriers`, 관련 flags와 reason, `edgesNear`)                                                 | 지금 확보할 수 있는 데이터로만 진행한다                            |
| Q32     | 워크트리          | `pipeline/raw`, `public/data/tiles`, `.env`를 메인 워크트리로 심볼릭 링크. `.gitkeep`은 추적 해제. `.venv`는 제외 | 다운로드와 생성물을 워크트리끼리 공유한다                          |
| Q33     | ADR               | ADR-0001 작성                                                                                                     | 휠체어 앱으로서 처음 보면 의외인 선택이다                          |
| Q34     | 분리된 망         | 미정. Google Maps 경로로 대체할 예정                                                                              | 나중에 결정한다                                                    |

## Dev B에게 알릴 계약 변경 (현재 `src/lib/routing/types.ts` 대비)

- `WalkRouteRequest.barriers`를 삭제한다. `mode`에서 `'diagnostic'`을 삭제한다.
- `segments[].flags`는 `{ stairsSuspected, apsSignal, unpavedPossible }`이다.
- `UNROUTABLE_UNDER_PRESET.reason`은 `'SLOPE_LIMIT_EXCEEDED'`만 남는다.
- `GraphEdge.steps`를 `stairs`로 바꾸고 `aps`, `trail`, `laneway`를 추가한다. `GraphNode.aps`는 삭제한다.
- edgeId는 DB에 저장하지 않는다.

`types.ts` 수정은 구현 단계에서 한다.
