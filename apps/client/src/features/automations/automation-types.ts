import type { AutomationDraft } from "@openengage/core/automations";
import type { EmailTemplateOption } from "@openengage/core/messaging";

export type { AutomationDraft, EmailTemplateOption };

export interface AutomationOptions {
  templates: EmailTemplateOption[];
  forms: Array<{ id: string; name: string }>;
  segments: Array<{ id: string; name: string }>;
}
