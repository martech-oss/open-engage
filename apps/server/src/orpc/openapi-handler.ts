import { SmartCoercionHandlerPlugin } from "@orpc/json-schema";
import { type OpenAPIErrorBodyDefinition, OpenAPIGenerator } from "@orpc/openapi";
import { OpenAPIHandler } from "@orpc/openapi/fetch";
import { onError } from "@orpc/server";
import { ZodToJsonSchemaConverter } from "@orpc/zod";
import { createMiddleware } from "hono/factory";

import { contract, errorStatus, errorStatuses } from "@openengage/orpc";

import type { AppEnvironment } from "../env";
import { logError } from "../observability";
import { orpcRequestContext } from "./request-context";
import { orpcRouter } from "./router";

const converters = [new ZodToJsonSchemaConverter()];

/**
 * Serves the same procedures as /api/rpc through their openapi() metadata,
 * giving SDK and external integrations a stable REST surface at /api/v1.
 */
const handler = new OpenAPIHandler(orpcRouter, {
  // Query strings arrive as text; coerce them into the schema's declared
  // number/boolean/date types so GET /contacts?scoreMin=50 works.
  plugins: [new SmartCoercionHandlerPlugin({ converters })],
  errorStatuses,
  // The public error body carries its HTTP status; oRPC itself leaves it out.
  errorResponseBodyEncoder: (error) => ({ ...error.toJSON(), status: errorStatus(error.code) }),
  interceptors: [
    onError((error) => {
      logError("openapi.request_failed", error);
    }),
  ],
});

export function createOpenApiRequestHandler() {
  return createMiddleware<AppEnvironment>(async (context, next) => {
    const { matched, response } = await handler.handle(context.req.raw, {
      prefix: "/api/v1",
      context: orpcRequestContext(context),
    });

    if (matched) {
      return context.newResponse(response.body, response);
    }

    await next();
  });
}

const generator = new OpenAPIGenerator({ converters });

/** Describes the body `errorResponseBodyEncoder` writes, which adds `status` to oRPC's own fields. */
function errorResponseBodySchema(errors: OpenAPIErrorBodyDefinition[], status: number) {
  const required = ["defined", "code", "status", "message"];
  return {
    oneOf: [
      ...errors.map((error) => ({
        type: "object" as const,
        properties: {
          defined: { const: true },
          code: { const: error.code },
          status: { const: status },
          message: { type: "string" as const, default: error.defaultMessage ?? error.code },
          data: error.dataJsonSchema,
        },
        required: error.dataOptional ? required : [...required, "data"],
      })),
      {
        type: "object" as const,
        properties: {
          defined: { const: false },
          code: { type: "string" as const },
          status: { type: "number" as const },
          message: { type: "string" as const },
          data: {},
        },
        required,
      },
    ],
  };
}

let cachedDocument: Promise<object> | undefined;

export function generateOpenApiDocument(appUrl: string): Promise<object> {
  cachedDocument ??= generator.generate(contract, {
    version: "3.1.1",
    errorStatuses,
    errorResponseBodySchema,
    base: {
      info: {
        title: "OpenEngage API",
        version: "0.1.0",
        description: "Cloudflare-native open source marketing automation",
      },
      servers: [{ url: new URL("/api/v1", appUrl).toString() }],
      security: [{ bearerAuth: [] }],
      components: {
        securitySchemes: {
          bearerAuth: {
            type: "http",
            scheme: "bearer",
            description: "Workspace API key (openengage_<prefix>_<secret>)",
          },
        },
      },
    },
  });
  return cachedDocument;
}
