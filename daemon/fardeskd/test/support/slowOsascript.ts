// An osascript that types late: it waits before it hands the type script to the fake osascript, like an osascript
// that waits behind the macOS consent dialog and runs once someone clicks Allow. Every other script answers at once.
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeTempDir } from "./env.js";

/** A wrapper around `fakeBinary` whose type script finishes only after `delaySeconds`; returns its path. */
export function slowTypingOsascript(fakeBinary: string, delaySeconds: number): string {
  const binary = join(makeTempDir("fdosa-slow-"), "osascript");
  writeFileSync(binary, `#!/bin/sh\ncase "$1" in\n  *ghostty-type.applescript) sleep ${delaySeconds} ;;\nesac\nexec "${fakeBinary}" "$@"\n`);
  chmodSync(binary, 0o755);
  return binary;
}
