import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import * as z from "zod";

import {
  ASSET_BUFFERED_MAX_BYTES,
  assetIdInputSchema,
  assetListInputSchema,
  assetListResultSchema,
  assetSchema,
  assetUpdateInputSchema,
} from "@openengage/core/assets";
import { assetVisibilitySchema } from "@openengage/core/shared";

import { authedErrors, workspaceErrors } from "../shared/errors";
import { ackSchema } from "../shared/schemas";

const notFound = {
  ASSET_NOT_FOUND: { message: "アセットが見つかりません" },
} as const;

/**
 * Size is enforced by `z.file().max()` on the input, which surfaces as a plain
 * input-validation error - the streaming route returns 413 itself, so no
 * ASSET_TOO_LARGE code is declared here that could never fire.
 */
const uploadErrors = {
  ASSET_CONTENT_TYPE_BLOCKED: {
    message: "このファイル形式はアップロードできません",
  },
} as const;

export const assetsContract = {
  list: oc
    .meta(openapi({ method: "GET", path: "/assets" }))
    .errors(workspaceErrors)
    .input(assetListInputSchema)
    .output(assetListResultSchema),
  get: oc
    .meta(openapi({ method: "GET", path: "/assets/{id}" }))
    .errors({ ...workspaceErrors, ...notFound })
    .input(assetIdInputSchema)
    .output(assetSchema),
  upload: oc
    .meta(openapi({ method: "POST", path: "/assets", successStatus: 201 }))
    .errors({ ...authedErrors, ...uploadErrors })
    .input(
      z.object({
        name: z.string().trim().min(1).max(191),
        file: z.file().max(ASSET_BUFFERED_MAX_BYTES),
        visibility: assetVisibilitySchema.default("private"),
      }),
    )
    .output(assetSchema),
  /**
   * Sits at `/file` rather than `/assets/{id}` because `get` needs that path -
   * two procedures on one method+path make the OpenAPI handler match only the
   * first and emit a duplicate path in the document.
   */
  download: oc
    .meta(openapi({ method: "GET", path: "/assets/{id}/file" }))
    .errors({ ...workspaceErrors, ...notFound })
    .input(assetIdInputSchema)
    .output(z.file()),
  update: oc
    .meta(openapi({ method: "PATCH", path: "/assets/{id}" }))
    .errors({
      ...authedErrors,
      ...notFound,
      ASSET_ARCHIVED: { message: "アーカイブ済みのアセットは編集できません" },
    })
    .input(assetUpdateInputSchema)
    .output(assetSchema),
  archive: oc
    .meta(openapi({ method: "POST", path: "/assets/{id}/archive" }))
    .errors({ ...authedErrors, ...notFound })
    .input(assetIdInputSchema)
    .output(ackSchema),
  restore: oc
    .meta(openapi({ method: "POST", path: "/assets/{id}/restore" }))
    .errors({
      ...authedErrors,
      ASSET_NOT_ARCHIVED: { message: "復元できるアセットが見つかりません" },
    })
    .input(assetIdInputSchema)
    .output(ackSchema),
  delete: oc
    .meta(openapi({ method: "DELETE", path: "/assets/{id}" }))
    .errors({ ...authedErrors, ...notFound })
    .input(assetIdInputSchema)
    .output(ackSchema),
};
