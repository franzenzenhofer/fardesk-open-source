// A pi that ends while it starts says why in words a person can read (#217): the first line of what it wrote to its
// error output, or how it ended when it wrote nothing. Before, this was a plain error that the app showed as
// "internal error", and the reason stayed unknown even on the computer.
import { ERROR_TAIL_CHARS } from "../../config/bind.js";
import { FardeskError } from "../../core/errors.js";
import type { Logger } from "../../core/log.js";
import { PiEnded } from "./rpcClient.js";

/** The longest first line the words carry; the log keeps the whole kept output. */
const LINE_MAX_CHARS = 300;

/** How many of pi's first lines a failure record keeps. */
const TRACE_LINES = 10;

/** The complete, non-empty lines of the kept output; a line cut at the front by the bound is not complete. */
function completeLines(output: string): string[] {
  const lines = output.split("\n");
  if (output.length >= ERROR_TAIL_CHARS) lines.shift();
  return lines.map((text) => text.trim()).filter((text) => text !== "");
}

/** The first complete, non-empty line of the kept output. */
export function firstLine(output: string): string | null {
  const [line] = completeLines(output);
  if (line === undefined) return null;
  return line.length > LINE_MAX_CHARS ? `${line.slice(0, LINE_MAX_CHARS)}...` : line;
}

function howEnded(result: number | null | Error): string {
  if (result instanceof Error) return `it could not run: ${result.message}`;
  return result === null ? "stopped by a signal" : `exit code ${result}`;
}

/** The words for a pi that ended before its first answer. */
export function endedWhileStarting(result: number | null | Error, output: string): string {
  const line = firstLine(output);
  return line === null ? `Pi ended while starting (${howEnded(result)}) and said nothing` : `Pi ended while starting: ${line}`;
}

/**
 * What a failed start of pi throws: a pi that ended becomes a `conflict` in words, carrying how it ended and its first
 * lines for the failure record (feature "failure-records"); anything else stays as it is.
 */
export function asStartError(error: unknown): unknown {
  if (!(error instanceof PiEnded)) return error;
  const trace = { exit: howEnded(error.result), lines: completeLines(error.output).slice(0, TRACE_LINES) };
  return new FardeskError("conflict", endedWhileStarting(error.result, error.output), trace);
}

/**
 * The same, for a pi that ended before its first answer: its end is logged too, with the exit and the kept output
 * (`pi_rpc_exited`, which a chat that answered once logs itself when it ends).
 */
export function startFailure(error: unknown, log: Pick<Logger, "warn">, cwd: string): unknown {
  if (error instanceof PiEnded) log.warn("pi_rpc_exited", { session: "starting", cwd, result: String(error.result), output: error.output });
  return asStartError(error);
}
