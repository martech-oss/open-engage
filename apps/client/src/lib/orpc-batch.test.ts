import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import type { RouterContractClient } from "@orpc/contract";
import {
  TANSTACK_QUERY_OPERATION_CONTEXT_SYMBOL,
  type TanstackQueryOperationContext,
} from "@orpc/tanstack-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { contract } from "@openengage/orpc";

import { createRpcBatchPlugin } from "./orpc-batching";

const bindingFetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();

function createTestClient(scope?: () => unknown): RouterContractClient<typeof contract> {
  const link = new RPCLink<TanstackQueryOperationContext>({
    origin: "https://client.example.test",
    url: "/api/rpc",
    plugins: [createRpcBatchPlugin(scope)],
    fetch: bindingFetch,
  });
  return createORPCClient(link);
}

const queryCallOptions = {
  context: {
    [TANSTACK_QUERY_OPERATION_CONTEXT_SYMBOL]: {
      key: ["batch-test"],
      type: "query" as const,
    },
  },
};

describe("oRPC query batching", () => {
  beforeEach(() => {
    bindingFetch.mockReset();
    bindingFetch.mockImplementation(
      async () =>
        new Response("{}", {
          status: 500,
          headers: { "content-type": "application/json" },
        }),
    );
  });

  it("combines four concurrent editor queries into one binding request", async () => {
    const orpc = createTestClient();
    await Promise.all([
      orpc.automations.getDraft({ id: "automation-1" }, queryCallOptions).catch(() => undefined),
      orpc.automations.analytics({ id: "automation-1" }, queryCallOptions).catch(() => undefined),
      orpc.segments.options(undefined, queryCallOptions).catch(() => undefined),
      orpc.workspace.getEmailBrand(undefined, queryCallOptions).catch(() => undefined),
    ]);

    expect(bindingFetch).toHaveBeenCalledOnce();
    expect(new URL(bindingFetch.mock.calls[0]![0]).pathname).toBe("/api/rpc/__batch__");
  });

  it("limits each batch to ten requests", async () => {
    const orpc = createTestClient();
    await Promise.all(
      Array.from({ length: 11 }, (_, index) =>
        orpc.automations
          .getDraft({ id: `automation-${index}` }, queryCallOptions)
          .catch(() => undefined),
      ),
    );

    expect(bindingFetch).toHaveBeenCalledTimes(2);
    for (const [url, init] of bindingFetch.mock.calls) {
      expect(new URL(url).pathname).toBe("/api/rpc/__batch__");
      expect(init.method).toBe("POST");
    }
  });

  it("does not batch mutations", async () => {
    const orpc = createTestClient();
    await Promise.all([
      orpc.contacts.create({ email: "first@example.com", customFields: {} }).catch(() => undefined),
      orpc.segments
        .create({ name: "Static", kind: "static", description: "" })
        .catch(() => undefined),
    ]);

    expect(bindingFetch).toHaveBeenCalledTimes(2);
    expect(bindingFetch.mock.calls.map(([url]) => new URL(url).pathname).sort()).toEqual([
      "/api/rpc/contacts/create",
      "/api/rpc/segments/create",
    ]);
  });

  it("does not batch file downloads", async () => {
    const orpc = createTestClient();
    await Promise.all([
      orpc.assets.download({ id: "asset-1" }, queryCallOptions).catch(() => undefined),
      orpc.contacts.downloadExport({ id: "export-1" }, queryCallOptions).catch(() => undefined),
    ]);

    expect(bindingFetch).toHaveBeenCalledTimes(2);
    expect(bindingFetch.mock.calls.every(([url]) => !url.includes("/__batch__"))).toBe(true);
  });

  it("never puts queries from different SSR requests in one batch", async () => {
    // The scope is read once per call, in call order.
    const inbound = [{ user: "first" }, { user: "second" }];
    let reads = 0;
    const orpc = createTestClient(() => inbound[Math.floor(reads++ / 2)]);
    const pending = inbound.flatMap(() => [
      orpc.segments.options(undefined, queryCallOptions).catch(() => undefined),
      orpc.workspace.getEmailBrand(undefined, queryCallOptions).catch(() => undefined),
    ]);
    await Promise.all(pending);

    expect(bindingFetch).toHaveBeenCalledTimes(2);
  });
});
