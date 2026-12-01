# Google Cloud Console 할당량 설정

서버의 일일 한도(`createQuota`)는 메모리 카운터라서 Vercel 같은 서버리스에서는 인스턴스마다 0부터 다시 셉니다. 실제 상한은 Google Cloud Console의 API별 일일 할당량입니다. 배포 전에 아래 값으로 설정합니다. 무료 구간을 넘으면 요금이 나갑니다.

## Places API (New): 일일 요청 한도

| 라우트                | Google 메서드                       | SKU        | 일일 한도 | 월 무료 |
| --------------------- | ----------------------------------- | ---------- | --------- | ------- |
| `/api/places/nearby`  | Nearby Search                       | Enterprise | 30        | 1,000   |
| `/api/places/search`  | Text Search                         | Pro        | 150       | 5,000   |
| `/api/places/details` | Place Details                       | Enterprise | 30        | 1,000   |
| `/api/places/photo`   | Place Photos (Place Details Photos) | Photos     | 30        | 1,000   |

서버 쪽 카운터는 위 일일 값과 월 900, 4,500으로 맞춰 두었습니다(`src/app/api/places/*/route.ts`). 콘솔 값이 최종 방어선입니다.

## Routes API: 일일 요청 한도

| 라우트                | Google 메서드                     | SKU        | 일일 한도 | 월 무료 |
| --------------------- | --------------------------------- | ---------- | --------- | ------- |
| `/api/routes/transit` | Routes: Compute Routes Essentials | Essentials | 300       | 10,000  |

서버 쪽 카운터는 일일 300회·월 9,000회로 맞춰 두었습니다(`src/lib/google/routes.ts`). 대중교통 경로 탐색은 Essentials SKU 범위의 `X-Goog-FieldMask`만 요청합니다. 콘솔 값이 최종 방어선입니다.

## 순서

1. Google Cloud Console, APIs & Services, Places API (New) 및 Routes API 각각의 Quotas 탭을 엽니다.
2. 메서드별 "Requests per day" 한도를 위 표의 값으로 낮춥니다. 메서드 이름은 콘솔 표기를 따릅니다.
3. 서버 키(`GOOGLE_MAPS_SERVER_API_KEY`)는 API 제한을 `Places API (New)`와 `Routes API`로 한정합니다. Vercel은 IP가 고정이 아니라서 IP 제한은 쓰지 않습니다.
4. 브라우저 키(`NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`)는 HTTP 리퍼러 제한에 로컬(`http://localhost:3000/*`)과 배포 도메인을 넣습니다.
5. Billing에서 예산 알림(예: 1달러, 5달러)을 켭니다.

## 미확인

`photos` 필드를 요청하면 Place Details 호출의 과금 SKU가 바뀌는지 확인하지 못했습니다. 청구서의 SKU별 사용량에서 처음 며칠 확인합니다.
