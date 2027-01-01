import { and, asc, eq, exists, inArray, lte, gte, isNull, notExists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";

import { DatabaseRepository } from "../shared/repository-base";
import { assertAutomationJobTransition, AUTOMATION_MAX_STARTS } from "./engine-support";
import {
  automationEnrollments,
  automationJobs,
  automationRuns,
  automationRunTargets,
} from "./schema";

/** Lease recovery and terminal failure transitions for automation jobs. */
export class AutomationJobRecoveryRepository extends DatabaseRepository {
  public async recoverExpiredJobs(now: string, limit = 500): Promise<void> {
    // Repair waits parked by older workers with an exhausted pre-suspension budget.
    const parked = this.database.orm
      .select({ id: automationJobs.id })
      .from(automationJobs)
      .where(
        and(
          eq(automationJobs.status, "pending"),
          isNull(automationJobs.leaseId),
          gte(automationJobs.attempts, AUTOMATION_MAX_STARTS),
          sql`json_extract(${automationJobs.payload},'$.waiting') = 1`,
        ),
      )
      .orderBy(asc(automationJobs.dueAt))
      .limit(limit);
    await this.database.orm
      .update(automationJobs)
      .set({ attempts: 0, lastError: null, updatedAt: now })
      .where(inArray(automationJobs.id, parked));
    const rows = await this.database.orm
      .select({
        id: automationJobs.id,
        status: automationJobs.status,
        leaseId: automationJobs.leaseId,
        attempts: automationJobs.attempts,
      })
      .from(automationJobs)
      .where(
        and(
          inArray(automationJobs.status, ["leased", "running"]),
          lte(automationJobs.leaseUntil, now),
        ),
      )
      .orderBy(asc(automationJobs.leaseUntil))
      .limit(limit);

    for (const row of rows) {
      if (!row.leaseId) continue;
      if (row.attempts >= AUTOMATION_MAX_STARTS) {
        await this.failJobAndEnrollmentForLease(
          row.id,
          row.leaseId,
          "Automation attempts exhausted",
          now,
        );
        continue;
      }
      assertAutomationJobTransition(row.status as "leased" | "running", "pending");
      await this.database.orm
        .update(automationJobs)
        .set({
          status: "pending",
          leaseId: null,
          leaseUntil: null,
          lastError: "Automation lease expired",
          updatedAt: now,
        })
        .where(
          and(
            eq(automationJobs.id, row.id),
            eq(automationJobs.leaseId, row.leaseId),
            eq(automationJobs.status, row.status),
            lte(automationJobs.leaseUntil, now),
          ),
        );
    }
  }

  /** Clears only claims from the failed publish batch; newer leases survive. */
  public async returnClaimsToPending(
    claims: ReadonlyArray<{ id: string; leaseId: string }>,
    now: string,
  ): Promise<void> {
    if (claims.length === 0) return;
    assertAutomationJobTransition("leased", "pending");
    for (let offset = 0; offset < claims.length; offset += 100) {
      const statements = claims.slice(offset, offset + 100).map((claim) =>
        this.database.orm
          .update(automationJobs)
          .set({ status: "pending", leaseId: null, leaseUntil: null, updatedAt: now })
          .where(
            and(
              eq(automationJobs.id, claim.id),
              eq(automationJobs.leaseId, claim.leaseId),
              eq(automationJobs.status, "leased"),
            ),
          ),
      );
      const [first, ...rest] = statements;
      if (first) await this.database.orm.batch([first, ...rest]);
    }
  }

  public async recordJobFailure(
    jobId: string,
    leaseId: string,
    lastError: string,
    now: string,
    permanent: boolean,
  ): Promise<"retry" | "failed" | "stale"> {
    const row = await this.database.orm
      .select({ attempts: automationJobs.attempts })
      .from(automationJobs)
      .where(
        and(
          eq(automationJobs.id, jobId),
          eq(automationJobs.leaseId, leaseId),
          eq(automationJobs.status, "running"),
        ),
      )
      .get();
    if (!row) return "stale";
    if (permanent || row.attempts >= AUTOMATION_MAX_STARTS) {
      return (await this.failJobAndEnrollmentForLease(jobId, leaseId, lastError, now))
        ? "failed"
        : "stale";
    }
    assertAutomationJobTransition("running", "leased");
    await this.database.orm
      .update(automationJobs)
      .set({ status: "leased", lastError, updatedAt: now })
      .where(
        and(
          eq(automationJobs.id, jobId),
          eq(automationJobs.leaseId, leaseId),
          eq(automationJobs.status, "running"),
        ),
      );
    return "retry";
  }

  /** Terminal transition guarded by lease id so stale queue messages are inert. */
  public async failJobAndEnrollmentForLease(
    jobId: string,
    leaseId: string,
    lastError: string,
    now: string,
  ): Promise<boolean> {
    const row = await this.database.orm
      .select({
        enrollmentId: automationJobs.enrollmentId,
        workspaceId: automationJobs.workspaceId,
        status: automationJobs.status,
      })
      .from(automationJobs)
      .where(
        and(
          eq(automationJobs.id, jobId),
          eq(automationJobs.leaseId, leaseId),
          inArray(automationJobs.status, ["leased", "running"]),
        ),
      )
      .get();
    if (!row || (row.status !== "leased" && row.status !== "running")) return false;
    assertAutomationJobTransition(row.status, "failed");
    const orm = this.database.orm;
    const [, jobResult] = await orm.batch([
      orm
        .update(automationEnrollments)
        .set({ status: "failed", currentNodeId: null, completedAt: now, updatedAt: now })
        .where(
          and(
            eq(automationEnrollments.workspaceId, row.workspaceId),
            eq(automationEnrollments.id, row.enrollmentId),
            eq(automationEnrollments.status, "active"),
            exists(
              orm
                .select({ id: automationJobs.id })
                .from(automationJobs)
                .where(
                  and(
                    eq(automationJobs.id, jobId),
                    eq(automationJobs.leaseId, leaseId),
                    eq(automationJobs.status, row.status),
                  ),
                ),
            ),
          ),
        ),
      orm
        .update(automationJobs)
        .set({
          status: "failed",
          leaseId: null,
          leaseUntil: null,
          waitEventType: null,
          waitResourceId: null,
          lastError: lastError.slice(0, 2_000),
          updatedAt: now,
        })
        .where(
          and(
            eq(automationJobs.id, jobId),
            eq(automationJobs.leaseId, leaseId),
            eq(automationJobs.status, row.status),
          ),
        ),
    ]);
    return jobResult.meta.changes === 1;
  }

  /**
   * Puts a terminally failed job and its enrollment back to work from the node
   * that failed. Refuses when either has moved on, or when the calling flow has
   * itself failed and nothing would consume the result.
   */
  public async restartFailedJob(workspaceId: string, jobId: string, now: string): Promise<boolean> {
    assertAutomationJobTransition("failed", "pending");
    const orm = this.database.orm;
    const parentJob = alias(automationJobs, "parent_job");
    const restartable = and(
      eq(automationJobs.workspaceId, workspaceId),
      eq(automationJobs.id, jobId),
      eq(automationJobs.status, "failed"),
    );
    const enrollmentOfJob = orm
      .select({ id: automationJobs.enrollmentId })
      .from(automationJobs)
      .where(restartable);
    const [enrollmentResult] = await orm.batch([
      orm
        .update(automationEnrollments)
        .set({
          status: "active",
          currentNodeId: sql`(SELECT node_id FROM automation_jobs WHERE id = ${jobId})`,
          completedAt: null,
          updatedAt: now,
        })
        .where(
          and(
            eq(automationEnrollments.workspaceId, workspaceId),
            eq(automationEnrollments.status, "failed"),
            inArray(automationEnrollments.id, enrollmentOfJob),
            notExists(
              orm
                .select({ id: parentJob.id })
                .from(parentJob)
                .where(
                  and(
                    eq(parentJob.id, automationEnrollments.parentJobId),
                    eq(parentJob.status, "failed"),
                  ),
                ),
            ),
          ),
        ),
      orm
        .update(automationRuns)
        .set({ status: "running", completedAt: null, updatedAt: now })
        .where(
          and(
            eq(automationRuns.workspaceId, workspaceId),
            inArray(automationRuns.status, ["failed", "completed"]),
            inArray(
              automationRuns.id,
              orm
                .select({ id: automationRunTargets.runId })
                .from(automationRunTargets)
                .innerJoin(
                  automationEnrollments,
                  eq(automationEnrollments.id, automationRunTargets.enrollmentId),
                )
                .where(
                  and(
                    eq(automationEnrollments.status, "active"),
                    inArray(automationEnrollments.id, enrollmentOfJob),
                  ),
                ),
            ),
          ),
        ),
      orm
        .update(automationJobs)
        .set({
          status: "pending",
          attempts: 0,
          dueAt: now,
          leaseId: null,
          leaseUntil: null,
          lastError: null,
          updatedAt: now,
        })
        .where(
          and(
            restartable,
            exists(
              orm
                .select({ id: automationEnrollments.id })
                .from(automationEnrollments)
                .where(
                  and(
                    eq(automationEnrollments.id, automationJobs.enrollmentId),
                    eq(automationEnrollments.status, "active"),
                  ),
                ),
            ),
          ),
        ),
    ]);
    return enrollmentResult.meta.changes === 1;
  }
}
