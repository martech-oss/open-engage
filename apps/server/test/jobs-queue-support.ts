import type { JobsQueueMessage } from "../src/platform/queue-messages";
import { queue as consumeQueue } from "../src/runtime/dispatch";
import { withBindings } from "./bindings";
import { recordingQueue } from "./queue-double";

/** A runtime whose jobs queue holds messages until `drain` hands them to the real consumer. */
export function jobsQueueRuntime() {
  const published: JobsQueueMessage[] = [];
  const queue = recordingQueue(published);
  const runtime = withBindings({ JOBS_QUEUE: queue });
  return {
    queue,
    runtime,
    published,
    /** Runs every held message, including those published meanwhile. A failed one is not retried. */
    drain: async (): Promise<void> => {
      while (published.length > 0) {
        const messages = published.splice(0).map((body, index) => ({
          id: `message-${index}`,
          body,
          attempts: 1,
          ack: () => undefined,
          retry: () => undefined,
        }));
        await consumeQueue(
          { queue: "openengage-jobs", messages } as unknown as MessageBatch,
          runtime,
        );
      }
    },
  };
}
