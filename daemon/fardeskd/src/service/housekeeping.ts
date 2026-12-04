// The daemon's own housekeeping of the phone list, part of the coordinator feature: chats that share a title or whose title is off get
// names of their own (service/chatNames.ts). It runs on a slow timer and costs one small model call per batch.
import type { Config } from "../config/config.js";
import type { SessionSummary } from "../contract/schema.js";
import type { Logger } from "../core/log.js";
import { MS_PER_SECOND } from "../core/time.js";
import { createChatNamer } from "./chatNames.js";
import { namesChats } from "../coordinator/placement.js";
import type { Closer, Core } from "./core.js";
import type { ModelAsk } from "../agents/types.js";

export type HousekeepingParts = {
  config: Config;
  core: Pick<Core, "store" | "labelStore">;
  /** The sessions the phone lists. */
  sessions: () => SessionSummary[];
  log: Logger;
  /** The model call of the agent that can ask one (`host.ask`); null: none here can. */
  ask: ModelAsk | null;
};

export function firstUserMessage(core: HousekeepingParts["core"], sessionId: string): string {
  const first = core.store.activities(sessionId).find((activity) => activity.kind === "user");
  return first?.kind === "user" ? first.text : "";
}

/** Starts the naming of chats where the Coordinator runs, was turned on on purpose and `coordinator.nameChats` is on (`namesChats`); the closer stops it. Off: a no-op closer. */
export function startHousekeeping({ config, core, sessions, log, ask }: HousekeepingParts): Closer {
  if (ask === null || !namesChats(config)) return () => undefined;
  const { nameChatsEverySeconds } = config.coordinator;
  const namer = createChatNamer({
    sessions,
    firstMessage: (sessionId) => firstUserMessage(core, sessionId),
    rename(sessionId, name): void {
      core.labelStore.patch(sessionId, { name, by: "auto" });
      core.store.recompute(sessionId);
    },
    ask,
    now: Date.now,
    log,
  });
  const tick = (): void => {
    namer.run().then(
      (named) => { if (named > 0) log.info("chats_named", { chats: named }); },
      (error: unknown) => { log.warn("chat_naming_failed", { error: String(error) }); },
    );
  };
  const timer = setInterval(tick, nameChatsEverySeconds * MS_PER_SECOND);
  timer.unref();
  return () => { clearInterval(timer); };
}
