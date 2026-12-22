# CRM 이벤트 수집 개발자 가이드 (콘솔 게시용 초안)

이 문서는 콘솔 개발자 가이드에 옮겨 실을 원문입니다. 기준 계약은
`contracts/v1/crm-ingest.schema.json`(head 108)이며, 서버 경로가 배포되기 전까지는 콘솔에
게시하지 않습니다. 게시할 때는 실제로 동작하는 기능만 남겨 주세요.

## 1. 키 종류

| 키 | 형식 | 쓰는 곳 | 권한 |
|---|---|---|---|
| 비밀 수집 키 | `msk_ev_<id>.<secret>` | 고객사 서버 | `/v1/track`, `/v1/identify`, `/v1/batch`. 마케팅 동의 기록 가능 |
| 공개 키 | `pk_<id>` | 브라우저, iOS, Android 앱 | `/v1/client/batch`만. 쓰기 전용 |
| identity secret | `msk_id_…` (kid `ik_…`) | 고객사 서버 | identity token 서명. 동시에 2개까지 활성(교체용) |

비밀 키와 identity secret은 생성할 때 한 번만 보여 줍니다. 공개 키에는 허용 Origin
(`https://shop.example.com`, `https://*.example.com`)과 허용 앱 ID(번들 ID, 패키지명)를 등록합니다.

## 2. identity token

로그인한 사용자를 앱·웹에서 식별하려면 고객사 서버가 토큰을 발급합니다.

- JWT, 헤더는 `{"alg":"HS256","kid":"ik_…"}`만 허용합니다(`typ: "JWT"`는 허용).
- 클레임은 `{"wid": 워크스페이스 ID, "sub": 사용자 ID, "iat", "exp"}`이고 `exp - iat`는 7일 이하입니다.
- 서명 키는 identity secret 문자열 전체의 UTF-8 바이트입니다.
- 검증 실패(위조, 만료, 모르는 kid, `alg: none`)는 모두 `401 identity_token_invalid`입니다.
- SDK는 토큰 만료 30초 전부터 `user_id`를 붙이지 않고 익명 ID로만 보냅니다.

## 3. 동의(개인정보 보호법)

- 분석 동의와 마케팅 동의는 별개입니다. 기본값 `pending`에서는 분석 이벤트가 메모리에만 남습니다.
  브라우저 SDK 0.2.1은 서버 주소와 공개 키별로 동의와 식별자를 구분합니다. 이전 공용 저장값은
  가져오지 않으므로 사이트의 동의 기록을 확인하고 `setConsent`를 호출하세요.
- 분석 동의 거부(`DENIED`)인 프로필의 이벤트는 저장하지 않고 `rejected[].code`에
  `dropped_consent`로 알려 줍니다. 이것은 오류가 아니라 항목별 결과입니다. 배치와 단건 호출 모두
  `200`으로 응답하며, SDK는 다시 보내지 않고 오류로 보고하지도 않습니다(디버그 모드에서 한 번만 기록).
- 마케팅 동의(`GRANTED`)는 비밀 키 `identify`로만 기록합니다. 앱·웹은 철회(`DENIED`)만 보낼 수 있습니다.
- 고객사가 개인정보처리자, msgmcp가 수탁자입니다.

## 4. 이벤트 규칙

- 구매·결제·취소·환불 확정은 검증된 서버에서 서버 SDK로 전송하세요. 브라우저에서는
  상품 조회, 결제 버튼 클릭 등 행동을 보냅니다. 같은 거래를 공개 키와 비밀 키로 중복 전송하지 마세요.
- 서버 전용 이름은 `order.paid`, `order.shipped`, `order.delivered`, `order.cancelled`, `order.refunded`,
  `order.completed`, `order.accepted`, `payment.succeeded`, `payment.refunded`, `payment.failed`,
  `purchase.completed`, `refund.completed`입니다. 자동 수집 규칙에 넣을 수 없으며 공개 키로 직접
  보내면 해당 항목은 `event_name_blocked`로 거부됩니다.

- 이벤트 이름: `^[a-z][a-z0-9_.:]{0,63}$`, 숫자 6자리 이상 연속 금지(전화번호·ID 유입 방지).
- 이벤트 이름 등록: 새 이름은 비밀 키로 보낸 첫 이벤트가 등록합니다(워크스페이스당 500개까지).
  공개 키(앱·웹)는 이름을 새로 등록할 수 없어, 등록되지 않은 이름은 `event_name_unregistered`로
  항목만 거부됩니다. 앱·웹에서 쓸 이름은 콘솔의 데이터 스키마 › 이벤트 스키마에서 "새 이벤트 등록"으로
  미리 등록하거나, 고객사 서버에서 비밀 키로 한 번 보내 등록하세요. 등록한 이름은 바꿀 수 없습니다
  (세그먼트·자동화가 이름을 참조하므로). 표시 이름과 설명은 언제든 고칠 수 있고, 이름을 바꿔야 하면
  새 이름을 등록하고 기존 이름을 차단하세요.
- properties: 직렬화 8 KB 이하, 키 64개 이하, 중첩 깊이 2 이하, 문자열 1 KB 이하.
- traits: 평면 객체, 키 `^[a-z][a-z0-9_]{0,39}$`, 문자열 256자 이하. `email`, `name`, `external_id`는 예약어로 거부합니다. `phone`은 연락처 연결에만 쓰고 CRM 테이블에 저장하지 않습니다.
- `event_id`는 필수이며 키 종류(비밀·공개)별로 35일 동안 중복을 제거합니다. 같은 ID에 다른 내용이면
  `event_id_conflict`입니다. 공개 키 경로(`/v1/client/batch`)의 `event_id`는 소문자 UUIDv4여야 하며,
  아니면 `invalid_event_id`입니다. SDK가 알맞은 ID를 만들어 줍니다.
- 기기 시계가 60초 넘게 틀리면 서버가 `sent_at` 기준으로 보정합니다. 보정 전 원래 시각이 34일보다
  오래되었거나 보정 후 30일보다 오래된 이벤트는 `too_old`로 거부하고, 10분 넘게 미래인 이벤트는 수신
  시각으로 맞춥니다. SDK는 큐에 남은 30일 넘은 이벤트를 보내기 전에 버립니다.
- `event_name_unregistered`, `invalid_event_id`, `dropped_consent`, `too_old` 항목은 다시 보내도 결과가
  같아 SDK가 재시도하지 않고 버립니다.
- `profile_cap_reached`: 워크스페이스의 전체 프로필 한도에 도달해 새 프로필을 만들 항목만 거부되고 나머지
  항목은 저장됩니다. 재시도하지 않으며 `onError("item_rejected", "profile_cap_reached")`로 알려 줍니다.

## 5. 한도

| 경로 | 항목 수 | 본문 |
|---|---|---|
| `/v1/track`, `/v1/identify` | 1 | 32 KB |
| `/v1/batch` (비밀 키) | 500 | 512 KB |
| `/v1/client/batch` (공개 키) | 100 | 64 KB |

초과하면 `413`입니다.

- 속도 제한: 키별 토큰 버킷과 클라이언트 주소별
  제한이 있습니다. 넘으면 `429 rate_limited`와 `Retry-After`(초)를 돌려줍니다.
- 워크스페이스의 월 이벤트·새 프로필·저장 용량 제한에 걸리면 `429 crm_quota_exceeded`를
  받을 수 있습니다. 전체 프로필 한도를 넘길 항목은 `profile_cap_reached`로 거부됩니다.
  요금제 포함량과 추가 요금 동의 및 한도는 콘솔과 [요금표](https://messag.io/pricing)에서 확인하세요.
- 요청 주소를 확인할 수 없으면 `400 validation_failed`입니다.

브라우저 SDK는 5xx와 네트워크 오류, 응답 형식을 확인할 수 없는 성공 응답, 기다리면 풀리는
429(`rate_limited`, `crm_quota_exceeded`)를 지터를 두고 재시도합니다. 기본 대기는 최대 60초이며
`Retry-After`가 더 길면 서버가 지정한 초만큼 기다립니다. `429 profile_cap_reached`와
나머지 4xx는 재시도하지 않고 배치를 버립니다.

## 6. SDK별 시작하기

- 브라우저: `packages/sdk-browser/README.md`
- iOS(Swift Package `MsgmcpCDP`): `packages/sdk-ios/README.md`
- Android(`core` + `android`): `packages/sdk-android/README.md`

모든 SDK는 `contracts/v1/crm-vectors/`의 공유 벡터(identity token, 배치 항목 검증, 이벤트 이름,
시계 보정, 배치 분할)를 통과해야 합니다.

---

# CRM ingest developer guide (English draft)

Source text for the console developer guide; publish only once head 108 serves traffic.

1. **Keys.** Secret ingest keys (`msk_ev_…`) belong on your server and may call track, identify and
   batch, including marketing consent. Publishable keys (`pk_…`) go into web and mobile apps, may only
   call `/v1/client/batch`, and are bound to allowed origins and app ids. Identity secrets (`msk_id_…`)
   sign identity tokens; two may be active for rotation.
2. **Identity tokens.** HS256 JWT, header `{alg, kid}` (optional `typ: "JWT"`), claims `{wid, sub, iat,
   exp}`, at most 7 days. Any failure is `401 identity_token_invalid`. SDKs stop attaching `user_id`
   30 s before expiry; events always carry the anonymous id.
3. **Consent.** Analytics and marketing consent are separate. Pending events stay in memory.
   On upgrading to 0.2.1, restore verified consent and identity for the selected endpoint and key.
   Marketing consent can be granted only through secret-key identify. An event of a profile that denied
   analytics is answered `200` with the item rejected `dropped_consent`: an outcome, not an error, and
   never retried.
4. **Event names.** Report confirmed purchases and refunds through the server SDK only.
   Only a secret key registers a new event name (the first event that uses it, up to
   500 per workspace). A publishable key sending an unregistered name gets the item rejected
   `event_name_unregistered`, so register each app or web event name first: in the console (Data
   schema, Event schema, "새 이벤트 등록"), or by sending it once from your server. A registered name
   is immutable because segments and automations refer to it; its display name, description and
   property types are editable, and a rename is a new name plus blocking the old one.
5. **Rules and limits.** See sections 4 and 5 above; the machine-readable source is `x-limits` in the
   schema. Client event ids must be lowercase UUIDv4 (`invalid_event_id` otherwise); a raw timestamp
   older than 34 days is `too_old`. `429 rate_limited` carries `Retry-After`; `429 crm_quota_exceeded`
   means an event, new-profile or storage limit was reached. Check the console for usage and
   additional spending consent. An item exceeding the profile cap is rejected `profile_cap_reached`.
   The browser SDK retries 5xx, malformed success receipts, network failures and a time-bound
   429 (never `429 profile_cap_reached`), and drops `event_name_unregistered`,
   `invalid_event_id`, `dropped_consent` and `too_old` items without retrying.
6. **SDKs.** Browser, iOS and Android quick starts live in each package README, and all SDKs pass the
   shared vectors in `contracts/v1/crm-vectors/`.
