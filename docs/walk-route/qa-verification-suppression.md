# QA 검수 완료 간선의 이상치 억제(Verification Suppression) 명세

작성일: 2026-11-29. 대상 모듈: [sanity.py](../../pipeline/src/levelto_pipeline/graph/sanity.py), [overrides.py](../../pipeline/src/levelto_pipeline/graph/overrides.py), [build.py](../../pipeline/src/levelto_pipeline/build.py), [cli.py](../../pipeline/src/levelto_pipeline/cli.py).
파이프라인 구조는 [pipeline-spec.md](pipeline-spec.md)를, 용어는 [GLOSSARY.md](../../GLOSSARY.md)를 따른다.

## 1. 목적과 불변식

AI 또는 사람이 검수해 정상으로 확인한 Pedestrian Network 간선이 다음 파이프라인 실행에서도 `SanityCheckReport`의 활성 이상치로 반복 탐지되지 않도록 **읽기 전용 억제(Suppression) 메커니즘**을 정의한다.

두 QA 입력 파일의 역할은 다음과 같이 엄격히 분리한다.

| 파일                 | 모듈                                                                   | 역할                                                                     | 타일 JSON 변경 여부        |
| -------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------ | -------------------------- |
| `overrides.json`     | [overrides.py](../../pipeline/src/levelto_pipeline/graph/overrides.py) | 고도(`z_u`, `z_v`), Grade(`g_fwd`, `max_g`, `climb_*`), `stairs` 값 패치 | 변경함                     |
| `verifications.json` | `verifications.py` (신규)                                              | 정상 판정된 간선의 이상치 리포트 억제 레지스트리                         | **변경 안 함 (읽기 전용)** |

### 불변식 (Invariants)

1. **그래프 불변성 (Graph Immutability)**: `--verifications` 옵션 유무와 관계없이 생성되는 `GraphNode`, `GraphEdge` 및 출력 Tile JSON(`index.json`, `r{row}_c{col}.json`)은 바이트 단위로 동일해야 한다. `verifications.json`은 오직 `SanityCheckReport` 필터링에만 관여한다.
2. **휘발성 ID 금지 (No Volatile IDs)**: `OBJECTID`, `edgeId`, `u`, `v`는 원본 데이터 갱신이나 T자 분할에 따라 바뀔 수 있으므로 매칭 키로 사용할 수 없다. 공간 좌표와 축 방위(axial bearing) 기반의 `OverrideMatcher`만 허용한다.
3. **드리프트 재탐지 (Drift Re-detection)**: 원본 데이터(Pedestrian Network, HRDEM 1m DTM, OSM) 갱신이나 파이프라인 규칙 변경으로 간선의 핵심 지표가 검수 시점의 허용 오차를 벗어나면, 억제는 자동으로 해제되고 해당 간선은 활성 이상치로 다시 복귀한다.
4. **오픈 라이선스 출처 강제 (Open-license Source Enforcement)**: `overrides.py`의 `_FORBIDDEN_SOURCE_PATTERN`을 재사용해 Google Street View(`gsv`, `street view`, `streetview`), Google Maps/Earth, Photorealistic 3D Tiles 등 Google Maps Platform Terms 3.2.3 위반 출처를 검증 단계에서 거부한다.

## 2. 이상치 제거의 두 경로

검수 결과에 따라 간선이 활성 이상치 목록에서 제외되는 경로는 두 가지다.

- **경로 1 — 값 수정(`overrides.json`)에 의한 자연 소멸**
  - `build_tiles()`([build.py](../../pipeline/src/levelto_pipeline/build.py))는 `apply_overrides()`를 실행한 **뒤에** `generate_sanity_report()`를 호출한다.
  - 따라서 `overrides.json`으로 오류 값을 수정해 `Grade`, `Peak Grade`, `Stairs` 지표가 [sanity.py](../../pipeline/src/levelto_pipeline/graph/sanity.py)의 탐지 임계치 아래로 내려가면 별도 억제 규칙 없이도 이상치 목록에서 자동으로 사라진다.
  - **구현상 주의점 (Pitfall)**: 현재 `overrides.py`는 `OverridePatch`에서 `z_u` 또는 `z_v`만 수정한 경우 `g_fwd`는 자동 재계산하지만 `max_g`, `climb_fwd`, `climb_rev`는 기존 값을 유지한다. 따라서 DTM 아티팩트를 평탄화하는 패치를 작성할 때는 `max_g`, `climb_fwd`, `climb_rev`를 함께 지정해야 `peakGradeSpikes` 및 `unmatchedNearBridgeSteep`에서 깨끗하게 제외된다.
- **경로 2 — 정상 확인(`verifications.json`)에 의한 지문 기반 억제**
  - 실제 급경사 공원 트레일, 실외 계단, 유효한 저겹침(low-overlap) 트레일 계단처럼 그래프·Tile 값을 **절대 바꾸면 안 되는** 정상 지형/시설에 사용한다.
  - 타일 수치는 그대로 둔 채 `verifications.json`에 검수 시점 지문(Fingerprint)을 기록해 `SanityCheckReport`의 활성 이상치 목록에서만 제외한다.

## 3. 스키마 (`VerificationRule` & `VerificationFingerprint`)

파일 형식은 JSON 배열(`[...]`) 또는 `{"verifications": [...]}` 객체를 허용하며, Pydantic v2 `BaseModel`과 `ConfigDict(extra="forbid")`로 엄격 검증한다.

### 필드 정의

| 필드          | 타입                      | 제약 및 설명                                                                                                                                               |
| ------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`          | `str`                     | 공백이 아닌 고유 규칙 ID (파일 내 중복 금지)                                                                                                               |
| `matcher`     | `OverrideMatcher`         | `overrides.py`와 동일한 공간 + 축 방위 매처 (`bbox` 및/또는 `center_lat`/`center_lng` + `radius_m`, `bearing_deg`, `bearing_tolerance_deg`, `street_name`) |
| `categories`  | `list[SanityCategory]`    | 최소 1개 이상. 명시적 Enum 값만 허용하며 `"*"` 와일드카드 금지                                                                                             |
| `expected`    | `VerificationFingerprint` | 검수 시점 간선 상태의 수치 스냅샷과 허용 오차                                                                                                              |
| `reviewer`    | `str`                     | 공백이 아닌 검수자 식별자 (예: `"human"`, `"ai:<model>"`, `"ai:<model>+human"`)                                                                            |
| `reviewed_at` | `date`                    | ISO-8601 검수일 (`YYYY-MM-DD`)                                                                                                                             |
| `reason`      | `str`                     | 공백이 아닌 정상 판정 근거                                                                                                                                 |
| `source`      | `str`                     | 공백이 아닌 시각/지형 근거 출처 (`_FORBIDDEN_SOURCE_PATTERN` 검증 적용)                                                                                    |

#### 허용 `SanityCategory` Enum

`SanityCheckEntry.category`가 생성하는 6개 이상치 카테고리만 허용한다 (`override_audit` 제외).

- `"high_grade_outlier"`
- `"peak_grade_spike"`
- `"bridge_cluster_audit"`
- `"unmatched_near_bridge_steep"`
- `"bridge_abutment_steep_neighbor"`
- `"stairs_audit"`

#### `VerificationFingerprint` (`expected`) 필드

노드 방향(`u`↔`v`)이 바뀌어도 일관되게 비교하고 `axial_bearing_deg` 및 `sanity.py`의 `abs(edge.g_fwd)` 기준과 맞추기 위해 **무방향 절대값 `abs_g_fwd`**를 사용한다.

| 필드                  | 타입            | 기본값 | 설명                                                       |
| --------------------- | --------------- | ------ | ---------------------------------------------------------- |
| `abs_g_fwd`           | `float \| None` | `None` | 검수 시점 `abs(edge.g_fwd)` (%)                            |
| `grade_tolerance_pct` | `float`         | `1.5`  | `abs_g_fwd` 허용 오차 (`>= 0`)                             |
| `max_g`               | `float \| None` | `None` | 검수 시점 `edge.max_g` (%)                                 |
| `peak_tolerance_pct`  | `float`         | `3.0`  | `max_g` 허용 오차 (`>= 0`)                                 |
| `stairs`              | `bool \| None`  | `None` | 검수 시점 `edge.stairs` 값                                 |
| `len_m`               | `float \| None` | `None` | 검수 시점 `edge.len` (m) — 예기치 않은 간선 분할·병합 감지 |
| `len_tolerance_m`     | `float`         | `5.0`  | `len_m` 허용 오차 (`>= 0`)                                 |

#### 카테고리별 필수 지문 검증 규칙

각 카테고리의 핵심 지표가 빠진 빈 지문을 막기 위해 모델 검증 단계에서 다음 조건을 강제한다.

- `high_grade_outlier`, `bridge_abutment_steep_neighbor` → `expected.abs_g_fwd` 필수
- `peak_grade_spike` → `expected.max_g` 필수
- `unmatched_near_bridge_steep`, `bridge_cluster_audit` → `expected.abs_g_fwd` 또는 `expected.max_g` 중 최소 1개 필수
- `stairs_audit` → `expected.stairs` 필수

### `verifications.json` 예시

파일럿 실제 간선(`David A Balfour Park Trl`)을 정상 급경사 + 실외 계단 포함 트레일로 승인하는 예시다.

```json
{
  "verifications": [
    {
      "id": "verify_balfour_park_trl_steep_stairs",
      "matcher": {
        "center_lat": 43.688813,
        "center_lng": -79.388835,
        "radius_m": 6.0,
        "bearing_deg": 142.3,
        "bearing_tolerance_deg": 15.0,
        "street_name": "David A Balfour Park Trl"
      },
      "categories": ["high_grade_outlier", "stairs_audit"],
      "expected": {
        "abs_g_fwd": 9.72,
        "grade_tolerance_pct": 1.5,
        "max_g": 27.16,
        "peak_tolerance_pct": 3.0,
        "stairs": true,
        "len_m": 73.25,
        "len_tolerance_m": 5.0
      },
      "reviewer": "ai:qwen2.5-vl+human",
      "reviewed_at": "2026-11-29",
      "reason": "Verified real ravine trail descent with mid-segment outdoor staircase",
      "source": "NRCan HRDEM 1m DTM/DSM + City of Toronto Orthophoto (OGL-Toronto)"
    }
  ]
}
```

## 4. 매칭 · Drift 판정 · 억제 알고리즘

억제 평가는 `generate_sanity_report()` 내부에서 6개 원시 이상치 카테고리 후보 수집이 모두 끝난 **뒤**, `SanityCheckReport`를 최종 조립하기 **직전**에 결정론적으로 수행한다.

1. **Step 1 — 공간 매칭 (Spatial Matching)**
   - `overrides.py`의 `_matches_rule(seg, edge, rule)`을 사용해 각 `VerificationRule`을 모든 `(working_segments, edges)`에 매칭한다.
   - 매칭된 간선 수 `match_count == 0`이면 `stale = True`로 표시한다.
   - `match_count > 1`이면 `ambiguous = True`로 표시한다. 이 경우에도 매칭된 각 간선에 대해 Step 2 지문 검사는 계속 진행하되, 감사 로그에 모호성을 노출해 추후 `matcher` 반경·방위를 좁힐 수 있게 한다.
2. **Step 2 — 지문 및 Drift 검사 (Fingerprint / Drift Check)**
   - 매칭된 각 `(rule, edge)` 쌍에 대해 `rule.expected`에서 `None`이 아닌 모든 필드를 검사한다.
     - `abs(abs(edge.g_fwd) - expected.abs_g_fwd) <= expected.grade_tolerance_pct`
     - `abs(edge.max_g - expected.max_g) <= expected.peak_tolerance_pct`
     - `edge.stairs == expected.stairs`
     - `abs(edge.len - expected.len_m) <= expected.len_tolerance_m`
   - 모든 조건을 통과하면 해당 `(rule, edge)` 쌍은 `valid` 상태(억제 자격 부여)가 된다.
   - 하나라도 허용 오차를 벗어나면 규칙 감사 상태에 `drifted = True`를 설정하고 구체적인 불일치 사유(`drift_reasons`)를 기록하며, **억제하지 않는다**.
3. **Step 3 — 카테고리 범위 억제 (Category-Scoped Suppression)**
   - 각 후보 `SanityCheckEntry(edge_id, category)`에 대해 다음을 적용한다.
     - `edge_id`에 대해 `valid`로 판정된 규칙 중 `category in rule.categories`인 규칙이 1개 이상 존재하면 → 해당 카테고리 활성 배열에서 제거하고 `suppressed_entries`에 `verifiedBy: [rule.id, ...]`와 함께 기록한다.
     - 해당하지 않으면 활성 배열에 그대로 유지한다. 이때 `edge_id`에 매칭된 `drifted` 규칙 중 `category in rule.categories`인 규칙이 있다면, 재검수 원인을 즉시 알 수 있도록 `entry.reasons`에 `"verification drifted (<rule.id>): <drift_reason>"` 문자열을 추가한다.
   - **다중 규칙 / 다중 간선 규칙**: 한 간선에 여러 규칙이 겹쳐 매칭되더라도 `(edge_id, category)`를 덮는 `valid` 규칙이 최소 1개 있으면 억제가 적용된다. 각 `valid` 규칙의 `suppressedCount`는 해당 규칙이 실제로 억제한 `(edge_id, category)` 항목 수만큼 증가한다.

## 5. 리포트 및 CLI 계약 (`SanityCheckReport` & CLI)

### CLI 옵션 ([cli.py](../../pipeline/src/levelto_pipeline/cli.py))

- `--verifications <path>`: 선택적 `verifications.json` 경로 (기본값 `None`, 기존 CLI 실행과 완전 하위 호환).
- `--include-verified`: 선택적 불리언 플래그 (기본값 `False`). 지정 시 억제된 항목 전체 목록(`suppressedEntries`)을 `sanity-report.json`에 함께 출력해 사후 감사를 지원한다.

### `sanity-report.json` 출력 계약

- **활성 카테고리 배열**: 기존 6개 배열(`highGradeOutliers`, `peakGradeSpikes`, `bridgeClusterAudit`, `unmatchedNearBridgeSteep`, `bridgeAbutmentSteepNeighbors`, `stairsAudit`)에는 **미검수 항목과 Drift가 발생한 항목만** 남긴다. 따라서 검수가 진행될수록 활성 이상치 개수는 `0`으로 수렴하며, 후속 AI/사람 배치 검수는 남은 이상치만 증분(incremental) 처리할 수 있다.
- **`summary` 추가 필드**:
  - `verifiedSuppressed`: 지문이 유효해 활성 배열에서 억제된 총 이상치 수
  - `verificationsTotal`: 로드된 `VerificationRule` 총 개수
  - `verificationsStale`: `matchCount == 0`인 규칙 수
  - `verificationsDrifted`: 지문 불일치(Drift)가 발생한 규칙 수
- **`verificationAudit` 배열**: 각 규칙별 `VerificationAuditEntry`
  - 필드: `ruleId`, `matchedEdgeIds`, `matchCount`, `suppressedCount`, `stale`, `ambiguous`, `drifted`, `driftReasons`, `reviewer`, `reviewedAt`, `reason`, `source`
- **`suppressedEntries` 배열** (`--include-verified` 활성화 시에만 포함):
  - 억제된 각 `SanityCheckEntry.to_dict()` 결과에 `verifiedBy: list[str]` 필드를 병합해 직렬화한다.
- **`SanityCheckReport.format_summary()`**:
  - 콘솔 요약 문자열에 `verifiedSuppressed` 및 `verifications=<n> (stale=<s>, drifted=<d>)` 정보를 포함한다.

## 6. 구현 시 변경 지점 및 테스트 항목

### 구현 대상 모듈

- `pipeline/src/levelto_pipeline/graph/verifications.py` (신규): `SanityCategory`, `VerificationFingerprint`, `VerificationRule`, `VerificationAuditEntry`, `load_verifications()` 및 지문 평가·억제 로직 구현
- [overrides.py](../../pipeline/src/levelto_pipeline/graph/overrides.py): `_matches_rule`, `_FORBIDDEN_SOURCE_PATTERN` 등 공간·방위 매칭과 출처 검증 헬퍼를 공용으로 재사용 가능하도록 노출
- [sanity.py](../../pipeline/src/levelto_pipeline/graph/sanity.py): `generate_sanity_report()`에 `verifications` 인자 추가, 3단계 억제 적용, `SanityCheckReport` 요약/직렬화 확장
- [build.py](../../pipeline/src/levelto_pipeline/build.py): `build_tiles()`에 `verifications: Sequence[VerificationRule] = ()` 파라미터 추가 및 `generate_sanity_report()` 전달 (타일 생성 로직 무변경)
- [cli.py](../../pipeline/src/levelto_pipeline/cli.py): `--verifications`, `--include-verified` 플래그 파싱 및 연결

### 필수 테스트 항목 (TDD)

1. **카테고리 범위 억제**: 유효한 지문이 매칭될 때 `categories`에 포함된 카테고리만 억제되고, 동일 간선의 미포함 카테고리는 활성 이상치로 남는지 검증한다.
2. **4종 지문 Drift 감지**: `abs_g_fwd`, `max_g`, `stairs`, `len_m` 중 하나라도 허용 오차를 초과하면 억제가 해제되고 `drifted=True` 설정 및 활성 `entry.reasons`에 `"verification drifted (...)"`가 추가되는지 검증한다.
3. **스키마 검증 거부**: `OBJECTID`/`edge_id` 매처 키, 금지된 Google 출처(`_FORBIDDEN_SOURCE_PATTERN`), 빈 또는 와일드카드(`"*"`) 카테고리, 카테고리별 필수 지문 필드 누락 시 `ValidationError`가 발생하는지 검증한다.
4. **감사 플래그 정확성**: `stale=True` (`matchCount == 0`), `ambiguous=True` (`matchCount > 1`), `suppressedCount`, `--include-verified` 출력 및 `summary` 집계가 정확한지 검증한다.
5. **타일 바이트 불변성**: 동일한 입력 데이터에 대해 `--verifications` 없이 빌드한 `GraphTile`(`nodes`, `edges`)과 `--verifications`를 적용해 빌드한 `GraphTile`의 직렬화 JSON이 바이트 단위로 동일한지 검증한다.
