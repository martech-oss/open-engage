import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import * as z from "zod";

import { reportDateRangeSchema } from "@openengage/core/reports";
import {
  dynamicContentSchema,
  dynamicContentWriteSchema,
  experimentReportSchema,
  experimentSchema,
  experimentWriteSchema,
} from "@openengage/core/web";

import { authedErrors } from "../shared/errors";
import { ackSchema, idInput } from "../shared/schemas";
const errors = {
  ...authedErrors,
  OPTIMIZATION_NOT_FOUND: { message: "ページまたはテストが見つかりません" },
  OPTIMIZATION_CONFLICT: { message: "公開版またはテストの状態が更新されています" },
  OPTIMIZATION_INVALID: {
    message: "公開版・配分・セグメント・表示箇所を確認してください",
  },
} as const;
export const optimizationContract = {
  listExperiments: oc
    .meta(openapi({ method: "GET", path: "/website/pages/{pageId}/experiments" }))
    .errors(errors)
    .input(z.object({ pageId: z.string() }))
    .output(z.array(experimentSchema)),
  createExperiment: oc
    .meta(
      openapi({ method: "POST", path: "/website/pages/{pageId}/experiments", successStatus: 201 }),
    )
    .errors(errors)
    .input(experimentWriteSchema)
    .output(ackSchema),
  startExperiment: oc
    .meta(openapi({ method: "POST", path: "/website/experiments/{id}/start" }))
    .errors(errors)
    .input(idInput)
    .output(ackSchema),
  endExperiment: oc
    .meta(openapi({ method: "POST", path: "/website/experiments/{id}/end" }))
    .errors(errors)
    .input(
      idInput.extend({
        winnerVariantId: z.string().nullable(),
        expectedPublishedVersionId: z.string(),
      }),
    )
    .output(ackSchema),
  experimentReport: oc
    .meta(openapi({ method: "GET", path: "/website/experiments/{id}/report" }))
    .errors(errors)
    .input(reportDateRangeSchema.safeExtend({ id: z.string() }))
    .output(experimentReportSchema),
  listDynamicContent: oc
    .meta(openapi({ method: "GET", path: "/website/pages/{pageId}/dynamic-content" }))
    .errors(errors)
    .input(z.object({ pageId: z.string() }))
    .output(z.array(dynamicContentSchema)),
  saveDynamicContent: oc
    .meta(openapi({ method: "PUT", path: "/website/pages/{pageId}/dynamic-content/{slotId}" }))
    .errors(errors)
    .input(dynamicContentWriteSchema)
    .output(ackSchema),
};
