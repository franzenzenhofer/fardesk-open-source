// A fake `codex app-server` that replays the recorded exchanges (test/fixtures/codex/app-server/<version>, made-up
// content): every message the client sends is matched with the next unused recorded client message of the same kind, and
// what the server sent after it in the recording is sent again (the answer under the client's own request id). Tests pick
// blocks from several recordings to build the conversation they need and can break the server after any block.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { startServerTurn } from "../../src/agents/codex/serverTurn.js";
import type { ServerTurn, ServerTurnJob } from "../../src/agents/codex/serverTurn.js";
import type { OwnedJob, OwnedProcess, SpawnOwned } from "../../src/config/bind.js";
import { createBus } from "../../src/core/bus.js";
import { createLogger } from "../../src/core/log.js";
import { createBroker } from "../../src/permissions/broker.js";
import type { Broker, BrokerActivity } from "../../src/permissions/broker.js";
import { fixturePath, waitUntil } from "./env.js";

export type Wire = Record<string, unknown>;
/** One client message of a recording and what the server sent after it, up to the next client message. */
export type Block = { client: Wire; server: Wire[] };

/** The version of the first recordings (the spike); the tests of the protocol's edges play this one. */
export const FIRST_RECORDED = "0.170.0";

/** The Codex versions with recordings: one folder each. */
export function recordedVersions(): string[] {
  return readdirSync(fixturePath("codex", "app-server"), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
}

/** Whether this Codex version has a recording of this name (the later versions recorded more). */
export function hasRecording(name: string, version: string): boolean {
  return existsSync(fixturePath("codex", "app-server", version, `${name}.jsonl`));
}

/** The blocks of a recording of one Codex version, in order. */
export function recording(name: string, version = FIRST_RECORDED): Block[] {
  const blocks: Block[] = [];
  for (const line of readFileSync(fixturePath("codex", "app-server", version, `${name}.jsonl`), "utf8").split("\n")) {
    if (line === "") continue;
    const { from, msg } = JSON.parse(line) as { from: "client" | "server"; msg: Wire };
    if (from === "client") blocks.push({ client: msg, server: [] });
    else blocks.at(-1)?.server.push(msg);
  }
  return blocks;
}

/** The blocks of a recording whose client message is one of these methods (a reply to a server request has none). */
export function blocksFor(name: string, ...methods: string[]): Block[] {
  return blocksOf(recording(name), ...methods);
}

/** The blocks among these whose client message is one of these methods. */
export function blocksOf(blocks: Block[], ...methods: string[]): Block[] {
  return blocks.filter((block) => methods.includes(String(block.client.method)));
}

/** What a test may do once a block was replayed: send a line of its own, or end the server. */
export type ReplayControl = { emit(line: string): void; exit(code: number | null): void };

export type Replay = {
  spawn: SpawnOwned;
  jobs: OwnedJob[];
  /** Everything the client sent, parsed. */
  sent: Wire[];
  /** The client's answers to the server's requests. */
  replies: Wire[];
  /** Client messages no block matched. */
  unexpected: Wire[];
};

const isReply = (message: Wire): boolean => message.method === undefined && message.id !== undefined;

function matches(block: Block, message: Wire): boolean {
  if (isReply(message)) return isReply(block.client) && block.client.id === message.id;
  return block.client.method === message.method;
}

/** The server's lines of a block, the answer to the client's request carrying the client's id. */
function answerLines(block: Block, message: Wire): Wire[] {
  const asked = block.client.method !== undefined && block.client.id !== undefined;
  return block.server.map((wire) => (asked && wire.method === undefined && wire.id === block.client.id ? { ...wire, id: message.id } : wire));
}

type Hooks = Record<number, (control: ReplayControl) => void>;

/** One fake process: a line it reads is answered from the first unused block that matches it. */
function fakeProcess({ replay, blocks, used, after }: { replay: Replay; blocks: Block[]; used: Set<number>; after: Hooks }, job: OwnedJob): OwnedProcess {
  let finish: (code: number | null) => void = () => undefined;
  const exited = new Promise<number | null>((resolve) => { finish = resolve; });
  let gone = false;
  const control: ReplayControl = {
    emit: (line) => { if (!gone) setImmediate(() => { job.onLine(line); }); },
    exit: (code) => { if (!gone) { gone = true; setImmediate(() => { finish(code); }); } },
  };
  const receive = (line: string): void => {
    const message = JSON.parse(line) as Wire;
    replay.sent.push(message);
    if (isReply(message)) replay.replies.push(message);
    const index = blocks.findIndex((block, at) => !used.has(at) && matches(block, message));
    if (index === -1) { replay.unexpected.push(message); return; }
    used.add(index);
    for (const wire of answerLines(blocks[index] as Block, message)) control.emit(JSON.stringify(wire));
    const hook = after[index];
    if (hook !== undefined) setImmediate(() => { hook(control); });
  };
  return {
    pid: 4242,
    send: (line): void => { if (!gone) receive(line); },
    closeInput: (): void => { control.exit(0); },
    terminate: (): void => { control.exit(null); },
    exited,
    errorOutput: () => "",
  };
}

/** `after[i]`: runs once block i (in the order given) was replayed. */
export function createReplay(blocks: Block[], after: Hooks = {}): Replay {
  const replay: Replay = { spawn: () => { throw new Error("replaced below"); }, jobs: [], sent: [], replies: [], unexpected: [] };
  const used = new Set<number>();
  replay.spawn = (job): OwnedProcess => {
    replay.jobs.push(job);
    return fakeProcess({ replay, blocks, used, after }, job);
  };
  return replay;
}

/** The folder every recording ran in (made up). */
export const REPLAY_CWD = "/Users/dev/work/demo";

export type TurnRig = { turn: ServerTurn; replay: Replay; broker: Broker; lines: string[] };
export type TurnRigOptions = { after?: Hooks; job?: Partial<ServerTurnJob>; timeoutMs?: number; answerWaitMs?: number };

/** One app-server turn against these blocks, with a real core gate (broker) as the phone. */
export function turnRig(blocks: Block[], options: TurnRigOptions = {}): TurnRig {
  const replay = createReplay(blocks, options.after);
  let counter = 0;
  const broker = createBroker({ timeoutMs: options.timeoutMs ?? 60_000, bus: createBus(), now: () => new Date(), newId: () => `r${String(++counter)}`, allowBypass: false });
  const lines: string[] = [];
  const log = createLogger((line) => lines.push(line), () => new Date());
  const job: ServerTurnJob = { command: "codex", cwd: REPLAY_CWD, env: {}, prompt: "made-up prompt", sessionId: null, model: null, sandbox: "read-only", ...options.job };
  const turn = startServerTurn({ spawn: replay.spawn, requests: broker, log, answerWaitMs: options.answerWaitMs ?? 5000 }, job);
  return { turn, replay, broker, lines };
}

/** The request the phone is asked once it is there. */
export async function pendingOf(broker: Broker, sessionId: string): Promise<BrokerActivity> {
  await waitUntil(() => broker.pendingKind(sessionId) !== null);
  return broker.activities(sessionId).find((activity) => "state" in activity && activity.state === "pending") as BrokerActivity;
}
