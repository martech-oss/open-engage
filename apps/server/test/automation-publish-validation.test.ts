import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import { createDatabase, uuidv7 } from "@openengage/database/testing";

import { dispatchScheduledAutomationRuns } from "../src/automations/run-service";
import { operationHealth } from "../src/platform/operation-health-service";
import { seedMember, seedWorkspaceClient } from "./factory";

it("publishes a sales handoff only when it can resolve an owner", async () => {
  const { client, workspaceId, userId } = await seedWorkspaceClient(env.DB);
  await seedMember(env.DB, { workspaceId, userId });
  const group = await client.deals.saveAssignmentGroup({
    name: "Team",
    mode: "fixed",
    userIds: [userId],
  });
  const publish = async (handoff: {
    preserveOwner: boolean;
    ownerUserId?: string;
    groupId?: string;
  }) => {
    const automation = await client.automations.create({
      name: "Handoff",
      nodes: [
        {
          id: "source",
          type: "source",
          position: { x: 0, y: 0 },
          config: { source: "contact_created", reentry: "once" },
        },
        {
          id: "handoff",
          type: "action",
          position: { x: 0, y: 100 },
          config: { action: "handoff_to_sales", title: "Follow up", ...handoff },
        },
      ],
      edges: [{ id: "edge", source: "source", target: "handoff", branch: "next" }],
    });
    return client.automations.publish({ id: automation.id });
  };

  for (const handoff of [
    { preserveOwner: false },
    { preserveOwner: false, ownerUserId: uuidv7() },
    { preserveOwner: true, ownerUserId: uuidv7() },
    { preserveOwner: true, groupId: uuidv7() },
  ])
    await expect(publish(handoff)).rejects.toMatchObject({ code: "INVALID_GRAPH" });
  for (const handoff of [
    { preserveOwner: true },
    { preserveOwner: false, ownerUserId: userId },
    { preserveOwner: false, groupId: group.id },
  ])
    await expect(publish(handoff)).resolves.toBeDefined();
});

it("does not run slots that passed before a republish", async () => {
  const { client, workspaceId } = await seedWorkspaceClient(env.DB);
  const database = createDatabase(env.DB);
  const automation = await client.automations.create({
    name: "Daily",
    nodes: [
      {
        id: "source",
        type: "source",
        position: { x: 0, y: 0 },
        config: {
          source: "batch",
          reentry: "every_time",
          audience: {
            kind: "filter",
            filter: { kind: "condition", field: "score", operator: "gte", value: 0 },
          },
          schedule: { kind: "daily", hour: 9, minute: 0 },
        },
      },
    ],
    edges: [],
    timezone: "UTC",
  });
  await client.automations.publish({ id: automation.id });
  await client.automations.setStatus({ id: automation.id, status: "active" });
  const setPublishedAt = (publishedAt: string) =>
    env.DB.prepare("UPDATE automation_versions SET published_at=? WHERE automation_id=?")
      .bind(publishedAt, automation.id)
      .run();
  const slots = async () =>
    (
      await env.DB.prepare("SELECT slot FROM automation_runs WHERE automation_id=? ORDER BY slot")
        .bind(automation.id)
        .all<{ slot: string }>()
    ).results.map((row) => row.slot);
  await setPublishedAt("2026-09-01T08:00:00.000Z");
  await dispatchScheduledAutomationRuns(database, new Date("2026-09-01T09:00:00.000Z"));
  await expect(slots()).resolves.toEqual(["2026-09-01T09:00:00.000Z"]);

  await setPublishedAt("2026-09-05T12:00:00.000Z");
  const afterRepublish = new Date("2026-09-05T12:10:00.000Z");
  expect((await operationHealth(database, workspaceId, afterRepublish)).issues).toEqual([]);
  await dispatchScheduledAutomationRuns(database, afterRepublish);
  await expect(slots()).resolves.toEqual(["2026-09-01T09:00:00.000Z"]);

  await dispatchScheduledAutomationRuns(database, new Date("2026-09-06T09:00:00.000Z"));
  await expect(slots()).resolves.toEqual(["2026-09-01T09:00:00.000Z", "2026-09-06T09:00:00.000Z"]);
});
