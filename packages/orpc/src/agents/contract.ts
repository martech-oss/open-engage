import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import * as z from "zod";

import { agentConversationSchema, agentKeySchema } from "@openengage/core/agents";

import { workspaceErrors } from "../shared/errors";

export const agentConversationsContract = {
  create: oc
    .meta(openapi({ method: "POST", path: "/agents/conversations", successStatus: 201 }))
    .errors(workspaceErrors)
    .input(z.object({ agent: agentKeySchema }))
    .output(agentConversationSchema),
  list: oc
    .meta(openapi({ method: "GET", path: "/agents/conversations" }))
    .errors(workspaceErrors)
    .input(z.object({ agent: agentKeySchema.optional() }).optional())
    .output(z.array(agentConversationSchema)),
};
