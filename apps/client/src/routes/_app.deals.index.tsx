import { createFileRoute, type SearchSchemaInput, stripSearchParams } from "@tanstack/react-router";

import {
  dealOptionsQueryOptions,
  dealSearchDefaults,
  dealsQueryOptions,
  type DealSearch,
  parseDealSearch,
} from "@/features/deals/deal-api";
import { DealsPage } from "@/features/deals/deal-pages";

export const Route = createFileRoute("/_app/deals/")({
  validateSearch: (search: Partial<DealSearch> & SearchSchemaInput): DealSearch =>
    parseDealSearch(search as Record<string, unknown>),
  search: {
    middlewares: [stripSearchParams(dealSearchDefaults)],
  },
  loaderDeps: ({ search }) => search,
  loader: async ({ cause, deps, context }) => {
    // While the page is open it keeps its rows until the next ones arrive; waiting here would
    // replace the whole page, search box included, with the loading screen.
    if (cause === "stay") return undefined;
    await Promise.all([
      context.queryClient.ensureQueryData(dealOptionsQueryOptions()),
      context.queryClient.ensureQueryData(dealsQueryOptions(deps)),
    ]);
    return undefined;
  },
  component: DealsRoute,
});

function DealsRoute() {
  return <DealsPage search={Route.useSearch()} />;
}
