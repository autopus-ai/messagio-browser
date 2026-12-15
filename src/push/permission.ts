import { button, focusFirst, h, openSheet } from "./dom";
import { webPermission, type Permission } from "./wire";

// Copy of the soft prompt shown before the browser's own permission prompt. The browser
// prompt can be refused for good in one click, so it is only asked for after a yes here.
export interface SoftPromptCopy {
  title: string;
  body: string;
  allow: string;
  later: string;
}

export const SOFT_PROMPT: SoftPromptCopy = {
  title: "알림을 받아보시겠어요?",
  body: "주문·배송 같은 중요한 소식을 알림으로 알려드려요. 알림은 언제든 브라우저 설정에서 끌 수 있어요.",
  allow: "알림 받기",
  later: "나중에",
};

export function pushSupported(): boolean {
  return typeof navigator !== "undefined" && "serviceWorker" in navigator &&
    typeof PushManager !== "undefined" && typeof Notification !== "undefined";
}

export function currentPermission(): Permission {
  return typeof Notification === "undefined" ? "unknown" : webPermission(Notification.permission);
}

// isIOS covers iPhone, iPod and iPadOS, which reports itself as a Mac with touch.
export function isIOS(nav: Navigator = navigator): boolean {
  return /iPad|iPhone|iPod/.test(nav.userAgent) || (nav.platform === "MacIntel" && nav.maxTouchPoints > 1);
}

// isStandalone is true when the site runs from the home screen. iOS Safari delivers web push
// (16.4+) only there, so a browser tab gets the "홈 화면에 추가" guide instead of a prompt.
export function isStandalone(): boolean {
  const legacy = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return legacy || (typeof matchMedia === "function" && matchMedia("(display-mode: standalone)").matches);
}

// iosMajor reads "OS 17_4" from the user agent; null when it is not there (iPadOS desktop UA).
export function iosMajor(userAgent: string): number | null {
  const match = / OS (\d+)_(\d+)/.exec(userAgent);
  if (!match) return null;
  return Number(match[1]) + Number(match[2]) / 100;
}

const IN_APP = /KAKAOTALK|NAVER\(inapp|Instagram|FBAN|FBAV|Line\//i;

// softPrompt resolves with the permission the person ended with, or "dismissed" for 나중에.
// The native prompt is requested inside the click handler so it keeps the user gesture.
export function softPrompt(copy: SoftPromptCopy): Promise<Permission | "dismissed"> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: Permission | "dismissed") => {
      if (!settled) resolve(value);
      settled = true;
    };
    const sheet = openSheet(copy.title, false, () => finish("dismissed"));
    const allow = () => {
      const asked = Notification.requestPermission();
      settled = true;
      sheet.close();
      void Promise.resolve(asked).then((value) => resolve(webPermission(value)), () => resolve(currentPermission()));
    };
    sheet.panel.append(
      h("p", {}, copy.body),
      h("div", { class: "msgmcp-btns" }, button(copy.later, false, () => sheet.close()), button(copy.allow, true, allow)),
    );
    focusFirst(sheet.panel);
  });
}

// showHomeScreenGuide explains how to add the site to the iOS home screen, the only place
// iOS Safari lets a web page receive push notifications.
export function showHomeScreenGuide(): Promise<void> {
  return new Promise((resolve) => {
    const sheet = openSheet("홈 화면에 추가하면 알림을 받을 수 있어요", true, resolve);
    const inApp = IN_APP.test(navigator.userAgent);
    sheet.panel.append(
      h("p", {}, "iPhone·iPad에서는 이 사이트를 홈 화면에 추가한 뒤 알림을 받을 수 있어요."),
      h("ol", {},
        inApp && h("li", {}, "오른쪽 아래 메뉴에서 'Safari로 열기'를 선택하세요."),
        h("li", {}, "Safari 하단의 공유 버튼(□↑)을 누르세요."),
        h("li", {}, "'홈 화면에 추가'를 선택하고 '추가'를 누르세요."),
        h("li", {}, "홈 화면에 생긴 아이콘으로 접속한 뒤 알림을 허용하세요."),
      ),
      h("p", { class: "msgmcp-note" }, "iOS 16.4 이상에서 지원돼요."),
      h("div", { class: "msgmcp-btns" }, button("확인", true, () => sheet.close())),
    );
    focusFirst(sheet.panel);
  });
}
