// A whole real daemon for tests: temp Claude home, real services, real plain HTTP server on 127.0.0.1.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { WebSocket } from "ws";
import { configSchema } from "../../src/config/config.js";
import type { Config } from "../../src/config/config.js";
import type { StreamEvent } from "../../src/contract/schema.js";
import { streamEventSchema } from "../../src/contract/schema.js";
import { createLogger } from "../../src/core/log.js";
import { startHub } from "../../src/hub/hub.js";
import { createStreamRouter } from "../../src/hub/relay.js";
import { createApp } from "../../src/server/app.js";
import { startServer } from "../../src/server/listen.js";
import type { ListenOptions, RunningServer } from "../../src/server/listen.js";
import { createRealOwned } from "../../src/agents/claude/service/ownedFactory.js";
import { createServices } from "../../src/service/services.js";
import type { ServiceOptions, Services } from "../../src/service/types.js";
import { programsAsNamed } from "./agentHost.js";
import { createClaudeHome } from "./claudeHome.js";
import type { ClaudeHome } from "./claudeHome.js";
import { makeTempDir, waitUntil } from "./env.js";
import { freePort } from "./ports.js";
import { createFakeOsascript } from "./fakeOsascript.js";
import { writeWrapper } from "./terminals.js";

export const TEST_TOKEN = "k".repeat(48);

export type TestDaemon = {
  home: ClaudeHome;
  config: Config;
  services: Services;
  server: RunningServer;
  url: string;
  /** A request to the daemon (path starts with /). */
  fetch(path: string, init?: RequestInit): Promise<Response>;
  /** A WebSocket to `path` (starts with /); the caller attaches the listeners. */
  connectStream(path: string, headers: Record<string, string>): WebSocket;
  call(method: string, path: string, body?: unknown, token?: string | null): Promise<{ status: number; json: unknown }>;
  openStream(token?: string): Promise<TestStream>;
  /** Stops the daemon and keeps its Claude home (see `restartTestDaemon`). */
  stop(): Promise<void>;
  /** Stops the daemon and removes its Claude home and the temp folders its config was made with (state, tmux wrapper, fake osascript). */
  close(): Promise<void>;
};

export type TestStream = { ws: WebSocket; events: StreamEvent[]; close(): void };

type ConfigOverrides = Record<string, unknown>;

// Tests add transcript files by hand and expect them at the next poll: every project folder is scanned each time,
// also for a test that sets its own poll intervals.
const TEST_INTERVALS = { registryPollMs: 100, transcriptPollMs: 50, pingMs: 60_000, transcriptScanMs: 0 };

/** The temp folders `testConfig` made for a config (state, tmux wrapper, fake osascript); `close` removes them. */
const madeFolders = new WeakMap<Config, string[]>();

type MadeForTest = { stateDir: string; tmuxBinary: string; osascriptBinary: string };

// Hermetic: never the real tmux servers or the real osascript of the person running the tests (see src/core/sandbox.ts).
function makeForTest(): MadeForTest {
  return { stateDir: makeTempDir("fds-"), tmuxBinary: writeWrapper().binary, osascriptBinary: createFakeOsascript().binary };
}

export function testConfig(home: ClaudeHome, port: number, overrides: ConfigOverrides = {}): Config {
  const made = makeForTest();
  const config = parseTestConfig(home, port, made, overrides);
  madeFolders.set(config, [made.stateDir, dirname(made.tmuxBinary), dirname(made.osascriptBinary)]);
  return config;
}

/** Removes the temp folders `testConfig` made for `config`: the folders a test passed in itself stay. */
function removeMadeFolders(config: Config): void {
  for (const folder of madeFolders.get(config) ?? []) rmSync(folder, { recursive: true, force: true });
  madeFolders.delete(config);
}

function parseTestConfig(home: ClaudeHome, port: number, made: MadeForTest, overrides: ConfigOverrides): Config {
  const withoutIntervals = Object.fromEntries(Object.entries(overrides).filter(([key]) => key !== "intervals"));
  return configSchema.parse({
    name: "test-mac",
    token: TEST_TOKEN,
    bind: { address: "127.0.0.1", port },
    claudeHomes: [home.dir],
    ...made,
    intervals: { ...TEST_INTERVALS, ...overrides["intervals"] as Record<string, number> | undefined },
    permissionTimeoutSeconds: 60,
    // Fixture sessions name invented folders: show their ended sessions anyway.
    sessions: { tidyList: false, autoImages: false },
    // Fixture transcripts are days old and claim big contexts: a test daemon sends messages at once unless a test asks for the cold question.
    coldResume: { ask: false },
    delivery: { timeoutMs: 2000, pollMs: 50 },
    // Generous: a killed process stays a zombie until its shell reaps it, and under the load of a full gate run that
    // took longer than 3 s three times on 2026-12-01 (terminal.test.ts answered 409 "did not exit").
    kill: { timeoutMs: 15_000, pollMs: 50 },
    // Hermetic: a test daemon never runs the Codex CLI of the person running the tests; a test that wants Codex chats passes its own section.
    codex: { start: false },
    ...withoutIntervals,
  });
}

// Writes the (already validated) config where the daemon expects its config file: <stateDir>/config.json.
export function writeConfigFile(config: Config): string {
  const path = join(config.stateDir, "config.json");
  mkdirSync(config.stateDir, { recursive: true });
  writeFileSync(path, JSON.stringify(config), { mode: 0o600 });
  return path;
}

async function openTestStream(url: string, token: string): Promise<TestStream> {
  const ws = new WebSocket(`${url.replace("http", "ws")}/v1/stream`, { headers: { authorization: `Bearer ${token}` } });
  const events: StreamEvent[] = [];
  ws.on("message", (data: Buffer) => { events.push(streamEventSchema.parse(JSON.parse(data.toString()))); });
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => { resolve(); });
    ws.once("error", reject);
  });
  return { ws, events, close: (): void => { ws.close(); } };
}

type ApiCall = { url: string; method: string; path: string; body: unknown; token: string | null };

async function callApi({ url, method, path, body, token }: ApiCall): Promise<{ status: number; json: unknown }> {
  // A JSON body goes out marked as JSON, as the app and the CLI send it; a string body is sent as it is.
  const json = body !== undefined && typeof body !== "string";
  const headers: Record<string, string> = { ...(token === null ? {} : { authorization: `Bearer ${token}` }), ...(json ? { "content-type": "application/json" } : {}) };
  const init: RequestInit = { method, headers, ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }) };
  const response = await fetch(`${url}${path}`, init);
  return { status: response.status, json: await response.json() };
}

function trackStreams(url: string): { open(token?: string): Promise<TestStream>; closeAll(): void } {
  const streams: TestStream[] = [];
  return {
    async open(token = TEST_TOKEN): Promise<TestStream> {
      const stream = await openTestStream(url, token);
      streams.push(stream);
      return stream;
    },
    closeAll(): void {
      for (const stream of streams) stream.close();
    },
  };
}

function testServiceDefaults(config: Config): ServiceOptions {
  // A test daemon never opens a terminal window on the machine running the tests; a test that needs it passes its own.
  // Test homes register plain node children under the start times of their fixtures: the registry check that compares
  // a live process with its file (sessions/processFit.ts, tested there against the real ps) would call them all stale.
  // What the machine says about the agents' programs does not hang on what the person running the tests installed: every
  // configured name counts as found (agents/program.ts has tests of its own); a test that wants a missing one passes its own.
  // A test daemon trusts exactly the update.trustedKeys of its config (keys made at test time), never the real publisher
  // key of the source: a test that wants the source list passes `publisherKeys` itself.
  return { createOwned: createRealOwned, configPath: writeConfigFile(config), log: createLogger(() => undefined, () => new Date()), terminal: { available: () => false }, isGenuineProcess: () => true, programs: programsAsNamed, publisherKeys: [] };
}

// The client side of a test daemon: call, fetch, connectStream and openStream.
function testClient(url: string): { api: Pick<TestDaemon, "call" | "fetch" | "connectStream" | "openStream">; closeStreams(): void } {
  const streams = trackStreams(url);
  // A test may start a call, wait for something else and only then await it. If that wait times out, the call is
  // never awaited and fails later against the closed daemon as an unhandled rejection that breaks the whole run.
  // The extra catch marks the promise as observed; whoever awaits it still gets the failure.
  const call: TestDaemon["call"] = (method, path, body, token = TEST_TOKEN) => {
    const pending = callApi({ url, method, path, body, token });
    pending.catch(() => undefined);
    return pending;
  };
  return {
    closeStreams: (): void => { streams.closeAll(); },
    api: {
      call,
      fetch: async (path, init) => fetch(`${url}${path}`, init),
      connectStream: (path, headers) => new WebSocket(`${url.replace("http", "ws")}${path}`, { headers }),
      openStream: async (token) => streams.open(token),
    },
  };
}

export async function startTestDaemon(
  overrides: ConfigOverrides = {},
  options: Partial<ServiceOptions> = {},
  listenOverrides: Partial<ListenOptions> = {},
): Promise<TestDaemon> {
  const home = createClaudeHome();
  try {
    return await startOn(home, overrides, options, listenOverrides);
  } catch (error) {
    // The caller never gets the daemon, so nobody else could remove the home it was given.
    home.dispose();
    throw error;
  }
}

/** A daemon restart: stops `daemon` but keeps its Claude home and state folder, then starts a new daemon on both. `listenOverrides` (e.g. the old port) as for `startTestDaemon`. */
export async function restartTestDaemon(daemon: TestDaemon, overrides: ConfigOverrides = {}, options: Partial<ServiceOptions> = {}, listenOverrides: Partial<ListenOptions> = {}): Promise<TestDaemon> {
  await daemon.stop();
  const next = await startOn(daemon.home, { ...overrides, stateDir: daemon.config.stateDir }, options, listenOverrides);
  // The new daemon works in the old one's state folder: its close removes what the old one made too.
  madeFolders.set(next.config, [...madeFolders.get(next.config) ?? [], ...madeFolders.get(daemon.config) ?? []]);
  madeFolders.delete(daemon.config);
  return next;
}

async function startOn(home: ClaudeHome, overrides: ConfigOverrides, options: Partial<ServiceOptions>, listenOverrides: Partial<ListenOptions>): Promise<TestDaemon> {
  // A test of two daemons that name each other's address picks both ports first and passes its own `bind.port`.
  const chosen = (overrides["bind"] as { port?: number } | undefined)?.port;
  const port = chosen ?? await freePort();
  const config = testConfig(home, port, overrides);
  try {
    return await serveOn(home, config, options, listenOverrides);
  } catch (error) {
    // A start that fails half way (a taken port) leaves no temp folders behind (TDA-21).
    removeMadeFolders(config);
    throw error;
  }
}

/** Services, hub and server on `config`; when the server cannot listen, the services and the hub are closed again. */
async function serveOn(home: ClaudeHome, config: Config, options: Partial<ServiceOptions>, listenOverrides: Partial<ListenOptions>): Promise<TestDaemon> {
  const { port } = config.bind;
  const services = await createServices(config, { ...testServiceDefaults(config), ...options });
  const hub = startHub(config, services);
  const streamRouter = createStreamRouter(() => hub ?? services.standIn.wiring()?.hub ?? null);
  const listen = { address: "127.0.0.1", port, pingMs: 60_000, streamRouter, ...listenOverrides };
  // A test that passes its own logger reads what the app wrote too; otherwise the app logs to stderr, as in production.
  const app = createApp(services, options.log, hub === null ? null : { hub, config });
  const server = await startServer(app, listen, services.bus, services).catch(async (error: unknown) => {
    hub?.close();
    await services.close();
    throw error;
  });
  const url = `http://127.0.0.1:${port}`;
  const client = testClient(url);
  let stopped = false;
  const stop = async (): Promise<void> => {
    if (stopped) return;
    stopped = true;
    client.closeStreams();
    hub?.close();
    await server.close();
    await services.close();
  };
  const close = async (): Promise<void> => {
    await stop();
    home.dispose();
    removeMadeFolders(config);
  };
  return { home, config, services, server, url, ...client.api, stop, close };
}

export const hookSocket = (daemon: TestDaemon): string => join(daemon.config.stateDir, "hook.sock");

/** One stopped chat (a transcript without a live process) on a test daemon, once the daemon lists it. */
export async function addEndedSession(daemon: TestDaemon): Promise<string> {
  const { sessionId } = daemon.home.addTranscript({ fixture: "01b-minimal-session" });
  await waitUntil(() => daemon.services.sessions().some((session) => session.id === sessionId));
  return sessionId;
}
