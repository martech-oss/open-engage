import { createExecutionContext, createScheduledController } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MessagingDeliveryPreparationRepository } from "@openengage/database/messaging";

import { app } from "../src/app";
import { processAutomationJob } from "../src/automations/worker";
import type { RuntimeEnv } from "../src/env";
import { createAutomationExecutionDependencies } from "../src/runtime/automation-execution";
import { scheduled } from "../src/runtime/dispatch";
import { graph, seedAutomationJob } from "./automation-recovery-test-support";
import { withBindings } from "./bindings";
import { seedWorkspaceClient } from "./factory";
import { jobsQueueRuntime } from "./jobs-queue-support";
import { queueDouble } from "./queue-double";

afterEach(() => vi.restoreAllMocks());

const cron = (runtime: RuntimeEnv) =>
  scheduled(createScheduledController({ cron: "* * * * *" }), runtime, createExecutionContext());

/** Copies the seeded job and its enrollment until the workspace has `count` due jobs. */
async function multiplyJobs(seeded: { jobId: string; enrollmentId: string }, count: number) {
  const copy = async (table: string, id: string, replace: Record<string, string>) => {
    const columns = (
      await env.DB.prepare(`SELECT name FROM pragma_table_info('${table}')`).all<{ name: string }>()
    ).results.map((column) => column.name);
    await env.DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 2 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
       INSERT INTO ${table} (${columns.join(", ")})
       SELECT ${columns.map((name) => replace[name] ?? `t.${name}`).join(", ")}
       FROM n JOIN ${table} t ON t.id = ?`,
    )
      .bind(count, id)
      .run();
  };
  await copy("contacts", (await enrollmentContact(seeded.enrollmentId)).contactId, {
    id: "t.id || '-' || n.i",
    email: "n.i || t.email",
  });
  await copy("automation_enrollments", seeded.enrollmentId, {
    id: "t.id || '-' || n.i",
    contact_id: "t.contact_id || '-' || n.i",
  });
  await copy("automation_jobs", seeded.jobId, {
    id: "t.id || '-' || n.i",
    enrollment_id: "t.enrollment_id || '-' || n.i",
    idempotency_key: "t.idempotency_key || '-' || n.i",
  });
}

async function enrollmentContact(id: string) {
  const row = await env.DB.prepare(
    "SELECT contact_id AS contactId FROM automation_enrollments WHERE id = ?",
  )
    .bind(id)
    .first<{ contactId: string }>();
  if (!row) throw new Error("Seeded enrollment is missing");
  return row;
}

const jobStates = async (workspaceId: string) =>
  (
    await env.DB.prepare(
      "SELECT status, COUNT(*) AS count, COUNT(DISTINCT lease_id) AS leases FROM automation_jobs WHERE workspace_id = ? GROUP BY status",
    )
      .bind(workspaceId)
      .all()
  ).results;

describe("automation throughput", () => {
  it("queues 1,000 jobs in one cron tick, each under its own lease", async () => {
    const seeded = await seedAutomationJob({ status: "pending" });
    await multiplyJobs(seeded, 1_050);
    const small = await seedAutomationJob({ status: "pending" });
    const { runtime, published } = jobsQueueRuntime();

    await cron(runtime);

    expect(published).toHaveLength(1_000);
    expect(await jobStates(small.workspaceId)).toEqual([{ status: "leased", count: 1, leases: 1 }]);
    expect(await jobStates(seeded.workspaceId)).toEqual([
      { status: "leased", count: 999, leases: 999 },
      { status: "pending", count: 51, leases: 0 },
    ]);

    // A second tick takes the rest and never hands out a leased job again.
    await cron(runtime);
    expect(published).toHaveLength(1_051);
    expect(new Set(published.map((message) => "jobId" in message && message.jobId)).size).toBe(
      1_051,
    );
  });

  it("leaves the next node to the cron when it cannot be queued", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const seeded = await seedAutomationJob({
      status: "pending",
      graph: graph(
        ["source", "after"].map((id, index) => ({
          id,
          type: "source" as const,
          position: { x: index, y: 0 },
          config: { source: "contact_created" as const, reentry: "once" as const },
        })),
        [{ id: "next", source: "source", target: "after", branch: "next" }],
      ),
    });
    const working = jobsQueueRuntime();
    await cron(working.runtime);
    const [first] = working.published;
    if (first?.kind !== "automation_job") throw new Error("The seeded job was not queued");

    const broken = withBindings({
      JOBS_QUEUE: queueDouble({
        sendBatch: async () => {
          throw new Error("queue unavailable");
        },
      }),
    });
    await processAutomationJob(
      first.jobId,
      first.leaseId,
      createAutomationExecutionDependencies(broken),
    );
    expect(await jobStates(seeded.workspaceId)).toEqual([
      { status: "pending", count: 1, leases: 0 },
      { status: "succeeded", count: 1, leases: expect.any(Number) },
    ]);

    working.published.length = 0;
    await cron(working.runtime);
    expect(working.published).toHaveLength(1);
    await working.drain();
    expect(await jobStates(seeded.workspaceId)).toEqual([
      { status: "succeeded", count: 2, leases: expect.any(Number) },
    ]);
  });
});

describe("automation email batch", () => {
  it("reads the shared template once per batch and applies an edit from the next one", async () => {
    const { client, workspaceId } = await seedWorkspaceClient(env.DB);
    const content = {
      schemaVersion: 2 as const,
      previewText: "",
      theme: {
        backgroundColor: "#f4f5f7",
        surfaceColor: "#ffffff",
        textColor: "#171717",
        mutedTextColor: "#64748b",
        accentColor: "#171717",
        fontFamily: "sans" as const,
        width: 600,
      },
      blocks: [{ id: "body", type: "markdown" as const, markdown: "Hello" }],
    };
    const template = await client.emails.createTemplate({
      name: "Welcome",
      purpose: "transactional",
      subject: "First {{ contact.email }}",
      content,
    });
    await client.emails.publishTemplate({ id: template.id });
    const automation = await client.automations.create({
      name: "Welcome mail",
      nodes: [
        {
          id: "source",
          type: "source",
          position: { x: 0, y: 0 },
          config: { source: "contact_created", reentry: "once" },
        },
        {
          id: "mail",
          type: "action",
          position: { x: 1, y: 0 },
          config: { action: "send_email", templateId: template.id },
        },
      ],
      edges: [{ id: "next", source: "source", target: "mail", branch: "next" }],
    });
    await client.automations.publish({ id: automation.id });
    const { runtime, published, drain } = jobsQueueRuntime();
    const sendTo = async (emails: string[]) => {
      for (const email of emails) await client.contacts.create({ email, customFields: {} });
      await cron(runtime);
      await drain();
      await cron(runtime);
      await drain();
    };
    const subjects = async () =>
      (
        await env.DB.prepare(
          "SELECT json_extract(payload, '$.subject') AS subject FROM deliveries WHERE workspace_id = ? ORDER BY created_at, subject",
        )
          .bind(workspaceId)
          .all<{ subject: string }>()
      ).results.map((row) => row.subject);
    const read = vi.spyOn(MessagingDeliveryPreparationRepository.prototype, "findSendableTemplate");

    await sendTo(["a@example.com", "b@example.com", "c@example.com"]);
    expect(await subjects()).toEqual([
      "First a@example.com",
      "First b@example.com",
      "First c@example.com",
    ]);
    expect(read).toHaveBeenCalledTimes(1);

    await client.emails.updateTemplate({
      id: template.id,
      name: "Welcome",
      subject: "Second {{ contact.email }}",
      content,
    });
    await client.emails.publishTemplate({ id: template.id });
    await sendTo(["d@example.com"]);
    expect((await subjects()).at(-1)).toBe("Second d@example.com");
    expect(published).toEqual([]);
  });
});

describe("segment correction", () => {
  it("does not queue a segment again while its refresh is running", async () => {
    const { client, workspaceId } = await seedWorkspaceClient(env.DB);
    const segment = await client.segments.create({
      name: "All",
      slug: "all",
      kind: "dynamic",
      filter: { kind: "condition", field: "status", operator: "eq", value: "active" },
    });
    const corrections = async (status: string, updatedAt: string) => {
      await env.DB.prepare(
        "UPDATE segments SET evaluation_status = ?, updated_at = ?, evaluated_at = '2020-01-01T00:00:00.000Z' WHERE workspace_id = ?",
      )
        .bind(status, updatedAt, workspaceId)
        .run();
      const { runtime, published } = jobsQueueRuntime();
      await cron(runtime);
      return published.filter(
        (message) => message.kind === "segment_full_refresh" && message.segmentId === segment.id,
      ).length;
    };
    const now = new Date().toISOString();
    expect(await corrections("ready", now)).toBe(1);
    expect(await corrections("running", now)).toBe(0);
    // A refresh that died half-way is taken up again.
    expect(await corrections("running", "2020-01-01T00:00:00.000Z")).toBe(1);
  });
});

describe("website event intake", () => {
  /** Counts round trips: a batch is one, like a single statement. */
  function countingDatabase(counter: { trips: number }): D1Database {
    const statement = (inner: D1PreparedStatement): D1PreparedStatement =>
      new Proxy(inner, {
        get(target, property) {
          if (property === "__inner") return target;
          const value = Reflect.get(target, property) as unknown;
          if (typeof value !== "function") return value;
          return (...args: unknown[]) => {
            if (property === "bind") return statement(target.bind(...args));
            counter.trips += 1;
            return Reflect.apply(value, target, args);
          };
        },
      });
    return new Proxy(env.DB, {
      get(target, property) {
        if (property === "prepare") return (sql: string) => statement(target.prepare(sql));
        if (property === "batch")
          return (statements: Array<D1PreparedStatement & { __inner: D1PreparedStatement }>) => {
            counter.trips += 1;
            return target.batch(statements.map((item) => item.__inner));
          };
        const value = Reflect.get(target, property) as unknown;
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  }

  it("answers before scoring and automations run, which the queue then completes", async () => {
    const { client, slug, workspaceId } = await seedWorkspaceClient(env.DB);
    await client.website.updateTracking({ enabled: true, allowedDomains: ["example.com"] });
    await client.scoring.createRule({
      name: "Page view",
      eventType: "page_viewed",
      matchType: "any",
      matchValue: null,
      points: 5,
      categoryId: null,
      tagId: null,
      enabled: true,
    });
    const contact = await client.contacts.create({ email: "seen@example.com", customFields: {} });
    const { token } = await client.website.issueIdentityToken({ contactId: contact.id });
    const { published, runtime, drain } = jobsQueueRuntime();
    const counter = { trips: 0 };
    const waits: Promise<unknown>[] = [];
    const track = (body: Record<string, unknown>, runtimeEnv: RuntimeEnv) =>
      app.fetch(
        new Request(`http://localhost:8787/api/public/track/${slug}`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: "https://example.com" },
          body: JSON.stringify({
            consent: true,
            type: "page_viewed",
            resourceId: "https://example.com/pricing",
            ...body,
          }),
        }),
        runtimeEnv,
        {
          waitUntil: (promise: Promise<unknown>) => void waits.push(promise),
          passThroughOnException() {},
          props: {},
        } as unknown as ExecutionContext,
      );
    const first = (await (await track({ identityToken: token }, runtime)).json()) as {
      data: { visitorToken: string };
    };
    await Promise.all(waits);
    await drain();
    const score = async () =>
      (
        await env.DB.prepare("SELECT score FROM contacts WHERE workspace_id = ? AND id = ?")
          .bind(workspaceId, contact.id)
          .first<{ score: number }>()
      )?.score;
    expect(await score()).toBe(5);

    const response = await track(
      { visitorToken: first.data.visitorToken },
      withBindings({ DB: countingDatabase(counter), JOBS_QUEUE: runtime.JOBS_QUEUE }),
    );
    expect(response.status).toBe(202);
    expect(counter.trips).toBeLessThanOrEqual(6);
    expect(await score()).toBe(5);
    await Promise.all(waits);
    expect(published.map((message) => message.kind)).toEqual(["contact_event"]);
    await drain();
    expect(await score()).toBe(10);
  });

  it("keeps an event whose queue message was lost for the cron", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { client, slug, workspaceId } = await seedWorkspaceClient(env.DB);
    await client.website.updateTracking({ enabled: true, allowedDomains: ["example.com"] });
    const broken = withBindings({
      JOBS_QUEUE: queueDouble({
        sendBatch: async () => {
          throw new Error("queue unavailable");
        },
      }),
    });
    const waits: Promise<unknown>[] = [];
    const response = await app.fetch(
      new Request(`http://localhost:8787/api/public/track/${slug}`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://example.com" },
        body: JSON.stringify({
          consent: true,
          type: "page_viewed",
          resourceId: "https://example.com/",
        }),
      }),
      broken,
      {
        waitUntil: (promise: Promise<unknown>) => void waits.push(promise),
        passThroughOnException() {},
        props: {},
      } as unknown as ExecutionContext,
    );
    expect(response.status).toBe(202);
    await Promise.all(waits);
    const { runtime, published } = jobsQueueRuntime();
    await cron(runtime);
    const event = await env.DB.prepare("SELECT id FROM contact_events WHERE workspace_id = ?")
      .bind(workspaceId)
      .first<{ id: string }>();
    expect(published).toContainEqual({ kind: "contact_event", eventId: event?.id });
  });
});
