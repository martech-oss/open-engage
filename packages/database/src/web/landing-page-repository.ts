import { and, desc, eq, ne, sql } from "drizzle-orm";

import {
  contentDocumentSchema,
  emptyLandingPageDocument,
  landingPageDocumentSchema,
  landingPageSchema,
  type LandingPage,
  type LandingPageWrite,
} from "@openengage/core/web";

import { changedExactlyOne, nowIso } from "../shared/database-utils";
import { defineJsonCodec } from "../shared/json-codec";
import { WorkspaceRepository } from "../shared/repository-base";
import { uuidv7 } from "../shared/uuid";
import { landingPages, landingPageVersions } from "./schema";

const landingPageContentCodec = defineJsonCodec(
  contentDocumentSchema,
  "landing_page_versions.content_document",
);

export type LandingPageUpdateOutcome =
  | { kind: "not_found" }
  | { kind: "archived" }
  | { kind: "conflict" }
  | { kind: "ok"; id: string; versionId: string };

function encodeBody(input: LandingPageWrite): { contentDocument: string; document: string | null } {
  return {
    contentDocument: landingPageContentCodec.encode(
      input.content ?? contentDocumentSchema.parse({ schemaVersion: 1, blocks: [] }),
    ),
    document: input.document
      ? JSON.stringify(input.document)
      : input.content
        ? null
        : JSON.stringify(emptyLandingPageDocument(input.name)),
  };
}

export class LandingPageRepository extends WorkspaceRepository {
  public async isSlugAvailable(slug: string): Promise<boolean> {
    const rows = await this.database.orm
      .select({ id: landingPages.id })
      .from(landingPages)
      .where(and(this.inWorkspace(landingPages), eq(landingPages.slug, slug)))
      .limit(1);
    return rows.length === 0;
  }

  public async listLandingPages(): Promise<LandingPage[]> {
    const rows = await this.database.orm
      .select({
        id: landingPages.id,
        name: landingPages.name,
        slug: landingPages.slug,
        status: landingPages.status,
        currentVersionId: landingPages.currentVersionId,
        publishedVersionId: landingPages.publishedVersionId,
        document: landingPageVersions.document,
        createdAt: landingPages.createdAt,
        updatedAt: landingPages.updatedAt,
        version: landingPageVersions.version,
        contentDocument: landingPageVersions.contentDocument,
      })
      .from(landingPages)
      .leftJoin(
        landingPageVersions,
        and(
          eq(landingPageVersions.workspaceId, landingPages.workspaceId),
          eq(landingPageVersions.id, landingPages.currentVersionId),
        ),
      )
      .where(and(this.inWorkspace(landingPages), ne(landingPages.status, "archived")))
      .orderBy(desc(landingPages.updatedAt));
    return rows.map((row) =>
      landingPageSchema.parse({
        ...row,
        contentDocument: landingPageContentCodec.decodeNullable(row.contentDocument),
        document: row.document ? landingPageDocumentSchema.parse(JSON.parse(row.document)) : null,
      }),
    );
  }

  public async createLandingPage(
    input: LandingPageWrite,
  ): Promise<{ id: string; versionId: string }> {
    const id = uuidv7();
    const versionId = uuidv7();
    const now = nowIso();
    const workspaceId = this.context.workspaceId;
    const orm = this.database.orm;
    await orm.batch([
      orm.insert(landingPages).values({
        id,
        workspaceId,
        name: input.name,
        slug: input.slug,
        status: input.status,
        currentVersionId: versionId,
        publishedVersionId: input.status === "published" ? versionId : null,
        createdAt: now,
        updatedAt: now,
      }),
      orm.insert(landingPageVersions).values({
        id: versionId,
        workspaceId,
        pageId: id,
        version: 1,
        ...encodeBody(input),
        publishedAt: input.content && input.status === "published" ? now : null,
        createdAt: now,
      }),
    ]);
    return { id, versionId };
  }

  /** Each edit appends a new version row and repoints the page at it. */
  public async updateLandingPage(
    id: string,
    input: LandingPageWrite,
  ): Promise<LandingPageUpdateOutcome> {
    const workspaceId = this.context.workspaceId;
    const page = await this.database.orm
      .select({
        id: landingPages.id,
        status: landingPages.status,
        currentVersionId: landingPages.currentVersionId,
        contentDocument: landingPageVersions.contentDocument,
        document: landingPageVersions.document,
      })
      .from(landingPages)
      .leftJoin(
        landingPageVersions,
        and(
          eq(landingPageVersions.workspaceId, landingPages.workspaceId),
          eq(landingPageVersions.id, landingPages.currentVersionId),
        ),
      )
      .where(and(eq(landingPages.workspaceId, workspaceId), eq(landingPages.id, id)))
      .get();
    if (!page) return { kind: "not_found" };
    if (page.status === "archived") return { kind: "archived" };
    if (input.baseVersionId && input.baseVersionId !== page.currentVersionId)
      return { kind: "conflict" };
    // A plain (non-correlated) lookup keyed on the id we already resolved
    // above, so there's no outer-query column to interpolate — and none of
    // the SELECT-column-position pitfall this file otherwise avoids.
    const [versionRow] = await this.database.orm
      .select({ maxVersion: sql<number>`coalesce(max(${landingPageVersions.version}), 0)` })
      .from(landingPageVersions)
      .where(
        and(
          eq(landingPageVersions.workspaceId, workspaceId),
          eq(landingPageVersions.pageId, page.id),
        ),
      );
    const nextVersion = (versionRow?.maxVersion ?? 0) + 1;
    const versionId = uuidv7();
    const now = nowIso();
    const orm = this.database.orm;
    // An edit that carries neither body, such as a rename, keeps the current one.
    const keepsBody = !input.content && !input.document && page.contentDocument !== null;
    const insertVersion = orm.insert(landingPageVersions).values({
      id: versionId,
      workspaceId,
      // A concurrent edit or archive nulls the page id, failing the whole batch.
      pageId: sql`CASE WHEN EXISTS (SELECT 1 FROM landing_pages WHERE id = ${page.id} AND workspace_id = ${workspaceId} AND current_version_id = ${page.currentVersionId} AND status != 'archived') THEN ${page.id} ELSE NULL END`,
      version: nextVersion,
      ...(keepsBody
        ? { contentDocument: page.contentDocument!, document: page.document }
        : encodeBody(input)),
      publishedAt: input.content && input.status === "published" ? now : null,
      createdAt: now,
    });
    const repoint = orm
      .update(landingPages)
      .set({
        name: input.name,
        slug: input.slug,
        status: input.content ? input.status : page.status,
        ...(input.content && input.status === "published" ? { publishedVersionId: versionId } : {}),
        currentVersionId: versionId,
        updatedAt: now,
      })
      .where(
        and(
          eq(landingPages.workspaceId, workspaceId),
          eq(landingPages.id, page.id),
          ne(landingPages.status, "archived"),
        ),
      );
    try {
      await orm.batch([insertVersion, repoint]);
    } catch (error) {
      if (await this.isArchived(page.id)) return { kind: "archived" };
      throw error;
    }
    return { kind: "ok", id: page.id, versionId };
  }

  private async isArchived(id: string): Promise<boolean> {
    const row = await this.database.orm
      .select({ status: landingPages.status })
      .from(landingPages)
      .where(and(this.inWorkspace(landingPages), eq(landingPages.id, id)))
      .get();
    return row?.status === "archived";
  }

  public async archiveLandingPage(id: string): Promise<boolean> {
    const result = await this.database.orm
      .update(landingPages)
      .set({ status: "archived", updatedAt: nowIso() })
      .where(
        and(
          this.inWorkspace(landingPages),
          eq(landingPages.id, id),
          ne(landingPages.status, "archived"),
        ),
      );
    return changedExactlyOne(result);
  }
}
