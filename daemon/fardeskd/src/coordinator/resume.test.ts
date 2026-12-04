// L18: the coordinator continues its newest conversation also when its own session ended while the daemon kept running.
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { startTestDaemon } from "../../test/support/daemon.js";
import { makeTempDir } from "../../test/support/env.js";
import { sessionSummaryFixtures } from "../contract/fixturesSessions.js";
import { COORDINATOR_DIR, createCoordinator } from "./session.js";

describe("coordinator after its own session ended", () => {
  it("resumes the newest conversation instead of starting an empty one", async () => {
    const daemon = await startTestDaemon({ coordinator: { enabled: true } });
    try {
      const stateDir = makeTempDir("fd-coord-");
      const base = sessionSummaryFixtures["working"];
      if (base === undefined) throw new Error("fixture missing");
      const known = [{ ...base, id: "older", cwd: join(stateDir, COORDINATOR_DIR), status: "ended" as const, updatedAt: "2026-11-20T10:00:00.000Z" }, { ...base, id: "newest", cwd: join(stateDir, COORDINATOR_DIR), status: "ended" as const, updatedAt: "2026-11-21T10:00:00.000Z" }];
      const resumed: (string | undefined)[] = [];
      let counter = 0;
      const coordinator = createCoordinator({
        config: { ...daemon.config, stateDir },
        owned: {
          start: (_request, extras) => {
            resumed.push(extras?.resume);
            counter += 1;
            return Promise.resolve(`coordinator-${counter}`);
          },
          send: () => undefined,
          isOwned: () => false,
          stop: () => Promise.resolve(),
        },
        services: { ...daemon.services, allSessions: () => known },
      });
      await coordinator.start("first");
      await coordinator.start("second");
      expect(resumed).toEqual(["newest", "newest"]);
    } finally {
      await daemon.close();
    }
  });
});
