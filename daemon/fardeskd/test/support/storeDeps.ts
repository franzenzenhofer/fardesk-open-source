// Store dependencies for tests that only need a real store over one real Claude home: nothing owned, pending or muted.
import { basename } from "node:path";
import { afterEach } from "vitest";
import { createBus } from "../../src/core/bus.js";
import { createLogger } from "../../src/core/log.js";
import { NO_LABEL } from "../../src/service/labelStore.js";
import type { SessionStore, StoreDeps } from "../../src/sessions/store.js";
import { trackHomes } from "./trackedHomes.js";
import type { HomeTracker } from "./trackedHomes.js";

export function quietStoreDeps(claudeHome: string, overrides: Partial<StoreDeps> = {}): StoreDeps {
  return {
    claudeHomes: [{ path: claudeHome, name: basename(claudeHome) }],
    bus: createBus(),
    log: createLogger(() => undefined, () => new Date()),
    registryPollMs: 60_000,
    transcriptPollMs: 20,
    summaryMaxChars: 80,
    limits: { maxEnded: 10, maxEndedReadsPerRefresh: 10, maxFolders: 5 },
    commonFolders: () => [],
    isOwned: () => false,
    isBusy: () => false,
    pendingKind: () => null,
    isMuted: () => false,
    labelOf: () => NO_LABEL,
    autoColors: { get: () => null, assign: () => undefined },
    onLeftWaiting: () => undefined,
    ...overrides,
  };
}

export const LIVE_ID = "88888888-8888-4888-8888-888888888888";
export const ENDED_ID = "99999999-9999-4999-8999-999999999999";

/** The homes and stores one test file makes, all closed after each test. */
export function storeRig(): { tracker: HomeTracker; open: SessionStore[] } {
  const tracker = trackHomes();
  const open: SessionStore[] = [];
  afterEach(() => {
    tracker.disposeAll();
    for (const store of open.splice(0)) store.close();
  });
  return { tracker, open };
}
