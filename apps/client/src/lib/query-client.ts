import { RPCJsonSerializer, type RPCJsonSerialization } from "@orpc/client";
import { defaultShouldDehydrateQuery, QueryClient } from "@tanstack/react-query";

import { responseStatus } from "@/lib/response-status";

const serializer = new RPCJsonSerializer();

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: (failureCount, error) => !isRejectedRequest(error) && failureCount < 1,
        queryKeyHashFn(queryKey) {
          return JSON.stringify(serializer.serializeJson(queryKey));
        },
      },
      dehydrate: {
        shouldDehydrateQuery: (query) =>
          defaultShouldDehydrateQuery(query) || query.state.status === "pending",
        serializeData: (data) => serializer.serializeJson(data),
      },
      hydrate: {
        deserializeData: (data) => serializer.deserializeJson(data as RPCJsonSerialization),
      },
    },
  });
}

/** Whether the server refused the request (4xx), which asking again would not change. */
function isRejectedRequest(error: unknown): boolean {
  return (responseStatus(error) ?? 500) < 500;
}
