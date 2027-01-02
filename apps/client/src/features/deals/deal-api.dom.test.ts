// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { orpcQuery } from "@/lib/orpc";

const server = vi.hoisted(() => ({
  requests: [] as Array<{
    stageId: string;
    resolve: (value: unknown) => void;
    reject: (error: Error) => void;
  }>,
}));
vi.mock("@/lib/orpc", async () => {
  const { createTanstackQueryUtils } = await import("@orpc/tanstack-query");
  return {
    orpcQuery: createTanstackQueryUtils({
      deals: {
        get: async () => null,
        list: async () => null,
        listTasks: async () => null,
        options: async () => null,
        move: (input: { stageId: string }) =>
          new Promise((resolve, reject) => {
            server.requests.push({ stageId: input.stageId, resolve, reject });
          }),
      },
    } as never),
  };
});

import { dealSearchDefaults, dealsQueryOptions, useMoveDeal } from "./deal-api";

const listKey = dealsQueryOptions(dealSearchDefaults).queryKey;

describe("useMoveDeal", () => {
  beforeEach(() => {
    server.requests.length = 0;
  });

  it("moves the card before the server answers and then refreshes the deal reads only", async () => {
    const { queryClient, result } = setup();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    act(() => result.current.mutate({ id: "deal", stageId: "second" }));
    await waitFor(() => expect(stageOf(queryClient, "deal")).toBe("second"));
    expect(stageOf(queryClient, "other")).toBe("first");
    expect(invalidate).not.toHaveBeenCalled();

    await answer(0, "resolve");
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const roots = invalidate.mock.calls.map(([filters]) => filters?.queryKey);
    expect(roots).toContainEqual(orpcQuery.deals.list.key());
    expect(roots).not.toContainEqual(orpcQuery.deals.options.key());
  });

  it("returns the card when the server refuses the move", async () => {
    const { queryClient, result } = setup();

    act(() => result.current.mutate({ id: "deal", stageId: "second" }));
    await waitFor(() => expect(stageOf(queryClient, "deal")).toBe("second"));
    await answer(0, "reject");

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(stageOf(queryClient, "deal")).toBe("first");
  });

  it("sends quick moves in order and refreshes once after the last", async () => {
    const { queryClient, result } = setup();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    act(() => result.current.mutate({ id: "deal", stageId: "second" }));
    act(() => result.current.mutate({ id: "deal", stageId: "third" }));
    await waitFor(() => expect(stageOf(queryClient, "deal")).toBe("third"));
    expect(server.requests.map((request) => request.stageId)).toEqual(["second"]);

    // The refused first move must not undo the second.
    await answer(0, "reject");
    await waitFor(() => expect(server.requests).toHaveLength(2));
    expect(stageOf(queryClient, "deal")).toBe("third");
    expect(invalidate).not.toHaveBeenCalled();

    await answer(1, "resolve");
    await waitFor(() => expect(invalidate).toHaveBeenCalled());
    expect(stageOf(queryClient, "deal")).toBe("third");
  });
});

async function answer(index: number, outcome: "resolve" | "reject"): Promise<void> {
  await waitFor(() => expect(server.requests.length).toBeGreaterThan(index));
  await act(async () => {
    if (outcome === "resolve") server.requests[index]!.resolve({});
    else server.requests[index]!.reject(new Error("refused"));
  });
}

function stageOf(queryClient: QueryClient, id: string): string | undefined {
  const list = queryClient.getQueryData<{ items: Array<{ id: string; stageId: string }> }>(listKey);
  return list?.items.find((deal) => deal.id === id)?.stageId;
}

function setup() {
  const queryClient = new QueryClient();
  queryClient.setQueryData(listKey, {
    items: [
      { id: "deal", stageId: "first" },
      { id: "other", stageId: "first" },
    ],
  } as never);
  const { result } = renderHook(() => useMoveDeal(), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children),
  });
  return { queryClient, result };
}
