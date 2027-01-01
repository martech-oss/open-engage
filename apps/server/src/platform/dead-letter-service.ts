import type { DeadLetterRow } from "@openengage/core/platform";
import { AutomationJobRecoveryRepository } from "@openengage/database/automations";
import { type OpenEngageDatabase } from "@openengage/database/client";
import {
  ContactImportRecoveryRepository,
  DataJobWorkerRepository,
} from "@openengage/database/contacts";
import { DeadLetterRepository } from "@openengage/database/platform";

import {
  deliveryQueueMessageSchema,
  jobsQueueMessageSchema,
  programMemberImportQueueMessageSchema,
  type DeliveryQueueMessage,
  type JobsQueueMessage,
  type ProgramMemberImportQueueMessage,
} from "./queue-messages";

export async function listDeadLetters(
  database: OpenEngageDatabase,
  workspaceId: string,
): Promise<DeadLetterRow[]> {
  return new DeadLetterRepository(database).list(workspaceId);
}

export type DeadLetterReplayOutcome =
  | { kind: "not_found" }
  | { kind: "not_replayable" }
  | { kind: "replayed" };

export interface DeadLetterReplayQueues {
  jobs: Queue;
  delivery: Queue;
  programMemberImport: Queue;
}

/**
 * Sends the message back to the queue its kind belongs to. The stored source
 * queue cannot route it: exhausted messages are filed under the dead-letter
 * queue's own name.
 */
export async function replayDeadLetter(
  database: OpenEngageDatabase,
  queues: DeadLetterReplayQueues,
  workspaceId: string,
  deadLetterId: string,
): Promise<DeadLetterReplayOutcome> {
  const repository = new DeadLetterRepository(database);
  const row = await repository.findPendingForReplay(workspaceId, deadLetterId);
  if (!row) return { kind: "not_found" };
  const message = parseMessage(row.messageBody);
  if (!message) return { kind: "not_replayable" };
  const now = new Date().toISOString();
  if (!(await reopenWork(database, workspaceId, message, now))) return { kind: "not_replayable" };
  // The cron leases restarted automation jobs itself; their old lease is gone.
  if (message.kind === "delivery") await queues.delivery.send(message);
  else if (message.kind === "program_member_import") await queues.programMemberImport.send(message);
  else if (message.kind !== "automation_job") await queues.jobs.send(message);
  await repository.markReplayed(row.id, now);
  return { kind: "replayed" };
}

type ReplayableMessage = DeliveryQueueMessage | ProgramMemberImportQueueMessage | JobsQueueMessage;

function parseMessage(messageBody: string): ReplayableMessage | null {
  const body: unknown = JSON.parse(messageBody);
  for (const schema of [
    deliveryQueueMessageSchema,
    programMemberImportQueueMessageSchema,
    jobsQueueMessageSchema,
  ]) {
    const parsed = schema.safeParse(body);
    if (parsed.success) return parsed.data;
  }
  return null;
}

/** Returns false when a worker would ignore the message, whatever we do. */
async function reopenWork(
  database: OpenEngageDatabase,
  workspaceId: string,
  message: ReplayableMessage,
  now: string,
): Promise<boolean> {
  switch (message.kind) {
    case "automation_job":
      return new AutomationJobRecoveryRepository(database).restartFailedJob(
        workspaceId,
        message.jobId,
        now,
      );
    case "contact_import":
      return new ContactImportRecoveryRepository(database).restartFailedJob(workspaceId, {
        jobId: message.importJobId,
        part: message.part,
        now,
      });
    case "contact_export":
      return new DataJobWorkerRepository(database).restartExport(
        workspaceId,
        message.exportJobId,
        now,
      );
    case "delivery":
      return new DeadLetterRepository(database).isClaimable(workspaceId, {
        kind: message.kind,
        id: message.deliveryId,
      });
    case "landing_generation":
    case "project_clone":
      return new DeadLetterRepository(database).isClaimable(workspaceId, {
        kind: message.kind,
        id: message.jobId,
      });
    default:
      return true;
  }
}
