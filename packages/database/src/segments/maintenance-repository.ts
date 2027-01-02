import { and, asc, eq, sql } from "drizzle-orm";

import type { OpenEngageDatabase } from "../client";
import { segments } from "./schema";

export class SegmentMaintenanceRepository {
  public constructor(private readonly database: OpenEngageDatabase) {}

  public listDynamicSegmentsForCorrection(): Promise<
    Array<{ workspaceId: string; segmentId: string; filterVersion: number }>
  > {
    return this.database.orm
      .select({
        workspaceId: segments.workspaceId,
        segmentId: segments.id,
        filterVersion: segments.filterVersion,
      })
      .from(segments)
      .where(
        and(
          eq(segments.kind, "dynamic"),
          // One already running is not queued again, unless it stopped without finishing.
          sql`(${segments.evaluationStatus} != 'running' OR julianday(${segments.updatedAt}) < julianday('now', '-10 minutes'))`,
          sql`(${segments.evaluatedAt} IS NULL OR julianday(${segments.evaluatedAt}) < julianday('now', '-2 minutes'))`,
        ),
      )
      .orderBy(asc(segments.evaluatedAt), asc(segments.id))
      .limit(10_000);
  }
}
