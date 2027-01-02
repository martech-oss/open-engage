import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import * as z from "zod";

import {
  emailTemplatePreviewSchema,
  emailSegmentOptionSchema,
  emailTemplateOptionSchema,
  emailTemplateSchema,
  emailTemplateUpdateSchema,
  emailTemplateWriteSchema,
  emailTrackingSettingsSchema,
  emailTrackingSettingsWriteSchema,
  emailGenerationResultSchema,
  generateEmailImageInputSchema,
  generateEmailInputSchema,
  generatedEmailImageSchema,
  messageVariableSchema,
  messageVariableWriteSchema,
  subscriptionTopicOptionSchema,
} from "@openengage/core/messaging";

import { aiGenerationErrors, authedErrors, workspaceErrors } from "../shared/errors";
import { ackSchema, idInput, notFoundError } from "../shared/schemas";

const base = authedErrors;
const archivedInput = z.object({ archived: z.boolean().default(false) });
const templateNotFound = notFoundError("TEMPLATE_NOT_FOUND", "メールテンプレートが見つかりません");
const variableNotFound = notFoundError(
  "MESSAGE_VARIABLE_NOT_FOUND",
  "メッセージ変数が見つかりません",
);
const emailTemplateAssetErrors = {
  EMAIL_ASSET_INVALID: {
    message: "メールが利用できない画像アセットを参照しています",
  },
};

export const emailsContract = {
  listTemplates: oc
    .meta(openapi({ method: "GET", path: "/emails/templates" }))
    .errors(workspaceErrors)
    .input(archivedInput)
    .output(z.array(emailTemplateSchema)),
  generateTemplate: oc
    .meta(openapi({ method: "POST", path: "/emails/templates/generate" }))
    .errors({
      ...base,
      ...aiGenerationErrors("AIが有効なメールを生成できませんでした"),
    })
    .input(generateEmailInputSchema)
    .output(emailGenerationResultSchema),
  generateImage: oc
    .meta(openapi({ method: "POST", path: "/emails/images/generate", successStatus: 201 }))
    .errors({
      ...base,
      IMAGE_GENERATION_FAILED: { message: "画像を生成できませんでした" },
      IMAGE_GENERATION_UNAVAILABLE: { message: "画像生成を現在利用できません" },
      IMAGE_GENERATION_TIMEOUT: { message: "画像生成がタイムアウトしました" },
    })
    .input(generateEmailImageInputSchema)
    .output(generatedEmailImageSchema),
  createTemplate: oc
    .meta(openapi({ method: "POST", path: "/emails/templates", successStatus: 201 }))
    .errors({ ...base, ...emailTemplateAssetErrors })
    .input(emailTemplateWriteSchema)
    .output(z.object({ id: z.string() })),
  updateTemplate: oc
    .meta(openapi({ method: "PATCH", path: "/emails/templates/{id}" }))
    .errors({ ...base, ...templateNotFound, ...emailTemplateAssetErrors })
    .input(emailTemplateUpdateSchema.extend({ id: z.string().min(1) }))
    .output(ackSchema),
  previewTemplate: oc
    .meta(openapi({ method: "POST", path: "/emails/templates/preview" }))
    .errors({ ...base, ...emailTemplateAssetErrors })
    .input(emailTemplateWriteSchema.pick({ purpose: true, subject: true, content: true }))
    .output(emailTemplatePreviewSchema),
  publishTemplate: oc
    .meta(openapi({ method: "POST", path: "/emails/templates/{id}/publish" }))
    .errors({
      ...base,
      ...templateNotFound,
      ...emailTemplateAssetErrors,
      MARKETING_BRAND_INCOMPLETE: {
        message: "マーケティングメールの公開にはブランド名と所在地が必要です",
      },
    })
    .input(idInput)
    .output(ackSchema),
  archiveTemplate: oc
    .meta(openapi({ method: "POST", path: "/emails/templates/{id}/archive" }))
    .errors({ ...base, ...templateNotFound })
    .input(idInput)
    .output(ackSchema),

  listVariables: oc
    .meta(openapi({ method: "GET", path: "/emails/variables" }))
    .errors(workspaceErrors)
    .input(archivedInput)
    .output(z.array(messageVariableSchema)),
  createVariable: oc
    .meta(openapi({ method: "POST", path: "/emails/variables", successStatus: 201 }))
    .errors({ ...base, VARIABLE_CONFLICT: { message: "同じキーが既に存在します" } })
    .input(messageVariableWriteSchema)
    .output(z.object({ id: z.string() })),
  updateVariable: oc
    .meta(openapi({ method: "PATCH", path: "/emails/variables/{id}" }))
    .errors({
      ...base,
      ...variableNotFound,
      VARIABLE_CONFLICT: { message: "同じキーが既に存在します" },
    })
    .input(messageVariableWriteSchema.extend({ id: z.string().min(1) }))
    .output(ackSchema),
  archiveVariable: oc
    .meta(openapi({ method: "POST", path: "/emails/variables/{id}/archive" }))
    .errors({ ...base, ...variableNotFound })
    .input(idInput)
    .output(ackSchema),

  // Admin-UI option lists. Distinct REST paths so they never collide with the
  // canonical /emails/templates, /segments and /subscription-topics resources when both are
  // exposed through the OpenAPI surface.
  listTemplateOptions: oc
    .meta(openapi({ method: "GET", path: "/emails/options/templates" }))
    .errors(workspaceErrors)
    .output(z.array(emailTemplateOptionSchema)),
  listSegmentOptions: oc
    .meta(openapi({ method: "GET", path: "/emails/options/segments" }))
    .errors(workspaceErrors)
    .output(z.array(emailSegmentOptionSchema)),
  listTopicOptions: oc
    .meta(openapi({ method: "GET", path: "/emails/options/topics" }))
    .errors(workspaceErrors)
    .output(z.array(subscriptionTopicOptionSchema)),

  // Open/click measurement toggles. Off until a workspace opts in, because
  // enabling them rewrites every link in Automation mail.
  getTrackingSettings: oc
    .meta(openapi({ method: "GET", path: "/emails/tracking" }))
    .errors(workspaceErrors)
    .output(emailTrackingSettingsSchema),
  updateTrackingSettings: oc
    .meta(openapi({ method: "PUT", path: "/emails/tracking" }))
    .errors(base)
    .input(emailTrackingSettingsWriteSchema)
    .output(ackSchema),
};
