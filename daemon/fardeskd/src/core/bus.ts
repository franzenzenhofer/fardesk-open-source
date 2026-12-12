import type { StreamEvent } from "../contract/schema.js";
import { createLogger, stderrSink } from "./log.js";
import type { Logger } from "./log.js";

export type BusListener = (event: StreamEvent) => void;

export type Bus = {
  publish(event: StreamEvent): void;
  subscribe(listener: BusListener): () => void;
};

/** `log`: where a listener that throws is reported; absent, the process's standard error. */
export function createBus(log: Logger = createLogger(stderrSink, () => new Date())): Bus {
  const listeners = new Set<BusListener>();
  return {
    publish(event): void {
      // One broken listener must neither keep the event from the others nor fail the code that published it (#291).
      for (const listener of listeners) {
        try {
          listener(event);
        } catch (error) {
          log.error("bus_listener_failed", { event: event.type, error: String(error) });
        }
      }
    },
    subscribe(listener): () => void {
      listeners.add(listener);
      return (): void => {
        listeners.delete(listener);
      };
    },
  };
}
