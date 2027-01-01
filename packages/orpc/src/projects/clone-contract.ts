import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import * as z from "zod";

import {
  projectCloneJobSchema,
  projectCloneOptionsSchema,
  projectCloneSummarySchema,
  projectCloneListInputSchema,
  projectClonePageSchema,
} from "@openengage/core/projects";

import { authedErrors } from "../shared/errors";
import { idInput } from "../shared/schemas";

const errors = {
  ...authedErrors,
  PROJECT_CLONE_NOT_FOUND: { message: "施策または複製ジョブが見つかりません" },
  PROJECT_CLONE_INVALID: { message: "複製内容または参照先が不正です" },
  PROJECT_CLONE_CONFLICT: { message: "複製要求が競合しました" },
};
const jobInput = idInput.extend({ jobId: z.string().min(1) });
export const projectCloneContract = {
  clonePreview: oc
    .meta(openapi({ method: "POST", path: "/projects/{id}/clone-preview" }))
    .errors(errors)
    .input(idInput.extend({ options: projectCloneOptionsSchema }))
    .output(projectCloneJobSchema),
  cloneStart: oc
    .meta(openapi({ method: "POST", path: "/projects/{id}/clones" }))
    .errors(errors)
    .input(jobInput.extend({ requestKey: z.string().min(1).max(191) }))
    .output(projectCloneJobSchema),
  cloneList: oc
    .meta(openapi({ method: "GET", path: "/projects/{id}/clones" }))
    .errors(errors)
    .input(idInput.extend(projectCloneListInputSchema.shape))
    .output(projectClonePageSchema),
  cloneProgress: oc
    .meta(openapi({ method: "GET", path: "/projects/{id}/clones/{jobId}/progress" }))
    .errors(errors)
    .input(jobInput)
    .output(projectCloneSummarySchema),
  cloneGet: oc
    .meta(openapi({ method: "GET", path: "/projects/{id}/clones/{jobId}" }))
    .errors(errors)
    .input(jobInput)
    .output(projectCloneJobSchema),
  cloneRetry: oc
    .meta(openapi({ method: "POST", path: "/projects/{id}/clones/{jobId}/retry" }))
    .errors(errors)
    .input(jobInput)
    .output(projectCloneJobSchema),
};
