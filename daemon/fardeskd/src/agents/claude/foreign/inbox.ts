import { connect } from "node:net";
import { FardeskError } from "../../../core/errors.js";
import { assertSandboxPath } from "../../../core/sandbox.js";

export const INBOX_FROM_LABEL = "fardesk";

/** How long connecting and writing one message may take: an inbox that stops reading must not hold the send (#310). */
export const INBOX_DEADLINE_MS = 5_000;

export type PostToInboxOptions = {
  socketPath: string;
  text: string;
  from: string;
  /** Default `INBOX_DEADLINE_MS`; a test shortens it. */
  deadlineMs?: number;
};

export function encodeInboxLine(text: string, from: string): string {
  return `${JSON.stringify({ type: "user", message: { role: "user", content: text }, from })}\n`;
}

const unreachable = (why: string): FardeskError => new FardeskError("unsupported", `session inbox is not reachable: ${why}`);

// The peer never replies (Spike A): resolve once the line is flushed. The socket is destroyed then, and on every other
// end: a peer that never closes its side would otherwise keep it open for as long as the daemon runs (#310).
export async function postToInbox(options: PostToInboxOptions): Promise<void> {
  assertSandboxPath("inbox socket", options.socketPath);
  const line = encodeInboxLine(options.text, options.from);
  const deadlineMs = options.deadlineMs ?? INBOX_DEADLINE_MS;
  return new Promise((resolve, reject) => {
    const socket = connect(options.socketPath);
    let settled = false;
    const finish = (error: FardeskError | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (error === null) resolve();
      else reject(error);
    };
    const timer = setTimeout(() => {
      finish(new FardeskError("unsupported", `session inbox did not take the message within ${deadlineMs} ms`));
    }, deadlineMs);
    socket.once("error", (error) => { finish(unreachable(error.message)); });
    socket.once("close", () => { finish(unreachable("it closed the connection before the message was written")); });
    socket.once("connect", () => {
      socket.end(line, () => { finish(null); });
    });
  });
}
