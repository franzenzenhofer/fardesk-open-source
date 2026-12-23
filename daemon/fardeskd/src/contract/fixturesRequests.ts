import { LABEL_PRESETS } from "./palette.js";
import type { FixtureCases } from "./fixtureTypes.js";

const FAKE_TOKEN_64 = "a1b2c3d4".repeat(8);
const FAKE_CODE = "Zk3vQ9mT2xLp7WcR5nYb8HdJ4sGfA1uEoIq6VtXzNaM";
const FAKE_TOKEN_128 = "0f1e2d3c4b5a6978".repeat(8);

export const recentFoldersFixtures: FixtureCases<"RecentFolders"> = {
  two: {
    folders: [
      { path: "/Users/dev/smear-studio", lastUsedAt: "2026-11-14T09:12:03.000Z" },
      { path: "/Users/dev/crawler", lastUsedAt: "2026-11-13T17:02:10.000Z" },
    ],
  },
  none: { folders: [] },
  // feature folder-browse: each folder says its group
  grouped: {
    folders: [
      { path: "/Users/dev/code/smear-studio", lastUsedAt: "2026-11-14T09:12:03.000Z", group: "used" },
      { path: "/Users/dev", lastUsedAt: "2026-11-30T10:00:00.000Z", group: "place" },
      { path: "/Users/dev/code", lastUsedAt: "2026-11-30T10:00:00.000Z", group: "place" },
    ],
  },
};

export const folderSearchFixtures: FixtureCases<"FolderSearch"> = {
  recentAndRepo: {
    folders: [
      { path: "/Users/dev/smear-studio", recent: true },
      { path: "/Users/dev/games/smear-lab", recent: false },
    ],
  },
  none: { folders: [] },
};

export const coordinatorStateFixtures: FixtureCases<"CoordinatorState"> = {
  notStarted: { sessionId: null },
  running: { sessionId: "6f1c2b7e-3d4a-4c1e-9b0a-2f8e5d7c1a90" },
  working: { sessionId: "6f1c2b7e-3d4a-4c1e-9b0a-2f8e5d7c1a90", status: "working" },
  waiting: { sessionId: "6f1c2b7e-3d4a-4c1e-9b0a-2f8e5d7c1a90", status: "waiting" },
  idle: { sessionId: "6f1c2b7e-3d4a-4c1e-9b0a-2f8e5d7c1a90", status: "idle" },
  ended: { sessionId: "6f1c2b7e-3d4a-4c1e-9b0a-2f8e5d7c1a90", status: "ended" },
  oneChat: { sessionId: "coordinator", status: "idle" },
};

export const coordinatorMemoryFixtures: FixtureCases<"CoordinatorMemory"> = {
  empty: { notes: [] },
  twoLines: {
    notes: [
      { id: "3f9a1c07", text: "Answer in short sentences.", at: "2026-12-20T09:14:00.000Z" },
      { id: "b81e44d2", text: "The shop redesign runs in the shop folder on Studio.", at: "2026-12-22T18:02:11.000Z" },
    ],
  },
};

export const messageRequestFixtures: FixtureCases<"MessageRequest"> = {
  text: { text: "Please also add a test for the falloff." },
  withAttachments: { text: "What is wrong in this screenshot?", attachments: ["1f6e0b7a-2c3d-4e5f-8a9b-0c1d2e3f4a5b"] },
  withClientMessageId: { text: "Run the tests again.", clientMessageId: "5b0c8e1a-7d2f-4a63-9e14-3c8f6a2d9b70" },
};

export const permissionRequestFixtures: FixtureCases<"PermissionRequest"> = {
  allow: { decision: "allow" },
  deny: { decision: "deny" },
  allowAlways: { decision: "allow_always" },
  approveBypass: { decision: "approve_bypass" },
  approveManual: { decision: "approve_manual" },
  approveAuto: { decision: "approve_auto" },
  revise: { decision: "revise", message: "Add a line saying bye." },
};

export const answerRequestFixtures: FixtureCases<"AnswerRequest"> = {
  option: { option: "PNG" },
  several: { option: "PNG", answers: ["PNG", "Layers, Metadata"] },
  ownText: { option: "WebP with alpha" },
  notes: { option: "PNG", answers: ["PNG", "Layers"], notes: ["Lossless please", null] },
  ownTextInMultiSelect: { option: "PNG", answers: ["PNG", "Layers, Only the visible ones"], notes: [null, "Hidden layers stay out"] },
};
export const chatRequestFixtures: FixtureCases<"ChatRequest"> = { withMessage: { message: "Before I choose: what does each format cost in size?" }, bare: {} };
export const dialogAnswerRequestFixtures: FixtureCases<"DialogAnswerRequest"> = { compact: { answer: "compact" } };

export const setModelRequestFixtures: FixtureCases<"SetModelRequest"> = { named: { model: "sonnet" }, defaultModel: { model: null } };
export const muteRequestFixtures: FixtureCases<"MuteRequest"> = {
  muted: { muted: true },
  unmuted: { muted: false },
};

export const labelRequestFixtures: FixtureCases<"LabelRequest"> = {
  rename: { name: "Release work" },
  preset: { color: "#0B9371" },
  custom: { color: "#1A2B3C" },
  pin: { pinned: true },
  clear: { name: null, color: null, pinned: false },
  renameByUser: { name: "Release work", by: "user" },
  renameAutomatic: { name: "Export bug", by: "auto" },
  renameOnRequest: { name: "Export bug", by: "auto-on-request" },
  emojiPair: { emoji: { main: "🦈", companion: "🐕" }, by: "auto" },
  emojiCleared: { emoji: null },
};

/** The 64 presets, in picker order: the app's table must equal this file (LabelPaletteTests). */
export const labelPaletteFixtures: FixtureCases<"LabelPalette"> = {
  presets: LABEL_PRESETS.map(({ name, color }) => ({ name, color })),
};

export const newSessionRequestFixtures: FixtureCases<"NewSessionRequest"> = {
  startsEmpty: { cwd: "/Users/dev/smear-studio", sessionId: "6f1c2b9e-4d3a-4f5e-9a8b-7c6d5e4f3a2b", worktree: false, model: null, terminal: true },
  inTerminal: { cwd: "/Users/dev/smear-studio", prompt: "Fix the flicker in the canvas view.", worktree: false, model: null, terminal: true },
  withWorktreeAndModel: {
    cwd: "/Users/dev/smear-studio",
    prompt: "Fix the flicker in the canvas view.",
    worktree: true,
    model: "claude-opus-5-5",
    terminal: false,
  },
  withAgent: { cwd: "/Users/dev/crawler", prompt: "Summarise open TODOs.", worktree: false, model: null, agent: "future" },
  plainDefaultModel: { cwd: "/Users/dev/crawler", prompt: "Summarise open TODOs.", worktree: false, model: null },
  modeDefault: { cwd: "/Users/dev/crawler", prompt: "Ask before each tool.", worktree: false, model: null, permissionMode: "default" },
  modeAcceptEdits: { cwd: "/Users/dev/crawler", prompt: "Edit freely.", worktree: false, model: null, permissionMode: "acceptEdits" },
  modeBypass: { cwd: "/Users/dev/crawler", prompt: "Run everything.", worktree: false, model: null, permissionMode: "bypassPermissions" },
  modeDontAsk: { cwd: "/Users/dev/crawler", prompt: "Never ask.", worktree: false, model: null, permissionMode: "dontAsk" },
  modeAuto: { cwd: "/Users/dev/crawler", prompt: "Let the classifier decide.", worktree: false, model: null, permissionMode: "auto" },
  withPermissionMode: { cwd: "/Users/dev/crawler", prompt: "Plan the retry rewrite.", worktree: false, model: null, permissionMode: "plan" },
  inNamedHome: { cwd: "/Users/dev/crawler", prompt: "Summarise open TODOs.", worktree: false, model: null, home: "team" },
};

export const coordinatorRequestFixtures: FixtureCases<"CoordinatorRequest"> = {
  prompt: { prompt: "Which sessions are waiting for me on any machine?" },
  withClientMessageId: { prompt: "Which sessions are waiting for me on any machine?", clientMessageId: "5b0c8e1a-7d2f-4a63-9e14-3c8f6a2d9b70" },
};

export const deviceRequestFixtures: FixtureCases<"DeviceRequest"> = {
  sandboxAllTypes: {
    apnsToken: FAKE_TOKEN_64,
    environment: "sandbox",
    name: "Test iPhone",
    notifications: ["done", "permission", "question", "ended"],
  },
  productionNoNotifications: {
    apnsToken: FAKE_TOKEN_128,
    environment: "production",
    name: "Test iPad",
    notifications: [],
  },
};

export const pushRelayRequestFixtures: FixtureCases<"PushRelayRequest"> = {
  allTypes: { relayUrl: "https://relay.example.com", relayId: "R".repeat(22), sendSecret: "S".repeat(43), key: "K".repeat(43), notifications: ["done", "permission", "question", "ended"] },
  noNotifications: { relayUrl: "https://relay.example.com", relayId: "R".repeat(22), sendSecret: "S".repeat(43), key: "K".repeat(43), notifications: [] },
};

export const actionResultFixtures: FixtureCases<"ActionResult"> = {
  session: { sessionId: "sess_7f3a91" },
  startedWithoutTab: {
    sessionId: "sess_7f3a92",
    notice: "Started without a terminal tab: Ghostty is not running on Studio. The chat runs on Studio and answers here.",
  },
};
export const okResultFixtures: FixtureCases<"OkResult"> = { ok: { ok: true } };
export const nameResultFixtures: FixtureCases<"NameResult"> = { generated: { ok: true, name: "fardesk: question card" } };
export const imageResultFixtures: FixtureCases<"ImageResult"> = { stored: { ok: true, image: "3fa9c1d07be24a68" } };
export const messageResultFixtures: FixtureCases<"MessageResult"> = {
  delivered: { ok: true },
  queued: { ok: true, queued: true },
  notQueued: { ok: true, queued: false },
  heldOnHub: { ok: true, heldOnHub: { hub: "Linux", machine: "Studio", sessionId: "sess_7f3a91", clientMessageId: "6F1C2A4E-8B3D-4C5E-9A7F-1D2E3F4A5B6C" } },
};

export const errorResponseFixtures: FixtureCases<"ErrorResponse"> = {
  unauthorized: { error: { code: "unauthorized", message: "Missing or invalid token" } },
  tokenRevoked: { error: { code: "token_revoked", message: "This device was revoked" } },
  rateLimited: { error: { code: "rate_limited", message: "Too many attempts, try again later" } },
  forbidden: { error: { code: "forbidden", message: "This device is not allowed to pair with this computer" } },
  notFound: { error: { code: "not_found", message: "No such session" } },
  invalidRequest: { error: { code: "invalid_request", message: "Field text must not be empty" } },
  conflict: { error: { code: "conflict", message: "Permission already decided" } },
  unsupported: { error: { code: "unsupported", message: "Session cannot be stopped" } },
  internal: { error: { code: "internal", message: "Unexpected failure" } },
  // Feature "failure-records": the computer wrote a record of the failure; an older app ignores the field.
  internalRecorded: { error: { code: "internal", message: "internal error", failureId: "f-3fa9c1d07be24a68" } },
  startFailedRecorded: { error: { code: "conflict", message: "Pi ended while starting: no provider is set up", failureId: "f-0b7d2e94c1a85f36" } },
  // A hub's refusal says when the computer last answered as its own field (the app shows it in the phone's time zone);
  // without it: not since the hub started (the words say so). An older hub put the time into the words.
  machineOffline: { error: { code: "machine_offline", message: "The hub could not reach Studio. This computer did not answer in time. It may be asleep or without Tailscale. Detail: no answer within 10 s.", lastAnswered: "2026-11-16T07:18:00.000Z" } },
  machineOfflineNever: { error: { code: "machine_offline", message: "The hub could not reach Studio. Fardesk is not running on this computer. Detail: connection refused (ECONNREFUSED). It has not answered since the hub started." } },
  machineOfflineOlderHub: { error: { code: "machine_offline", message: "Studio is offline: no answer within 5 s; last seen 2026-11-16T07:18:00.000Z" } },
  tailscaleUnavailable: { error: { code: "tailscale_unavailable", message: "Tailscale on this computer is not running" } },
  deviceMoved: { error: { code: "device_moved", message: "This device was paired from another Tailscale device. Pair again." } },
  masterTokenWrongNode: { error: { code: "master_token_wrong_node", message: "the master token counts only from this computer or its hub" } },
};

export const pairingPayloadFixtures: FixtureCases<"PairingPayload"> = {
  tailnet: { v: 4, name: "Studio Mac", url: "http://100.64.0.10:7878", code: FAKE_CODE, hub: false },
  hub: { v: 4, name: "Build Box", url: "http://100.64.0.20:7443/", code: FAKE_CODE, hub: true },
};
