import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import * as z from "zod";

import {
  contactBulkActionSchema,
  contactOptionsSchema,
  contactProfileSchema,
  contactSchema,
  contactScoreAdjustSchema,
  tagCreateSchema,
  tagSchema,
  tagUpdateSchema,
} from "@openengage/core/contacts";

import { authedErrors, contactNotFoundError, workspaceErrors } from "../shared/errors";
import { ackSchema, idInput } from "../shared/schemas";

/** Adding or removing a relation fails with 409 when the pairing is not allowed. */
function relationErrors(message: string) {
  return {
    ...authedErrors,
    RELATION_REJECTED: { message },
  } as const;
}

const contactRelationInput = z.object({
  contactId: z.string().min(1),
  resourceId: z.string().min(1),
});

export const contactResourcesContract = {
  options: oc
    .meta(openapi({ method: "GET", path: "/contacts/options" }))
    .errors(workspaceErrors)
    // Companies are unbounded; a screen that does not need them should say so.
    .input(z.object({ includeCompanies: z.boolean().optional() }).optional())
    .output(contactOptionsSchema),
  profile: oc
    .meta(openapi({ method: "GET", path: "/contacts/{contactId}/profile" }))
    .errors({ ...workspaceErrors, ...contactNotFoundError })
    .input(z.object({ contactId: z.string().min(1) }))
    .output(contactProfileSchema),
  createTag: oc
    .meta(openapi({ method: "POST", path: "/contacts/tags", successStatus: 201 }))
    .errors({
      ...authedErrors,
      TAG_CONFLICT: { message: "同名のタグが既に存在します" },
    })
    .input(tagCreateSchema)
    .output(tagSchema.omit({ contactCount: true })),
  updateTag: oc
    .meta(openapi({ method: "PATCH", path: "/contacts/tags/{id}" }))
    .errors({
      ...authedErrors,
      TAG_NOT_FOUND: { message: "タグが見つかりません" },
      TAG_CONFLICT: { message: "同名のタグが既に存在します" },
    })
    .input(tagUpdateSchema)
    .output(tagSchema.omit({ contactCount: true })),
  assignTag: oc
    .meta(openapi({ method: "POST", path: "/contacts/{contactId}/tags", successStatus: 201 }))
    .errors(relationErrors("タグを追加できませんでした"))
    .input(contactRelationInput)
    .output(ackSchema),
  removeTag: oc
    .meta(openapi({ method: "DELETE", path: "/contacts/{contactId}/tags/{resourceId}" }))
    .errors(relationErrors("タグを削除できませんでした"))
    .input(contactRelationInput)
    .output(ackSchema),
  addToSegment: oc
    .meta(openapi({ method: "POST", path: "/contacts/{contactId}/segments", successStatus: 201 }))
    .errors(relationErrors("リストへ追加できませんでした"))
    .input(contactRelationInput)
    .output(ackSchema),
  removeFromSegment: oc
    .meta(openapi({ method: "DELETE", path: "/contacts/{contactId}/segments/{resourceId}" }))
    .errors(authedErrors)
    .input(contactRelationInput)
    .output(ackSchema),
  adjustScore: oc
    .meta(openapi({ method: "POST", path: "/contacts/{contactId}/score" }))
    .errors({
      ...authedErrors,
      SCORE_NOT_ADJUSTABLE: { message: "スコアを変更できませんでした" },
    })
    .input(contactScoreAdjustSchema.extend({ contactId: z.string().min(1) }))
    .output(contactSchema),
  restore: oc
    .meta(openapi({ method: "POST", path: "/contacts/{id}/restore" }))
    .errors({
      ...authedErrors,
      CONTACT_NOT_ARCHIVED: { message: "復元できる連絡先が見つかりません" },
    })
    .input(idInput)
    .output(ackSchema),
  bulkUpdate: oc
    .meta(openapi({ method: "POST", path: "/contacts/bulk-update" }))
    .errors({
      ...authedErrors,
      ARCHIVE_FORBIDDEN: { message: "アーカイブ操作にはAdmin権限が必要です" },
      RESOURCE_REQUIRED: { message: "対象を選択してください" },
    })
    .input(contactBulkActionSchema)
    .output(z.object({ updated: z.number().int().nonnegative() })),
};
