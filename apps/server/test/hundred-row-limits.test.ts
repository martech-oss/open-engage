import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import { processContactImport } from "../src/contacts/worker";
import { runtimeWithJobsQueue } from "./automation-recovery-test-support";
import { seedImport } from "./contact-import-recovery-test-support";
import { seedWorkspaceClient } from "./factory";
import { recordingQueue } from "./queue-double";

// D1 rejects a statement with more than 100 bound values, so a full page of
// IDs plus the workspace must not be bound one by one.
describe("100-row operations stay within D1's bound-parameter limit", () => {
  it("imports a full 100-row part", async () => {
    const rows = Array.from({ length: 100 }, (_, index) => ({ email: `row-${index}@example.com` }));
    const fixture = await seedImport(rows);

    await processContactImport(fixture.jobId, 0, 1, runtimeWithJobsQueue(recordingQueue([])));

    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM contacts WHERE workspace_id = ?")
      .bind(fixture.workspaceId)
      .first<{ n: number }>();
    expect(count?.n).toBe(100);
  });

  it("lists and bulk-updates 100 contacts", async () => {
    const { client, workspaceId } = await seedWorkspaceClient(env.DB);
    const now = new Date().toISOString();
    await env.DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 99)
       INSERT INTO contacts (id, workspace_id, email, status, created_at, updated_at)
       SELECT ?1 || ':' || i, ?1, 'bulk-' || i || '@example.com', 'active', ?2, ?2 FROM n`,
    )
      .bind(workspaceId, now)
      .run();
    const tag = await client.contacts.createTag({ name: "Bulk", color: "#112233" });
    const list = await client.segments.create({ name: "Bulk", slug: "bulk", kind: "static" });

    const contactIds = (await client.contacts.list({ limit: 100 })).items.map(({ id }) => id);
    expect(contactIds).toHaveLength(100);

    for (const action of [
      { action: "add_tag" as const, resourceId: tag.id },
      { action: "remove_tag" as const, resourceId: tag.id },
      { action: "add_segment" as const, resourceId: list.id },
      { action: "remove_segment" as const, resourceId: list.id },
      { action: "archive" as const },
      { action: "restore" as const },
    ])
      await expect(client.contacts.bulkUpdate({ ...action, contactIds })).resolves.toEqual({
        updated: 100,
      });
  });
});
