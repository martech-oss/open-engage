import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import { AutomationJobRepository, createDatabase } from "@openengage/database/testing";

import { processAutomationJob } from "../src/automations/worker";
import { createAutomationExecutionDependencies } from "../src/runtime/automation-execution";
import { runtimeWithJobsQueue } from "./automation-recovery-test-support";
import { seedWorkspaceClient } from "./factory";
import { queueDouble } from "./queue-double";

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

it("counts the member and records the join on every path onto a static list", async () => {
  const { client, workspaceId } = await seedWorkspaceClient(env.DB);
  const list = await client.segments.create({ name: "List", slug: "list", kind: "static" });
  const memberCount = async () =>
    (await client.segments.list()).find((segment) => segment.id === list.id)?.memberCount;
  const joined = async (contactId: string) =>
    (
      await env.DB.prepare(
        "SELECT COUNT(*) AS count FROM contact_events e JOIN contact_event_outbox o ON o.event_id=e.id WHERE e.workspace_id=? AND e.contact_id=? AND e.type='segment_joined' AND e.resource_id=?",
      )
        .bind(workspaceId, contactId, list.id)
        .first<{ count: number }>()
    )?.count;

  const initial = await client.contacts.create({
    email: "initial@example.com",
    segmentId: list.id,
  });
  await expect(memberCount()).resolves.toBe(1);
  await expect(joined(initial.id)).resolves.toBe(1);

  const bulk = await client.contacts.create({ email: "bulk@example.com" });
  await expect(
    client.contacts.bulkUpdate({
      action: "add_segment",
      contactIds: [initial.id, bulk.id],
      resourceId: list.id,
    }),
  ).resolves.toEqual({ updated: 1 });
  await expect(memberCount()).resolves.toBe(2);
  await expect(joined(initial.id)).resolves.toBe(1);
  await expect(joined(bulk.id)).resolves.toBe(1);

  const source = { id: "source", type: "source" as const, position: { x: 0, y: 0 } };
  const runAction = async (action: "add_segment" | "remove_segment", contactId: string) => {
    const automation = await client.automations.create({
      name: action,
      nodes: [
        { ...source, config: { source: "contact_created", reentry: "once" } },
        {
          id: "act",
          type: "action",
          position: { x: 0, y: 100 },
          config: { action, segmentId: list.id },
        },
      ],
      edges: [{ id: "edge", source: "source", target: "act", branch: "next" }],
    });
    await client.automations.publish({ id: automation.id });
    await client.automations.setStatus({ id: automation.id, status: "active" });
    await client.automations.enroll({ id: automation.id, contactId });
    const jobs = new AutomationJobRepository(createDatabase(env.DB));
    for (;;) {
      const [job] = await jobs.claimDueJobs(
        new Date().toISOString(),
        new Date(Date.now() + 60_000).toISOString(),
        1,
        workspaceId,
      );
      if (!job) break;
      await processAutomationJob(
        job.id,
        job.leaseId,
        createAutomationExecutionDependencies(runtimeWithJobsQueue(queueDouble())),
      );
    }
  };
  const automated = await client.contacts.create({ email: "automated@example.com" });
  await runAction("add_segment", automated.id);
  await expect(memberCount()).resolves.toBe(3);
  await expect(joined(automated.id)).resolves.toBe(1);
  await runAction("remove_segment", automated.id);
  await expect(memberCount()).resolves.toBe(2);
});
