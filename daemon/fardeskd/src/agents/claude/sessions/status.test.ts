import { NO_LABEL } from "../../../service/labelStore.js";
import { describe, expect, it } from "vitest";
import { sessionSummarySchema } from "../../../contract/schema.js";
import type { SessionSummary } from "../../../contract/schema.js";
import type { TranscriptSummary } from "../transcript/index.js";
import type { LiveProcess } from "./claudeRegistry.js";
import { decorate } from "../../../sessions/decorate.js";
import { buildSessionFacts, resolveCwd, resolveTimes } from "./status.js";
import type { StallRules, StatusInput } from "./status.js";

const T0 = "2026-11-15T10:00:00.000Z";
const T1 = "2026-11-15T10:05:00.000Z";
const T0_MS = Date.parse(T0);
const T1_MS = Date.parse(T1);
const STALL_MS = 600_000;
const TOOL_STALL_MS = 3_600_000;
/** Three days after the last transcript line: the moment an old chat is resumed. */
const RESUMED_MS = T1_MS + 3 * 24 * 3_600_000;

/** The stall rules at `now`, for a turn this daemon has seen working since `workingSinceMs` (null: only from now on). */
function stallAt(now: number, workingSinceMs: number | null = T0_MS): StallRules {
  return { now, afterMs: STALL_MS, toolAfterMs: TOOL_STALL_MS, workingSinceMs };
}

const TRANSCRIPT: TranscriptSummary = {
  title: "Fix the build",
  summary: "Ran the tests",
  cwd: "/work/project",
  model: "claude-test",
  permissionMode: "default",
  startedAt: T0,
  updatedAt: T1,
  pendingToolUse: false,
  backgroundTasks: 0,
  backgroundLaunches: [],
  contextTokens: null,
  cacheExpiresAt: null,
  lastTurnAt: null,
  tasks: null,
};

const shell = (launchedAt: number): { launchedAt: number; kind: "shell" } => ({ launchedAt, kind: "shell" });

function proc(overrides: Partial<LiveProcess> = {}): LiveProcess {
  return {
    pid: 4242,
    sessionId: "s1",
    cwd: "/live/cwd",
    status: "idle",
    name: "registry-name",
    kind: "interactive",
    entrypoint: "cli",
    tmux: null,
    messagingSocketPath: "/tmp/cc-socks/4242.sock",
    waitingFor: null,
    startedAt: Date.parse(T0),
    updatedAt: T1_MS,
    ...overrides,
  };
}

function input(overrides: Partial<StatusInput> = {}): StatusInput {
  return {
    id: "s1",
    process: proc(),
    summary: TRANSCRIPT,
    transcriptMtimeMs: T1_MS,
    owned: false,
    ownedBusy: false,
    pendingKind: null,
    crossSessionAccepted: false,
    home: null,
    ...overrides,
  };
}

function build(overrides: Partial<StatusInput> = {}): SessionSummary {
  const source = input(overrides);
  const cwd = resolveCwd(source);
  const times = resolveTimes(source);
  if (cwd === null || times === null) throw new Error("test input has no cwd or times");
  const summary = decorate(buildSessionFacts(source, cwd, times), "claude", { label: NO_LABEL, muted: false, autoColor: null });
  sessionSummarySchema.parse(summary);
  return summary;
}

type Row = {
  name: string;
  overrides: Partial<StatusInput>;
  expected: Partial<SessionSummary>;
  /** Keys the summary must not carry at all. */
  absent?: (keyof SessionSummary)[];
};

const ROWS: Row[] = [
  {
    name: "no live process is ended and resumable",
    overrides: { process: null },
    expected: { status: "ended", replyMode: "resume", canStop: false, pid: null, waitingFor: null, summary: "Ran the tests" },
  },
  {
    name: "a pending request without any live process does not make an ended session wait",
    overrides: { process: null, pendingKind: "permission" },
    expected: { status: "ended", waitingFor: null },
  },
  { name: "registry busy is working", overrides: { process: proc({ status: "busy" }) }, expected: { status: "working", canStop: false } },
  {
    name: "registry busy with a tmux pane can be stopped",
    overrides: { process: proc({ status: "busy", tmux: "s:@0.%1" }) },
    expected: { status: "working", canStop: true },
  },
  { name: "registry idle is idle", overrides: { process: proc({ status: "idle", tmux: "s:@0.%1" }) }, expected: { status: "idle", canStop: false } },
  { name: "registry shell is idle", overrides: { process: proc({ status: "shell" }) }, expected: { status: "idle" } },
  {
    name: "an unknown registry status is never 'your turn': it waits at the computer and names the state",
    overrides: { process: proc({ status: "mystery" }) },
    expected: { status: "waiting", waitingFor: "terminal", summary: "Needs you at the computer: state \"mystery\"" },
  },
  {
    name: "right after the phone answered, a registry that still says waiting is not a wait at the computer",
    overrides: { process: proc({ status: "waiting", waitingFor: "permission prompt" }), answeredJustNow: true },
    expected: { status: "idle", waitingFor: null },
  },
  {
    name: "a working session that moved a moment ago is not stalled",
    overrides: { process: proc({ status: "busy" }), stall: stallAt(T1_MS + 60_000) },
    expected: { status: "working" },
    absent: ["stalledSince"],
  },
  {
    name: "a working session without a running tool and no movement for the limit is stalled since its last movement",
    overrides: { process: proc({ status: "busy" }), stall: stallAt(T1_MS + STALL_MS) },
    expected: { status: "working", stalledSince: T1 },
  },
  {
    name: "a running tool gets the longer limit",
    overrides: { process: proc({ status: "busy" }), summary: { ...TRANSCRIPT, pendingToolUse: true }, stall: stallAt(T1_MS + STALL_MS) },
    expected: { status: "working" },
    absent: ["stalledSince"],
  },
  {
    name: "a running tool with no movement for the tool limit is stalled",
    overrides: { process: proc({ status: "busy" }), summary: { ...TRANSCRIPT, pendingToolUse: true }, stall: stallAt(T1_MS + TOOL_STALL_MS) },
    expected: { status: "working", stalledSince: T1 },
  },
  {
    name: "an idle session is never stalled",
    overrides: { process: proc({ status: "idle" }), stall: stallAt(T1_MS + 9_000_000) },
    expected: { status: "idle" },
    absent: ["stalledSince"],
  },
  {
    name: "#236: a session resumed days after its last line is not stalled the moment it works (its turn starts now)",
    overrides: { process: null, owned: true, ownedBusy: true, stall: stallAt(RESUMED_MS, null) },
    expected: { status: "working" },
    absent: ["stalledSince"],
  },
  {
    name: "#236: a resumed turn younger than the limit is not stalled, however old its last line",
    overrides: { process: null, owned: true, ownedBusy: true, stall: stallAt(RESUMED_MS + STALL_MS - 1, RESUMED_MS) },
    expected: { status: "working" },
    absent: ["stalledSince"],
  },
  {
    name: "#236: a resumed turn without movement for the limit is stalled since the turn began, not since the old line",
    overrides: { process: null, owned: true, ownedBusy: true, stall: stallAt(RESUMED_MS + STALL_MS, RESUMED_MS) },
    expected: { status: "working", stalledSince: new Date(RESUMED_MS).toISOString() },
  },
  {
    name: "registry waiting without a pending request is a question at the computer, never an approval, and the registry-only wait names the dialog",
    overrides: { process: proc({ status: "waiting", waitingFor: "permission prompt" }) },
    expected: { status: "waiting", waitingFor: "terminal", summary: "Needs you at the computer: permission prompt", canStop: false },
  },
  {
    name: "registry waiting in a bypassPermissions session is also a terminal question",
    overrides: { process: proc({ status: "waiting" }), summary: { ...TRANSCRIPT, permissionMode: "bypassPermissions" } },
    expected: { status: "waiting", waitingFor: "terminal", summary: "Needs you at the computer" },
  },
  {
    name: "a bypass-mode session whose registry says waiting is a terminal wait and its replies take the takeover route",
    overrides: { process: proc({ status: "waiting", waitingFor: "permission prompt", messagingSocketPath: null }), summary: { ...TRANSCRIPT, permissionMode: "bypassPermissions" } },
    expected: { status: "waiting", waitingFor: "terminal", replyMode: "takeover" },
  },
  {
    name: "a dialog name of only spaces is no name",
    overrides: { process: proc({ status: "waiting", waitingFor: "  " }) },
    expected: { status: "waiting", waitingFor: "terminal", summary: "Needs you at the computer" },
  },
  {
    name: "a pending permission in a bypass-mode session is an approval",
    overrides: { process: proc({ status: "busy" }), pendingKind: "permission", summary: { ...TRANSCRIPT, permissionMode: "bypassPermissions" } },
    expected: { status: "waiting", waitingFor: "permission", summary: "Needs approval" },
  },
  {
    name: "a busy registry that names a dialog is not waiting",
    overrides: { process: proc({ status: "busy", waitingFor: "permission prompt" }) },
    expected: { status: "working", waitingFor: null, summary: "Ran the tests" },
  },
  {
    name: "an ended session has no terminal wait",
    overrides: { process: null },
    expected: { status: "ended", waitingFor: null },
  },
  {
    name: "a pending permission wins over registry waiting",
    overrides: { process: proc({ status: "waiting" }), pendingKind: "permission" },
    expected: { status: "waiting", waitingFor: "permission", summary: "Needs approval" },
  },
  {
    name: "registry back to idle clears the waiting state",
    overrides: { process: proc({ status: "idle" }) },
    expected: { status: "idle", waitingFor: null },
  },
  {
    name: "a pending permission wins over registry busy",
    overrides: { process: proc({ status: "busy" }), pendingKind: "permission" },
    expected: { status: "waiting", waitingFor: "permission", summary: "Needs approval" },
  },
  {
    name: "a pending question is a waiting question",
    overrides: { process: proc({ status: "waiting" }), pendingKind: "question" },
    expected: { status: "waiting", waitingFor: "question", summary: "Needs answer" },
  },
  {
    name: "owned and idle is a composer session",
    overrides: { owned: true, process: proc({ status: "idle", messagingSocketPath: null }) },
    expected: { status: "idle", owned: true, replyMode: "composer", canStop: false },
  },
  {
    name: "owned and busy can be stopped",
    overrides: { owned: true, process: proc({ status: "busy", messagingSocketPath: null }) },
    expected: { status: "working", owned: true, canStop: true, replyMode: "composer" },
  },
  {
    name: "owned runner busy beats a registry that still says idle",
    overrides: { owned: true, ownedBusy: true, process: proc({ status: "idle" }) },
    expected: { status: "working", canStop: true },
  },
  {
    name: "owned without a registry entry yet is idle",
    overrides: { owned: true, process: null },
    expected: { status: "idle", replyMode: "composer", pid: null },
  },
  {
    name: "owned without a registry entry yet and busy is working",
    overrides: { owned: true, ownedBusy: true, process: null },
    expected: { status: "working", canStop: true },
  },
  {
    name: "a busy flag of a session that is not owned is ignored",
    overrides: { ownedBusy: true, process: proc({ status: "idle" }) },
    expected: { status: "idle" },
  },
  {
    name: "a terminal session with an inbox in a prompting mode is a composer",
    overrides: { process: proc() },
    expected: { replyMode: "composer", owned: false },
  },
  {
    name: "a terminal session in bypass mode needs a takeover",
    overrides: { summary: { ...TRANSCRIPT, permissionMode: "bypassPermissions" } },
    expected: { replyMode: "takeover" },
  },
  {
    name: "a bypass-mode terminal session whose Claude home accepts cross-session messages is a composer",
    overrides: { summary: { ...TRANSCRIPT, permissionMode: "bypassPermissions" }, crossSessionAccepted: true },
    expected: { replyMode: "composer" },
  },
  {
    name: "accepting cross-session messages does not help a session without an inbox socket",
    overrides: { process: proc({ messagingSocketPath: null }), crossSessionAccepted: true },
    expected: { replyMode: "takeover" },
  },
  {
    name: "a terminal session without an inbox socket needs a takeover",
    overrides: { process: proc({ messagingSocketPath: null }) },
    expected: { replyMode: "takeover" },
  },
  { name: "the process and the transcript pass through", overrides: {}, expected: { model: "claude-test", pid: 4242 } },
];

describe("buildSessionFacts status mapping", () => {
  it.each(ROWS)("$name", ({ overrides, expected, absent = [] }) => {
    const summary = build(overrides);
    expect(summary).toMatchObject(expected);
    for (const key of absent) expect(summary).not.toHaveProperty(key);
  });
});

describe("capabilities", () => {
  it("follow what the chat state allows: a running terminal chat can be ended, cleared and compacted, never started", () => {
    const caps = build({ process: proc({ status: "busy" }) }).capabilities ?? [];
    expect(caps).toEqual(expect.arrayContaining(["list", "read", "detail", "live", "name", "fork", "open-terminal", "end", "clear", "compact"]));
    expect(caps).not.toContain("start");
  });

  it("drop everything that needs a running chat once it has ended, and offer resume instead", () => {
    const caps = build({ process: null }).capabilities ?? [];
    expect(caps).toEqual(expect.arrayContaining(["resume", "fork", "name"]));
    for (const gone of ["message", "attach", "interrupt", "end", "clear", "compact", "takeover"]) expect(caps).not.toContain(gone);
  });
});

describe("background", () => {
  it("counts the background tasks of an idle live session and keeps its status idle", () => {
    const summary = build({ summary: { ...TRANSCRIPT, backgroundTasks: 2, backgroundLaunches: [shell(T0_MS), shell(T1_MS)] } });
    expect(summary).toMatchObject({ status: "idle", background: 2 });
  });

  it("drops launches made before the live process started: they died with the old process", () => {
    const launched = [shell(T0_MS - 5_000), shell(T0_MS), shell(T1_MS)];
    const summary = build({ process: proc({ startedAt: T0_MS }), summary: { ...TRANSCRIPT, backgroundTasks: 3, backgroundLaunches: launched } });
    expect(summary).toMatchObject({ background: 2 });
  });

  it("caps shell jobs by the live child shells of the process: a Monitor that ended without a notification leaves none", () => {
    const launches = { ...TRANSCRIPT, backgroundTasks: 3, backgroundLaunches: [shell(T0_MS), shell(T1_MS), { launchedAt: T1_MS, kind: "agent" as const }] };
    expect(build({ summary: launches, shellChildren: 0 })).toMatchObject({ background: 1 });
    expect(build({ summary: launches, shellChildren: 1 })).toMatchObject({ background: 2 });
    expect(build({ summary: launches, shellChildren: 5 })).toMatchObject({ background: 3 });
    expect(build({ summary: launches, shellChildren: null })).toMatchObject({ background: 3 });
  });

  it("is 0 for a stopped session whatever the transcript says", () => {
    expect(build({ process: null, summary: { ...TRANSCRIPT, backgroundTasks: 2 } })).toMatchObject({ status: "ended", background: 0 });
  });
});

describe("tasks", () => {
  const TASKS = [{ id: "1", subject: "Write the parser", status: "in_progress" as const, activeForm: "Writing the parser" }];

  it("carries the tasklist when there is one", () => {
    expect(build({ summary: { ...TRANSCRIPT, tasks: TASKS } }).tasks).toEqual(TASKS);
  });

  it("has no tasks key without a list or with an emptied one", () => {
    expect(build()).not.toHaveProperty("tasks");
    expect(build({ summary: { ...TRANSCRIPT, tasks: [] } })).not.toHaveProperty("tasks");
  });
});

describe("title", () => {
  it("prefers the transcript title, then the registry name, then the last path segment", () => {
    expect(build().title).toBe("Fix the build");
    expect(build({ summary: { ...TRANSCRIPT, title: null } }).title).toBe("registry-name");
    expect(build({ summary: { ...TRANSCRIPT, title: null }, process: proc({ name: null }) }).title).toBe("cwd");
    expect(build({ summary: { ...TRANSCRIPT, title: null }, process: proc({ name: null, cwd: "/work/project/" }) }).title).toBe("project");
  });

  it("falls back to the whole path when it has no segment", () => {
    expect(build({ summary: { ...TRANSCRIPT, title: null }, process: proc({ name: null, cwd: "/" }) }).title).toBe("/");
  });
});

describe("resolveCwd", () => {
  it("prefers the live process, then the transcript, else null", () => {
    expect(resolveCwd(input())).toBe("/live/cwd");
    expect(resolveCwd(input({ process: null }))).toBe("/work/project");
    expect(resolveCwd(input({ process: null, summary: { ...TRANSCRIPT, cwd: null } }))).toBeNull();
  });
});

describe("resolveTimes", () => {
  it("uses the transcript times and the newest of transcript, registry and file mtime for the update time", () => {
    const later = T1_MS + 60_000;
    expect(resolveTimes(input())).toEqual({ startedAt: T0, updatedAt: T1 });
    expect(resolveTimes(input({ process: proc({ updatedAt: later }) }))?.updatedAt).toBe(new Date(later).toISOString());
    expect(resolveTimes(input({ transcriptMtimeMs: later }))?.updatedAt).toBe(new Date(later).toISOString());
  });

  it("falls back to the registry, then to the file mtime, else null", () => {
    const empty = { ...TRANSCRIPT, startedAt: null, updatedAt: null };
    expect(resolveTimes(input({ summary: empty }))).toEqual({ startedAt: T0, updatedAt: T1 });
    expect(resolveTimes(input({ summary: empty, process: null }))).toEqual({ startedAt: T1, updatedAt: T1 });
    expect(resolveTimes(input({ summary: empty, process: null, transcriptMtimeMs: null }))).toBeNull();
    expect(resolveTimes(input({ summary: { ...empty, startedAt: T0 }, process: null, transcriptMtimeMs: null }))).toBeNull();
  });

  it("never reports a start after the last update", () => {
    const late = proc({ startedAt: T1_MS + 5_000, updatedAt: T1_MS });
    const empty = { ...TRANSCRIPT, startedAt: null, updatedAt: null };
    expect(resolveTimes(input({ summary: empty, process: late, transcriptMtimeMs: null }))).toEqual({ startedAt: T1, updatedAt: T1 });
  });
});

describe("attention id (#260)", () => {
  const atComputer = (overrides: Partial<LiveProcess> = {}): SessionSummary =>
    build({ process: proc({ status: "waiting", waitingFor: "dialog open", ...overrides }) });

  it("marks a wait at the computer with an id that stays the same while the registry says the same wait", () => {
    const first = atComputer();
    expect(first.attentionId).toMatch(/^[0-9a-f]{32}$/);
    expect(atComputer().attentionId).toBe(first.attentionId);
    // The transcript moving on does not start a new wait.
    expect(build({ process: proc({ status: "waiting", waitingFor: "dialog open" }), transcriptMtimeMs: T1_MS + 9_000 }).attentionId).toBe(first.attentionId);
  });

  it("gives a new id to a new wait: the registry wrote a new status time, a new dialog, or another process", () => {
    const first = atComputer().attentionId;
    expect(atComputer({ statusUpdatedAt: T1_MS + 60_000 }).attentionId).not.toBe(first);
    expect(atComputer({ waitingFor: "trust this folder" }).attentionId).not.toBe(first);
    expect(atComputer({ pid: 4343 }).attentionId).not.toBe(first);
  });

  it("prefers the registry's status time over its update time, which other writes move too", () => {
    const at = T1_MS + 1_000;
    expect(atComputer({ statusUpdatedAt: at, updatedAt: at + 5_000 }).attentionId).toBe(atComputer({ statusUpdatedAt: at, updatedAt: at + 90_000 }).attentionId);
  });

  it("is absent from every chat that does not wait at the computer", () => {
    expect(build({ process: proc({ status: "busy" }) })).not.toHaveProperty("attentionId");
    expect(build({ process: proc({ status: "waiting" }), pendingKind: "permission" })).not.toHaveProperty("attentionId");
    expect(build({ process: null })).not.toHaveProperty("attentionId");
  });
});
