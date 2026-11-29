# Gemini AI 이상치 검수 파이프라인 및 에이전트 도구 명세

작성일: 2026-11-29. 대상 패키지: `pipeline/src/levelto_pipeline/qa/` (제안), 연계 모듈: [sanity.py](../../pipeline/src/levelto_pipeline/graph/sanity.py), [overrides.py](../../pipeline/src/levelto_pipeline/graph/overrides.py), [hrdem.py](../../pipeline/src/levelto_pipeline/fetch/hrdem.py).
타일 전처리 규칙은 [pipeline-spec.md](pipeline-spec.md)를, 검수 완료 간선의 이상치 억제 로직은 [qa-verification-suppression.md](qa-verification-suppression.md)를, 용어는 [GLOSSARY.md](../../GLOSSARY.md)를 따른다.

## 1. 목적과 설계 원칙

`SanityCheckReport`([sanity.py](../../pipeline/src/levelto_pipeline/graph/sanity.py))가 탐지한 Pedestrian Network 활성 이상치를 **Gemini 멀티모달 도구 호출 에이전트**, **결정론적 Python 컴파일러**, **사람 안전 게이트**의 3단 파이프라인으로 검수해 `overrides.json`과 `verifications.json` 후보를 생성하는 오프라인 QA 절차를 정의한다.

### 핵심 원칙

1. **휠체어 안전 우선 (Safety-First)**: 실제 급경사나 실외 Stairs를 평지·비계단으로 잘못 완화하는 **위험 오판(False Negative)**이 가장 치명적이다. 근거가 조금이라도 불확실하면 수정하지 않고 사람 검수 큐로 넘긴다.
2. **역할 분리 (No Direct Mutation)**: AI 에이전트는 읽기 전용 도구로 조사하고 구조화된 판정(`verdict` + `recommended_action`)만 제출한다. 고도·Grade·`OverrideMatcher` 수치 계산과 JSON 규칙 생성은 Python 컴파일러가 결정론적으로 수행한다.
3. **오픈 라이선스 데이터 소스 강제 (Google Maps Platform Terms 3.2.3)**: Google Street View, Google Maps, Photorealistic 3D Tiles를 검수에 사용하는 것은 약관 위반이며 `overrides.py`의 `_FORBIDDEN_SOURCE_PATTERN`으로 차단된다. 검수에는 **NRCan HRDEM 1m DTM/DSM**, **City of Toronto 8cm 항공 정사영상**, **OSM**, **Mapillary/KartaView** 등 오픈 라이선스 소스만 허용한다.
4. **증분·단계적 에스컬레이션 (Incremental & Cascading)**: [qa-verification-suppression.md](qa-verification-suppression.md)의 억제 로직으로 미검수·Drift 항목만 큐에 올린다. 전량 1차는 가벼운 입력(JSON + 항공사진 1장 + Gemini Flash)으로 시작하고, 필요 시에만 추가 도구를 호출하며, 애매한 건만 Gemini Pro 및 사람 최종 승인 단계로 올린다.

## 2. 전체 5단계 검수 워크플로

```text
[Step 1] 타일 빌드 & 미검수 이상치 추출 (Python)
  levelto_pipeline --overrides pipeline/qa/overrides.json \
                   --verifications pipeline/qa/verifications.json
  └─ 이미 수정·승인된 간선 제외 → 미검수 + Drift 항목만 sanity-report.json 출력

          │  우선순위 큐(P1 → P2 → P3) 분류
          ▼

[Step 2] 1차 Context Packet 생성 (Python, 로컬 캐시)
  - JSON: 간선 수치 + 1-hop 인접 노드/간선 + 5m [s, dtm, dsm, pipe] + 25m OSM
  - 이미지 1장: 100m×100m 8cm 항공 정사영상 + 벡터 오버레이 (768×768 PNG)
  ※ 종단 프로파일 차트 PNG는 Gemini 1차 입력에서 생략 (사람 검수 HTML에서만 렌더)

          │
          ▼

[Step 3] Gemini QA 에이전트 실행 (간선당 도구 호출 상한 3~4회)
  - 기본 모델: Gemini Flash (temperature=0)
  - 1차 패킷만으로 confidence >= 0.85면 추가 도구 없이 1턴 submit_verdict 종료
  - 수관 가림·교량 경계·계단 본선 여부가 애매할 때만 읽기 도구 선택 호출
  - 도구 호출 후에도 confidence < 0.85 또는 NEEDS_HUMAN_REVIEW면 Gemini Pro 1회 재심

          │
          ▼

[Step 4] 결정론적 컴파일러 + 사람 안전 게이트 (Python)
  - FIX_* 판정 → overrides.json 규칙 컴파일 (수치·매처 직접 계산)
  - KEEP_TRUE_FEATURE → verifications.json 지문 스냅샷 컴파일
  - 안전 게이트 해당 건(저신뢰, SET_STAIRS_FALSE, 급경사 완화, 비고유 매처)은
    로컬 HTML 리뷰어에서 사람이 O/X 최종 승인 후 반영

          │
          ▼

[Step 5] 재빌드 · 감사 · 업로드
  - Step 1 재실행 → overrideAudit(stale=0, matchCount=1),
    verificationAudit(stale=0, drifted=0), 활성 이상치 수렴 확인
  - 라우팅 테스트(npm test) 통과 후 pipeline/scripts/upload_tiles.py 업로드
```

### 단계별 세부 규칙

- **Step 2 우선순위 큐**: 라우팅 하드 컷과 계단 벌점에 직접 영향을 주는 항목부터 배치한다.
  - **P1 (최우선)**: `highGradeOutliers` 중 `trail=false` & `stairs=false`, `bridgeAbutmentSteepNeighbors`, `bridgeClusterAudit` 중 보간 후 악화되거나 `|gFwd| > 8.33%`인 항목, `stairsAudit` 전체
  - **P2 (공원 트레일)**: `highGradeOutliers` 중 `trail=true` & `stairs=false` (실제 계곡 급경사 비율이 높으므로 보존 우선)
  - **P3 (국소 피크)**: `peakGradeSpikes` 및 잔여 `unmatchedNearBridgeSteep` (`Peak Grade` 경고·누적 상승고도 보정 대상)
- **Step 2 차트 생략 근거**: Gemini는 `[s, dtm, dsm, pipe]` 숫자 배열에서 1차원 종단 급강하·단차를 정확히 판독하므로, 1차 입력에서는 프로파일 차트 PNG를 생략해 토큰과 렌더링 비용을 줄인다. 종단 프로파일 차트 PNG는 Step 4 사람 검수 UI에서만 생성한다.
- **Step 3 에스컬레이션 규칙**: 1차 Flash 실행에서 도구 호출 후에도 `confidence < 0.85`이거나 `NEEDS_HUMAN_REVIEW`가 반환된 항목은, 1차에서 이미 수집한 도구 응답(이미지·프로파일)을 그대로 재사용해 **Gemini Pro로 1회 재심**한 뒤 최종 게이트로 넘긴다.

## 3. 입력 데이터(1차 Context Packet) 및 오픈 시각 소스

### 허용 오픈 데이터 소스

| 소스                                  | 엔드포인트 / 원천                                                            | 라이선스                          | 검수 역할                                                                                                                                                                               |
| ------------------------------------- | ---------------------------------------------------------------------------- | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **NRCan HRDEM 1m DTM & DSM**          | STAC `hrdem-mosaic-1m` (`dtm`, `dsm` COG)                                    | Open Government Licence – Canada  | `dtm`(bare-earth)과 `dsm`(상판·수관 포함)을 비교해 **다리 미매칭**(DSM 평탄·DTM 급강하), **굴착 구덩이**(양옆 정상·중간만 DTM/DSM 동반 급강하), **진짜 언덕**(DTM/DSM 단조 변화)을 구분 |
| **City of Toronto 8cm 항공 정사영상** | `map.toronto.ca/arcgis/rest/services/basemap/cot_ortho/MapServer` (`export`) | Open Government Licence – Toronto | 교량 위/아래(철도 지하차도), 선분 오프셋(옹벽·비탈면 침범), 공사장, 야외 계단 본선 여부 판별                                                                                            |
| **OpenStreetMap Overpass**            | `pipeline/raw/osm/` 캐시 및 원시 태그                                        | ODbL                              | `bridge`, `layer`, `tunnel`, `railway`, `incline`, `ramp`, `wheelchair`, `surface`, `steps` 맥락 제공                                                                                   |
| **Mapillary API v4 / KartaView**      | 공개 스트리트 레벨 API (`compass_angle` 필터)                                | CC BY-SA 4.0                      | 항공사진으로 판별 불가한 `stairsAudit`·지하차도·공사장 지상 시점 보완                                                                                                                   |

### 1차 JSON Context Packet 구조

1차 호출 시 모델에 전달하는 JSON 구조 예시다.

```json
{
  "edge": {
    "edgeId": "35740",
    "name": "Ln W Yonge N Cumberland",
    "lenM": 25.17,
    "sw": "none",
    "roadType": "Laneway",
    "trail": false,
    "laneway": true,
    "stairs": false,
    "axialBearingDeg": 162.4,
    "gFwd": 101.17,
    "maxG": 497.22,
    "zU": 90.19,
    "zV": 115.65,
    "climbFwd": 25.46,
    "climbRev": 0.0,
    "reasons": ["non-stairs |gFwd|=101.17% > 10.0%"]
  },
  "neighbors": {
    "atU": [
      {
        "edgeId": "82824",
        "name": "Ln W Yonge S Yorkville",
        "lenM": 60.64,
        "zOther": 115.5,
        "gFwd": 41.74,
        "stairs": false
      }
    ],
    "atV": [
      {
        "edgeId": "35739",
        "name": "Cumberland St",
        "lenM": 42.1,
        "zOther": 115.8,
        "gFwd": 0.4,
        "stairs": false
      }
    ]
  },
  "profileSamples5m": [
    { "s": 0.0, "dtm": 90.19, "dsm": 91.0, "pipe": 90.19 },
    { "s": 5.0, "dtm": 114.9, "dsm": 115.1, "pipe": 114.9 },
    { "s": 25.17, "dtm": 115.65, "dsm": 115.9, "pipe": 115.65 }
  ],
  "nearbyOsm": {
    "bridgesWithin25m": [],
    "stepsWithin25m": [],
    "railwaysOrTunnelsWithin25m": []
  },
  "initialImageMeta": {
    "source": "City of Toronto Orthophoto (OGL-Toronto)",
    "spanM": 100,
    "orientation": "north-up"
  }
}
```

### 1차 8cm 항공 정사영상 오버레이 규격

- **범위 및 해상도**: 대상 간선 `midpoint` 중심 `100m × 100m` 정북 방향(north-up) 크롭, `768 × 768` PNG.
- **벡터 오버레이**:
  - 대상 간선: 굵은 빨간선 + `U → V` 방향 화살표 + 양끝 `U` / `V` 마커
  - 1-hop 인접 간선: 얇은 노란선 + 각 간선 `gFwd%` 및 끝점 노드 `z` 라벨
  - 주변 OSM: `bridge=*`는 시안(cyan) 실선, `highway=steps`는 주황(orange) 점선

## 4. Gemini 에이전트 도구 인터페이스 (허용 6종 + 금지 경계)

에이전트는 기본 패킷만으로 확신이 부족할 때만 아래 5개 읽기 전용 조사 도구를 선택 호출하고(간선당 총 3~4회 제한), 최종적으로 `submit_verdict`를 호출해 턴을 마친다.

### 허용 도구 6종

| 구분   | 도구 이름                | 입력 파라미터                                                                                                    | 반환값                                                                                                                                         | 호출 조건 (On-Demand Trigger)                                                                                              |
| ------ | ------------------------ | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| 조사 1 | `get_ortho_map`          | `edge_id: str`, `span_m: 100 \| 250 = 250`, `layers: list[str] = ["neighbors", "bridges", "steps"]`              | 8cm 항공 정사영상 오버레이 PNG (래스터·레이어 토글)                                                                                            | 기본 100m 뷰에서 교량 양끝·접속 도로 맥락이 잘려 **250m 광역 확인**이 필요할 때                                            |
| 조사 2 | `get_terrain_view`       | `edge_id: str`, `span_m: 100 \| 200 = 100`                                                                       | HRDEM 1m DTM Hillshade + nDSM(`DSM - DTM`) 2패널 PNG (동일 벡터 오버레이)                                                                      | 공원 트레일 등에서 **나무 수관**이 항공사진을 가려 바닥 지형(계곡·옹벽·다리·구덩이)이 안 보일 때                           |
| 조사 3 | `get_elevation_profile`  | `edge_id: str`, `step_m: 1.0 \| 2.0 = 1.0`, `extend_m: float = 30.0`                                             | 인접 간선 양끝 `extend_m`까지 연장한 정밀 `[s, dtm, dsm, pipe]` JSON 배열                                                                      | 5m 기본 샘플에서 스파이크 폭이나 교량 경계 단차 위치가 뭉개져 **1m 단위 정밀 확인**이 필요할 때                            |
| 조사 4 | `get_street_imagery`     | `edge_id: str`, `radius_m: float = 25.0`, `max_images: int = 2`                                                  | **Mapillary/KartaView** 지상 사진 + 메타(`image_id`, `captured_at`, `compass_angle`, `dist_m`, `license`)                                      | `stairsAudit` 본선 계단 여부, 지하차도·공사장을 **지상 시점**으로 확인할 때 (간선 방위 ±35° 이내 최신 촬영 우선)           |
| 조사 5 | `get_graph_neighborhood` | `edge_id: str`, `hops: int = 2`, `osm_radius_m: float = 30.0`                                                    | 2-hop 인접 간선·노드 고도 + 반경 내 OSM 원시 태그(`bridge`, `layer`, `tunnel`, `railway`, `incline`, `ramp`, `wheelchair`, `surface`, `steps`) | Yorkville 굴착 현장(`35740`+`82824`+`35135`)처럼 **다수 노드가 연쇄 오염**된 클러스터를 파악할 때                          |
| 제출 6 | `submit_verdict`         | `edge_id`, `verdict`, `confidence`, `root_cause`, `recommended_action`, `evidence[]`, `used_sources[]`, `notes?` | 검증 통과 여부 (`ok` 또는 스키마 오류 메시지)                                                                                                  | 조사 완료 시 최종 판정 제출. Enum 정합성, `_FORBIDDEN_SOURCE_PATTERN`, `used_sources`와 실제 조회 ID 일치 여부를 즉시 검증 |

### 금지 도구 (Safety Boundaries)

1. **파일 쓰기 / 타일·QA JSON 직접 수정 도구 금지**: 에이전트는 파일 시스템을 수정하지 못한다.
2. **임의 웹 검색 및 Google Maps / Street View 조회 도구 금지**: 약관 위반(Terms 3.2.3)과 비재현성 차단.
3. **임의 Shell 실행 도구 금지**: 고정된 6개 도구 인터페이스 밖의 명령 실행을 불허한다.

## 5. 판정 체계와 결정론적 컴파일 규칙

### `verdict`와 `recommended_action` 매핑

| `verdict`            | 허용 `recommended_action`                                 | Python 컴파일러 산출물 및 수치 계산 규칙                                                                                                                                                        |
| -------------------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `KEEP_TRUE_FEATURE`  | `NONE`                                                    | `VerificationRule` 생성 ([qa-verification-suppression.md](qa-verification-suppression.md) 규격에 따라 현재 `abs_g_fwd`, `max_g`, `stairs`, `len_m` 지문 스냅샷)                                 |
| `FIX_DTM_ARTIFACT`   | `INTERPOLATE_LINEAR_KEEP_ENDPOINTS`                       | 양끝 `z_u`, `z_v`는 유지하고 중간 스파이크만 직선 보간: `g_fwd` 유지, `max_g = abs(g_fwd)`, `climb_fwd = max(0, z_v - z_u)`, `climb_rev = max(0, z_u - z_v)` 패치 생성 (`peakGradeSpikes` 해소) |
| `FIX_DTM_ARTIFACT`   | `REPLACE_ZU_FROM_NEIGHBORS` / `REPLACE_ZV_FROM_NEIGHBORS` | 오염된 끝점(`z_u` 또는 `z_v`)을 인접 정상 간선 끝점·외삽 고도로 대체한 뒤 `g_fwd`, `max_g`, `climb_fwd`, `climb_rev` 재계산 패치 생성                                                           |
| `FIX_BRIDGE_ERROR`   | `INTERPOLATE_DECK_FROM_DSM`                               | 교량 양쪽 교대 부근 DSM 고도 간 선형 보간으로 `z_u`, `z_v`, `g_fwd`, `max_g`, `climb_fwd`, `climb_rev` 산출 및 `bridge_override=True` 설정                                                      |
| `FIX_STAIRS_FLAG`    | `SET_STAIRS_FALSE` / `SET_STAIRS_TRUE`                    | `OverridePatch(stairs=False \| True)` 생성                                                                                                                                                      |
| `NEEDS_HUMAN_REVIEW` | `HUMAN_EDIT`                                              | 자동 컴파일하지 않고 사람 검수 큐로 직행                                                                                                                                                        |

> **Pitfall 방지**: [qa-verification-suppression.md §2](qa-verification-suppression.md#2-이상치-제거의-두-경로)에 따라 `overrides.py`는 `z_u`/`z_v` 변경 시 `g_fwd`만 자동 재계산하므로, Python 컴파일러는 `FIX_DTM_ARTIFACT` 및 `FIX_BRIDGE_ERROR` 패치를 생성할 때 반드시 `max_g`, `climb_fwd`, `climb_rev`를 함께 채워 넣는다.

### `OverrideMatcher` 결정론적 합성 규칙

컴파일러는 `edge.id` 대신 다음 규칙으로 안정적인 공간 + 축 방위 매처를 합성한 뒤 드라이런 검증을 거친다.

- `center_lat`, `center_lng`: 대상 간선 `midpoint`
- `radius_m`: `min(8.0, max(3.0, len_m * 0.25))`
- `bearing_deg`: `axial_bearing_deg` (MTM10 좌표 기준), `bearing_tolerance_deg`: `15.0`
- `street_name`: `edge.name`이 `"path"`, `"crosswalk"` 등 폴백 문자열이 아닐 때만 포함
- **드라이런 검증**: 현재 그래프에서 `_matches_rule`을 실행해 **`match_count == 1`** 인지 확인한다. `match_count != 1`이면 반경을 줄이거나 `bbox` 조건을 보강하고, 그래도 비고유(`> 1`)면 자동 컴파일을 중단하고 사람 큐로 보낸다.

## 6. 사람 안전 게이트 및 20건 A/B 파일럿 검증 기준

### 사람 최종 승인 필수 조건 (Auto-Apply 금지)

다음 4가지 중 하나라도 해당하면 AI 판정 신뢰도와 무관하게 자동 반영하지 않고 **사람 승인 필수 큐**에 상정한다.

1. `verdict == "NEEDS_HUMAN_REVIEW"` 또는 `confidence < 0.85`
2. `recommended_action == "SET_STAIRS_FALSE"` (실제 계단을 비계단으로 해제하는 고위험 변경)
3. 급경사 완화 (`|gFwd| > 8.33%`였던 간선을 `<= 8.33%`로 낮추는 수정 — 진짜 언덕 평탄화 방지)
4. 매처 비고유 또는 실패 (`match_count != 1`)

### 로컬 HTML 검수 리뷰어

사람 안전 게이트 큐를 빠르게 처리하기 위해 정적 HTML 리뷰어(로컬 실행)를 제공한다. 각 항목에 대해 **8cm 항공 정사영상**, **DTM/DSM 종단 프로파일 차트**, 호출된 **Hillshade/Mapillary 사진**, AI의 **`evidence`**, 컴파일된 **Patch/Verification Diff**를 한 화면에 띄우고 키보드 단축키로 승인·반려·수정할 수 있게 한다.

### 전면 배치 전 15~20건 A/B 파일럿 검증

전체 파일럿(수백 건)이나 시 전역(87,105개 간선)으로 확장하기 전에, `sanity-report.json`에서 대표 실패 유형 5종(굴착 구덩이, 철도 지하차도, 교량 경계 단차, 진짜 급경사 도로·트레일, `stairsAudit`)별로 **총 15~20건**을 뽑아 사람 정답셋과 비교한다.

- **대조군 A**: JSON Context Packet만 제공 → Gemini
- **실험군 B**: JSON Context Packet + 8cm 항공 정사영상 1장 + 6종 도구 → Gemini
- **통과 기준**: 실험군 B에서 **위험 오판(False Negative: 진짜 급경사 평탄화 또는 진짜 계단 해제) 0%** 확인 후 본 배치를 실행한다.

## 7. 구현 모듈 배치 및 산출물 관리

핵심 타일 빌드 경로가 Gemini SDK에 의존하지 않도록 QA 모듈은 선택 의존성으로 분리한다.

- **코드 배치 (`pipeline/src/levelto_pipeline/qa/`)**:
  - `context.py`: `sanity-report.json` 우선순위 큐 + 1차/2-hop Context Packet 생성
  - `imagery.py`: `cot_ortho` Export(타일 캐시) + HRDEM Hillshade/nDSM + Mapillary/KartaView 클라이언트 + 벡터 오버레이 PNG 렌더링
  - `tools.py`: 6종 도구 스키마·어댑터 및 `submit_verdict` 검증기
  - `agent.py`: Gemini Flash → Pro 에스컬레이션 루프(도구 호출 상한 및 캐시 관리)
  - `compiler.py`: 판정 → `OverrideRule` / `VerificationRule` 컴파일러, 안전 게이트 분류, 매처 드라이런 검증
  - `review_html.py`: 사람 안전 게이트용 로컬 HTML 검수 리포트 생성
- **의존성**: [pyproject.toml](../../pipeline/pyproject.toml)에 `[project.optional-dependencies]`로 `qa` 그룹(`google-genai`, `pillow` 등) 분리
- **산출물 관리**:
  - Git 추적 대상(승인된 QA 규칙): `pipeline/qa/overrides.json`, `pipeline/qa/verifications.json`
  - Git 제외(`.gitignore` / 로컬 캐시·로그): `pipeline/raw/qa_cache/`, `pipeline/raw/qa_runs/`
