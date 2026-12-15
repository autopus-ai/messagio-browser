// Minimal DOM helpers for the SDK's own sheets (soft prompt, iOS guide, consent settings).
// Every class is prefixed msgmcp- and the stylesheet is injected once, so the host page's CSS
// is neither needed nor touched.
const STYLE_ID = "msgmcp-push-style";
const CSS = `.msgmcp-ov{position:fixed;inset:0;z-index:2147483646;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;font:15px/1.5 system-ui,-apple-system,"Apple SD Gothic Neo","Malgun Gothic",sans-serif}
.msgmcp-ov.msgmcp-bottom{align-items:flex-end;padding:0}
.msgmcp-p{background:#fff;color:#16161a;border-radius:16px;width:100%;max-width:400px;max-height:100%;overflow:auto;padding:20px;box-sizing:border-box;box-shadow:0 12px 40px rgba(0,0,0,.25)}
.msgmcp-bottom .msgmcp-p{max-width:none;border-radius:16px 16px 0 0;padding-bottom:calc(20px + env(safe-area-inset-bottom))}
.msgmcp-p h2{font-size:17px;margin:0 0 8px}.msgmcp-p p,.msgmcp-p ol{margin:0 0 12px;color:#4a4a55}.msgmcp-p ol{padding-left:20px}
.msgmcp-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 0;border-top:1px solid #ececf0}
.msgmcp-row input{width:22px;height:22px;flex:none;accent-color:#3b5bfd}
.msgmcp-note{font-size:13px;color:#6b6b76}
.msgmcp-res{margin-top:12px;padding:12px;border-radius:10px;background:#f2f4ff;font-size:14px}
.msgmcp-btns{display:flex;gap:8px;justify-content:flex-end;margin-top:16px}
.msgmcp-b{border:0;border-radius:10px;padding:10px 16px;font:inherit;cursor:pointer;background:#f0f0f3;color:#16161a}
.msgmcp-b.msgmcp-pri{background:#3b5bfd;color:#fff}
@media (prefers-color-scheme:dark){.msgmcp-p{background:#1f1f24;color:#f2f2f5}.msgmcp-p p,.msgmcp-p ol,.msgmcp-note{color:#b4b4bf}.msgmcp-row{border-color:#33333b}.msgmcp-b{background:#33333b;color:#f2f2f5}.msgmcp-res{background:#2a2d40}}`;

type Child = Node | string | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...children: Child[]) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  for (const child of children) if (child) node.append(child);
  return node;
}

export function button(label: string, primary: boolean, onClick: () => void) {
  const node = h("button", { type: "button", class: primary ? "msgmcp-b msgmcp-pri" : "msgmcp-b" }, label);
  node.addEventListener("click", onClick);
  return node;
}

export interface Sheet {
  root: HTMLElement;
  panel: HTMLElement;
  close(): void;
}

// openSheet shows a modal dialog (a bottom sheet when bottom is set). Escape and a click on the
// backdrop close it; onClose runs once however it closes.
export function openSheet(title: string, bottom: boolean, onClose: () => void): Sheet {
  if (!document.getElementById(STYLE_ID)) document.head.append(h("style", { id: STYLE_ID }, CSS));
  const heading = h("h2", { id: "msgmcp-sheet-title" }, title);
  const panel = h("div", { class: "msgmcp-p", role: "dialog", "aria-modal": "true", "aria-labelledby": "msgmcp-sheet-title" }, heading);
  const root = h("div", { class: bottom ? "msgmcp-ov msgmcp-bottom" : "msgmcp-ov" }, panel);
  let open = true;
  const close = () => {
    if (!open) return;
    open = false;
    root.remove();
    document.removeEventListener("keydown", onKey);
    onClose();
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") close();
  };
  root.addEventListener("click", (event) => {
    if (event.target === root) close();
  });
  document.addEventListener("keydown", onKey);
  document.body.append(root);
  return { root, panel, close };
}

// focusFirst moves focus into the sheet once its content is in place.
export function focusFirst(panel: HTMLElement) {
  panel.querySelector<HTMLElement>("button,input")?.focus();
}
