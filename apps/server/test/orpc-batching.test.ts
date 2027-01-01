import { type ClientContext, createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import { BatchLinkPlugin } from "@orpc/client/plugins";
import type { RouterContractClient } from "@orpc/contract";
import { makeSignature } from "better-auth/crypto";
import { env, exports } from "cloudflare:workers";
import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createDatabase,
  member,
  organization,
  session,
  user,
  uuidv7,
} from "@openengage/database/testing";
import type { contract } from "@openengage/orpc";

import { requestContext } from "../src/auth/access";
import type { AppEnvironment } from "../src/env";
import { createOrpcRequestHandler } from "../src/orpc/handler";
import { seedWorkspace } from "./factory";

const accessMetrics = {
  apiKey: 0,
  sessionLookups: 0,
  memberships: 0,
};

describe("oRPC batch handler", () => {
  beforeEach(() => {
    accessMetrics.apiKey = 0;
    accessMetrics.sessionLookups = 0;
    accessMetrics.memberships = 0;
  });

  it("serves four queries through one Worker binding request", async () => {
    const { token } = await seedWorkspace(env.DB, { name: "Batched Workspace" });
    const bindingFetch =
      vi.fn<(url: string, init: RequestInit) => Promise<Response>>(createInstrumentedFetch());
    const link = new RPCLink({
      origin: "http://localhost:8787",
      url: "/api/rpc",
      headers: { authorization: `Bearer ${token}` },
      plugins: [
        new BatchLinkPlugin({
          groups: [{ condition: true, context: {} }],
          mode: "streaming",
          maxSize: 10,
          url: "/api/rpc/__batch__",
        }),
      ],
      fetch: bindingFetch,
    });
    const client: RouterContractClient<typeof contract> = createORPCClient(link);

    const [workspace, automations, segments, dashboard] = await Promise.all([
      client.workspace.get(),
      client.automations.list(),
      client.segments.list({}),
      client.dashboard.get(),
    ]);

    expect(bindingFetch).toHaveBeenCalledOnce();
    expect(new URL(bindingFetch.mock.calls[0]![0]).pathname).toBe("/api/rpc/__batch__");
    expect(workspace.name).toBe("Batched Workspace");
    expect(automations).toEqual([]);
    expect(segments).toEqual([]);
    expect(dashboard).toMatchObject({ contacts: { count: 0 }, automations: { count: 0 } });
    expect(accessMetrics).toMatchObject({
      apiKey: 1,
      sessionLookups: 0,
      memberships: 0,
    });
  });

  it("shares one session lookup with membership resolution in a mixed session batch", async () => {
    const cookie = await seedSessionWorkspace();
    const bindingFetch =
      vi.fn<(url: string, init: RequestInit) => Promise<Response>>(createInstrumentedFetch());
    const link = new RPCLink({
      origin: "http://localhost:8787",
      url: "/api/rpc",
      headers: { cookie, origin: "http://localhost:8787" },
      plugins: [
        new BatchLinkPlugin({
          groups: [{ condition: true, context: {} }],
          mode: "streaming",
          maxSize: 10,
          url: "/api/rpc/__batch__",
        }),
      ],
      fetch: bindingFetch,
    });
    const client: RouterContractClient<typeof contract> = createORPCClient(link);

    const results = await Promise.all([
      client.app.bootstrap(),
      client.workspace.get(),
      client.agents.conversations.list(),
      client.agents.conversations.list(),
    ]);

    expect(bindingFetch).toHaveBeenCalledOnce();
    expect(results[0]).toMatchObject({ viewer: { name: "Batch Session User" } });
    expect(results[1]).toMatchObject({ name: "Batch Session Workspace" });
    expect(results.slice(2)).toEqual([[], []]);
    expect(accessMetrics).toMatchObject({
      apiKey: 0,
      sessionLookups: 1,
      memberships: 1,
    });
  });

  it("runs no mutation that arrives in a GET request, alone or in a batch", async () => {
    const { token } = await seedWorkspace(env.DB, { name: "Strict GET Workspace" });
    const clientWith = (
      fetch: (url: string, init: RequestInit) => Promise<Response>,
      plugins: BatchLinkPlugin<ClientContext>[] = [],
    ): RouterContractClient<typeof contract> =>
      createORPCClient(
        new RPCLink({
          origin: "http://localhost:8787",
          url: "/api/rpc",
          headers: { authorization: `Bearer ${token}` },
          plugins,
          fetch,
        }),
      );
    const send = (url: string, init: RequestInit) => exports.default.fetch(new Request(url, init));
    // Replays what the link would POST as a GET with the same payload in its query.
    const replies: { status: number; body: string }[] = [];
    const sendAsGet = async (url: string, init: RequestInit) => {
      const target = new URL(url);
      if (typeof init.body !== "string") throw new Error("expected a JSON request body");
      target.searchParams.set("data", init.body);
      const response = await send(target.toString(), { headers: init.headers ?? {} });
      replies.push({ status: response.status, body: await response.clone().text() });
      return response;
    };
    const create = (client: RouterContractClient<typeof contract>, name: string) =>
      client.segments.create({ name, description: "", kind: "static" }).catch(() => undefined);

    await create(clientWith(sendAsGet), "Alone");
    const batch = new BatchLinkPlugin({ groups: [{ condition: true, context: {} }] });
    const batched = clientWith(sendAsGet, [batch]);
    await Promise.all([create(batched, "First"), create(batched, "Second")]);

    expect(replies).toHaveLength(2);
    expect(replies.map((reply) => reply.status)).toEqual([404, 400]);
    await expect(clientWith(send).segments.list({})).resolves.toEqual([]);

    // The same batch does run as a POST, so the check above tests the method.
    const posted = clientWith(send, [batch]);
    await Promise.all([create(posted, "First"), create(posted, "Second")]);
    await expect(clientWith(send).segments.list({})).resolves.toHaveLength(2);
  });
});

async function seedSessionWorkspace(): Promise<string> {
  const workspaceId = uuidv7();
  const userId = uuidv7();
  const token = `batch-session-${uuidv7()}`;
  const now = new Date();
  const orm = createDatabase(env.DB).orm;
  await orm.batch([
    orm.insert(user).values({
      id: userId,
      name: "Batch Session User",
      email: `${userId}@example.test`,
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    }),
    orm.insert(organization).values({
      id: workspaceId,
      name: "Batch Session Workspace",
      slug: `batch-session-${workspaceId}`,
      timezone: "UTC",
      createdAt: now,
    }),
    orm.insert(member).values({
      id: uuidv7(),
      organizationId: workspaceId,
      userId,
      role: "owner",
      createdAt: now,
    }),
    orm.insert(session).values({
      id: uuidv7(),
      token,
      userId,
      activeOrganizationId: workspaceId,
      createdAt: now,
      updatedAt: now,
      expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
    }),
  ]);
  const signature = await makeSignature(token, "test-better-auth-secret-at-least-32-characters");
  return `__Secure-openengage.session_token=${token}.${signature}`;
}

function createInstrumentedFetch(): (url: string, init: RequestInit) => Promise<Response> {
  const app = new Hono<AppEnvironment>();
  app.use("*", requestContext);
  app.use(
    "/api/rpc/*",
    createOrpcRequestHandler({
      onAccessResolution(event) {
        if (event === "apiKey") accessMetrics.apiKey += 1;
        if (event === "session") accessMetrics.sessionLookups += 1;
        if (event === "membership") accessMetrics.memberships += 1;
      },
    }),
  );
  return async (url, init) => {
    const background: Promise<unknown>[] = [];
    const executionContext = {
      waitUntil(promise: Promise<unknown>) {
        background.push(promise);
      },
      passThroughOnException() {},
    } as ExecutionContext;
    const response = await app.fetch(new Request(url, init), env, executionContext);
    await Promise.all(background);
    return response;
  };
}
