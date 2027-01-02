import { AutomationJobRecoveryRepository } from "@openengage/database/automations";
import { createDatabase } from "@openengage/database/client";
import { ContactImportRecoveryRepository } from "@openengage/database/contacts";
import { GeneratedEmailImageRepository } from "@openengage/database/messaging";
import {
  DeadLetterRepository,
  type DeadLetterSource,
  MaintenanceRepository,
} from "@openengage/database/platform";
import { uuidv7 } from "@openengage/database/shared";

import { type RuntimeEnv } from "../env";
import { automationJobQueueMessageSchema, contactImportQueueMessageSchema } from "./queue-messages";
import { parseJsonRecord, primitiveString } from "./values";

export async function persistDeadLetter(
  queueName: string,
  body: unknown,
  attempts: number,
  env: RuntimeEnv,
  error = "Queue retries exhausted",
): Promise<void> {
  const database = createDatabase(env.DB);
  const repository = new DeadLetterRepository(database);
  const now = new Date().toISOString();
  const importMessage = contactImportQueueMessageSchema.safeParse(body);
  const automationMessage = automationJobQueueMessageSchema.safeParse(body);
  if (importMessage.success) {
    await new ContactImportRecoveryRepository(database).failPartFromDeadLetter({
      jobId: importMessage.data.importJobId,
      part: importMessage.data.part,
      totalParts: importMessage.data.totalParts,
      error,
      now,
    });
  } else if (automationMessage.success) {
    await new AutomationJobRecoveryRepository(database).failJobAndEnrollmentForLease(
      automationMessage.data.jobId,
      automationMessage.data.leaseId,
      error,
      now,
    );
  }
  const source = deadLetterSource(body);
  const workspaceId = source ? await repository.findWorkspace(source) : null;
  await repository.insert({
    id: uuidv7(),
    workspaceId,
    sourceQueue: queueName,
    messageBody: JSON.stringify(body),
    error,
    attempts,
    createdAt: now,
  });
}

/**
 * What identifies the message's workspace. Cross-workspace sweeps
 * (`scoring_decay`, `automation_schedule`) belong to none.
 */
function deadLetterSource(body: unknown): DeadLetterSource | null {
  const message = parseJsonRecord(body);
  const source = (kind: DeadLetterSource["kind"], id: unknown): DeadLetterSource | null =>
    typeof id === "string" ? { kind, id } : null;
  if (message["workspaceId"]) return source("workspace", message["workspaceId"]);
  switch (message["kind"]) {
    case "automation_job":
      return source("automation_job", message["jobId"]);
    case "contact_import":
      return source("data_job", message["importJobId"]);
    case "contact_export":
      return source("data_job", message["exportJobId"]);
    case "contact_event":
      return source("contact_event", message["eventId"]);
    case "landing_generation":
      return source("landing_generation", message["jobId"]);
    case "delivery":
      return source("delivery", message["deliveryId"]);
    default:
      return null;
  }
}

export async function runDailyMaintenance(env: RuntimeEnv): Promise<void> {
  const retentionDays = Math.max(1, Number(env.RAW_EVENT_RETENTION_DAYS) || 90);
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
  const repository = new MaintenanceRepository(createDatabase(env.DB));
  const events = await repository.findEventsToArchive(cutoff);
  const byWorkspace = new Map<string, typeof events>();
  for (const event of events) {
    const workspaceId = primitiveString(event["workspaceId"], "unknown");
    const group = byWorkspace.get(workspaceId);
    if (group) group.push(event);
    else byWorkspace.set(workspaceId, [event]);
  }
  for (const [workspaceId, archived] of byWorkspace) {
    const key = `${workspaceId}/archives/contact-events/${new Date().toISOString()}.${uuidv7()}.ndjson`;
    await env.ASSETS_BUCKET.put(key, archived.map((event) => JSON.stringify(event)).join("\n"), {
      httpMetadata: { contentType: "application/x-ndjson" },
    });
    for (let offset = 0; offset < archived.length; offset += 50) {
      const chunk = archived.slice(offset, offset + 50);
      await repository.archiveEvents(
        chunk.map((event) => primitiveString(event["id"])),
        new Date().toISOString(),
      );
    }
  }
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  await repository.rollupDailyMetrics(yesterday);
  await repository.purgeExpiredIdempotencyKeys(new Date().toISOString());
  await repository.purgeProcessedContactEventWork(
    new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString(),
  );
  await repository.reconcileContactScores(new Date().toISOString());
  await purgeExpiredGeneratedEmailImages(env);
}

async function purgeExpiredGeneratedEmailImages(env: RuntimeEnv): Promise<void> {
  const repository = new GeneratedEmailImageRepository(createDatabase(env.DB));
  const expired = await repository.findExpired(new Date().toISOString());
  if (expired.length === 0) return;
  await Promise.all(expired.map((image) => env.ASSETS_BUCKET.delete(image.r2Key)));
  await repository.deleteExpiredRows(expired.map((image) => image.assetId));
}
