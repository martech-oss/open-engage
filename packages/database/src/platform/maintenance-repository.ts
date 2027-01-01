import { and, asc, eq, isNull, lt, ne, sql } from "drizzle-orm";

import { contactEventOutbox, contactEvents, contacts } from "../contacts/schema";
import { deliveryEvents } from "../messaging/schema";
import { dailyMetrics } from "../reports/schema";
import { scoreEvents } from "../scoring/schema";
import { DatabaseRepository } from "../shared/repository-base";
import { idempotencyKeys } from "./schema";

/** Repository for the daily maintenance cron: event archival, metric rollup, key cleanup. */
export class MaintenanceRepository extends DatabaseRepository {
  public async findEventsToArchive(
    cutoff: string,
    limit = 1000,
  ): Promise<Array<Record<string, unknown>>> {
    const rows = await this.database.orm
      .select({
        id: contactEvents.id,
        workspaceId: contactEvents.workspaceId,
        contactId: contactEvents.contactId,
        visitorId: contactEvents.visitorId,
        type: contactEvents.type,
        resourceType: contactEvents.resourceType,
        resourceId: contactEvents.resourceId,
        properties: contactEvents.properties,
        occurredAt: contactEvents.occurredAt,
      })
      .from(contactEvents)
      .where(and(lt(contactEvents.occurredAt, cutoff), isNull(contactEvents.archivedAt)))
      .orderBy(asc(contactEvents.occurredAt))
      .limit(limit);
    return rows;
  }

  public async archiveEvents(eventIds: string[], now: string): Promise<void> {
    if (eventIds.length === 0) return;
    const [first, ...rest] = eventIds.map((id) =>
      this.database.orm
        .update(contactEvents)
        .set({ archivedAt: now })
        .where(and(eq(contactEvents.id, id), isNull(contactEvents.archivedAt))),
    );
    await this.database.orm.batch([first!, ...rest]);
  }

  /** Rolls delivery_events for `day` up into daily_metrics, one row per workspace. */
  public async rollupDailyMetrics(day: string): Promise<void> {
    const count = (type: string) => sql`SUM(${deliveryEvents.type} = ${type})`;
    await this.database.orm
      .insert(dailyMetrics)
      .select(
        // Values follow the table's column order.
        sql`SELECT ${deliveryEvents.workspaceId}, ${day}, 'workspace', ${deliveryEvents.workspaceId},
            ${count("accepted")}, ${count("delivered")}, ${count("opened")}, ${count("clicked")},
            ${count("bounced")}, ${count("complained")}, ${count("unsubscribed")}, ${count("failed")}
          FROM ${deliveryEvents}
          WHERE substr(${deliveryEvents.occurredAt}, 1, 10) = ${day}
          GROUP BY ${deliveryEvents.workspaceId}`,
      )
      .onConflictDoUpdate({
        target: [
          dailyMetrics.workspaceId,
          dailyMetrics.metricDate,
          dailyMetrics.dimensionType,
          dailyMetrics.dimensionId,
        ],
        set: {
          accepted: sql`excluded.accepted`,
          delivered: sql`excluded.delivered`,
          opened: sql`excluded.opened`,
          clicked: sql`excluded.clicked`,
          bounced: sql`excluded.bounced`,
          complained: sql`excluded.complained`,
          unsubscribed: sql`excluded.unsubscribed`,
          failed: sql`excluded.failed`,
        },
      });
  }

  public async purgeExpiredIdempotencyKeys(now: string): Promise<void> {
    await this.database.orm.delete(idempotencyKeys).where(lt(idempotencyKeys.expiresAt, now));
  }

  public async purgeProcessedContactEventWork(cutoff: string): Promise<void> {
    await this.database.orm
      .delete(contactEventOutbox)
      .where(
        and(eq(contactEventOutbox.status, "processed"), lt(contactEventOutbox.processedAt, cutoff)),
      );
  }

  /**
   * Recomputes contacts.score from SUM(score_events.delta) for any contact
   * where the two have drifted, and returns how many rows were corrected.
   * contacts.score is the materialized total; score_events is an append-only
   * delta log with no stored running total of its own. The manual score-adjust
   * write path is two statements (not one atomic batch), so a concurrent
   * writer can in principle leave them inconsistent - this sweep is the
   * safety net. Contacts with no score events cannot have drifted from their
   * default 0, so the drift comparison alone already skips them.
   * An automation's category score change logs its delta but leaves
   * contacts.score alone, so those events are not part of the total.
   */
  public async reconcileContactScores(now: string): Promise<number> {
    const total = sql<number>`(SELECT COALESCE(SUM(${scoreEvents.delta}), 0) FROM ${scoreEvents}
      WHERE ${scoreEvents.workspaceId} = ${contacts.workspaceId}
        AND ${scoreEvents.contactId} = ${contacts.id}
        AND ${scoreEvents.reason} NOT LIKE 'automation:category:%')`;
    const result = await this.database.orm
      .update(contacts)
      .set({ score: total, updatedAt: now })
      .where(ne(contacts.score, total));
    return result.meta.changes;
  }
}
