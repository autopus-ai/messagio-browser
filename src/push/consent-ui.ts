import { button, focusFirst, h, openSheet } from "./dom";

export interface ConsentChange {
  ad?: boolean;
  night?: boolean;
}

export interface ConsentResult {
  ok: boolean;
  code?: string;
  // The processing-result notices, one per changed kind, e.g.
  // "메시지오 / 2026-10-14 / 앱 푸시 광고 수신 동의 / 처리 완료".
  notices: string[];
}

export interface ConsentHost {
  sender: string;
  wording: string;
  nightWording: string;
  state(): { ad: boolean; night: boolean };
  setPushConsent(change: ConsentChange): Promise<ConsentResult>;
}

// showResult is the processing-result popup (시행령 제62조의2: a popup satisfies the notice for
// a change made in the app).
export function showResult(lines: string[], title = "처리 결과"): Promise<void> {
  return new Promise((resolve) => {
    const sheet = openSheet(title, false, resolve);
    sheet.panel.append(
      h("div", { class: "msgmcp-res", role: "status" }, ...lines.map((line) => h("div", {}, line))),
      h("div", { class: "msgmcp-btns" }, button("확인", true, () => sheet.close())),
    );
    focusFirst(sheet.panel);
  });
}

function toggle(label: string, checked: boolean) {
  const input = h("input", { type: "checkbox", role: "switch" });
  input.checked = checked;
  const row = h("label", { class: "msgmcp-row" }, h("span", {}, label), input);
  return { row, input };
}

// showConsentSettings is the advertising consent screen: the 앱 푸시 ad toggle and the night
// (21시~08시) toggle, each sent with the hash of the wording shown beside it. Night consent only
// applies with ad consent, so it is disabled while ad push is off and withdrawn with it.
export function showConsentSettings(host: ConsentHost): Promise<void> {
  return new Promise((resolve) => {
    const sheet = openSheet("광고성 정보 수신 설정", false, resolve);
    const state = host.state();
    const ad = toggle(host.wording, state.ad);
    const night = toggle(host.nightWording, state.night);
    const sync = () => {
      night.input.disabled = !ad.input.checked;
    };
    const apply = async (change: ConsentChange) => {
      ad.input.disabled = night.input.disabled = true;
      const result = await host.setPushConsent(change).catch(() => ({ ok: false, notices: [] } as ConsentResult));
      const now = host.state();
      ad.input.checked = now.ad;
      night.input.checked = now.night;
      ad.input.disabled = false;
      sync();
      await showResult(result.ok ? result.notices : ["처리하지 못했어요. 잠시 후 다시 시도해 주세요."], result.ok ? "처리 결과" : "처리 실패");
    };
    ad.input.addEventListener("change", () =>
      void apply(ad.input.checked ? { ad: true } : host.state().night ? { ad: false, night: false } : { ad: false }));
    night.input.addEventListener("change", () => void apply({ night: night.input.checked }));
    sync();
    sheet.panel.append(
      h("p", {}, `${host.sender}의 광고성 알림을 받을지 선택해 주세요. 동의는 언제든 이 화면에서 철회할 수 있어요.`),
      ad.row,
      night.row,
      h("p", { class: "msgmcp-note" }, "야간(21시~08시)에는 야간 수신에 따로 동의한 경우에만 광고 알림을 보내드려요."),
      h("div", { class: "msgmcp-btns" }, button("닫기", false, () => sheet.close())),
    );
    focusFirst(sheet.panel);
  });
}
