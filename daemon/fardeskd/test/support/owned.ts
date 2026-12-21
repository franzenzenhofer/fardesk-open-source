// Helpers for the owned-runner tests: real claude, real SDK, the real Claude home, unique temp project dirs.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect } from "vitest";
import { existsSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { Activity } from "../../src/contract/schema.js";
import { createBus, type Bus } from "../../src/core/bus.js";
import { FardeskError } from "../../src/core/errors.js";
import { createLogger } from "../../src/core/log.js";
import { CLAUDE_CONFIG_ENV } from "../../src/agents/claude/owned/claudeEnv.js";
import { claudeProgram } from "../../src/agents/claude/program.js";
import { canRunFile, lookUp } from "../../src/agents/program.js";
import { createOwnedRunner, type OwnedRunnerDeps } from "../../src/agents/claude/owned/runner.js";
import type { OwnedRunner } from "../../src/agents/claude/owned/types.js";
import { createBroker, type Broker } from "../../src/permissions/broker.js";
import { readClaudeRegistry } from "../../src/agents/claude/sessions/claudeRegistry.js";
import { findTranscripts } from "../../src/agents/claude/sessions/transcriptFiles.js";
import { makeTempDir, sleep, waitUntil } from "./env.js";

/** The home whose login the person running the tests uses: the one Claude Code itself picks (CLAUDE_CONFIG_DIR, else ~/.claude). */
export const CLAUDE_HOME = process.env[CLAUDE_CONFIG_ENV] ?? join(homedir(), ".claude");
export const TEST_MODEL = "haiku";
export const TURN_TIMEOUT_MS = 90_000;
const BROKER_TIMEOUT_MS = 120_000;
const KILL = { timeoutMs: 15_000, pollMs: 50 };

export type PendingRequest = { sessionId: string; requestId: string; activity: Activity };

export type OwnedEnv = {
  cwd: string;
  statePath: string;
  broker: Broker;
  logs: string[];
  pending: PendingRequest[];
  runner: OwnedRunner;
  makeRunner(overrides?: Partial<OwnedRunnerDeps>): OwnedRunner;
};

export function encodeCwd(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, "-");
}

function collectPending(bus: Bus): PendingRequest[] {
  const pending: PendingRequest[] = [];
  bus.subscribe((event) => {
    if (event.type !== "activity") return;
    const { activity } = event;
    if ((activity.kind === "permission" || activity.kind === "question") && activity.state === "pending") {
      pending.push({ sessionId: event.sessionId, requestId: activity.requestId, activity });
    }
  });
  return pending;
}

export function makeOwnedEnv(): OwnedEnv {
  const cwd = makeTempDir("fd-owned-");
  const bus = createBus();
  const logs: string[] = [];
  const pending = collectPending(bus);
  const broker = createBroker({ timeoutMs: BROKER_TIMEOUT_MS, bus, now: () => new Date(), newId: randomUUID, allowBypass: true });
  const base: OwnedRunnerDeps = {
    claudeBinary: installedClaude(),
    claudeHomes: [{ path: CLAUDE_HOME, name: "test" }],
    statePath: join(makeTempDir("fd-state-"), "owned.json"),
    permissionMode: "default",
    allowBypass: true,
    findMode: (): null => null,
    interruptTimeoutMs: 20_000,
    clearTimeoutMs: 30_000,
    compactTimeoutMs: 120_000, modelTimeoutMs: 30_000,
    kill: KILL,
    broker,
    log: createLogger((line) => logs.push(line), () => new Date()),
    findHome: (): string => CLAUDE_HOME,
    findCwd: (sessionId): string => {
      if (!findTranscripts(CLAUDE_HOME).some((ref) => ref.sessionId === sessionId)) {
        throw new FardeskError("not_found", `no transcript for ${sessionId}`);
      }
      return cwd;
    },
  };
  const makeRunner = (overrides: Partial<OwnedRunnerDeps> = {}): OwnedRunner => createOwnedRunner({ ...base, ...overrides });
  return { cwd, statePath: base.statePath, broker, logs, pending, runner: makeRunner(), makeRunner };
}

/**
 * The Claude Code the daemon would start: the same lookup (agents/program.ts) without the login shell, so a test never
 * waits for one. While nothing is found (an update of Claude Code replaces its folder for some seconds) it is the native
 * installer's path, which `claudeIsInstalled` waits for.
 */
export function installedClaude(): string {
  const place = { home: homedir(), platform: process.platform, path: process.env["PATH"] ?? "", loginPath: null };
  const found = lookUp(claudeProgram("claude"), place, canRunFile);
  return "path" in found ? found.path : join(homedir(), ".local", "bin", "claude");
}

/** How long a real-model test waits for the Claude Code binary before it starts. */
export const CLAUDE_INSTALL_WAIT_MS = 120_000;

/**
 * Waits until the Claude Code binary is there. An update of Claude Code replaces its folder, and for some seconds the
 * path leads nowhere: a test that started then failed with "native binary not found", and so did its retries a moment
 * later (five gate runs of 2026-12-01). A binary that never comes still fails the test, after the wait.
 */
export async function claudeIsInstalled(): Promise<void> {
  await waitUntil(() => claudeStarts(installedClaude()), CLAUDE_INSTALL_WAIT_MS);
}

/**
 * The binary is there and starts. During an update the file is on the disk half written for some seconds: it exists,
 * and starting it fails with "spawn ENOEXEC" (two more gate runs of 2026-12-01). So the binary is asked for its version.
 */
export function claudeStarts(path: string): boolean {
  if (!existsSync(path)) return false;
  try {
    execFileSync(path, ["--version"], { stdio: "ignore", timeout: 20_000 });
    return true;
  } catch {
    return false;
  }
}

/** Registers beforeEach/afterEach: a fresh env per test, then close, no leftover child, project folders deleted. */
export function useOwnedEnv(): () => OwnedEnv {
  let env: OwnedEnv | undefined;
  beforeEach(async () => {
    await claudeIsInstalled();
    env = makeOwnedEnv();
  }, CLAUDE_INSTALL_WAIT_MS + 10_000);
  afterEach(async () => {
    const current = requireEnv(env);
    await current.runner.close();
    expect(registryEntriesIn(current.cwd)).toBe(0);
    removeProjectFolders(current.cwd);
  });
  return () => requireEnv(env);
}

function requireEnv(env: OwnedEnv | undefined): OwnedEnv {
  if (env === undefined) throw new Error("env not initialised");
  return env;
}

export function transcriptPath(sessionId: string): string {
  const ref = findTranscripts(CLAUDE_HOME).find((candidate) => candidate.sessionId === sessionId);
  if (ref === undefined) throw new Error(`no transcript for ${sessionId}`);
  return ref.path;
}

export function transcriptText(sessionId: string): string {
  return readFileSync(transcriptPath(sessionId), "utf8");
}

export function transcriptLineCount(sessionId: string): number {
  return transcriptText(sessionId).split("\n").filter((line) => line.length > 0).length;
}

export async function waitForTranscript(sessionId: string, needle: string): Promise<void> {
  await waitUntil(() => {
    try {
      return transcriptText(sessionId).includes(needle);
    } catch {
      return false;
    }
  }, TURN_TIMEOUT_MS);
}

export async function waitForPending(env: OwnedEnv, kind: "permission" | "question"): Promise<PendingRequest> {
  await waitUntil(() => env.pending.some((request) => request.activity.kind === kind), TURN_TIMEOUT_MS);
  const found = env.pending.find((request) => request.activity.kind === kind);
  if (found === undefined) throw new Error("unreachable");
  return found;
}

export async function waitForIdle(env: OwnedEnv, sessionId: string): Promise<void> {
  await sleep(200);
  await waitUntil(() => !env.runner.isBusy(sessionId), TURN_TIMEOUT_MS);
}

/** Starts a real owned haiku session and waits until its first turn is answered and finished. */
export async function startIdleSession(env: OwnedEnv): Promise<string> {
  const id = await env.runner.start({ cwd: env.cwd, prompt: "Reply with the single word OK.", worktree: false, model: TEST_MODEL });
  await waitForTranscript(id, '"type":"assistant"');
  await waitForIdle(env, id);
  return id;
}

export function registryEntriesIn(cwd: string): number {
  return readClaudeRegistry(CLAUDE_HOME).processes.filter((process) => process.cwd.startsWith(cwd)).length;
}

/** True when `path` (or the folder it resolves to) lies inside the test run's temp folder. */
function insideTestTemp(path: string): boolean {
  const roots = [tmpdir(), realpathSync(tmpdir())];
  const forms = existsSync(path) ? [path, realpathSync(path)] : [path];
  return forms.some((form) => roots.some((root) => form.startsWith(`${root}/`)));
}

/**
 * Deletes the Claude project folders a test project left in the Claude home (#440): the transcripts of its test
 * sessions. Only for a `cwd` inside the test temp folder, so the folder of a real project can never match; anything
 * else throws and deletes nothing.
 */
export function removeProjectFolders(cwd: string, claudeHome: string = CLAUDE_HOME): void {
  if (!insideTestTemp(cwd)) throw new Error(`not a test project inside the temp folder: ${cwd}`);
  const prefix = encodeCwd(cwd);
  const projects = join(claudeHome, "projects");
  if (!existsSync(projects)) return;
  for (const name of readdirSync(projects).filter((entry) => entry.startsWith(prefix))) {
    rmSync(join(projects, name), { recursive: true, force: true, maxRetries: 3 });
  }
}
