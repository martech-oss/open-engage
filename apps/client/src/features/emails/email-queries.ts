import { orpcQuery } from "@/lib/orpc";
import type { EmailBrandProfile, EmailTemplate, MessageVariable } from "@openengage/core/messaging";

export type { EmailTemplate, MessageVariable, EmailBrandProfile };

export function emailArchivedTemplatesQueryOptions() {
  return orpcQuery.emails.listTemplates.queryOptions({ input: { archived: true } });
}

export function emailVariablesListQueryOptions() {
  return orpcQuery.emails.listVariables.queryOptions({ input: { archived: false } });
}

export function emailTrackingSettingsQueryOptions() {
  return orpcQuery.emails.getTrackingSettings.queryOptions();
}

export function emailBrandProfileQueryOptions() {
  return orpcQuery.workspace.getEmailBrand.queryOptions();
}

export function emailTemplatesQueryOptions() {
  return orpcQuery.emails.listTemplates.queryOptions({ input: { archived: false } });
}
