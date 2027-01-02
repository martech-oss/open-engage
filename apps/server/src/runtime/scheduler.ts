import type { AutomationJobClaim } from "@openengage/database/automations";

import type { AutomationJobQueueMessage } from "../platform/queue-messages";
import { publishQueueBatches, type QueuePublisher } from "../platform/queue-publisher";

export interface ScheduledTask {
  name: string;
  run(): Promise<unknown>;
}

/** Preserve domain ordering while allowing independent domains to recover after failures. */
export async function runScheduledTasks(
  tasks: readonly ScheduledTask[],
  reportFailure: (name: string, error: unknown) => void,
): Promise<void> {
  const failures: unknown[] = [];
  for (const task of tasks) {
    try {
      await task.run();
    } catch (error) {
      failures.push(error);
      reportFailure(task.name, error);
    }
  }
  // Preserve the original error for a single failure and callers that classify it.
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) throw new AggregateError(failures, "Scheduled tasks failed");
}

/** A claim returns to the cron when the queue has not run it in time. */
const AUTOMATION_LEASE_MS = 5 * 60_000;
/** Jobs one cron tick hands to the queue, shared by every workspace with due work. */
const AUTOMATION_DISPATCH_BUDGET = 1_000;

export interface AutomationClaimPorts {
  returnClaimsToPending(claims: readonly AutomationJobClaim[], now: string): Promise<void>;
  queue: QueuePublisher<AutomationJobQueueMessage>;
}

export interface AutomationDispatchPorts extends AutomationClaimPorts {
  recoverExpiredJobs(now: string): Promise<void>;
  workspacesWithDueJobs(now: string, limit: number): Promise<Array<{ workspaceId: string }>>;
  claimDueJobs(
    now: string,
    leaseUntil: string,
    limit: number,
    workspaceId: string,
  ): Promise<AutomationJobClaim[]>;
}

export async function dispatchDueAutomationJobs(
  ports: AutomationDispatchPorts,
  clock: Date,
): Promise<void> {
  const now = clock.toISOString();
  await ports.recoverExpiredJobs(now);
  const claims: AutomationJobClaim[] = [];
  await publishAutomationClaims(ports, claims, now, async () => {
    let waiting = await ports.workspacesWithDueJobs(now, 50);
    // Each round splits what is left evenly, then offers the unused part to the
    // workspaces that filled their share: one busy workspace may use the whole
    // budget, but never at the expense of another one's share.
    while (waiting.length > 0 && claims.length < AUTOMATION_DISPATCH_BUDGET) {
      const full: typeof waiting = [];
      for (const [index, workspace] of waiting.entries()) {
        const share = Math.ceil(
          (AUTOMATION_DISPATCH_BUDGET - claims.length) / (waiting.length - index),
        );
        if (share === 0) break;
        const claimed = await ports.claimDueJobs(
          now,
          automationLeaseUntil(clock),
          share,
          workspace.workspaceId,
        );
        claims.push(...claimed);
        if (claimed.length === share) full.push(workspace);
      }
      waiting = full;
    }
  });
}

/** Sends the next node of an enrollment straight to the queue; the cron covers a failure. */
export async function dispatchEnrollmentJobs(
  ports: AutomationClaimPorts & {
    claimEnrollmentJobs(now: string, leaseUntil: string): Promise<AutomationJobClaim[]>;
  },
  clock: Date,
): Promise<void> {
  const now = clock.toISOString();
  const claims: AutomationJobClaim[] = [];
  await publishAutomationClaims(ports, claims, now, async () => {
    claims.push(...(await ports.claimEnrollmentJobs(now, automationLeaseUntil(clock))));
  });
}

function automationLeaseUntil(clock: Date): string {
  return new Date(clock.getTime() + AUTOMATION_LEASE_MS).toISOString();
}

/** Publishes what `claim` collected and returns every unpublished claim on failure. */
async function publishAutomationClaims(
  ports: AutomationClaimPorts,
  claims: AutomationJobClaim[],
  now: string,
  claim: () => Promise<void>,
): Promise<void> {
  let published = 0;
  try {
    await claim();
    await publishQueueBatches(
      ports.queue,
      claims.map(({ id, leaseId }) => ({
        body: { kind: "automation_job" as const, jobId: id, leaseId },
      })),
      (count) => {
        published += count;
      },
    );
  } catch (error) {
    await ports.returnClaimsToPending(claims.slice(published), now);
    throw error;
  }
}
