import { startTestDaemon } from "./daemon.js";
import type { TestDaemon } from "./daemon.js";
import { waitUntil } from "./env.js";
import { startInbox } from "./inboxServer.js";
import type { InboxServer } from "./inboxServer.js";

/** A transcript that ends at a prompt: the chat takes a message. */
const PROMPTING = "02-interrupt-denied-bash-error";

/** A test daemon with one working chat that is reached through a real messaging inbox (the delivery tests). */
export interface InboxChat {
  daemon: TestDaemon;
  inbox: InboxServer;
  sessionId: string;
  transcript: string;
  pid: number;
  close(): Promise<void>;
}

/** Starts the daemon and the inbox, adds the working chat and waits until the daemon lists it. */
export async function startInboxChat(): Promise<InboxChat> {
  const daemon = await startTestDaemon();
  const inbox = await startInbox(false, null);
  const added = daemon.home.addTranscript({ fixture: PROMPTING });
  const { pid } = daemon.home.addRegistry({ fixture: "busy", sessionId: added.sessionId, overrides: { messagingSocketPath: inbox.socketPath, status: "busy" } });
  await waitUntil(() => daemon.services.sessions().some((session) => session.id === added.sessionId));
  const close = async (): Promise<void> => {
    await daemon.close();
    await inbox.close();
  };
  return { daemon, inbox, sessionId: added.sessionId, transcript: added.path, pid, close };
}
