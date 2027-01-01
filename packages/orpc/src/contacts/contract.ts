import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import * as z from "zod";

import {
  contactCreateSchema,
  contactListInputSchema,
  contactListResultSchema,
  contactSchema,
  contactTimelineEventSchema,
  contactUpdateSchema,
} from "@openengage/core/contacts";

import { authedErrors, contactNotFoundError, workspaceErrors } from "../shared/errors";
import { ackSchema, idInput } from "../shared/schemas";

const contactCreateCommandSchema = contactCreateSchema.and(
  z.object({
    tagId: z.string().min(1).optional(),
    segmentId: z.string().min(1).optional(),
    companyId: z.string().min(1).optional(),
  }),
);

export const contactsContract = {
  list: oc
    .meta(openapi({ method: "GET", path: "/contacts" }))
    .errors(workspaceErrors)
    .input(contactListInputSchema)
    .output(contactListResultSchema),
  get: oc
    .meta(openapi({ method: "GET", path: "/contacts/{id}" }))
    .errors({ ...workspaceErrors, ...contactNotFoundError })
    .input(idInput)
    .output(contactSchema),
  timeline: oc
    .meta(openapi({ method: "GET", path: "/contacts/{id}/timeline" }))
    .errors({ ...workspaceErrors, ...contactNotFoundError })
    .input(idInput)
    .output(z.array(contactTimelineEventSchema)),
  recordEvent: oc
    .meta(openapi({ method: "POST", path: "/contacts/{id}/events", successStatus: 202 }))
    .errors({
      ...authedErrors,
      ...contactNotFoundError,
    })
    .input(
      z.object({
        id: z.string().min(1),
        eventName: z.string().trim().min(1).max(120),
        source: z.enum(["api", "webhook"]).default("api"),
        properties: z.record(z.string(), z.unknown()).default({}),
        occurredAt: z.iso.datetime().optional(),
      }),
    )
    .output(z.object({ eventId: z.string(), enrollmentCount: z.number().int().nonnegative() })),
  create: oc
    .meta(openapi({ method: "POST", path: "/contacts", successStatus: 201 }))
    .errors({
      ...authedErrors,
      CONTACT_CONFLICT: {
        message: "同じメールアドレスまたは外部IDの連絡先が既に存在します",
      },
      CONTACT_RELATION_INVALID: {
        message: "指定された連絡先の関連先が無効です",
        data: z.object({ field: z.enum(["tagId", "segmentId", "companyId"]) }),
      },
    })
    .input(contactCreateCommandSchema)
    .output(contactSchema),
  update: oc
    .meta(openapi({ method: "PATCH", path: "/contacts/{id}" }))
    .errors({
      ...authedErrors,
      ...contactNotFoundError,
      CONTACT_ARCHIVED: {
        message: "アーカイブ済みの連絡先は編集できません",
      },
    })
    .input(contactUpdateSchema.extend({ id: z.string().min(1) }))
    .output(contactSchema),
  archive: oc
    .meta(openapi({ method: "POST", path: "/contacts/{id}/archive" }))
    .errors({ ...authedErrors, ...contactNotFoundError })
    .input(idInput)
    .output(ackSchema),
};
