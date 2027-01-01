import { ORPCError, ResponseError } from "@orpc/client";

/**
 * HTTP status of the response a failed call got, or undefined when it got none. A contract error
 * holds its response as the cause; a response that is not from oRPC is thrown as a ResponseError.
 */
export function responseStatus(error: unknown): number | undefined {
  const failure = error instanceof ORPCError ? error.cause : error;
  return failure instanceof ResponseError ? failure.response.status : undefined;
}
