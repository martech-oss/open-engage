import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import { uuidv7 } from "@openengage/database/shared";

import type { RuntimeEnv } from "../src/env";
import { runDailyMaintenance } from "../src/platform/maintenance-worker";
import { seedWorkspaceClient } from "./factory";

it("archives each workspace's events into its own file", async () => {
  const workspaces = [];
  for (const email of ["a@example.com", "b@example.com"]) {
    const { client, workspaceId } = await seedWorkspaceClient(env.DB);
    const contact = await client.contacts.create({ email });
    await env.DB.prepare(
      `INSERT INTO contact_events (id, workspace_id, contact_id, type, properties, occurred_at, created_at)
       VALUES (?, ?, ?, 'page_viewed', '{}', '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z')`,
    )
      .bind(uuidv7(), workspaceId, contact.id)
      .run();
    workspaces.push(workspaceId);
  }

  await runDailyMaintenance(env as unknown as RuntimeEnv);

  for (const workspaceId of workspaces) {
    const { objects } = await env.ASSETS_BUCKET.list({
      prefix: `${workspaceId}/archives/contact-events/`,
    });
    expect(objects).toHaveLength(1);
    const text = await (await env.ASSETS_BUCKET.get(objects[0]!.key))!.text();
    expect(text.split("\n").map((line) => JSON.parse(line).workspaceId)).toEqual([workspaceId]);
  }
});

it("rolls up yesterday's deliveries and corrects only scores that drifted", async () => {
  const { client, workspaceId } = await seedWorkspaceClient(env.DB);
  const [correct, drifted, categoryOnly] = await Promise.all(
    ["correct", "drifted", "category"].map((name) =>
      client.contacts.create({ email: `${name}@example.com` }),
    ),
  );
  for (const contact of [correct!, drifted!])
    await client.contacts.adjustScore({ contactId: contact.id, delta: 7, reason: "manual" });
  await env.DB.prepare("UPDATE contacts SET score = 99 WHERE id = ?").bind(drifted!.id).run();
  const yesterday = new Date(Date.now() - 86_400_000).toISOString();
  const deliveryId = uuidv7();
  await env.DB.batch([
    // What an automation's category score change writes: no overall score.
    env.DB.prepare(
      `INSERT INTO score_events (id, workspace_id, contact_id, delta, reason, created_at)
       VALUES (?, ?, ?, 30, 'automation:category:fit', ?)`,
    ).bind(uuidv7(), workspaceId, categoryOnly!.id, yesterday),
    env.DB.prepare(
      `INSERT INTO deliveries (id, workspace_id, channel, purpose, provider, recipient,
         idempotency_key, payload, status, attempts, created_at, updated_at)
       VALUES (?, ?, 'email', 'transactional', 'cloudflare', 'a@example.com', ?, '{}', 'delivered', 1, ?, ?)`,
    ).bind(deliveryId, workspaceId, deliveryId, yesterday, yesterday),
    ...["accepted", "delivered"].map((type) =>
      env.DB.prepare(
        `INSERT INTO delivery_events (id, workspace_id, delivery_id, provider, provider_event_id, type, occurred_at, created_at)
         VALUES (?, ?, ?, 'cloudflare', ?, ?, ?, ?)`,
      ).bind(uuidv7(), workspaceId, deliveryId, type, type, yesterday, yesterday),
    ),
  ]);

  await runDailyMaintenance(env as unknown as RuntimeEnv);
  await runDailyMaintenance(env as unknown as RuntimeEnv);

  const metrics = await env.DB.prepare(
    "SELECT metric_date, accepted, delivered, failed FROM daily_metrics WHERE workspace_id = ?",
  )
    .bind(workspaceId)
    .all();
  expect(metrics.results).toEqual([
    { metric_date: yesterday.slice(0, 10), accepted: 1, delivered: 1, failed: 0 },
  ]);
  const scores = await env.DB.prepare("SELECT id, score FROM contacts WHERE workspace_id = ?")
    .bind(workspaceId)
    .all<{ id: string; score: number }>();
  expect(Object.fromEntries(scores.results.map((row) => [row.id, row.score]))).toEqual({
    [correct!.id]: 7,
    [drifted!.id]: 7,
    [categoryOnly!.id]: 0,
  });
});
