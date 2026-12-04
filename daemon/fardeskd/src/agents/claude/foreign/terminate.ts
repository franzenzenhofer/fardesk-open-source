import { FardeskError } from "../../../core/errors.js";
import { pollUntil } from "./timing.js";

export type TerminateOptions = {
  pid: number;
  signal: NodeJS.Signals;
  timeoutMs: number;
  pollMs: number;
  isAlive: (pid: number) => boolean;
  /** Asked once before the signal: false means the pid now belongs to another process (a reused number), and nothing is signalled. */
  isGenuine?: () => boolean | Promise<boolean>;
};

async function requireSameProcess(pid: number, isGenuine: () => boolean | Promise<boolean>): Promise<void> {
  if (await isGenuine()) return;
  throw new FardeskError("conflict", `process ${pid} is not the Claude process of this chat any more (the number was reused): nothing was signalled`);
}

export async function terminate(options: TerminateOptions): Promise<void> {
  const { pid, signal, timeoutMs, pollMs, isAlive, isGenuine } = options;
  if (!isAlive(pid)) return;
  if (isGenuine !== undefined) await requireSameProcess(pid, isGenuine);
  process.kill(pid, signal);
  const gone = await pollUntil(() => (isAlive(pid) ? null : true), { timeoutMs, pollMs });
  if (gone === null) throw new FardeskError("conflict", `process ${pid} did not exit`);
}
