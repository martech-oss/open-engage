import { type SQL, sql } from "drizzle-orm";

import { dealTasks, deals } from "./schema";

/** `deal_tasks` rows the task list shows: archived deals drop out, contact-only tasks stay. */
export function activeDealTasks(workspaceId: string): SQL {
  return sql`FROM ${dealTasks} LEFT JOIN ${deals}
    ON ${deals.workspaceId} = ${dealTasks.workspaceId} AND ${deals.id} = ${dealTasks.dealId}
    WHERE ${dealTasks.workspaceId} = ${workspaceId} AND ${deals.archivedAt} IS NULL`;
}
