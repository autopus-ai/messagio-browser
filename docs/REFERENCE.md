# @messagio/sdk-browser

[설치 안내 · Installation](../README.md)

메시지오 CRM 이벤트 수집용 브라우저 SDK입니다. 공개 키(`pk_…`)로 `POST /v1/client/batch`에
이벤트와 식별 정보를 보냅니다. 응답에는 프로필 데이터가 담기지 않으며(쓰기 전용), 연동 방법은
[Messagio developer guide](https://messag.io/developers)에서 확인하세요.

> 상태: 이 패키지는 계약과 공유 벡터에 맞춘 로컬 테스트(vitest + jsdom)로 검증합니다.

[행동 분석 모듈](analytics.md)을 선택하면 분석 동의 후 페이지 조회, 세션 시작, 등록한 버튼 클릭과 선택한 스크롤·체류 이벤트를 기록할 수 있습니다. 기본 설치에는 자동 수집이 없습니다. 기존 페이지 조회 코드와 같은 행동을 중복 전송하지 마세요.

## 0.2.1로 업데이트할 때

기존 버전은 같은 사이트의 여러 공개 키가 한 저장소를 공유했습니다. 0.2.1부터 서버 주소와
공개 키가 같을 때만 동의, 익명 ID, 토큰, 전송 대기 이벤트를 공유합니다. 이전 버전의 공용
저장값은 소유자를 확인할 수 없어 자동으로 가져오지 않습니다. 사이트가 보관한 사용자의 실제
선택을 확인한 후 `setConsent`를 다시 호출하고, 로그인 상태라면 서버에서 새 토큰을 받으세요.
선택이 확인되지 않으면 기본값 `pending`을 유지합니다.

## 고객 문의 버튼

고객 문의함에서 헬프센터를 활성화한 뒤 공개 주소 끝의 32자 ID만 사용하세요. 문의 버튼은 CRM 추적과 별도로 동작합니다. 브라우저에서 페이지가 준비된 뒤 한 번 호출하세요.

```ts
import { mountInbox, helpCenterUrl } from "@messagio/sdk-browser/inbox";

const publicId = "0123456789abcdef0123456789abcdef"; // Replace with your public ID.
const remove = mountInbox({ publicId, position: "right", bottom: 0 });
// For a custom link or server-rendered page, use helpCenterUrl(publicId).
// Call remove() when the component unmounts.
```

문의는 새 창에서 열립니다. 사이트 주소와 고객 ID를 전송하지 않습니다. 좌측 배치는 `position: "left"`, 하단 메뉴 여백은 `bottom` 0~240px, CSP 스타일 허용은 `nonce`로 설정합니다. 스크립트 태그로 설치했다면 중복 호출하지 마세요. 고객 API 키, 세션, 운영 키는 넣지 않습니다.

## 빠른 시작 (한국어)

```html
<script src="/vendor/msgmcp.js"></script>
<script>
  const cdp = msgmcp.init({ key: "pk_0123456789abcdef0123456789abcdef" });
  cdp.track("page.view");
</script>
```

ESM 번들러를 쓰면:

```ts
import { init } from "@messagio/sdk-browser";

const cdp = init({ key: "pk_…", appVersion: "1.4.0", onError: (code) => console.debug(code) });

// 1. 동의 전에는 이벤트가 메모리에만 머물고 전송·저장되지 않습니다(기본값 pending).
cdp.track("signup", { plan: "pro" });

// 2. 사용자가 분석 동의를 하면 큐가 localStorage에 미러링되고 전송이 시작됩니다.
cdp.setConsent({ analytics: true });           // 거부: { analytics: false } → 큐 삭제, 이후 이벤트 무시
cdp.setConsent({ analytics: true, marketing: false }); // 마케팅은 철회(DENIED)만 가능합니다

// 3. 로그인 후, 고객사 백엔드가 서명한 identity token과 함께 식별합니다.
cdp.identify("user-42", { token: tokenFromYourBackend, traits: { plan: "pro" } });

// 4. 로그아웃 시 새 익명 ID로 초기화합니다.
cdp.reset();
```

- identity token은 반드시 고객사 서버에서 워크스페이스 identity secret(`msk_id_…`)으로 HS256 서명해
  발급합니다(`@messagio/sdk`의 `signIdentityToken`). 브라우저에 secret을 두지 마세요.
- 마케팅 수신 동의(GRANTED)는 비밀 키(`msk_ev_…`)를 쓰는 서버 `identify`로만 기록할 수 있습니다.
- 공개 키의 `allowed_origins`에 사이트 Origin을 등록해야 합니다.
- 브라우저에는 조회·클릭 등 행동만 기록합니다. 구매·결제·환불 확정은 고객사 서버에서 검증한 뒤
  서버 SDK로 전송하고, 재시도할 때 같은 거래의 이벤트 ID를 유지하세요.

## Quick start (English)

```ts
import { init } from "@messagio/sdk-browser";

const cdp = init({ key: "pk_…" });
cdp.track("page.view");                       // kept in memory while consent is pending
cdp.setConsent({ analytics: true });          // persists the queue and starts sending
cdp.identify("user-42", { token });           // token minted by your backend (HS256, kid, ≤ 7 days)
cdp.reset();                                  // on logout: new anonymous id, token and queue cleared
```

The script-tag build (`dist/msgmcp.js`) exposes a single global, `window.msgmcp`, with `init`.

On upgrade to 0.2.1, restore consent from your own consent manager and re-identify
the signed-in user. Legacy unscoped data is never imported. Send verified purchases
and refunds from the server SDK, with an idempotent event ID for each operation.

## Behaviour

| Topic | Behaviour |
|---|---|
| Size | Web push is a separate entry point with its own size budget. |
| Queue | After analytics consent, events persist individually per endpoint and key in first-party storage. At most 500 events (oldest dropped, `onError("queue_overflow")`). If storage is blocked or full, unsaved events survive only in memory. |
| Flush | Every 5 s, at 20 queued events, and with `navigator.sendBeacon` (text/plain) on `pagehide` or when hidden. A beacon leaves the original IDs queued for HTTP confirmation. |
| Batches | At most 100 items and 64 KB per body (the sendBeacon budget), cut by the shared `split` vectors. |
| Retry | 5xx, network failures, malformed success receipts and a time-bound 429 (`429 profile_cap_reached` is final). Backoff grows to 60 s with equal jitter. A longer `Retry-After` in seconds takes precedence. Other failure statuses drop the batch (`onError("batch_rejected", status)`). |
| Item results | Items the server rejects inside a 200 are never retried. `event_name_unregistered`, `invalid_event_id`, `dropped_consent` and `too_old` are quiet: with `debug: true` each code is logged once with `console.debug`; any other code is `onError("item_rejected", code)`. |
| Identity | A scoped first-party UUIDv4 rotates on reset and consent withdrawal. `user_id` is attached only while the token has more than 30 s left. A token the server refuses is forgotten and the batch is re-sent anonymously. |
| Validation | Items the server would reject are dropped locally with the contract's code (`invalid_event_name`, `properties_invalid`, …). Keys that look like personal data (`phone`, `email`, …) log one console warning. |
| Privacy | No IP, user agent or location is collected. Context holds the library name/version, optional app version, `navigator.language` and the time zone. |

## Web push

웹 푸시(구독, 광고 수신 동의 화면, 서비스 워커 `msgmcp-sw.js`)는 별도 진입점 `@messagio/sdk-browser/push`
(스크립트 태그: `msgmcp-push.js`)입니다. 사용법은 [`docs/push.md`](push.md)를 보세요.

## 온사이트 메시지

콘솔의 고객 데이터 > 온사이트 메시지에서 게시한 팝업(모달), 바텀시트, 상단·하단 배너를 사이트에 띄웁니다.
별도 진입점 `@messagio/sdk-browser/onsite`(스크립트 태그: `msgmcp-onsite.js`, gzip 약 5 KB)이며
`msgmcp.js` 다음에 불러옵니다.

```html
<script src="/msgmcp.js"></script>
<script src="/msgmcp-onsite.js"></script>
<script>
  const client = msgmcp.init({ key: "pk_..." });
  client.setConsent({ analytics: true }); // 동의 전에는 메시지를 가져오지 않습니다
  const onsite = msgmcp.initOnsite(client);
</script>
```

```ts
import { init } from "@messagio/sdk-browser";
import { initOnsite } from "@messagio/sdk-browser/onsite";
const onsite = initOnsite(init({ key: "pk_..." }));
onsite.refresh(); // 지금 다시 가져오기 (identify·reset 뒤에는 자동)
onsite.destroy(); // 화면과 리스너 정리
```

- 방문자에게 해당하는 메시지만 `POST /v1/client/onsite`로 받아 옵니다. 세그먼트 대상 메시지는 서버가 판정하며,
  응답에는 세그먼트나 프로필 정보가 담기지 않습니다.
- 페이지 URL 규칙(포함·일치·시작)은 `location.pathname + location.search`에 대해 페이지를 열 때와 SPA 이동
  (`history.pushState`/`replaceState`, `popstate`) 때마다 다시 판정합니다.
- 트리거: 페이지 로드, N초 후, 스크롤 N%, 이탈 의도(마우스가 있는 데스크톱만). 한 번에 하나만 보여 줍니다.
- 노출 빈도(방문자당 1회, 세션당 1회, N일마다)와 "다시 보지 않기"는 이 브라우저의 저장소에 기록합니다.
- 모달과 바텀시트는 포커스를 가두고 Esc로 닫히며 닫힌 뒤 이전 위치로 포커스를 돌려줍니다. 배너는 이름 붙은
  region입니다. `prefers-reduced-motion`이면 애니메이션을 끕니다.
- 삽입한 폼은 SDK가 직접 그려 제출합니다(폼의 허용 출처에 사이트 주소가 있어야 합니다). Turnstile이 필요한
  폼은 호스팅 폼 페이지로 가는 "폼 열기" 링크로 대신합니다.
- `onsite.impression`, `onsite.click`, `onsite.dismiss`, `onsite.form_submit` 이벤트(`properties.message_id`)를
  기존 배치 경로로 보내며, 콘솔의 메시지 결과가 이를 집계합니다.
