export type LogLevel = "info" | "warn" | "error";
export type LogFields = Record<string, string | number | boolean | null>;
export type LogSink = (line: string) => void;

export type Logger = {
  info(msg: string, fields?: LogFields): void;
  warn(msg: string, fields?: LogFields): void;
  error(msg: string, fields?: LogFields): void;
};

/** How many of the newest log lines the process keeps in memory, for a failure record (feature "failure-records"). */
export const RECENT_LINES = 20;

/** The newest lines every logger of this process wrote, oldest first. One daemon is one process, so this is its log. */
const recent: string[] = [];

/** The newest log lines of this process, oldest first: what happened just before a failure. */
export function recentLogLines(): string[] {
  return [...recent];
}

function remember(line: string): void {
  recent.push(line);
  if (recent.length > RECENT_LINES) recent.splice(0, recent.length - RECENT_LINES);
}

export function stderrSink(line: string): void {
  process.stderr.write(`${line}\n`);
}

export function createLogger(sink: LogSink, now: () => Date): Logger {
  const write = (level: LogLevel, msg: string, fields: LogFields = {}): void => {
    const line = JSON.stringify({ ts: now().toISOString(), level, msg, ...fields });
    remember(line);
    sink(line);
  };
  return {
    info: (msg, fields): void => {
      write("info", msg, fields);
    },
    warn: (msg, fields): void => {
      write("warn", msg, fields);
    },
    error: (msg, fields): void => {
      write("error", msg, fields);
    },
  };
}
