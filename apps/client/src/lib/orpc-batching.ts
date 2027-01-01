import { BatchLinkPlugin } from "@orpc/client/plugins";
import {
  TANSTACK_QUERY_OPERATION_CONTEXT_SYMBOL,
  type TanstackQueryOperationContext,
} from "@orpc/tanstack-query";

const FILE_PROCEDURES = new Set(["assets.download", "contacts.downloadExport"]);

/**
 * Batches concurrent queries; mutations and file downloads always travel alone.
 *
 * `scope` separates requests that must not share a batch. SSR passes the inbound request, because
 * one Worker isolate renders pages for several signed-in users at once.
 */
export function createRpcBatchPlugin(scope?: () => unknown) {
  return new BatchLinkPlugin<TanstackQueryOperationContext>({
    groups: [
      {
        condition: ({ context }) =>
          context[TANSTACK_QUERY_OPERATION_CONTEXT_SYMBOL]?.type === "query",
        context: {},
      },
    ],
    maxSize: 10,
    // A slow query must not hold back the others in its batch.
    mode: "streaming",
    scope,
    url: "/api/rpc/__batch__",
    filter: ({ path }) => {
      const leaf = path.at(-1)?.toLowerCase() ?? "";
      return !(
        FILE_PROCEDURES.has(path.join(".")) ||
        leaf.includes("download") ||
        leaf.includes("stream")
      );
    },
  });
}
