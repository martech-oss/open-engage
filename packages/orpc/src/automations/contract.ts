import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import * as z from "zod";

import {
  automationDefinitionSchema,
  automationDraftSchema,
  automationGenerationResultSchema,
  automationRowSchema,
  applyEmailSequenceInputSchema,
  applyEmailSequenceResultSchema,
  emailSequenceGenerationResultSchema,
  generateAutomationInputSchema,
  generateEmailSequenceInputSchema,
} from "@openengage/core/automations";
import { projectBriefReferenceSchema } from "@openengage/core/projects";

import {
  aiGenerationErrors,
  authedErrors,
  briefContextErrors,
  workspaceErrors,
} from "../shared/errors";
import { ackSchema, idInput } from "../shared/schemas";
import { automationExecutionContract } from "./execution-contract";

export const automationsContract = {
  ...automationExecutionContract,
  list: oc
    .meta(openapi({ method: "GET", path: "/automations" }))
    .errors(workspaceErrors)
    .output(z.array(automationRowSchema)),
  create: oc
    .meta(openapi({ method: "POST", path: "/automations", successStatus: 201 }))
    .errors({ ...authedErrors, ...briefContextErrors })
    .input(automationDefinitionSchema.and(projectBriefReferenceSchema))
    .output(z.object({ id: z.string(), draftVersionId: z.string() })),
  generate: oc
    .meta(openapi({ method: "POST", path: "/automations/generate" }))
    .errors({
      ...authedErrors,
      ...aiGenerationErrors("AIが有効なフローを生成できませんでした"),
      ...briefContextErrors,
    })
    .input(generateAutomationInputSchema)
    .output(automationGenerationResultSchema),
  generateSequence: oc
    .meta(openapi({ method: "POST", path: "/automations/sequences/generate" }))
    .errors({
      ...authedErrors,
      ...aiGenerationErrors("AIが有効なシーケンスを生成できませんでした"),
      ...briefContextErrors,
    })
    .input(generateEmailSequenceInputSchema)
    .output(emailSequenceGenerationResultSchema),
  applySequence: oc
    .meta(openapi({ method: "POST", path: "/automations/sequences/apply", successStatus: 201 }))
    .errors({
      ...authedErrors,
      INVALID_SEQUENCE: { message: "シーケンス提案を適用できません" },
      SEQUENCE_CONFLICT: { message: "シーケンスのIDが競合しています" },
      ...briefContextErrors,
    })
    .input(applyEmailSequenceInputSchema)
    .output(applyEmailSequenceResultSchema),
  getDraft: oc
    .meta(openapi({ method: "GET", path: "/automations/{id}/draft" }))
    .errors({
      ...workspaceErrors,
      AUTOMATION_NOT_FOUND: { message: "オートメーションが見つかりません" },
    })
    .input(idInput)
    .output(automationDraftSchema),
  saveDraft: oc
    .meta(openapi({ method: "PUT", path: "/automations/{id}/draft" }))
    .errors({
      ...authedErrors,
      // Distinct from "automation not found": the automation exists but has
      // no editable draft, which is what the route reports here.
      DRAFT_NOT_EDITABLE: { message: "編集可能な下書きが見つかりません" },
    })
    .input(automationDefinitionSchema.extend({ id: z.string().min(1) }))
    .output(ackSchema),
  publish: oc
    .meta(openapi({ method: "POST", path: "/automations/{id}/publish" }))
    .errors({
      ...authedErrors,
      DRAFT_NOT_FOUND: { message: "下書きが見つかりません" },
      // Covers every publish-time rejection: an unpublishable graph, a missing
      // source node, or an email node pointing at an unsynced template. The
      // specific reason is supplied at throw time.
      INVALID_GRAPH: { message: "公開できないグラフです" },
    })
    .input(idInput)
    .output(z.object({ publishedVersionId: z.string(), draftVersionId: z.string() })),
  setStatus: oc
    .meta(openapi({ method: "POST", path: "/automations/{id}/status" }))
    .errors({
      ...authedErrors,
      NOT_CHANGEABLE: { message: "公開済みフローがありません" },
    })
    .input(z.object({ id: z.string().min(1), status: z.enum(["active", "paused"]) }))
    .output(z.object({ status: z.enum(["active", "paused"]) })),
  enroll: oc
    .meta(openapi({ method: "POST", path: "/automations/{id}/enroll", successStatus: 202 }))
    .errors({
      ...authedErrors,
      AUTOMATION_NOT_ACTIVE: { message: "公開中のオートメーションがありません" },
      SOURCE_MISSING: { message: "Sourceノードがありません" },
      ALREADY_ENROLLED: { message: "このイベントでは既に参加済みです" },
    })
    .input(
      z.object({
        id: z.string().min(1),
        contactId: z.string().min(1),
        sourceEventId: z.string().optional(),
      }),
    )
    .output(z.object({ enrollmentId: z.string(), jobId: z.string() })),
  analytics: oc
    .meta(openapi({ method: "GET", path: "/automations/{id}/analytics" }))
    .errors(workspaceErrors)
    .input(idInput)
    .output(
      z.object({
        enrollments: z.array(
          z.object({ status: z.string(), count: z.number().int().nonnegative() }),
        ),
        deliveries: z.array(
          z.object({ status: z.string(), count: z.number().int().nonnegative() }),
        ),
      }),
    ),
};
