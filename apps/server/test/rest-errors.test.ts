import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import { seedWorkspace } from "./factory";

async function request(path: string, init?: { method?: string; headers?: object; body?: string }) {
  const response = await exports.default.fetch(
    new Request(`http://localhost:8787${path}`, {
      ...init,
      headers: { "content-type": "application/json", ...init?.headers },
    }),
  );
  return { status: response.status, body: await response.json() };
}

// oRPC leaves the HTTP status out of error bodies. REST clients read it there, so it must stay.
describe("REST error bodies", () => {
  it("repeat the HTTP status for declared and undeclared errors", async () => {
    const { token } = await seedWorkspace(env.DB);
    const authorization = `Bearer ${token}`;

    await expect(request("/api/v1/contacts")).resolves.toEqual({
      status: 401,
      body: { defined: true, code: "UNAUTHORIZED", status: 401, message: "ログインが必要です" },
    });
    await expect(
      request("/api/v1/assets/missing", { headers: { authorization } }),
    ).resolves.toMatchObject({
      status: 404,
      body: { defined: true, code: "ASSET_NOT_FOUND", status: 404 },
    });
    await expect(
      request("/api/v1/contacts?limit=0", { headers: { authorization } }),
    ).resolves.toMatchObject({
      status: 400,
      body: { defined: false, code: "BAD_REQUEST", status: 400 },
    });
  });

  it("are documented with their status", async () => {
    const { body } = await request("/api/openapi.json");
    const responses = (
      body as { paths: Record<string, Record<string, { responses: Record<string, unknown> }>> }
    ).paths["/assets/{id}"]!.get!.responses;

    expect(responses["404"]).toMatchObject({
      content: {
        "application/json": {
          schema: {
            oneOf: [
              {
                properties: { code: { const: "ASSET_NOT_FOUND" }, status: { const: 404 } },
                required: ["defined", "code", "status", "message"],
              },
              { properties: { defined: { const: false }, status: { type: "number" } } },
            ],
          },
        },
      },
    });
  });

  it("reports an omitted segment filter as invalid instead of rejecting the request", async () => {
    const { token } = await seedWorkspace(env.DB);
    await expect(
      request("/api/v1/segments/validate", {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body: "{}",
      }),
    ).resolves.toMatchObject({ status: 200, body: { valid: false } });
  });
});
