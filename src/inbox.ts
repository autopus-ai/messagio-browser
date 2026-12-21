// This add-on does not instantiate analytics or create a user identity.
export interface InboxOptions {
  publicId: string;
  position?: "left" | "right";
  bottom?: number;
  nonce?: string;
}

/** Build the first-party conversation URL, including in server-rendered pages. */
export function helpCenterUrl(publicId: string): string {
  if (typeof publicId !== "string" || !/^[a-f0-9]{32}$/.test(publicId)) {
    throw new TypeError("A public help center identifier is required");
  }
  return "https://messag.io/help-center/" + publicId;
}

/** Call once after mounting the page. The returned cleanup belongs only to this instance. */
export function mountInbox({ publicId, position = "right", bottom = 0, nonce }: InboxOptions): () => void {
  const url = helpCenterUrl(publicId);
  if (typeof document === "undefined" || !document.body) throw new Error("Inbox requires a mounted document");
  if ((position !== "right" && position !== "left") || !Number.isInteger(bottom) || bottom < 0 || bottom > 240) {
    throw new TypeError("Invalid inbox placement");
  }
  if (document.querySelector("messagio-inbox")) throw new Error("An inbox is already mounted");
  const left = position === "left";
  const host = document.createElement("messagio-inbox");
  const shadow = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  if (nonce) style.nonce = nonce;
  style.textContent = `
 :host{all:initial;position:fixed;z-index:2147480000;--gutter:22px;
 ${left ? "left" : "right"}:max(var(--gutter),env(safe-area-inset-${left ? "left" : "right"}));
 bottom:calc(var(--gutter) + env(safe-area-inset-bottom) + ${bottom}px)}
 a{display:grid;place-items:center;width:56px;height:56px;background:#087852;color:#fff;border-radius:50%;box-shadow:0 4px 16px rgba(0,45,32,.22);cursor:pointer}
 a:hover{background:#075c40}a:focus-visible{outline:3px solid #18342d;outline-offset:4px}
 @media(max-width:640px){:host{--gutter:16px}a{width:50px;height:50px}}
 @media print{:host{display:none}}`;
  const link = document.createElement("a");
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.title = "문의하기 (새 창)";
  link.setAttribute("aria-label", link.title);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "29");
  svg.setAttribute("height", "29");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute(
    "d",
    "M5 17a9 9 0 1 1 4 3L3 21l2-4ZM8 12h.01M12 12h.01M16 12h.01",
  );
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.9");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  svg.append(path);
  link.append(svg);
  shadow.append(style, link);
  document.body.append(host);
  return () => host.remove();
}
