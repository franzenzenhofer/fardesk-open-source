// Starts a command in a session of its own and returns at once: the command survives the death of whoever started it.
// Why: a Claude session started by the daemon runs inside the daemon's process tree. When an install stops the daemon,
// that session and every shell it started die with it. A step that stops the service and loads it again must therefore
// never run inline in such a tree, or it is cut between "stop" and "load" and the service stays down.
// Usage: node detach.mjs <log file> <command> [args...]   (prints the pid of the detached command)
import { closeSync, openSync } from "node:fs";
import { spawn } from "node:child_process";

const [logPath, command, ...args] = process.argv.slice(2);
if (logPath === undefined || command === undefined) {
  process.stderr.write("usage: node detach.mjs <log file> <command> [args...]\n");
  process.exit(2);
}
const log = openSync(logPath, "a", 0o600);
const child = spawn(command, args, { detached: true, stdio: ["ignore", log, log], env: process.env });
closeSync(log);
child.once("error", (error) => {
  process.stderr.write(`detach: could not start ${command}: ${error.message}\n`);
  process.exit(1);
});
child.once("spawn", () => {
  process.stdout.write(`${child.pid}\n`);
  child.unref();
  process.exit(0);
});
