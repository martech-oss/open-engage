import { ORPCError, ResponseError } from "@orpc/client";
import { dehydrate, hydrate, queryOptions, type QueryClient } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";
import { createRequestHandler } from "@tanstack/react-router/ssr/server";
import { describe, expect, it } from "vitest";

import { createQueryClient } from "@/lib/query-client";

describe("query client", () => {
  it("preserves oRPC values through dehydration and hydration", () => {
    const timestamp = new Date("2026-07-29T00:00:00.000Z");
    const source = createQueryClient();
    source.setQueryData(["snapshot", timestamp], {
      createdAt: timestamp,
    });

    const target = createQueryClient();
    hydrate(target, dehydrate(source));

    expect(target.getQueryData<{ createdAt: Date }>(["snapshot", timestamp])).toEqual({
      createdAt: timestamp,
    });
  });

  it("reuses loader data after the real SSR handler dehydration boundary", async () => {
    let networkFetches = 0;
    const initialQuery = queryOptions({
      queryKey: ["initial-viewport"],
      queryFn: async () => {
        networkFetches += 1;
        return { value: "from-server" };
      },
      staleTime: 30_000,
    });

    const createTestRouter = (queryClient: QueryClient) => {
      const rootRoute = createRootRouteWithContext<{ queryClient: QueryClient }>()();
      const indexRoute = createRoute({
        getParentRoute: () => rootRoute,
        path: "/",
        loader: ({ context }) => context.queryClient.ensureQueryData(initialQuery),
      });
      const router = createRouter({
        routeTree: rootRoute.addChildren([indexRoute]),
        context: { queryClient },
        history: createMemoryHistory({ initialEntries: ["/"] }),
      });
      setupRouterSsrQueryIntegration({ router, queryClient });
      return router;
    };

    const serverQueryClient = createQueryClient();
    let dehydratedState: ReturnType<typeof dehydrate> | undefined;
    const handleRequest = createRequestHandler({
      request: new Request("https://client.example.test/"),
      createRouter: () => createTestRouter(serverQueryClient),
    });

    const response = await handleRequest(({ router }) => {
      expect(router.serverSsr?.takeInitialHydrationScriptTags()).toBeDefined();
      expect(serverQueryClient.getQueryData(initialQuery.queryKey)).toEqual({
        value: "from-server",
      });
      dehydratedState = dehydrate(serverQueryClient);
      return new Response("rendered");
    });

    expect(await response.text()).toBe("rendered");
    expect(networkFetches).toBe(1);
    expect(dehydratedState).toBeDefined();

    const clientQueryClient = createQueryClient();
    hydrate(clientQueryClient, dehydratedState!);
    const clientRouter = createTestRouter(clientQueryClient);
    await clientRouter.load();

    expect(clientQueryClient.getQueryData(initialQuery.queryKey)).toEqual({
      value: "from-server",
    });
    expect(networkFetches).toBe(1);
  });
});

describe("query retries", () => {
  const response = (status: number) => ({ status, headers: {}, body: undefined });
  it.each([
    [
      "a declared 4xx error",
      new ORPCError("NOT_FOUND", { cause: new ResponseError({ response: response(404) }) }),
      1,
    ],
    ["a 4xx answer from a proxy", new ResponseError({ response: response(403) }), 1],
    [
      "a 5xx error",
      new ORPCError("INTERNAL_SERVER_ERROR", {
        cause: new ResponseError({ response: response(500) }),
      }),
      2,
    ],
    ["a network failure", new TypeError("Failed to fetch"), 2],
  ])("calls the server the right number of times after %s", async (_name, error, calls) => {
    let attempts = 0;
    const client = createQueryClient();
    client.setQueryDefaults(["retry"], { retryDelay: 0 });
    const queryFn = async () => {
      attempts += 1;
      throw error;
    };
    await expect(
      client.fetchQuery({
        queryKey: ["retry"],
        queryFn,
        retry: client.getDefaultOptions().queries!.retry!,
      }),
    ).rejects.toBe(error);
    expect(attempts).toBe(calls);
  });
});
