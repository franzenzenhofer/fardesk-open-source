// The daemon's own log lines (waiting for Tailscale, listening, address changes, and every error) carry an ISO UTC time.
export type LineWriter = (line: string) => void;

export function timestamped(write: LineWriter, now: () => Date): LineWriter {
  return (line) => {
    write(`${now().toISOString()} ${line}`);
  };
}

export type OutputWriters = { stdout: LineWriter; stderr: LineWriter };

/**
 * The two writers of a command. Only the long-running `serve` is a log: both of its streams are stamped, so an
 * error in the log file can be placed in time. The other commands print tables, diffs and the pairing link as they are.
 */
export function outputFor(command: string | undefined, plain: OutputWriters, now: () => Date): OutputWriters {
  if (command !== "serve") return plain;
  return { stdout: timestamped(plain.stdout, now), stderr: timestamped(plain.stderr, now) };
}
