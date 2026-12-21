# 브라우저 행동 분석

기존 브라우저 SDK에 필요한 경우만 추가합니다. 같은 클라이언트의 `track` 큐와 수집 키를 쓰므로 CRM과 분석을 위해 같은 행동을 두 번 전송할 필요가 없습니다.

## 설치

```ts
import { init } from "@messagio/sdk-browser";
import { installAnalytics } from "@messagio/sdk-browser/analytics";

const cdp = init({ key: "pk_0123456789abcdef0123456789abcdef" });
const analytics = installAnalytics(cdp, {
  routes: [{ path: "/pricing", name: "pricing.viewed" }],
  clicks: [
    { key: "demo", name: "demo.clicked" },
    { key: "trial", name: "trial.clicked", byId: true },
  ],
  utm: { source: ["newsletter"], campaign: ["winter"] },
  maxEventsPerSession: 100,
  scroll: false,
  engagement: false,
  heatmap: false,
});

// Call from the site's consent handler when the visitor explicitly agrees.
function acceptAnalytics() {
  cdp.setConsent({ analytics: true });
}
function declineAnalytics() {
  cdp.setConsent({ analytics: false });
}
```

스크립트 태그를 사용한다면 아래 두 파일을 같은 버전으로 배포하세요. 위 예시의 `init`과 `installAnalytics` 대신 전역 함수를 사용합니다.

```html
<script src="/vendor/msgmcp.js"></script>
<script src="/vendor/msgmcp-analytics.js"></script>
<script>
  const cdp = msgmcp.init({ key: "pk_0123456789abcdef0123456789abcdef" });
  const analytics = msgmcpAnalytics.installAnalytics(cdp, {
    clicks: [
      { key: "demo", name: "demo.clicked" },
      { key: "trial", name: "trial.clicked", byId: true }
    ]
  });
</script>
<button data-messagio="demo">데모 신청</button>
<button id="trial">체험하기</button>
```

공개 수집 키의 허용 Origin을 먼저 등록하세요. 엄격한 이벤트 스키마를 사용하는 워크스페이스라면 발송할 이름과 속성도 미리 등록하세요.

## 동의와 중복 방지

- 분석 동의가 없으면 자동 수집 리스너를 시작하지 않습니다. 이전에 동의한 브라우저는 설치 시점에 시작하고 나중에 동의하면 그 시점의 페이지부터 기록합니다. 자동 수집을 켜도 마케팅 수신 동의는 변경되지 않습니다.
- 동의 철회 시 SDK는 로컬 대기열을 비우고 자동 수집과 준비 중인 후속 배치를 중단합니다. 이미 전송된 요청은 회수할 수 없습니다.
- 로그아웃 시 `cdp.reset()`은 기존 방문자 세션을 지우고 이 페이지의 자동 수집을 중지합니다. 다른 사용자를 위해서는 동의 상태를 확인해 `setConsent`에 다시 전달하세요. 사이트 차원의 분석 동의 자체를 철회하는 경우 `setConsent({ analytics: false })`를 호출하세요.
- 같은 클라이언트로 다시 설치하면 기존 인스턴스를 반환합니다. 규칙 변경은 `analytics.destroy()` 후 재설치하세요. `cdp.destroy()`도 리스너를 정리합니다.
- 기존에 페이지마다 직접 `track("page.view", ...)`을 호출했다면 같은 행동에 대한 중복 호출을 제거하세요. 수동 이벤트와 자동 이벤트가 서로 다른 ID로 제출되면 각각 집계됩니다.

## 이벤트와 비용 범위

| 발생 조건 | 이벤트 | 추가 속성 |
|---|---|---|
| 탭의 첫 활동 또는 마지막 자동 기록 대상 활동 후 30분 이상 경과 | `session.started` | 허용한 UTM 값 |
| 초기 페이지와 pathname이 변경되는 SPA 이동 | `page.viewed` 또는 일치한 경로의 규칙 이름 | 없음 |
| 별도로 등록한 클릭 대상 | 클릭 규칙 이름, 예를 들어 `element.clicked` | `element_key` |
| `scroll: true`인 경우 | `scroll.depth` | `percent` 25, 50, 75, 100 |
| `engagement: true`인 경우 | `page.engaged` | `seconds` 10 |

모든 자동 이벤트에 무작위 `session_id`가 포함됩니다. `pushState`, `replaceState`, 뒤로·앞으로 가기를 감지합니다. 쿼리나 해시만 바뀔 때는 조회를 추가하지 않습니다. 보이는 동안 누적 10초에 이르면 페이지당 한 번 참여 이벤트를 보냅니다. 스크롤은 뷰포트 하단이 넘은 각 구간을 페이지당 한 번만 기록합니다.

`maxEventsPerSession`은 세션 시작을 포함해 한 탭의 자동 이벤트만 제한합니다. 기본 100건, 허용 범위 1~1,000건입니다. 세션은 탭의 `sessionStorage`에 보관합니다. `sessionStorage: null`을 주거나 저장소가 차단되면 페이지 메모리를 사용하므로 새로고침 시 한도가 초기화될 수 있습니다. 이 설정은 수동 이벤트나 다른 기기까지 합산하는 월 과금 한도가 아닙니다. 예를 들어 새 세션에서 페이지를 세 번 보면 기본 4건이고, 등록한 버튼을 한 번 누르면 5건입니다.

### 선택한 요소의 클릭 분포

`heatmap: true`를 지정하면 등록한 클릭 이벤트 하나에만 두 속성이 추가됩니다. 추가 이벤트는 생기지 않습니다.

- `click_cell`은 클릭 순간 보이는 화면을 가로 6칸과 세로 4칸으로 나눈 위치입니다. 왼쪽 위가 0, 첫 줄 오른쪽 끝이 5, 오른쪽 아래가 23입니다.
- `page_event`는 현재 경로에 연결한 이벤트 이름입니다. 매핑이 없으면 `page.viewed`입니다.
- 키보드로 활성화한 클릭과 화면 밖 좌표에서는 두 속성을 생략합니다. 원시 좌표, 입력값, 화면 이미지와 URL은 저장하지 않습니다.
- 같은 클릭 키를 한 목록에 두 번 등록할 수 없습니다. 부모와 자식이 모두 일치해도 한 번만 기록합니다.

## 안전한 매핑

- `routes`와 `clicks`는 각각 최대 50개입니다. 경로와 클릭 키는 같은 목록 안에서 중복할 수 없습니다. 경로는 `/`로 시작하는 200자 이하의 고정 경로입니다. 영문·한글 완성형·숫자·`_.~-/`를 쓸 수 있습니다. 쿼리, 해시, 퍼센트 인코딩, `//`, `.`과 `..` 경로 구간은 받지 않습니다. 예를 들어 `/가격`으로 등록하면 인코딩된 한글 URL도 일치합니다.
- 이벤트 이름은 영문 소문자로 시작하고 소문자·숫자·`_.:`를 사용해 64자 이내로 지정합니다. 클릭 키에는 하이픈도 허용합니다. 연속 숫자 6자리와 전화·이메일·비밀번호 등 민감한 키는 허용하지 않습니다. 결제·배송·취소·환불 같은 확정 주문 이벤트는 서버나 커머스 연동에서 보내세요.
- 클릭 대상은 기본적으로 `data-messagio`가 설정한 키와 정확히 일치하는 요소입니다. `byId: true`는 고정 DOM id와 일치시킵니다. 가장 가까운 일치 요소 하나만 선택하고 같은 요소의 두 규칙이 일치하면 데이터 속성을 우선합니다. 폼 입력 영역과 `contenteditable`, `data-messagio-ignore`가 있는 요소 안의 클릭은 제외합니다.
- URL, 리퍼러, 입력값, 링크 주소, 버튼 문구는 자동으로 보내지 않습니다. `utm`의 `source`, `medium`, `campaign`, `term`, `content`별로 미리 정한 값 최대 50개만 해당 `utm_*` 쿼리와 정확히 일치할 때 기록합니다. 중복 매개변수는 건너뜁니다. 허용값은 클릭 키와 같은 형식으로 지정합니다.

## 로컬 미리보기

```ts
const preview = init({ key: "pk_0123456789abcdef0123456789abcdef", previewOnly: true });
const probe = installAnalytics(preview, {
  clicks: [{ key: "demo", name: "demo.clicked" }],
  onEvent: ({ name, properties }) => console.log(name, properties),
});
preview.setConsent({ analytics: true });
// After testing:
probe.destroy();
preview.destroy();
```

`previewOnly: true`는 저장소·이벤트 큐·네트워크 전송을 사용하지 않고 동의와 규칙 동작을 로컬에서 확인합니다. 웹 푸시와 온사이트 모듈은 연결할 수 없습니다. `onEvent`는 브라우저가 감지한 자동 이벤트를 관찰하며 서버 수신 증거는 아닙니다. 애드온에만 `debugOnly: true`를 주면 자동 이벤트만 로컬에서 관찰하고 기존 클라이언트의 동의 전송과 수동 이벤트 전송은 그대로 유지합니다.
