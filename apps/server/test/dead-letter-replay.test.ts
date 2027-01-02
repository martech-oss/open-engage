import { createMessageBatch } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import { AutomationJobRepository, createDatabase, uuidv7 } from "@openengage/database/testing";

import { processAutomationJob } from "../src/automations/worker";
import { processContactImport } from "../src/contacts/worker";
import { listDeadLetters, replayDeadLetter } from "../src/platform/dead-letter-service";
import { persistDeadLetter } from "../src/platform/maintenance-worker";
import { createAutomationExecutionDependencies } from "../src/runtime/automation-execution";
import { queue } from "../src/runtime/dispatch";
import {
  expectJobAndEnrollment,
  graph,
  runtimeWithJobsQueue,
  seedAutomationJob,
} from "./automation-recovery-test-support";
import { withBindings } from "./bindings";
import {
  countContacts,
  readJob,
  readPart,
  seedImport,
} from "./contact-import-recovery-test-support";
import { seedWorkspace } from "./factory";
import { queueDouble, recordingQueue } from "./queue-double";

function recordingQueues() {
  const jobs: unknown[] = [];
  const delivery: unknown[] = [];
  const programMemberImport: unknown[] = [];
  return {
    sent: { jobs, delivery, programMemberImport },
    queues: {
      jobs: recordingQueue(jobs),
      delivery: recordingQueue(delivery),
      programMemberImport: recordingQueue(programMemberImport),
    },
  };
}

async function onlyDeadLetter(workspaceId: string) {
  const letters = await listDeadLetters(createDatabase(env.DB), workspaceId);
  expect(letters).toHaveLength(1);
  return letters[0]!;
}

describe("dead letter replay", () => {
  it("restarts a dead-lettered automation job so it runs to completion", async () => {
    const seeded = await seedAutomationJob({
      status: "leased",
      attempts: 5,
      leaseId: "exhausted",
      nodeId: "score",
      graph: graph([
        {
          id: "score",
          type: "action",
          position: { x: 0, y: 0 },
          config: { action: "change_score", amount: 7 },
        },
      ]),
    });
    await queue(
      createMessageBatch("openengage-dead-letter", [
        {
          id: "message",
          timestamp: new Date(),
          attempts: 1,
          body: { kind: "automation_job", jobId: seeded.jobId, leaseId: "exhausted" },
        },
      ]),
      withBindings({}),
    );
    await expectJobAndEnrollment(seeded.jobId, seeded.enrollmentId, "failed", "failed");
    const letter = await onlyDeadLetter(seeded.workspaceId);
    const { queues, sent } = recordingQueues();

    await expect(
      replayDeadLetter(createDatabase(env.DB), queues, seeded.workspaceId, letter.id),
    ).resolves.toEqual({ kind: "replayed" });

    expect(sent.delivery).toEqual([]);
    await expectJobAndEnrollment(seeded.jobId, seeded.enrollmentId, "pending", "active");
    const [claim] = await new AutomationJobRepository(createDatabase(env.DB)).claimDueJobs(
      new Date().toISOString(),
      new Date(Date.now() + 60_000).toISOString(),
      10,
      seeded.workspaceId,
    );
    await processAutomationJob(
      claim!.id,
      claim!.leaseId,
      createAutomationExecutionDependencies(runtimeWithJobsQueue(queueDouble())),
    );
    await expectJobAndEnrollment(seeded.jobId, seeded.enrollmentId, "succeeded", "completed");
  });

  it("keeps the entry pending when the job has moved on and cannot be restarted", async () => {
    const seeded = await seedAutomationJob({ status: "leased", leaseId: "newer" });
    await persistDeadLetter(
      "openengage-dead-letter",
      { kind: "automation_job", jobId: seeded.jobId, leaseId: "stale" },
      5,
      withBindings({}),
    );
    const letter = await onlyDeadLetter(seeded.workspaceId);
    const { queues, sent } = recordingQueues();

    await expect(
      replayDeadLetter(createDatabase(env.DB), queues, seeded.workspaceId, letter.id),
    ).resolves.toEqual({ kind: "not_replayable" });

    expect(sent).toEqual({ jobs: [], delivery: [], programMemberImport: [] });
    await expect(onlyDeadLetter(seeded.workspaceId)).resolves.toMatchObject({ status: "pending" });
  });

  it("restarts a failed contact import part", async () => {
    const fixture = await seedImport([{ email: "replayed@example.com" }]);
    const message = {
      kind: "contact_import",
      importJobId: fixture.jobId,
      part: 0,
      totalParts: 1,
    };
    await persistDeadLetter("openengage-dead-letter", message, 5, withBindings({}));
    await expect(readJob(fixture.jobId)).resolves.toMatchObject({ status: "failed" });
    const letter = await onlyDeadLetter(fixture.workspaceId);
    const { queues, sent } = recordingQueues();

    await expect(
      replayDeadLetter(createDatabase(env.DB), queues, fixture.workspaceId, letter.id),
    ).resolves.toEqual({ kind: "replayed" });

    expect(sent.jobs).toEqual([message]);
    await processContactImport(fixture.jobId, 0, 1, runtimeWithJobsQueue(queueDouble()));
    await expect(readPart(fixture.jobId, 0)).resolves.toMatchObject({ status: "completed" });
    await expect(readJob(fixture.jobId)).resolves.toMatchObject({ status: "completed" });
    await expect(countContacts(fixture.workspaceId, "replayed@example.com")).resolves.toBe(1);
  });

  it("lists entries whose workspace is only named in the message and replays each to its queue", async () => {
    const { workspaceId } = await seedWorkspace(env.DB);
    const program = { kind: "program_member_import", workspaceId, jobId: uuidv7() };
    const run = { kind: "automation_run", workspaceId, runId: uuidv7() };
    for (const body of [program, run])
      await persistDeadLetter("openengage-dead-letter", body, 5, withBindings({}));
    const letters = await listDeadLetters(createDatabase(env.DB), workspaceId);
    expect(letters).toHaveLength(2);
    const { queues, sent } = recordingQueues();
    for (const letter of letters)
      await replayDeadLetter(createDatabase(env.DB), queues, workspaceId, letter.id);
    expect(sent).toEqual({ jobs: [run], delivery: [], programMemberImport: [program] });
  });

  it("files a message naming an unknown workspace without a workspace", async () => {
    await expect(
      persistDeadLetter(
        "openengage-dead-letter",
        { kind: "automation_run", workspaceId: "deleted", runId: "run" },
        5,
        withBindings({}),
      ),
    ).resolves.toBeUndefined();
  });
});
