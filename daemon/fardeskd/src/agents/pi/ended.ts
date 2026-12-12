// A pi that ends while it starts says why in words a person can read (#217): the first line of what it wrote to its
// error output, or how it ended when it wrote nothing. Before, this was a plain error that the app showed as
// "internal error", and the reason stayed unknown even on the computer.
import { ERROR_TAIL_CHARS } from "../../config/bind.js";
import { FardeskError } from "../../core/errors.js";
import type { ProcessTrace } from "../../core/errors.js";
import type { Logger } from "../../core/log.js";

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

/** `what`: when pi ended ("while starting", "before it answered"). */
function endedWords(what: string, result: number | null | Error, output: string): string {
  const line = firstLine(output);
  return line === null ? `Pi ended ${what} (${howEnded(result)}) and said nothing` : `Pi ended ${what}: ${line}`;
}

/** The words for a pi that ended before its first answer. */
export function endedWhileStarting(result: number | null | Error, output: string): string {
  return endedWords("while starting", result, output);
}

const traceOf = (result: number | null | Error, output: string): ProcessTrace => ({ exit: howEnded(result), lines: completeLines(output).slice(0, TRACE_LINES) });

/**
 * pi ended (or could not run) while commands waited, or before a later one: a `conflict` in words with how it ended
 * and the last part of its stderr (#217), so every path (message, interrupt) answers why, never "internal error".
 */
export class PiEnded extends FardeskError {
  readonly result: number | null | Error;
  readonly output: string;

  constructor(result: number | null | Error, output: string) {
    super("conflict", endedWords("before it answered", result, output), traceOf(result, output));
    this.name = "PiEnded";
    this.result = result;
    this.output = output;
  }
}

/**
 * What a failed start of pi throws: a pi that ended becomes a `conflict` in the words of a start, carrying how it ended
 * and its first lines for the failure record (feature "failure-records"); anything else stays as it is.
 */
export function asStartError(error: unknown): unknown {
  if (!(error instanceof PiEnded)) return error;
  return new FardeskError("conflict", endedWhileStarting(error.result, error.output), traceOf(error.result, error.output));
}

/**
 * The same, for a pi that ended before its first answer: its end is logged too, with the exit and the kept output
 * (`pi_rpc_exited`, which a chat that answered once logs itself when it ends).
 */
export function startFailure(error: unknown, log: Pick<Logger, "warn">, cwd: string): unknown {
  if (error instanceof PiEnded) log.warn("pi_rpc_exited", { session: "starting", cwd, result: String(error.result), output: error.output });
  return asStartError(error);
}
