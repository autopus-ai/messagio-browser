import { button, h } from "./dom";
import type { PublicForm } from "./types";

const INPUT_TYPES: Record<string, string> = { text: "text", email: "email", phone: "tel", number: "number", date: "date" };

// mountForm renders an embedded web form (CFM01's definition) into host and submits it to CFM02.
// A form that requires Turnstile cannot be submitted from here (the SDK loads no third-party
// script), so it is offered as a link to its hosted page instead. onSubmitted runs once on a
// received submission.
export async function mountForm(
  host: HTMLElement,
  endpoint: string,
  form: { public_id: string; hosted_url: string },
  fetcher: typeof fetch,
  onSubmitted: () => void,
): Promise<void> {
  const fallback = () => {
    host.append(
      h(
        "div",
        { class: "msgmcp-os-acts" },
        h("a", { class: "msgmcp-os-b msgmcp-os-pri", href: form.hosted_url, target: "_blank", rel: "noopener" }, "폼 열기"),
      ),
    );
  };
  let definition: PublicForm;
  try {
    const answer = await fetcher(`${endpoint}/v1/forms/${form.public_id}`, { method: "GET", credentials: "omit" });
    if (!answer.ok) return fallback();
    definition = (await answer.json()) as PublicForm;
  } catch {
    return fallback();
  }
  if (definition.turnstile_required || !Array.isArray(definition.fields)) return fallback();

  const node = h("form", { class: "msgmcp-os-f", novalidate: "" });
  const status = h("p", { class: "msgmcp-os-msg", role: "status", "aria-live": "polite" });
  const inputs: Array<{ key: string; kind: string; input: HTMLInputElement | HTMLSelectElement }> = [];
  for (const field of definition.fields) {
    let input: HTMLInputElement | HTMLSelectElement;
    if (field.type === "select") {
      input = h("select", { name: field.key }, h("option", { value: "" }, "선택하세요"));
      for (const option of field.options ?? []) input.append(h("option", { value: option }, option));
    } else if (field.type === "checkbox") {
      input = h("input", { type: "checkbox", name: field.key });
    } else {
      input = h("input", { type: INPUT_TYPES[field.type] ?? "text", name: field.key });
    }
    if (field.required) input.required = true;
    inputs.push({ key: field.key, kind: field.type, input });
    node.append(field.type === "checkbox" ? h("label", {}, input, " ", field.label) : h("label", {}, field.label, input));
  }
  const consents: Array<{ key: string; input: HTMLInputElement }> = [];
  for (const consent of definition.consents ?? []) {
    const input = h("input", { type: "checkbox", name: `consent_${consent.key}` });
    if (consent.required) input.required = true;
    consents.push({ key: consent.key, input });
    node.append(h("label", {}, input, " ", consent.text));
  }
  const honeypot = h("input", { type: "text", name: "hp", tabindex: "-1", autocomplete: "off", "aria-hidden": "true" });
  node.append(h("div", { class: "msgmcp-os-hp" }, honeypot));
  const submit = button("제출", true, () => undefined);
  submit.type = "submit";
  node.append(h("div", { class: "msgmcp-os-acts" }, submit), status);

  node.addEventListener("submit", (event) => {
    event.preventDefault();
    const missing = [...inputs.map((item) => item.input), ...consents.map((item) => item.input)].find((input) =>
      input instanceof HTMLInputElement && input.type === "checkbox"
        ? input.required && !input.checked
        : input.required && !input.value.trim(),
    );
    if (missing) {
      status.textContent = "필수 항목을 입력해 주세요.";
      missing.focus();
      return;
    }
    const fields: Record<string, string | number | boolean> = {};
    for (const { key, kind, input } of inputs) {
      if (input instanceof HTMLInputElement && input.type === "checkbox") fields[key] = input.checked;
      else if (input.value.trim() === "") continue;
      else fields[key] = kind === "number" && Number.isFinite(Number(input.value)) ? Number(input.value) : input.value.trim();
    }
    const checked: Record<string, boolean> = {};
    for (const { key, input } of consents) checked[key] = input.checked;
    submit.disabled = true;
    status.textContent = "보내는 중이에요…";
    const body = JSON.stringify({ fields, consents: checked, hp: honeypot.value });
    fetcher(`${endpoint}${definition.submit_path}`, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body,
      credentials: "omit",
    })
      .then((answer) => {
        if (!answer.ok) throw new Error(String(answer.status));
        node.replaceChildren(h("p", { role: "status" }, "제출되었어요. 감사합니다."));
        onSubmitted();
      })
      .catch(() => {
        submit.disabled = false;
        status.textContent = "제출하지 못했어요. 잠시 후 다시 시도해 주세요.";
      });
  });
  host.append(node);
}
