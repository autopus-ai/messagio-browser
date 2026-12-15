// The COP01 wire shapes (contracts/v1/crm-onsite.schema.json onsite_eligible, onsite_delivery).
export type Placement = "MODAL" | "BOTTOM_SHEET" | "BANNER_TOP" | "BANNER_BOTTOM";
export interface PageRule {
  match: "CONTAINS" | "EQUALS" | "STARTS_WITH";
  value: string;
}
export interface Trigger {
  kind: "ON_LOAD" | "AFTER_SECONDS" | "SCROLL_PERCENT" | "EXIT_INTENT";
  seconds?: number;
  percent?: number;
}
export interface Frequency {
  kind: "ONCE_PER_VISITOR" | "ONCE_PER_SESSION" | "EVERY_N_DAYS";
  days?: number;
}
export interface OnsiteButton {
  label: string;
  action: "LINK" | "CLOSE";
  url?: string;
}
// The message's look as the member set it; every member optional, colors six-digit hex.
export interface OnsiteStyle {
  accent?: string;
  accent_text?: string;
  background?: string;
  text?: string;
  radius?: number;
  button?: "filled" | "outline";
  logo_url?: string;
}
export interface OnsiteMessage {
  id: string;
  version: number;
  placement: Placement;
  title: string;
  body: string;
  image_url?: string;
  image_alt?: string;
  button?: OnsiteButton;
  form?: { public_id: string; hosted_url: string };
  advertisement: boolean;
  pages: PageRule[];
  trigger: Trigger;
  frequency: Frequency;
  dismissible_forever: boolean;
  style?: OnsiteStyle;
}
export interface Eligible {
  messages: OnsiteMessage[];
  refresh_after_seconds: number;
}

// The public form definition (contracts/v1/crm-growth.schema.json public_form).
export interface PublicField {
  key: string;
  label: string;
  type: "text" | "email" | "phone" | "number" | "date" | "select" | "checkbox";
  required: boolean;
  options?: string[];
}
export interface PublicConsent {
  key: string;
  text: string;
  required: boolean;
}
export interface PublicForm {
  public_id: string;
  name: string;
  fields: PublicField[];
  consents: PublicConsent[];
  turnstile_required: boolean;
  submit_path: string;
}
