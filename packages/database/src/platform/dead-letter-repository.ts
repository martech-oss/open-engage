import { and, desc, eq, inArray, lt } from "drizzle-orm";

import { organization } from "../auth/schema";
import { automationJobs } from "../automations/schema";
import { contactEvents, importJobs } from "../contacts/schema";
import { DELIVERY_ATTEMPT_LIMIT } from "../messaging/delivery-recovery-repository";
import { deliveries } from "../messaging/schema";
import { projectCloneJobs } from "../projects/clone-schema";
import { changedExactlyOne } from "../shared/database-utils";
import { DatabaseRepository } from "../shared/repository-base";
import { landingGenerationJobs } from "../web/schema";
import { deadLetters } from "./schema";

export interface DeadLetterRecord {
  id: string;
  sourceQueue: string;
  error: string | null;
  attempts: number;
  status: "pending" | "replayed" | "discarded";
  createdAt: string;
  replayedAt: string | null;
}

export interface DeadLetterSource {
  kind:
    | "workspace"
    | "automation_job"
    | "data_job"
    | "contact_event"
    | "landing_generation"
    | "delivery";
  id: string;
}

/** Repository for the dead_letters table and the source lookups used to file one. */
export class DeadLetterRepository extends DatabaseRepository {
  /** The owning workspace, or null when the message names nothing that still exists. */
  public async findWorkspace(source: DeadLetterSource): Promise<string | null> {
    const { orm } = this.database;
    const rows = await (() => {
      switch (source.kind) {
        case "workspace":
          return orm
            .select({ workspaceId: organization.id })
            .from(organization)
            .where(eq(organization.id, source.id));
        case "automation_job":
          return orm
            .select({ workspaceId: automationJobs.workspaceId })
            .from(automationJobs)
            .where(eq(automationJobs.id, source.id));
        case "data_job":
          return orm
            .select({ workspaceId: importJobs.workspaceId })
            .from(importJobs)
            .where(eq(importJobs.id, source.id));
        case "contact_event":
          return orm
            .select({ workspaceId: contactEvents.workspaceId })
            .from(contactEvents)
            .where(eq(contactEvents.id, source.id));
        case "landing_generation":
          return orm
            .select({ workspaceId: landingGenerationJobs.workspaceId })
            .from(landingGenerationJobs)
            .where(eq(landingGenerationJobs.id, source.id));
        case "delivery":
          return orm
            .select({ workspaceId: deliveries.workspaceId })
            .from(deliveries)
            .where(eq(deliveries.id, source.id));
      }
    })();
    return rows[0]?.workspaceId ?? null;
  }

  /**
   * Whether a worker would still pick the work up. Terminal rows ignore their
   * queue message, so sending it again would only look like a replay.
   */
  public async isClaimable(
    workspaceId: string,
    source: { kind: "delivery" | "landing_generation" | "project_clone"; id: string },
  ): Promise<boolean> {
    const { orm } = this.database;
    const rows = await (() => {
      switch (source.kind) {
        case "delivery":
          return orm
            .select({ id: deliveries.id })
            .from(deliveries)
            .where(
              and(
                eq(deliveries.workspaceId, workspaceId),
                eq(deliveries.id, source.id),
                eq(deliveries.status, "queued"),
                lt(deliveries.attempts, DELIVERY_ATTEMPT_LIMIT),
              ),
            );
        case "landing_generation":
          return orm
            .select({ id: landingGenerationJobs.id })
            .from(landingGenerationJobs)
            .where(
              and(
                eq(landingGenerationJobs.workspaceId, workspaceId),
                eq(landingGenerationJobs.id, source.id),
                inArray(landingGenerationJobs.status, ["queued", "running"]),
              ),
            );
        case "project_clone":
          return orm
            .select({ id: projectCloneJobs.id })
            .from(projectCloneJobs)
            .where(
              and(
                eq(projectCloneJobs.workspaceId, workspaceId),
                eq(projectCloneJobs.id, source.id),
                inArray(projectCloneJobs.status, ["queued", "running"]),
              ),
            );
      }
    })();
    return rows.length > 0;
  }

  public async insert(input: {
    id: string;
    workspaceId: string | null;
    sourceQueue: string;
    messageBody: string;
    error: string;
    attempts: number;
    createdAt: string;
  }): Promise<void> {
    await this.database.orm.insert(deadLetters).values({
      id: input.id,
      workspaceId: input.workspaceId,
      sourceQueue: input.sourceQueue,
      messageBody: input.messageBody,
      error: input.error,
      attempts: input.attempts,
      createdAt: input.createdAt,
    });
  }

  public async list(workspaceId: string, limit = 100): Promise<DeadLetterRecord[]> {
    const rows = await this.database.orm
      .select()
      .from(deadLetters)
      .where(eq(deadLetters.workspaceId, workspaceId))
      .orderBy(desc(deadLetters.createdAt))
      .limit(limit);
    return rows.map((row) => ({
      id: row.id,
      sourceQueue: row.sourceQueue,
      error: row.error,
      attempts: row.attempts,
      status: row.status as DeadLetterRecord["status"],
      createdAt: row.createdAt,
      replayedAt: row.replayedAt,
    }));
  }

  public async findPendingForReplay(
    workspaceId: string,
    deadLetterId: string,
  ): Promise<{ id: string; messageBody: string } | null> {
    const [row] = await this.database.orm
      .select({
        id: deadLetters.id,
        messageBody: deadLetters.messageBody,
      })
      .from(deadLetters)
      .where(
        and(
          eq(deadLetters.workspaceId, workspaceId),
          eq(deadLetters.id, deadLetterId),
          eq(deadLetters.status, "pending"),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  public async markReplayed(deadLetterId: string, now: string): Promise<boolean> {
    const result = await this.database.orm
      .update(deadLetters)
      .set({ status: "replayed", replayedAt: now })
      .where(and(eq(deadLetters.id, deadLetterId), eq(deadLetters.status, "pending")));
    return changedExactlyOne(result);
  }
}
