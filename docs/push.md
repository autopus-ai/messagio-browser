# 메시지오 웹 푸시 가이드 (브라우저 SDK)

> 상태: 기기 등록·수신 확인 경로는 `/v1/client/push/devices`, `/v1/client/push/receipts`입니다. 이 SDK는
> 계약(`contracts/v1/push-client.schema.json`)과 공유 벡터(`contracts/v1/crm-vectors/push`)에 맞춘
> 로컬 테스트(vitest + jsdom)로 검증합니다.

메시지오 웹 푸시는 기존 CRM 브라우저 SDK(`@messagio/sdk-browser`)에 붙는 확장입니다. 같은 공개 키(`pk_…`)와
같은 익명 ID·로그인 정보를 쓰므로 키나 사용자 모델을 따로 만들 필요가 없습니다.

## 0. 준비물

| 항목 | 어디서 | 비고 |
| --- | --- | --- |
| 푸시 앱 ID (`pap_…`) | 콘솔 > 푸시 > 앱 | 사이트 하나당 앱 하나 |
| VAPID 공개 키 | 콘솔 > 푸시 > 앱 > 웹 | 키 쌍은 메시지오가 만들어 보관합니다. 업로드할 것은 없습니다 |
| 공개 키 `pk_…` | 콘솔 > CRM > 수집 키 | `allowed_origins`에 사이트 Origin을, 키의 푸시 앱 연결에 위 앱을 등록하세요 |
| HTTPS | 사이트 | 서비스 워커와 웹 푸시는 HTTPS에서만 동작합니다 |

## 1. 서비스 워커 올리기

**새로 쓰는 경우.** 패키지의 `dist/msgmcp-sw.js`를 사이트 루트(`https://example.com/msgmcp-sw.js`)에 그대로
올리세요. SDK가 이 파일을 직접 등록합니다(`serviceWorker` 옵션으로 경로를 바꿀 수 있습니다).

**이미 서비스 워커가 있는 경우.** 한 범위(scope)에는 서비스 워커가 하나만 등록됩니다. 기존 워커 맨 위에
아래 한 줄을 넣고(`dist/msgmcp-sw-import.js`와 같은 내용), SDK에는 기존 워커의 경로를 알려 주세요.

```js
// sw.js (고객사 기존 서비스 워커)
importScripts("/msgmcp-sw.js");
```

```js
msgmcp.initPush(cdp, { /* … */ serviceWorker: "/sw.js" });
```

- 메시지오 푸시가 아닌 메시지(다른 푸시 솔루션)는 건드리지 않으므로 기존 `push` 핸들러가 그대로 처리합니다.
  기존 핸들러에서 메시지오 푸시를 건너뛰려면 `self.msgmcpSw.isMsgmcpPush(event.data.json())`를 쓰세요.
- 가져온(import) 경우에는 워커의 설치·활성화 흐름(`skipWaiting`, `clients.claim`)을 바꾸지 않습니다.
- 수신 확인을 보낼 공개 키와 API 주소는 페이지의 SDK가 워커에 메시지로 전달합니다.

## 2. SDK 불러오기

웹 푸시는 CRM 스니펫(6 KB 이하)과 분리된 별도 파일입니다. 푸시를 쓰지 않는 페이지는 더 받지 않습니다.

```html
<script src="/vendor/msgmcp.js"></script>
<script src="/vendor/msgmcp-push.js"></script>
<script>
  const cdp = msgmcp.init({ key: "pk_0123456789abcdef0123456789abcdef" });
  const push = msgmcp.initPush(cdp, {
    appId: "pap_0123456789abcdef0123456789abcdef",
    vapidPublicKey: "BPx…",          // 콘솔에 표시된 VAPID 공개 키
    sender: "메시지오쇼핑",           // 처리 결과 안내에 쓰는 전송자 명칭
  });
</script>
```

ESM 번들러:

```ts
import { init } from "@messagio/sdk-browser";
import { initPush } from "@messagio/sdk-browser/push";

const cdp = init({ key: "pk_…" });
const push = initPush(cdp, { appId: "pap_…", vapidPublicKey: "BPx…", sender: "메시지오쇼핑" });
```

| 옵션 | 기본값 | 설명 |
| --- | --- | --- |
| `appId`, `vapidPublicKey`, `sender` | 필수 | 푸시 앱, VAPID 공개 키, 전송자 명칭 |
| `serviceWorker` | `"/msgmcp-sw.js"` | 워커 경로 또는 `ServiceWorkerRegistration`(이나 그것을 돌려주는 함수) |
| `serviceWorkerScope` | 워커 위치 | 등록 범위 |
| `softPrompt` | 기본 문구 | 사전 안내 창 문구(`title`, `body`, `allow`, `later`). `false`면 바로 브라우저 권한 창을 띄웁니다 |
| `promptCooldownDays` | `7` | "나중에" 후 `shouldPrompt()`가 다시 `true`가 되기까지의 일수 |
| `wording`, `nightWording` | 아래 4절 | 동의 화면 문구 |
| `onDeepLink` | `location.assign` | 앱 링크(`http(s)`가 아닌 주소)를 받는 콜백 |
| `appVersion` | 없음 | 기기 정보에 함께 기록할 사이트 버전 |
| `onError` | 없음 | `push_register_rejected`, `receipts_rejected` 등 오류 코드 |

## 3. 구독하기

```ts
button.addEventListener("click", async () => {
  const { status, deviceId } = await push.subscribe();
});
```

`subscribe()`는 반드시 클릭 같은 사용자 동작 안에서 부르세요. 순서는 다음과 같습니다.

1. **사전 안내(soft prompt).** 브라우저 권한 창은 한 번 거절되면 다시 띄울 수 없으므로, 먼저 SDK의 안내 창을
   보여 주고 "알림 받기"를 누른 경우에만 브라우저 권한을 요청합니다.
2. **서비스 워커 등록과 구독.** 앱의 VAPID 공개 키로 구독합니다. 다른 키로 만든 구독은 교체합니다.
3. **기기 등록.** 구독 정보(endpoint, 키)와 권한, 익명 ID를 메시지오에 등록합니다.

| `status` | 의미 |
| --- | --- |
| `subscribed` | 구독·등록 완료 (`deviceId`는 `pdv_…`) |
| `dismissed` | 안내 창에서 "나중에"를 누르거나 닫음 |
| `denied` | 브라우저 알림 권한이 거부됨 (브라우저 설정에서만 되돌릴 수 있습니다) |
| `add_to_home_screen` | iPhone·iPad Safari 탭이어서 "홈 화면에 추가" 안내를 보여 줌 |
| `unsupported` | 웹 푸시를 지원하지 않는 브라우저 (iOS 16.4 미만 등) |
| `failed` | 구독이나 등록 실패 (`onError`로 원인 코드 전달) |

자동으로 안내 창을 띄우려면 `push.shouldPrompt()`가 `true`일 때만 부르세요("나중에" 후 7일 동안은 `false`).

**iPhone·iPad.** iOS Safari는 홈 화면에 추가한 사이트에서만 웹 푸시를 받을 수 있습니다(iOS 16.4 이상). 일반
탭에서 `subscribe()`를 부르면 SDK가 "홈 화면에 추가하면 알림을 받을 수 있어요" 안내 시트를 보여 줍니다.
카카오톡 등 인앱 브라우저에서는 Safari로 여는 단계가 함께 안내됩니다. 홈 화면 아이콘으로 다시 접속한 뒤 버튼을
누르면 정상적으로 구독됩니다. 웹 앱 매니페스트(`<link rel="manifest">`, `display: "standalone"`)가 필요합니다.

**자동 갱신.** SDK는 CRM 전송 타이머(기본 5초)에 맞춰 상태를 확인하고, 구독 주소·권한·로그인 상태·기기
정보가 바뀌었거나 마지막 등록 후 24시간이 지났을 때만 다시 등록합니다. 브라우저가 구독을 바꾸면 이전 주소를
`previous_token`으로 함께 보내 같은 기기 ID가 유지됩니다.

## 4. 광고성 정보 수신 동의

브라우저 알림 권한은 광고 수신 동의가 아닙니다(KISA 안내서 Q&A 02-03). 광고성 푸시는 별도 동의가 있어야
발송되며, 야간(21시~08시) 광고는 야간 수신 동의가 추가로 필요합니다.

**기본 동의 화면.**

```ts
push.showConsentSettings();
```

- "광고성 정보 수신 동의 (앱 푸시)" 토글과 "야간 광고성 정보 수신 동의 (앱 푸시, 21시~08시)" 토글을 보여
  줍니다. 야간 토글은 광고 수신에 동의한 경우에만 켤 수 있고, 광고 수신을 끄면 함께 철회됩니다.
- 변경이 처리되면 **처리 결과 안내** 팝업을 띄웁니다(정보통신망법 시행령 제62조의2, 앱 안의 팝업으로 갈음).

  `메시지오쇼핑 / 2026-10-14 / 앱 푸시 광고 수신 동의 / 처리 완료`

  (거부는 "수신 거부", 야간은 "앱 푸시 야간 광고 수신 동의|거부". 날짜는 한국 시간 기준)
- 실패하면 토글을 원래대로 돌리고 "처리하지 못했어요" 안내를 보여 줍니다.

**직접 만든 화면.**

```ts
const result = await push.setPushConsent({ ad: true });          // { night: true }, { ad: false } …
if (result.ok) showMyPopup(result.notices);                       // 처리 결과 안내는 고객사 화면에서 직접 보여 주세요
```

- 동의 기록에는 화면에 보인 문구의 SHA-256 해시(`wording_hash`)와 화면 ID(`msgmcp.consent.v1`, `screenId`
  옵션)가 증빙으로 함께 저장됩니다. 직접 만든 화면이라면 `wording`/`nightWording` 옵션에 **실제로 보여 준
  문구**를 그대로 넣으세요.
- 문구를 바꿀 때는 반드시 "광고"가 들어가야 합니다("혜택 알림 동의"는 광고 동의로 인정되지 않습니다). "광고"가
  없는 문구를 주면 SDK가 콘솔 경고를 남기고 기본 문구를 보여 주고 기록합니다.
- 동의는 이 기기(브라우저)에 기록되며, 로그인 중(아래 5절)이면 회원 프로필에도 함께 기록됩니다.
- 동의는 분석 동의(`cdp.setConsent`) 대기 중에도 즉시 전송됩니다. 법적 기록이므로 분석 큐를 거치지 않습니다.
- 기기가 등록되기 전(`subscribe()` 전)에는 `device_not_registered`로 실패합니다.
- API나 콘솔에서 바꾼 동의는 SDK가 알릴 수 없습니다. `crm.consent_changed` 웹훅을 받아 고객사가 14일 이내에
  처리 결과를 알려야 합니다.

## 5. 로그인과 로그아웃

별도 호출이 필요 없습니다. CRM SDK의 로그인·로그아웃을 그대로 따릅니다.

```ts
cdp.identify("user-42", { token: tokenFromYourBackend }); // 기기가 회원 프로필로 옮겨집니다
cdp.reset();                                              // 로그아웃: 새 익명 프로필로 옮기고(reset) 회원 동의는 더 이상 적용되지 않습니다
```

- 로그아웃한 기기에는 회원의 광고 동의가 적용되지 않습니다(KISA Q&A 04-04). 기기에서 직접 받은 동의는 유지됩니다.
- identity token이 만료되기만 한 경우에는 기기를 로그아웃시키지 않습니다.

## 6. 알림 표시와 클릭

알림 내용은 서버가 만든 그대로 표시됩니다. 광고 푸시의 `(광고)` 표시, 전송자 명칭, 하단의
"무료 수신거부: 알림 하단 [수신거부]" 문구는 서버가 넣으므로 SDK나 고객사가 따로 붙이지 않습니다.

| 누른 곳 | 동작 | 수신 확인 |
| --- | --- | --- |
| 알림 본문 | `url`이 `http(s)`면 그 페이지를 열거나 이미 열린 탭으로 이동, 앱 링크면 `onDeepLink`, 없으면 사이트 | `opened` |
| 고객사 버튼(최대 2개) | 버튼의 주소를 같은 규칙으로 엶 | `opened` |
| `수신거부` (광고 푸시에 항상 마지막) | 메시지오 수신거부 페이지(`https://messag.io/u/p/…`)를 로그인 없이 엶 | 없음 |

- 브라우저가 보여 주는 버튼 수가 3개보다 적으면(일부 데스크톱 Chrome은 2개) 고객사 버튼을 줄이고
  `수신거부`는 항상 남깁니다.
- 앱 링크는 열린 탭이 있으면 그 탭의 `onDeepLink`로 전달하고, 없으면 사이트를 `#msgmcp_deep_link=…`로 열어
  SDK가 초기화될 때 `onDeepLink`를 부릅니다.

## 7. 수신 확인

서비스 워커가 알림을 표시하면 `delivered`, 누르면 `opened`, 닫으면 `dismissed`를 메시지오에 보냅니다.
이 값으로 도달률·오픈율과 대체 발송(`not_delivered:5m` → 알림톡/문자)이 동작합니다.

- 수신 확인은 CRM 수집 한도에 포함되지 않으며, 분석 동의 대기 중에도 보냅니다(메시지 전달 기록).
- 워커가 바로 보내지 못하면 보관했다가, 페이지가 열릴 때 SDK의 큐로 넘겨 CRM 전송 타이머마다 다시 보냅니다
  (한 번에 100건, 최대 500건 보관, 페이지를 떠날 때는 `sendBeacon`).

## 8. 개인정보와 저장 데이터

- 요청에는 IP, 전체 User-Agent, 위치를 담지 않습니다. 기기 정보는 SDK 버전, 사이트 버전, 언어, 시간대뿐입니다.
- `localStorage["msgmcp:push"]`에 마지막 등록 정보(구독 주소·키·기기 ID)와 이 기기의 동의 상태를,
  `localStorage["msgmcp:prq"]`에 미전송 수신 확인을 저장합니다. 사용자가 알림 권한을 허용한 뒤에만 생깁니다.

## 9. 문제 해결

| 증상 | 확인할 것 |
| --- | --- |
| `failed` + `push_register_rejected` `origin_not_allowed` | 공개 키 `allowed_origins`에 현재 Origin이 있는지 |
| `app_not_found` | 공개 키가 그 푸시 앱에 연결되어 있는지, `appId`가 맞는지 |
| 알림이 오지 않음 | 서비스 워커가 사이트 루트 범위로 등록됐는지(개발자 도구 > Application > Service Workers), 운영체제 알림 설정 |
| iPhone에서 버튼을 눌러도 안내만 나옴 | 홈 화면 아이콘으로 접속했는지, 매니페스트 `display`가 `standalone`인지 |
| 광고 푸시가 야간에 오지 않음 | 정상입니다. 야간 동의가 없으면 다음 날 08시로 미뤄집니다 |
