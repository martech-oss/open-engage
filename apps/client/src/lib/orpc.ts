import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import type { RouterContractClient } from "@orpc/contract";
import { createTanstackQueryUtils, type TanstackQueryOperationContext } from "@orpc/tanstack-query";
import { createIsomorphicFn } from "@tanstack/react-start";
import { getRequest, getRequestHeaders } from "@tanstack/react-start/server";

import type { contract } from "@openengage/orpc";

import { createRpcBatchPlugin } from "./orpc-batching";

const SSR_FORWARDED_HEADERS = [
  "cookie",
  "accept-language",
  "traceparent",
  "tracestate",
  "baggage",
] as const;

const getRpcOrigin = createIsomorphicFn()
  .client(() => window.location.origin)
  .server(async () => {
    const { env } = await import("cloudflare:workers");
    return new URL(env.APP_URL).origin;
  });

const getRpcHeaders = createIsomorphicFn()
  .client(() => new Headers())
  .server(async () => {
    const { env } = await import("cloudflare:workers");
    const inbound = getRequestHeaders();
    const headers = new Headers();
    for (const name of SSR_FORWARDED_HEADERS) {
      const value = inbound.get(name);
      if (value !== null) headers.set(name, value);
    }
    headers.set("origin", new URL(env.APP_URL).origin);
    return headers;
  });

const rpcFetch = createIsomorphicFn()
  .client((url: string, init: RequestInit) => fetch(url, init))
  .server(async (url: string, init: RequestInit) => {
    const { env } = await import("cloudflare:workers");
    return env.SERVER.fetch(new Request(url, init));
  });

const getBatchScope = createIsomorphicFn()
  .client((): unknown => undefined)
  .server((): unknown => getRequest());

const link = new RPCLink<TanstackQueryOperationContext>({
  origin: () => getRpcOrigin(),
  url: "/api/rpc",
  headers: () => getRpcHeaders(),
  fetch: (url, init) => rpcFetch(url, init),
  plugins: [createRpcBatchPlugin(getBatchScope)],
});

export const orpc: RouterContractClient<typeof contract> = createORPCClient(link);

export const orpcQuery = createTanstackQueryUtils(orpc);
