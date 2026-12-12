// One `pi --mode rpc` process: JSON lines over stdin and stdout (docs of pi: rpc.md). A command carries an `id`; its
// `response` carries the same one. Everything else on stdout is an event of the running agent.
import { ERROR_TAIL_CHARS } from "../../config/bind.js";
import type { SpawnOwned } from "../../config/bind.js";
import { FardeskError } from "../../core/errors.js";
import { PiEnded } from "./ended.js";
import { asRec, asStr, parseLine } from "./json.js";
import type { Rec } from "./json.js";

export type RpcClient = {
  pid: number | undefined;
  /** Sends one command and resolves with the `data` of its response; rejects when pi answers `success: false`, does not answer in time, or ends. */
  request(command: Rec): Promise<Rec>;
  closeInput(): void;
  terminate(graceMs: number): void;
  /** Resolves when the process has ended, with its exit code, null (a signal) or the start error. */
  exited: Promise<number | null | Error>;
};

/** `timeoutMs`: how long a command may wait for its answer. */
export type RpcJob = { command: string; args: string[]; env: NodeJS.ProcessEnv; cwd: string; timeoutMs: number; onEvent(event: Rec): void };

type Waiter = { resolve(data: Rec): void; reject(error: Error): void; timer: NodeJS.Timeout };

/** The commands sent and not yet answered. */
type Waiters = {
  /** Numbers the command, hands the line to `write` and waits for the response with that number. */
  add(command: Rec, write: (line: string) => void): Promise<Rec>;
  /** Hands a response line to the command it answers; false when no command waits for it. */
  answer(line: Rec): boolean;
  failAll(reason: Error): void;
};

function createWaiters(timeoutMs: number): Waiters {
  const waiting = new Map<string, Waiter>();
  let counter = 0;
  return {
    add: async (command, write) => new Promise<Rec>((resolve, reject) => {
      counter += 1;
      const id = `fardesk-${counter}`;
      const timer = setTimeout(() => { waiting.delete(id); reject(new FardeskError("conflict", `pi did not answer ${String(command["type"])} within ${timeoutMs / 1000} s`)); }, timeoutMs);
      waiting.set(id, { resolve, reject, timer });
      write(JSON.stringify({ ...command, id }));
    }),
    answer(line): boolean {
      const id = asStr(line["id"]) ?? "";
      const waiter = waiting.get(id);
      if (waiter === undefined) return false;
      waiting.delete(id);
      clearTimeout(waiter.timer);
      // pi's own words for what it would not do: a reason the user can read, not a fault of the daemon
      if (line["success"] === false) waiter.reject(new FardeskError("conflict", asStr(line["error"]) ?? `pi refused ${asStr(line["command"]) ?? "the command"}`));
      else waiter.resolve(asRec(line["data"]) ?? {});
      return true;
    },
    failAll(reason): void {
      for (const waiter of waiting.values()) {
        clearTimeout(waiter.timer);
        waiter.reject(reason);
      }
      waiting.clear();
    },
  };
}

export function startRpcClient(spawn: SpawnOwned, job: RpcJob): RpcClient {
  const waiters = createWaiters(job.timeoutMs);
  let ended: Error | null = null;
  // the last part of what pi (or a wrapper script of its install) printed on stdout that is not JSON: the reason of an
  // end that left stderr empty, bounded like stderr
  let plain = "";
  const child = spawn({
    command: job.command, args: job.args, env: job.env, cwd: job.cwd,
    onLine(raw): void {
      const line = parseLine(raw);
      if (line === null) plain = `${plain}${raw}\n`.slice(-ERROR_TAIL_CHARS);
      else if (!(line["type"] === "response" && waiters.answer(line))) job.onEvent(line);
    },
  });
  void child.exited.then((exit) => {
    // a pi that could not start at all says why (its folder or the program is not there), not just that it ended;
    // every command that waits, and every later one, gets the same readable error (#217)
    const errors = child.errorOutput();
    ended = exit instanceof FardeskError ? exit : new PiEnded(exit, errors.trim() === "" ? plain : errors);
    waiters.failAll(ended);
  });
  return {
    pid: child.pid,
    async request(command): Promise<Rec> {
      if (ended !== null) throw ended;
      return waiters.add(command, (line) => { child.send(line); });
    },
    closeInput: (): void => { child.closeInput(); },
    terminate: (graceMs): void => { child.terminate(graceMs); },
    exited: child.exited,
  };
}
