import { createFileRoute } from "@tanstack/react-router";

import {
  automationsQueryOptions,
  templateOptionsQueryOptions,
} from "@/features/automations/automation-api";
import { AutomationsPage } from "@/features/automations/automation-list-page";
import { validateAutomationListSearch } from "@/features/automations/automation-list-search";

export const Route = createFileRoute("/_app/automations/")({
  validateSearch: validateAutomationListSearch,
  loader: async ({ context }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(automationsQueryOptions()),
      context.queryClient.ensureQueryData(templateOptionsQueryOptions()),
    ]);
    return undefined;
  },
  component: AutomationsPage,
});
