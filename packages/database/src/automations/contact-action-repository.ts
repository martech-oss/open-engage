import { and, eq, ne, sql } from "drizzle-orm";

import { contacts, contactTags, tags } from "../contacts/schema";
import { segmentMemberships, segments } from "../segments/schema";
import { memberCountExpression } from "../segments/support";
import { changedExactlyOne, nowIso } from "../shared/database-utils";
import { DatabaseRepository } from "../shared/repository-base";
import { runningActionLeaseExists } from "./action-authority";
import {
  AUTOMATION_CONTACT_COLUMNS,
  type AutomationContactColumn,
  type AutomationJobRow,
} from "./engine-support";

type ContactActionJob = Pick<AutomationJobRow, "id" | "workspaceId" | "contactId">;

export class AutomationContactActionRepository extends DatabaseRepository {
  /** Archiving freezes a contact's profile and memberships, even for jobs already due. */
  private contactNotArchived(job: ContactActionJob) {
    return sql`EXISTS (SELECT 1 FROM ${contacts} WHERE ${contacts.workspaceId} = ${job.workspaceId} AND ${contacts.id} = ${job.contactId} AND ${contacts.status} != 'archived')`;
  }

  /** Condition nodes: does the contact carry a tag with this slug? */
  public async contactHasTagWithSlug(
    workspaceId: string,
    contactId: string,
    slug: string,
  ): Promise<boolean> {
    const row = await this.database.orm
      .select({ value: sql`1` })
      .from(contactTags)
      .innerJoin(tags, eq(tags.id, contactTags.tagId))
      .where(
        and(
          eq(contactTags.workspaceId, workspaceId),
          eq(contactTags.contactId, contactId),
          eq(tags.slug, slug),
        ),
      )
      .limit(1)
      .get();
    return row !== undefined;
  }

  /** add_tag action: links the tag, keeping an existing link as-is. */
  public async addContactTag(
    job: ContactActionJob,
    leaseId: string,
    tagId: string,
    now: string,
  ): Promise<void> {
    await this.database.orm
      .insert(contactTags)
      .select(
        sql`SELECT ${job.workspaceId}, ${job.contactId}, ${tagId}, ${now}
            WHERE ${runningActionLeaseExists(this.database, {
              jobId: job.id,
              workspaceId: job.workspaceId,
              leaseId,
            })} AND ${this.contactNotArchived(job)}`,
      )
      .onConflictDoNothing();
  }

  /** remove_tag action: unlinks the tag. */
  public async removeContactTag(
    job: ContactActionJob,
    leaseId: string,
    tagId: string,
  ): Promise<void> {
    await this.database.orm.delete(contactTags).where(
      and(
        eq(contactTags.workspaceId, job.workspaceId),
        eq(contactTags.contactId, job.contactId),
        eq(contactTags.tagId, tagId),
        this.contactNotArchived(job),
        runningActionLeaseExists(this.database, {
          jobId: job.id,
          workspaceId: job.workspaceId,
          leaseId,
        }),
      ),
    );
  }

  /**
   * add_segment action: joins the contact with source 'automation'. Returns
   * whether a row was written, so the caller can emit `segment_joined` only
   * on a fresh membership.
   */
  public async addAutomationSegmentMembership(
    job: ContactActionJob,
    leaseId: string,
    segmentId: string,
    now: string,
  ): Promise<boolean> {
    const [result] = await this.database.orm.batch([
      this.database.orm
        .insert(segmentMemberships)
        .select(
          sql`SELECT ${job.workspaceId}, ${segmentId}, ${job.contactId}, 'automation', ${now}
            WHERE ${runningActionLeaseExists(this.database, {
              jobId: job.id,
              workspaceId: job.workspaceId,
              leaseId,
            })} AND ${this.contactNotArchived(job)}`,
        )
        .onConflictDoNothing(),
      this.refreshMemberCount(job.workspaceId, segmentId, now),
    ]);
    return changedExactlyOne(result);
  }

  /** remove_segment action: removes the membership regardless of its source. */
  public async removeSegmentMembership(
    job: ContactActionJob,
    leaseId: string,
    segmentId: string,
  ): Promise<void> {
    await this.database.orm.batch([
      this.database.orm.delete(segmentMemberships).where(
        and(
          eq(segmentMemberships.workspaceId, job.workspaceId),
          eq(segmentMemberships.segmentId, segmentId),
          eq(segmentMemberships.contactId, job.contactId),
          this.contactNotArchived(job),
          runningActionLeaseExists(this.database, {
            jobId: job.id,
            workspaceId: job.workspaceId,
            leaseId,
          }),
        ),
      ),
      this.refreshMemberCount(job.workspaceId, segmentId, nowIso()),
    ]);
  }

  private refreshMemberCount(workspaceId: string, segmentId: string, now: string) {
    return this.database.orm
      .update(segments)
      .set({ memberCount: memberCountExpression(), updatedAt: now })
      .where(and(eq(segments.workspaceId, workspaceId), eq(segments.id, segmentId)));
  }

  /** update_field action targeting one of the known contact columns. */
  public async updateContactColumn(
    job: ContactActionJob,
    leaseId: string,
    column: AutomationContactColumn,
    value: string,
    now: string,
  ): Promise<void> {
    const assignments: {
      firstName?: string;
      lastName?: string;
      phone?: string;
      stage?: string;
      externalId?: string;
      updatedAt: string;
    } = { updatedAt: now };
    assignments[AUTOMATION_CONTACT_COLUMNS[column]] = value;
    await this.database.orm
      .update(contacts)
      .set(assignments)
      .where(
        and(
          eq(contacts.workspaceId, job.workspaceId),
          eq(contacts.id, job.contactId),
          // A job queued before the contact was archived must not edit it now.
          ne(contacts.status, "archived"),
          runningActionLeaseExists(this.database, {
            jobId: job.id,
            workspaceId: job.workspaceId,
            leaseId,
          }),
        ),
      );
  }

  /** update_field action targeting a custom field: stores the merged JSON. */
  public async replaceContactCustomFields(
    job: ContactActionJob,
    leaseId: string,
    customFields: string,
    now: string,
  ): Promise<void> {
    await this.database.orm
      .update(contacts)
      .set({ customFields, updatedAt: now })
      .where(
        and(
          eq(contacts.workspaceId, job.workspaceId),
          eq(contacts.id, job.contactId),
          // A job queued before the contact was archived must not edit it now.
          ne(contacts.status, "archived"),
          runningActionLeaseExists(this.database, {
            jobId: job.id,
            workspaceId: job.workspaceId,
            leaseId,
          }),
        ),
      );
  }
}
