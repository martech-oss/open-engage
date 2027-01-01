import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import { seedWorkspaceClient } from "./factory";

it("treats a contact an automation put on a static list like any other member", async () => {
  const { client, workspaceId } = await seedWorkspaceClient(env.DB);
  const list = await client.segments.create({ name: "List", slug: "list", kind: "static" });
  const contact = await client.contacts.create({ email: "member@example.com" });
  await env.DB.prepare(
    "INSERT INTO segment_memberships(workspace_id,segment_id,contact_id,source,joined_at) VALUES(?,?,?,'automation',?)",
  )
    .bind(workspaceId, list.id, contact.id, new Date().toISOString())
    .run();
  const filter = (operator: "eq" | "neq") => ({
    kind: "condition" as const,
    field: "segment" as const,
    operator,
    value: "list",
  });

  await expect(client.segments.preview({ filter: filter("eq") })).resolves.toMatchObject({
    matchedCount: 1,
  });
  await expect(client.segments.preview({ filter: filter("neq") })).resolves.toMatchObject({
    matchedCount: 0,
  });

  await client.contacts.removeFromSegment({ contactId: contact.id, resourceId: list.id });
  const profile = await client.contacts.profile({ contactId: contact.id });
  expect(profile.segments).toEqual([]);
});
