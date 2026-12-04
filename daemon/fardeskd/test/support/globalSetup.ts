// Before and after every run: the socket files of test tmux servers that are gone are taken away (see staleTestSockets.ts).
import { sweepDeadTestSockets } from "./staleTestSockets.js";

export async function setup(): Promise<void> {
  await sweepDeadTestSockets();
}

export async function teardown(): Promise<void> {
  await sweepDeadTestSockets();
}
