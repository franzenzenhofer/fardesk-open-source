import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { commonFolders } from "../sessions/startFolders.js";
import type { z } from "zod";
import { expectApiError } from "../../test/support/apiAssert.js";
import { startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { makeTempDir, waitUntil, waitUntilAsync } from "../../test/support/env.js";
import {
  activityDetailSchema,
  activityPageSchema,
  coordinatorStateSchema,
  errorResponseSchema,
  folderSearchSchema,
  machineSchema,
  recentFoldersSchema,
  sessionSummarySchema,
} from "../contract/schema.js";

let daemon: TestDaemon;

beforeEach(async () => {
  daemon = await startTestDaemon();
});

afterEach(async () => {
  await daemon.close();
});

async function seed(fixture: string, registry: "busy" | "idle" | null): Promise<string> {
  const { sessionId } = daemon.home.addTranscript({ fixture });
  if (registry !== null) daemon.home.addRegistry({ fixture: registry, sessionId });
  await waitUntil(() => daemon.services.sessions().some((session) => session.id === sessionId));
  return sessionId;
}

function parsed<S extends z.ZodType>(schema: S, json: unknown): z.infer<S> {
  return schema.parse(json);
}

describe("authentication", () => {
  it.each([
    ["no header", null],
    ["a wrong token", "x".repeat(48)],
    ["an empty token", ""],
  ])("rejects %s with 401 on every route", async (_name, token) => {
    for (const [method, path] of [["GET", "/v1/machine"], ["POST", "/v1/devices"], ["GET", "/v1/nowhere"]] as const) {
      const response = await daemon.call(method, path, undefined, token);
      expect(response.status).toBe(401);
      expect(errorResponseSchema.parse(response.json).error.code).toBe("unauthorized");
    }
  });

  it("rejects an authorization header that is not a bearer token", async () => {
    const response = await daemon.fetch(`/v1/machine`, { headers: { authorization: `Basic ${daemon.config.token}` } });
    expect(response.status).toBe(401);
  });
});

describe("routing errors", () => {
  it("answers 404 with an ErrorResponse for unknown routes and methods", async () => {
    await expectApiError(daemon, "GET", "/v1/nowhere", 404, "not_found");
    await expectApiError(daemon, "DELETE", "/v1/sessions", 404, "not_found");
  });
});

describe("read routes", () => {
  it("returns the machine", async () => {
    const machine = parsed(machineSchema, (await daemon.call("GET", "/v1/machine")).json);
    expect(machine).toMatchObject({ name: "test-mac", sessionsCount: 0, os: process.platform === "darwin" ? "macos" : "linux" });
    expect(machine.models).toEqual(daemon.config.models);
  });

  it("fills the Claude Code version once `claude --version` has answered, without holding the daemon back", async () => {
    await waitUntilAsync(async () => parsed(machineSchema, (await daemon.call("GET", "/v1/machine")).json).claudeVersion !== null);
    expect(parsed(machineSchema, (await daemon.call("GET", "/v1/machine")).json).claudeVersion).toMatch(/^\d+\.\d+\.\d+/);
  });

  it("lists sessions", async () => {
    const id = await seed("01b-minimal-session", "busy");
    const response = await daemon.call("GET", "/v1/sessions");
    const sessions = parsed(sessionSummarySchema.array(), response.json);
    expect(sessions.map((session) => session.id)).toEqual([id]);
    expect(sessions[0]?.status).toBe("working");
    expect(parsed(machineSchema, (await daemon.call("GET", "/v1/machine")).json).sessionsCount).toBe(1);
  });

  it("pages the activity feed", async () => {
    const id = await seed("01-simple-session", null);
    const all = parsed(activityPageSchema, (await daemon.call("GET", `/v1/sessions/${id}/activity?limit=1000`)).json);
    expect(all.nextBefore).toBeNull();
    const newest = parsed(activityPageSchema, (await daemon.call("GET", `/v1/sessions/${id}/activity?limit=2`)).json);
    expect(newest.items).toEqual(all.items.slice(-2));
    const older = parsed(activityPageSchema, (await daemon.call("GET", `/v1/sessions/${id}/activity?limit=2&before=${newest.nextBefore}`)).json);
    expect(older.items).toEqual(all.items.slice(-4, -2));
    const defaulted = parsed(activityPageSchema, (await daemon.call("GET", `/v1/sessions/${id}/activity`)).json);
    expect(defaulted.items.length).toBe(Math.min(all.items.length, daemon.config.activityPageLimit.default));
  });

  it("clamps the page size to the configured maximum: a larger limit answers the maximum number of rows (#306)", async () => {
    await daemon.close();
    daemon = await startTestDaemon({ activityPageLimit: { default: 1, max: 3 } });
    const id = await seed("01-simple-session", null);
    const page = parsed(activityPageSchema, (await daemon.call("GET", `/v1/sessions/${id}/activity?limit=1000000000`)).json);
    expect(page.items.length).toBe(3);
    expect(page.nextBefore).not.toBeNull();
  });

  it("ignores a query parameter it does not know on every read route, as a newer app may send one (#307)", async () => {
    const id = await seed("01-simple-session", null);
    const all = parsed(activityPageSchema, (await daemon.call("GET", `/v1/sessions/${id}/activity`)).json);
    const tolerant = parsed(activityPageSchema, (await daemon.call("GET", `/v1/sessions/${id}/activity?future=1`)).json);
    expect(tolerant).toEqual(all);
    const sessions = parsed(sessionSummarySchema.array(), (await daemon.call("GET", "/v1/sessions?scope=all&future=1")).json);
    expect(sessions.map((session) => session.id)).toEqual([id]);
    const found = await daemon.call("GET", "/v1/folders/search?q=DEV&future=1");
    expect(found.status).toBe(200);
    expect(parsed(folderSearchSchema, found.json).folders.length).toBeGreaterThan(0);
  });

  it("rejects bad activity queries and unknown sessions", async () => {
    const id = await seed("01b-minimal-session", null);
    for (const query of ["limit=0", "limit=abc", "limit=1.5", "before=nope"]) {
      await expectApiError(daemon, "GET", `/v1/sessions/${id}/activity?${query}`, 400, "invalid_request");
    }
    await expectApiError(daemon, "GET", "/v1/sessions/nope/activity", 404, "not_found");
  });

  it("returns the detail of an activity", async () => {
    const id = await seed("05-edit-write-read-test-run", null);
    const page = parsed(activityPageSchema, (await daemon.call("GET", `/v1/sessions/${id}/activity?limit=1000`)).json);
    const row = page.items.find((item) => item.kind === "tool" && item.hasDetail);
    const detail = parsed(activityDetailSchema, (await daemon.call("GET", `/v1/sessions/${id}/activity/${row?.id}/detail`)).json);
    expect(detail.activityId).toBe(row?.id);
    await expectApiError(daemon, "GET", `/v1/sessions/${id}/activity/nope/detail`, 404, "not_found");
    await expectApiError(daemon, "GET", "/v1/sessions/nope/activity/x/detail", 404, "not_found");
  });

  it("reports no coordinator session before one is started, and needs the bearer token", async () => {
    expect(parsed(coordinatorStateSchema, (await daemon.call("GET", "/v1/coordinator")).json)).toEqual({ sessionId: null });
    expect((await daemon.call("GET", "/v1/coordinator", undefined, null)).status).toBe(401);
  });

  it("searches folders by name and validates the query", async () => {
    await seed("01b-minimal-session", null);
    const found = parsed(folderSearchSchema, (await daemon.call("GET", "/v1/folders/search?q=DEV&limit=2")).json);
    expect(found.folders[0]).toEqual({ path: "/Users/dev/dev", recent: true });
    expect(found.folders.length).toBeLessThanOrEqual(2);
    await expectApiError(daemon, "GET", "/v1/folders/search", 400, "invalid_request");
    await expectApiError(daemon, "GET", "/v1/folders/search?q=x&limit=31", 400, "invalid_request");
    expect((await daemon.call("GET", "/v1/folders/search?q=x", undefined, null)).status).toBe(401);
  });

  it("lists the folders inside a folder for a path-like query, and says so in its features (folder-browse, #214)", async () => {
    const parent = makeTempDir("fd-browse-");
    for (const name of ["app-one", "app-two", "other"]) mkdirSync(join(parent, name));
    const found = parsed(folderSearchSchema, (await daemon.call("GET", `/v1/folders/search?q=${encodeURIComponent(`${parent}/app`)}`)).json);
    expect(found.folders).toEqual([{ path: join(parent, "app-one"), recent: false }, { path: join(parent, "app-two"), recent: false }]);
    expect(parsed(folderSearchSchema, (await daemon.call("GET", `/v1/folders/search?q=${encodeURIComponent(`${parent}/gone/`)}`)).json).folders).toEqual([]);
    expect(parsed(machineSchema, (await daemon.call("GET", "/v1/machine")).json).features).toContain("folder-browse");
  });

  it("lists the used folders, then the common start folders of this machine", async () => {
    await seed("01b-minimal-session", null);
    const folders = parsed(recentFoldersSchema, (await daemon.call("GET", "/v1/folders/recent")).json);
    expect(folders.folders.map((folder) => folder.path)).toEqual(["/Users/dev/dev", ...commonFolders()]);
  });
});
