import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import * as z from "zod";

import {
  gradingCriterionPageSchema,
  scoringPageInputSchema,
  gradingCriterionWriteSchema,
  scoringCategorySchema,
  scoringCategoryWriteSchema,
  scoringRulePageSchema,
  scoringRuleWriteSchema,
} from "@openengage/core/scoring";

import { authedErrors, workspaceErrors } from "../shared/errors";
import { ackSchema, idInput, notFoundError } from "../shared/schemas";

const created = z.object({ id: z.string() });
const categoryTaken = {
  SCORING_CATEGORY_SLUG_TAKEN: { message: "同じスラッグのカテゴリが既に存在します" },
} as const;
const ruleNotFound = {
  ...authedErrors,
  ...notFoundError("SCORING_RULE_NOT_FOUND", "スコアリングルールが見つかりません"),
} as const;
const criterionNotFound = {
  ...authedErrors,
  ...notFoundError("GRADING_CRITERION_NOT_FOUND", "グレード条件が見つかりません"),
} as const;

export const scoringContract = {
  listCategories: oc
    .meta(openapi({ method: "GET", path: "/scoring/categories" }))
    .errors(workspaceErrors)
    .output(z.array(scoringCategorySchema)),
  createCategory: oc
    .meta(openapi({ method: "POST", path: "/scoring/categories", successStatus: 201 }))
    .errors({ ...authedErrors, ...categoryTaken })
    .input(scoringCategoryWriteSchema)
    .output(created),
  archiveCategory: oc
    .meta(openapi({ method: "POST", path: "/scoring/categories/{id}/archive" }))
    .errors({
      ...authedErrors,
      ...notFoundError("SCORING_CATEGORY_NOT_FOUND", "カテゴリが見つかりません"),
    })
    .input(idInput)
    .output(ackSchema),

  listRules: oc
    .meta(openapi({ method: "GET", path: "/scoring/rules" }))
    .errors(workspaceErrors)
    .input(scoringPageInputSchema)
    .output(scoringRulePageSchema),
  createRule: oc
    .meta(openapi({ method: "POST", path: "/scoring/rules", successStatus: 201 }))
    .errors(ruleNotFound)
    .input(scoringRuleWriteSchema)
    .output(created),
  updateRule: oc
    .meta(openapi({ method: "PATCH", path: "/scoring/rules/{id}" }))
    .errors(ruleNotFound)
    .input(scoringRuleWriteSchema.safeExtend({ id: z.string().min(1) }))
    .output(ackSchema),
  archiveRule: oc
    .meta(openapi({ method: "POST", path: "/scoring/rules/{id}/archive" }))
    .errors(ruleNotFound)
    .input(idInput)
    .output(ackSchema),

  listCriteria: oc
    .meta(openapi({ method: "GET", path: "/scoring/grading-criteria" }))
    .errors(workspaceErrors)
    .input(scoringPageInputSchema)
    .output(gradingCriterionPageSchema),
  createCriterion: oc
    .meta(openapi({ method: "POST", path: "/scoring/grading-criteria", successStatus: 201 }))
    .errors(authedErrors)
    .input(gradingCriterionWriteSchema)
    .output(created),
  updateCriterion: oc
    .meta(openapi({ method: "PATCH", path: "/scoring/grading-criteria/{id}" }))
    .errors(criterionNotFound)
    .input(gradingCriterionWriteSchema.safeExtend({ id: z.string().min(1) }))
    .output(ackSchema),
  archiveCriterion: oc
    .meta(openapi({ method: "POST", path: "/scoring/grading-criteria/{id}/archive" }))
    .errors(criterionNotFound)
    .input(idInput)
    .output(ackSchema),
};
