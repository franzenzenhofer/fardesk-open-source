// The hub's Tailscale node, pinned on a member (F14). The master token used to count from whichever node held the hub's
// address; now the hub's node is written down the way a paired device's is (StableID plus sorted tags, `nodeBinding.ts`).
// The first valid call of the hub (the master token, from the node that holds `hubAddress`) is trusted and pins its node;
// every later call must come from that node as well. A pin made for another hub address does not count, so a new
// `hubAddress` is learned anew. Removing the file pins again on purpose at the hub's next call.
import { join } from "node:path";
import { z } from "zod";
import { readJsonState, writeJsonState } from "../core/jsonState.js";
import type { Logger } from "../core/log.js";
import type { NodeBinding } from "./nodeBinding.js";

/** In the state folder, mode 600. */
export const HUB_PIN_FILE = "hub-node.json";

export const MASTER_HUB_PINNED_MESSAGE =
  `the master token came from another Tailscale device than the hub this computer pinned. If the hub moved to a new device on purpose, remove ${HUB_PIN_FILE} from this computer's Fardesk state folder; the hub's next call pins its device again`;

const pinSchema = z.object({ hubAddress: z.string(), stableId: z.string().min(1), tags: z.array(z.string()), pinnedAt: z.string() });

/** A pin nobody matches: what an unreadable file stands for, so it never lets another node in. */
export const UNREADABLE_PIN: NodeBinding = { stableId: "", tags: [] };

export type HubPin = {
  /** The node pinned for `hubAddress`; null when none is (no file, or a file made for another address). */
  pinned(hubAddress: string): NodeBinding | null;
  pin(hubAddress: string, node: NodeBinding): void;
  /** Where the pin is written, for the log. */
  readonly path: string;
};

export function createHubPin(stateDir: string, now: () => number, log: Pick<Logger, "warn">): HubPin {
  const path = join(stateDir, HUB_PIN_FILE);
  // The hub calls all the time: one line per new problem, not one per call.
  let lastProblem: string | null = null;
  return {
    path,
    pinned(hubAddress): NodeBinding | null {
      let record: z.infer<typeof pinSchema> | null;
      try {
        record = readJsonState(path, pinSchema.nullable(), "the hub pin", null);
      } catch (error) {
        // A missing file is no error (readJsonState answers null); anything else refuses every node until it is fixed.
        const problem = String(error);
        if (problem !== lastProblem) log.warn("hub_pin_unreadable", { path, error: problem });
        lastProblem = problem;
        return UNREADABLE_PIN;
      }
      lastProblem = null;
      if (record === null || record.hubAddress !== hubAddress) return null;
      return { stableId: record.stableId, tags: [...record.tags].sort() };
    },
    pin(hubAddress, node): void {
      writeJsonState(path, { hubAddress, stableId: node.stableId, tags: node.tags, pinnedAt: new Date(now()).toISOString() });
    },
  };
}
