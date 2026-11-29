# 경사 한도는 평균 Grade로만 자르고, 계단은 차단하지 않고 벌점으로 처리한다

Recommended Route는 간선의 방향별 **평균 Grade 절대값**이 Mobility Preset의 Grade Limit을 넘으면 그 간선을 쓰지 않는다. 5m 구간 최대값(Peak Grade)은 표시와 경고에만 쓴다. HRDEM 1m DTM의 5m 샘플은 연석, 옹벽, 배수로 때문에 국소적으로 튀는 값이 많다. 이 값으로 자르면 평지 도심에서도 경로가 대량으로 끊긴다(Yonge-Eglinton 실데모 기준 간선의 약 4%가 8.33%를 넘었다).

Stairs도 같은 이유로 차단하지 않고 프리셋별 큰 벌점(600/900/360초)과 critical 경고로 처리한다. OSM `highway=steps`는 건물 안이나 역사 안의 계단이 섞여 있어 신뢰도가 낮다. 하드 차단하면 오탐 하나가 불필요한 큰 우회를 만든다.

## Consequences

- 평균은 낮지만 짧게 급경사인 구간이 Recommended Route에 들어갈 수 있다. 그래서 `segments[].maxGradePct`와 경고를 UI에 반드시 노출한다.
- 진짜 계단이어도 우회 비용이 벌점보다 크면 경로에 포함된다. 이 경우 `STAIR_SUSPECTED`(critical) 경고가 사용자에게 보이는 유일한 안전장치다.
