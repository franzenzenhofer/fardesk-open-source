// The real owned-session runner (Agent SDK), built from the daemon config.
import { join } from "node:path";
import { FardeskError } from "../../../core/errors.js";
import { createOwnedRunner } from "../owned/runner.js";
import type { OwnedFactory } from "../../../service/types.js";
import { COMPACT_WAIT_MS } from "./clear.js";

const OWNED_STATE_FILE = "owned.json";
const CLEAR_TIMEOUT_MS = 30_000;
// Under the hub's 30 s answer limit, so the phone gets the daemon's own error instead of a gateway timeout.
const MODEL_TIMEOUT_MS = 20_000;

export const createRealOwned: OwnedFactory = ({ config, broker, log, findCwd, findHome, findMode }) => {
  if (config.claudeHomes.length === 0) throw new FardeskError("invalid_request", "config.claudeHomes is empty: owned sessions need a Claude home");
  return createOwnedRunner({
    claudeBinary: config.claudeBinary,
    claudeHomes: config.claudeHomes,
    statePath: join(config.stateDir, OWNED_STATE_FILE),
    permissionMode: config.owned.permissionMode,
    allowBypass: config.owned.allowBypass,
    interruptTimeoutMs: config.owned.interruptTimeoutMs,
    clearTimeoutMs: CLEAR_TIMEOUT_MS,
    compactTimeoutMs: COMPACT_WAIT_MS,
    modelTimeoutMs: MODEL_TIMEOUT_MS,
    kill: config.kill,
    broker,
    log,
    findCwd,
    findHome,
    findMode,
  });
};
