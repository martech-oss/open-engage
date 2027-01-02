import type { Context } from "hono";

import type { OpenEngageDatabase } from "@openengage/database/client";

import type { ContactEventInput } from "../contacts/event-service";
import type { AppEnvironment } from "../env";
import { logError } from "../observability";
import { publishQueueBatches } from "../platform/queue-publisher";
import { createContactEventProcessor } from "./contact-event-service";

/**
 * For public endpoints: stores the event, then leaves its projections to the
 * queue so a visitor's page never waits for scoring or automations. The cron
 * picks the event up if publishing fails.
 */
export async function acceptContactEvent(
  context: Pick<Context<AppEnvironment>, "env" | "executionCtx">,
  database: OpenEngageDatabase,
  input: Omit<ContactEventInput, "queue">,
): Promise<void> {
  const eventId = await createContactEventProcessor(database).persist(input);
  publishContactEvents(context, [eventId], { workspaceId: input.workspaceId });
}

/** Queues stored events after the response; a failure is logged and left to the cron. */
export function publishContactEvents(
  context: Pick<Context<AppEnvironment>, "env" | "executionCtx">,
  eventIds: readonly string[],
  details: Record<string, unknown>,
): void {
  context.executionCtx.waitUntil(
    publishQueueBatches(
      context.env.JOBS_QUEUE,
      eventIds.map((eventId) => ({ body: { kind: "contact_event" as const, eventId } })),
    ).catch((error) => logError("contact_event.enqueue_failed", error, { ...details, eventIds })),
  );
}
