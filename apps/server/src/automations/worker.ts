import {
  outgoingEdges,
  type AutomationDefinition,
  type AutomationEdge,
} from "@openengage/core/automations";
import { AUTOMATION_MAX_STARTS, type AutomationJobRow } from "@openengage/database/automations";

import { PermanentChannelError } from "../channels";
import { logError } from "../observability";
import type { AutomationWorkerDependencies } from "./execution-dependencies";
import { executeNode } from "./node-execution";

export async function processAutomationJob(
  jobId: string,
  leaseId: string,
  dependencies: AutomationWorkerDependencies,
): Promise<void> {
  const { jobs, recovery, clock } = dependencies;
  const job = await jobs.findJobForProcessing(jobId, leaseId);
  if (!job) return;
  const started = await jobs.startLeasedJob(jobId, leaseId, clock().toISOString());
  if (!started && job.status !== "running") {
    if (job.attempts >= AUTOMATION_MAX_STARTS) {
      await recovery.failJobAndEnrollmentForLease(
        job.id,
        leaseId,
        "Automation attempts exhausted",
        clock().toISOString(),
      );
    }
    return;
  }

  try {
    const definition = job.graph;
    const node = definition.nodes.find((candidate) => candidate.id === job.nodeId);
    if (!node) throw new PermanentChannelError(`Automation node ${job.nodeId} is missing`);
    const result = await executeNode(node, definition, job, leaseId, dependencies.nodes);
    if (result.parked) return;
    if (result.waitUntil) {
      await jobs.parkJobUntil(job.id, leaseId, {
        dueAt: result.waitUntil,
        payload: JSON.stringify({ waiting: true }),
        now: clock().toISOString(),
        waitEventType: result.waitEventType ?? null,
        waitResourceId: result.waitResourceId ?? null,
        waitStartedAt: result.waitStartedAt ?? null,
      });
      return;
    }
    const advanced = await finishNode(job, leaseId, definition, result.branch, jobs, clock);
    if (!advanced) return;
  } catch (error) {
    const failure = await recovery.recordJobFailure(
      job.id,
      leaseId,
      error instanceof Error ? error.message.slice(0, 2_000) : String(error).slice(0, 2_000),
      clock().toISOString(),
      error instanceof PermanentChannelError,
    );
    if (failure === "retry" || error instanceof PermanentChannelError) throw error;
    return;
  }
  // The next node is already stored as pending, so a failure here only leaves it to the cron.
  try {
    await dependencies.dispatchNext(job);
  } catch (error) {
    logError("automation.next_dispatch_failed", error, {
      workspaceId: job.workspaceId,
      enrollmentId: job.enrollmentId,
    });
  }
}

async function finishNode(
  job: AutomationJobRow,
  leaseId: string,
  definition: AutomationDefinition,
  branch: AutomationEdge["branch"] | undefined,
  jobs: AutomationWorkerDependencies["jobs"],
  clock: () => Date,
): Promise<boolean> {
  const next = outgoingEdges(definition, job.nodeId, branch ?? "next")[0];
  const now = clock().toISOString();
  if (!next) {
    await jobs.completeJobClosingEnrollment(job, leaseId, now);
    return false;
  }
  await jobs.completeJobAdvancingEnrollment(job, leaseId, next.target, now);
  return true;
}
