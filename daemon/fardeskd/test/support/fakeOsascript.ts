// A real executable standing in for /usr/bin/osascript: it answers the Ghostty scripts from files next to it
// (terminals.tsv, a `deny` flag file) and records what it was asked to type, close or open (typed.log, closed.log,
// opened.log).
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeTempDir } from "./env.js";

const DENIED_MESSAGE = "execution error: Not authorized to send Apple events to Ghostty. (-1743)";

const SCRIPT = `#!/bin/sh
dir=$(dirname "$0")
if [ "$(cat "$dir/deny" 2>/dev/null)" = "1" ]; then
  echo "${DENIED_MESSAGE}" >&2
  exit 1
fi
case "$1" in
  *ghostty-list.applescript) cat "$dir/terminals.tsv" ;;
  *ghostty-type.applescript) printf '%s\\t%s\\n' "$2" "$3" >> "$dir/typed.log" ;;
  *ghostty-paste.applescript) printf '%s\\t%s\\n' "$2" "$3" >> "$dir/pasted.log" ;;
  *ghostty-escape.applescript) printf '%s\\n' "$2" >> "$dir/escaped.log" ;;
  *ghostty-press.applescript) printf '%s\\t%s\\n' "$2" "$3" >> "$dir/pressed.log" ;;
  *ghostty-screen.applescript) if [ -f "$dir/screen.txt" ]; then mkdir -p "$dir/tmp"; cp "$dir/screen.txt" "$dir/tmp/screen.txt"; printf '%s\\n%s\\n' "$dir/tmp" "$dir/tmp/screen.txt"; else echo "no screen file" >&2; exit 1; fi ;;
  *ghostty-close.applescript) printf '%s\\n' "$2" >> "$dir/closed.log" ;;
  *ghostty-open.applescript) shift; printf '%s\\t' "$@" >> "$dir/opened.log"; printf '\\n' >> "$dir/opened.log"; echo opened-terminal-1 ;;
  *) echo "unknown script $1" >&2; exit 2 ;;
esac
`;

export type Terminal = { id: string; tty: string; pid: number; cwd: string };

export type FakeOsascript = {
  binary: string;
  setTerminals(terminals: Terminal[]): void;
  deny(): void;
  allow(): void;
  /** [text, terminalId] pairs the daemon asked to type. */
  typed(): string[][];
  /** [text, terminalId] pairs the daemon asked to put in without Enter. */
  pasted(): string[][];
  closed(): string[];
  /** Terminal ids the daemon pressed Escape in. */
  escaped(): string[];
  /** [key name, terminalId] of every single key the daemon pressed. */
  pressed(): string[][];
  /** The screen of any terminal: the script answers like Ghostty's, a fresh screen.txt in its temporary folder; without it the script fails like an unreadable screen. */
  setScreen(text: string): void;
  /** [folder, command, ...environment] of every tab the daemon asked to open. */
  opened(): string[][];
};

function lines(path: string): string[] {
  return existsSync(path) ? readFileSync(path, "utf8").split("\n").filter((line) => line.length > 0) : [];
}

export function createFakeOsascript(): FakeOsascript {
  const dir = makeTempDir("fdosa-");
  const binary = join(dir, "osascript");
  writeFileSync(binary, SCRIPT);
  chmodSync(binary, 0o755);
  writeFileSync(join(dir, "terminals.tsv"), "");
  return {
    binary,
    setTerminals(terminals): void {
      writeFileSync(join(dir, "terminals.tsv"), terminals.map((t) => [t.id, t.tty, String(t.pid), t.cwd].join("\t")).join("\n") + "\n");
    },
    deny: (): void => { writeFileSync(join(dir, "deny"), "1"); },
    allow: (): void => { writeFileSync(join(dir, "deny"), "0"); },
    typed: () => lines(join(dir, "typed.log")).map((line) => line.split("\t")),
    pasted: () => lines(join(dir, "pasted.log")).map((line) => line.split("\t")),
    closed: () => lines(join(dir, "closed.log")),
    escaped: () => lines(join(dir, "escaped.log")),
    pressed: () => lines(join(dir, "pressed.log")).map((line) => line.split("\t")),
    setScreen: (text): void => { writeFileSync(join(dir, "screen.txt"), text); },
    opened: () => lines(join(dir, "opened.log")).map((line) => line.replace(/\t$/, "").split("\t")),
  };
}
