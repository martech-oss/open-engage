import { createDatabase } from "@openengage/database/client";
import { VisitorRepository } from "@openengage/database/contacts";

import type { RuntimeEnv } from "../env";
import { publishQueueBatches } from "../platform/queue-publisher";
import { enqueueSegmentContactReconciliation } from "../segments/reconciliation-queue";
import { processPendingPublicFormEvent } from "./contact-event-service";

/** Events one message replays. */
const HISTORY_PAGE = 25;

/** Each binding and event has recoverable work; no queue delivery is the source of truth. */
export async function processVisitorHistory(
  env: RuntimeEnv,
  workspaceId: string,
  visitorId: string,
): Promise<void> {
  const database = createDatabase(env.DB);
  const repository = new VisitorRepository(database);
  const leaseId = crypto.randomUUID();
  const binding = await repository.claimHistory(workspaceId, visitorId, leaseId);
  if (!binding) return;
  let done = false;
  let more = false;
  try {
    if (!(await repository.findContact(workspaceId, binding.contactId))) {
      done = true;
      return;
    }
    const ids = await repository.restoreHistory(
      workspaceId,
      visitorId,
      binding.contactId,
      HISTORY_PAGE,
    );
    for (const id of ids) await processPendingPublicFormEvent(database, id, env.JOBS_QUEUE);
    more = ids.length >= HISTORY_PAGE;
    if (!more && !(await repository.hasHistoryWork(workspaceId, visitorId))) {
      // Queue before closing work so a failed enqueue remains recoverable.
      await enqueueSegmentContactReconciliation(env.JOBS_QUEUE, workspaceId, [binding.contactId]);
      done = true;
    }
  } finally {
    await repository.releaseHistory(workspaceId, visitorId, leaseId, done);
  }
  // Continue a long history at once; the cron covers a failed send.
  if (more) await env.JOBS_QUEUE.send({ kind: "visitor_history", workspaceId, visitorId });
}

/** Hands unfinished histories to the queue instead of replaying them inside the cron. */
export async function publishPendingVisitorHistories(env: RuntimeEnv): Promise<void> {
  const pending = await new VisitorRepository(createDatabase(env.DB)).pendingHistory(100);
  await publishQueueBatches(
    env.JOBS_QUEUE,
    pending.map(({ workspaceId, visitorId }) => ({
      body: { kind: "visitor_history" as const, workspaceId, visitorId },
    })),
  );
}
