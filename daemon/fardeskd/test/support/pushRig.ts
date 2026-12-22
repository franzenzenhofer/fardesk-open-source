// A test daemon whose pushes arrive at a local APNs server (HTTP/2 on this machine, nothing leaves it).
import type { PushContent } from "../../src/config/config.js";
import { createTestApnsClient, startApnsServer } from "./apnsServer.js";
import type { ApnsTestServer } from "./apnsServer.js";
import { startTestDaemon } from "./daemon.js";
import type { TestDaemon } from "./daemon.js";

export type PushRig = { daemon: TestDaemon; server: ApnsTestServer; close(): Promise<void> };

/** `withKey` false: a machine without a push key, so nothing can be sent. */
export async function startPushRig({ content = "full", withKey = true }: { content?: PushContent; withKey?: boolean } = {}): Promise<PushRig> {
  const server = await startApnsServer();
  const daemon = await startTestDaemon({ push: { content, mode: "direct" } }, { apns: withKey ? createTestApnsClient(server) : null });
  return {
    daemon,
    server,
    async close(): Promise<void> {
      await daemon.close();
      await server.stop();
    },
  };
}
