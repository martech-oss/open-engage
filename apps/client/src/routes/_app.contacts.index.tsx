import { createFileRoute, type SearchSchemaInput, stripSearchParams } from "@tanstack/react-router";

import {
  contactOptionsQueryOptions,
  contactSearchDefaults,
  contactsQueryOptions,
  parseContactSearch,
} from "@/features/contacts/contact-api";
import { ContactsPage } from "@/features/contacts/contacts-page";

export const Route = createFileRoute("/_app/contacts/")({
  validateSearch: (search: Partial<ReturnType<typeof parseContactSearch>> & SearchSchemaInput) =>
    parseContactSearch(search),
  search: {
    middlewares: [stripSearchParams(contactSearchDefaults)],
  },
  loaderDeps: ({ search }) => search,
  loader: async ({ cause, context, deps }) => {
    // While the page is open it keeps its rows until the next ones arrive; waiting here would
    // replace the whole page, search box included, with the loading screen.
    if (cause === "stay") return undefined;
    await Promise.all([
      context.queryClient.ensureQueryData(contactsQueryOptions(deps)),
      context.queryClient.ensureQueryData(contactOptionsQueryOptions()),
    ]);
    return undefined;
  },
  component: ContactsRoute,
});

function ContactsRoute() {
  return <ContactsPage initialSearch={Route.useSearch()} />;
}
