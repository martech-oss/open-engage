import { and, eq, exists, inArray, ne, sql, type SQL } from "drizzle-orm";

import { membershipEventStatements } from "../segments/membership-event-statements";
import { segmentMemberships, segments } from "../segments/schema";
import { memberCountExpression } from "../segments/support";
import { inList, nowIso } from "../shared/database-utils";
import { WorkspaceRepository } from "../shared/repository-base";
import { contacts } from "./schema";

export class ContactSegmentMembershipRepository extends WorkspaceRepository {
  /** Joins a contact to a static segment; dynamic segments reject the write. */
  public async addContactSegment(contactId: string, segmentId: string): Promise<boolean> {
    return (await this.insertSegmentMemberships(eq(contacts.id, contactId), segmentId)) > 0;
  }

  /**
   * Joins the contacts, records `segment_joined` for the new members and
   * refreshes the member count in one batch. The cron delivers the events.
   */
  public async bulkAddContactSegment(contactIds: string[], segmentId: string): Promise<number> {
    const now = nowIso();
    const events = membershipEventStatements(this.database, {
      workspaceId: this.context.workspaceId,
      segmentId,
      now,
      candidates: sql`SELECT m.id, 'segment_joined' AS type FROM (${this.newMembers(
        inList(contacts.id, contactIds),
        segmentId,
      )}) m`,
    });
    const [, , , inserted] = await this.database.orm.batch([
      // The events decide who is new, so they are written before the members.
      ...events.statements,
      this.membershipInsert(events.candidates, segmentId, now),
      this.database.orm
        .update(segments)
        .set({ memberCount: memberCountExpression(), updatedAt: now })
        .where(and(this.inWorkspace(segments), eq(segments.id, segmentId))),
    ]);
    return inserted.meta.changes;
  }

  /** Removes a contact from a static segment; dynamic memberships stay. */
  public async removeContactSegment(contactId: string, segmentId: string): Promise<boolean> {
    return (
      (await this.deleteSegmentMemberships(
        eq(segmentMemberships.contactId, contactId),
        segmentId,
      )) > 0
    );
  }

  public bulkRemoveContactSegment(contactIds: string[], segmentId: string): Promise<number> {
    return this.deleteSegmentMemberships(
      inList(segmentMemberships.contactId, contactIds),
      segmentId,
    );
  }

  /**
   * Joins every non-archived selected contact to a static segment, skipping
   * memberships that already exist. Dynamic segments reject the write.
   * Returns the number of rows actually written.
   */
  public async insertSegmentMemberships(contactFilter: SQL, segmentId: string): Promise<number> {
    const result = await this.membershipInsert(
      this.newMembers(contactFilter, segmentId),
      segmentId,
    );
    return result.meta.changes;
  }

  private newMembers(contactFilter: SQL, segmentId: string): SQL {
    return sql`SELECT ${contacts.id} AS id FROM ${contacts} JOIN ${segments}
      ON ${segments.workspaceId} = ${contacts.workspaceId}
      WHERE ${and(
        this.inWorkspace(contacts),
        contactFilter,
        ne(contacts.status, "archived"),
        eq(segments.id, segmentId),
        eq(segments.kind, "static"),
      )}
      AND NOT EXISTS (SELECT 1 FROM ${segmentMemberships}
        WHERE ${segmentMemberships.segmentId} = ${segmentId}
          AND ${segmentMemberships.contactId} = ${contacts.id})`;
  }

  private membershipInsert(members: SQL, segmentId: string, now = nowIso()) {
    return this.database.orm
      .insert(segmentMemberships)
      .select(
        sql`SELECT ${this.context.workspaceId}, ${segmentId}, m.id, 'static', ${now} FROM (${members}) m WHERE 1 = 1`,
      )
      .onConflictDoNothing();
  }

  /**
   * Removes the selected non-archived contacts from a static segment,
   * whichever path added them; dynamic memberships stay.
   */
  public async deleteSegmentMemberships(contactFilter: SQL, segmentId: string): Promise<number> {
    const result = await this.database.orm.delete(segmentMemberships).where(
      and(
        this.inWorkspace(segmentMemberships),
        contactFilter,
        eq(segmentMemberships.segmentId, segmentId),
        inArray(
          segmentMemberships.segmentId,
          this.database.orm
            .select({ id: segments.id })
            .from(segments)
            .where(and(this.inWorkspace(segments), eq(segments.kind, "static"))),
        ),
        exists(
          this.database.orm
            .select({ value: sql`1` })
            .from(contacts)
            .where(
              and(
                eq(contacts.workspaceId, segmentMemberships.workspaceId),
                eq(contacts.id, segmentMemberships.contactId),
                ne(contacts.status, "archived"),
              ),
            ),
        ),
      ),
    );
    return result.meta.changes;
  }
}
