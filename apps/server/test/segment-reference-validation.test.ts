import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import { uuidv7 } from "@openengage/database/shared";

import { seedWorkspaceClient } from "./factory";

it("accepts a real event that fell out of the bounded picker catalog", async () => {
  const { client, workspaceId } = await seedWorkspaceClient(env.DB);
  const contact = await client.contacts.create({ email: "events@example.com" });
  await env.DB.prepare(
    `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM n WHERE i<1100)
     INSERT INTO contact_events(id,workspace_id,contact_id,type,resource_type,resource_id,properties,occurred_at,created_at)
     SELECT ?||i,?,?,'custom_event','event','event-'||i,'{}',strftime('%Y-%m-%dT%H:%M:%fZ','2026-01-01','+'||i||' minutes'),'2026-01-01T00:00:00.000Z' FROM n`,
  )
    .bind(uuidv7(), workspaceId, contact.id)
    .run();
  const event = (key: string) => ({
    filter: {
      kind: "condition" as const,
      field: "event" as const,
      operator: "exists" as const,
      key,
      value: null,
    },
  });

  const options = await client.segments.options();
  expect(options.events.some((option) => option.value === "event-0")).toBe(false);
  await expect(client.segments.validate(event("event-0"))).resolves.toMatchObject({ valid: true });
  await expect(client.segments.validate(event("missing"))).resolves.toMatchObject({
    valid: false,
    issues: [{ code: "resource_not_found" }],
  });
});
