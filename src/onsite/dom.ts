import type { OnsiteMessage, OnsiteStyle } from "./types";

// The on-site stylesheet, injected once. Every class is prefixed msgmcp-os- so the host page's
// CSS is neither needed nor touched; motion is dropped under prefers-reduced-motion.
const STYLE_ID = "msgmcp-onsite-style";
const CSS = `.msgmcp-os-ov{position:fixed;inset:0;z-index:2147483646;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box}
.msgmcp-os-ov.msgmcp-os-sheet{align-items:flex-end;padding:0}
.msgmcp-os-p,.msgmcp-os-bn{font:15px/1.5 system-ui,-apple-system,"Apple SD Gothic Neo","Malgun Gothic",sans-serif;background:var(--msgmcp-os-bg,#fff);color:var(--msgmcp-os-fg,#16161a);box-sizing:border-box}
.msgmcp-os-p{position:relative;border-radius:var(--msgmcp-os-r,16px);width:100%;max-width:420px;max-height:100%;overflow:auto;padding:24px 20px 20px;box-shadow:0 12px 40px rgba(0,0,0,.25);animation:msgmcp-os-in .2s ease-out}
.msgmcp-os-sheet .msgmcp-os-p{max-width:none;border-radius:var(--msgmcp-os-r,16px) var(--msgmcp-os-r,16px) 0 0;padding-bottom:calc(20px + env(safe-area-inset-bottom))}
.msgmcp-os-bn{position:fixed;left:0;right:0;z-index:2147483645;display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;padding:12px 48px 12px 16px;box-shadow:0 2px 12px rgba(0,0,0,.15);animation:msgmcp-os-in .2s ease-out}
.msgmcp-os-top{top:0}.msgmcp-os-bottom{bottom:0;padding-bottom:calc(12px + env(safe-area-inset-bottom))}
.msgmcp-os-bn h2,.msgmcp-os-bn p{margin:0}
.msgmcp-os-p h2{font-size:18px;margin:0 32px 8px 0}.msgmcp-os-p h2,.msgmcp-os-bn h2{font-size:16px}
.msgmcp-os-p p{margin:0 0 12px;color:#4a4a55;white-space:pre-line}
.msgmcp-os-img{display:block;width:100%;height:auto;border-radius:10px;margin:0 0 12px}
.msgmcp-os-logo{display:block;max-height:32px;max-width:160px;margin:0 0 12px}.msgmcp-os-bn .msgmcp-os-logo{margin:0;max-height:24px}
.msgmcp-os-x{position:absolute;top:8px;right:8px;width:36px;height:36px;border:0;border-radius:18px;background:transparent;color:inherit;font-size:20px;cursor:pointer}
.msgmcp-os-acts{display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end;margin-top:12px}.msgmcp-os-bn .msgmcp-os-acts{margin:0}
.msgmcp-os-b{border:0;border-radius:var(--msgmcp-os-br,10px);padding:10px 16px;font:inherit;cursor:pointer;background:#f0f0f3;color:#16161a;text-decoration:none}
.msgmcp-os-b.msgmcp-os-pri{background:var(--msgmcp-os-ac,#25ba76);color:var(--msgmcp-os-act,#fff)}
.msgmcp-os-ol .msgmcp-os-b.msgmcp-os-pri{background:transparent;color:var(--msgmcp-os-ac,#25ba76);box-shadow:inset 0 0 0 1.5px var(--msgmcp-os-ac,#25ba76)}
.msgmcp-os-f label{display:block;margin:0 0 10px;font-size:14px}.msgmcp-os-f input:not([type=checkbox]),.msgmcp-os-f select{display:block;width:100%;box-sizing:border-box;margin-top:4px;padding:8px 10px;border:1px solid #d4d4dc;border-radius:8px;font:inherit}
.msgmcp-os-hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}
.msgmcp-os-msg{font-size:14px;margin:8px 0 0}
@keyframes msgmcp-os-in{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.msgmcp-os-p,.msgmcp-os-bn{animation:none}}
@media (prefers-color-scheme:dark){.msgmcp-os-p,.msgmcp-os-bn{background:var(--msgmcp-os-bg,#1f1f24);color:var(--msgmcp-os-fg,#f2f2f5)}.msgmcp-os-p p{color:#b4b4bf}.msgmcp-os-b{background:#33333b;color:#f2f2f5}}`;

type Child = Node | string | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...children: Child[]) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  for (const child of children) if (child) node.append(child);
  return node;
}

export function button(label: string, primary: boolean, onClick: () => void) {
  const node = h("button", { type: "button", class: primary ? "msgmcp-os-b msgmcp-os-pri" : "msgmcp-os-b" }, label);
  node.addEventListener("click", onClick);
  return node;
}

const FOCUSABLE =
  "a[href],button:not([disabled]),input:not([disabled]):not([tabindex='-1']),select,textarea,[tabindex]:not([tabindex='-1'])";

export interface Shown {
  // panel holds the content; body is where a form is mounted.
  panel: HTMLElement;
  body: HTMLElement;
  close(): void;
}

export interface Handlers {
  // dismiss runs when the visitor closes the message (close button, Escape, 다시 보지 않기 or a
  // CLOSE button); forever is the 다시 보지 않기 choice.
  dismiss(forever: boolean): void;
  // click runs for a LINK button before the page navigates.
  click(url: string): void;
}

let sequence = 0;

const HEX = /^#[0-9a-fA-F]{6}$/;

// applyStyle sets the member's look on the panel as CSS custom properties, each checked again here so
// nothing but a six-digit color or a bounded number ever reaches the page's styles.
export function applyStyle(panel: HTMLElement, style: OnsiteStyle | undefined) {
  if (!style) return;
  const colors: [keyof OnsiteStyle, string][] = [
    ["accent", "--msgmcp-os-ac"],
    ["accent_text", "--msgmcp-os-act"],
    ["background", "--msgmcp-os-bg"],
    ["text", "--msgmcp-os-fg"],
  ];
  for (const [key, property] of colors) {
    const value = style[key];
    if (typeof value === "string" && HEX.test(value)) panel.style.setProperty(property, value);
  }
  if (Number.isInteger(style.radius) && (style.radius as number) >= 0 && (style.radius as number) <= 24) {
    panel.style.setProperty("--msgmcp-os-r", `${style.radius}px`);
    panel.style.setProperty("--msgmcp-os-br", `${Math.min(style.radius as number, 12)}px`);
  }
  if (style.button === "outline") panel.classList.add("msgmcp-os-ol");
}

// logo is the member's logo above the message, https only.
function logo(style: OnsiteStyle | undefined) {
  const url = style?.logo_url;
  return url && /^https:\/\//i.test(url) ? h("img", { class: "msgmcp-os-logo", src: url, alt: "" }) : null;
}

// show renders one message. A MODAL or BOTTOM_SHEET is a modal dialog that traps focus, closes
// on Escape and gives focus back where it was; a banner is a non-modal labelled region. Every
// server string goes in through text nodes only.
export function show(message: OnsiteMessage, handlers: Handlers): Shown {
  if (!document.getElementById(STYLE_ID)) document.head.append(h("style", { id: STYLE_ID }, CSS));
  const banner = message.placement === "BANNER_TOP" || message.placement === "BANNER_BOTTOM";
  const titleId = `msgmcp-os-t${++sequence}`;
  const title = message.title ? h("h2", { id: titleId }, message.title) : null;
  const body = h("div", {}, message.body ? h("p", {}, message.body) : null);
  const actions = h("div", { class: "msgmcp-os-acts" });
  const image =
    !banner && message.image_url ? h("img", { class: "msgmcp-os-img", src: message.image_url, alt: message.image_alt ?? "" }) : null;
  const label = message.title || message.body.slice(0, 60) || "알림";
  const previous = document.activeElement as HTMLElement | null;
  let open = true;

  const close = () => {
    if (!open) return;
    open = false;
    root.remove();
    document.removeEventListener("keydown", onKey, true);
    if (!banner && previous && typeof previous.focus === "function" && document.contains(previous)) previous.focus();
  };
  const dismiss = (forever: boolean) => {
    close();
    handlers.dismiss(forever);
  };
  const onKey = (event: KeyboardEvent) => {
    if (!open) return;
    // A banner is non-modal, so Escape closes it only while focus is inside it.
    if (event.key === "Escape" && (!banner || panel.contains(document.activeElement))) {
      event.preventDefault();
      dismiss(false);
    } else if (event.key === "Tab" && !banner) {
      const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const inside = panel.contains(document.activeElement);
      if (event.shiftKey && (document.activeElement === first || !inside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !inside)) {
        event.preventDefault();
        first.focus();
      }
    }
  };

  if (message.button) {
    const action = message.button;
    actions.append(
      button(action.label, true, () => {
        if (action.action === "LINK" && action.url && /^https:\/\//i.test(action.url)) {
          handlers.click(action.url);
          close();
          location.assign(action.url);
        } else dismiss(false);
      }),
    );
  }
  if (message.dismissible_forever) actions.prepend(button("다시 보지 않기", false, () => dismiss(true)));
  const closer = h("button", { type: "button", class: "msgmcp-os-x", "aria-label": "닫기" }, "×");
  closer.addEventListener("click", () => dismiss(false));

  const naming: Record<string, string> = title ? { "aria-labelledby": titleId } : { "aria-label": label };
  let panel: HTMLElement;
  let root: HTMLElement;
  if (banner) {
    const edge = message.placement === "BANNER_TOP" ? "msgmcp-os-top" : "msgmcp-os-bottom";
    panel = h("div", { class: `msgmcp-os-bn ${edge}`, role: "region", ...naming }, logo(message.style), title, body, actions, closer);
    root = panel;
  } else {
    panel = h(
      "div",
      { class: "msgmcp-os-p", role: "dialog", "aria-modal": "true", ...naming },
      closer,
      logo(message.style),
      image,
      title,
      body,
      actions,
    );
    root = h("div", { class: message.placement === "BOTTOM_SHEET" ? "msgmcp-os-ov msgmcp-os-sheet" : "msgmcp-os-ov" }, panel);
    root.addEventListener("click", (event) => {
      if (event.target === root) dismiss(false);
    });
  }
  applyStyle(panel, message.style);
  document.addEventListener("keydown", onKey, true);
  document.body.append(root);
  if (!banner) (panel.querySelector<HTMLElement>(".msgmcp-os-pri") ?? closer).focus();
  return { panel, body, close };
}
