import { and, eq, exists, inArray, isNull, ne, sql } from "drizzle-orm";

import { projectProgramDefinitionSchema } from "@openengage/core/projects";

import { member } from "../auth/schema";
import { assignmentGroups } from "../deals/sales-schema";
import { projectPrograms, projectProgramVersions } from "../projects/program-schema";
import { projects } from "../projects/schema";
import { scoringCategories } from "../scoring/schema";
import { WorkspaceRepository } from "../shared/repository-base";
import { automations, automationVersions } from "./schema";
export class AutomationCatalogRepository extends WorkspaceRepository {
  /** Who a sales handoff can go to: the same eligibility the handoff applies at run time. */
  public async salesAssignees(): Promise<{ ownerIds: string[]; groupIds: string[] }> {
    const eligible = inArray(member.role, ["owner", "admin", "marketer"]);
    const [owners, groups] = await this.database.orm.batch([
      this.database.orm
        .select({ id: member.userId })
        .from(member)
        .where(and(eq(member.organizationId, this.context.workspaceId), eligible)),
      this.database.orm
        .select({ id: assignmentGroups.id })
        .from(assignmentGroups)
        .where(
          and(
            this.inWorkspace(assignmentGroups),
            exists(
              this.database.orm
                .select({ id: member.id })
                .from(member)
                .where(
                  and(
                    eq(member.organizationId, assignmentGroups.workspaceId),
                    eligible,
                    sql`${member.userId} IN (SELECT value FROM json_each(${assignmentGroups.userIds}))`,
                  ),
                ),
            ),
          ),
        ),
    ]);
    return { ownerIds: owners.map((row) => row.id), groupIds: groups.map((row) => row.id) };
  }

  public async executionOptions() {
    const [projectRows, callableAutomations, categories] = await Promise.all([
      this.database.orm
        .select({
          id: projects.id,
          name: projects.name,
          definition: projectProgramVersions.definition,
        })
        .from(projects)
        .leftJoin(
          projectPrograms,
          and(
            eq(projectPrograms.projectId, projects.id),
            eq(projectPrograms.workspaceId, projects.workspaceId),
          ),
        )
        .leftJoin(
          projectProgramVersions,
          and(
            eq(projectProgramVersions.projectId, projects.id),
            eq(projectProgramVersions.workspaceId, projects.workspaceId),
            eq(projectProgramVersions.version, projectPrograms.publishedVersion),
          ),
        )
        .where(and(this.inWorkspace(projects), isNull(projects.archivedAt)))
        .limit(1000),
      this.database.orm
        .select({ id: automations.id, name: automations.name })
        .from(automations)
        .innerJoin(
          automationVersions,
          and(
            eq(automationVersions.id, automations.publishedVersionId),
            eq(automationVersions.workspaceId, automations.workspaceId),
          ),
        )
        .where(
          and(
            this.inWorkspace(automations),
            ne(automations.status, "archived"),
            sql`EXISTS(SELECT 1 FROM json_each(${automationVersions.graph},'$.nodes') n WHERE json_extract(n.value,'$.config.source')='callable')`,
          ),
        )
        .limit(1000),
      this.database.orm
        .select({ id: scoringCategories.id, name: scoringCategories.name })
        .from(scoringCategories)
        .where(and(this.inWorkspace(scoringCategories), isNull(scoringCategories.archivedAt)))
        .limit(1000),
    ]);
    return {
      projects: projectRows.map((row) => ({
        id: row.id,
        name: row.name,
        statuses: row.definition
          ? projectProgramDefinitionSchema
              .parse(JSON.parse(row.definition))
              .statuses.map((status) => ({ id: status.id, name: status.label }))
          : [],
      })),
      callableAutomations,
      scoringCategories: categories,
    };
  }
}
