import type { FixtureCases } from "./fixtureTypes.js";
import type { Activity } from "./schema.js";
import { planActivityFixtures } from "./fixturesPlan.js";

/** One row of every kind (the page everyActivityKind holds exactly these). */
const kindFixtures: FixtureCases<"Activity"> = {
  user: { id: "act_0001", ts: "2026-11-14T09:00:05.000Z", kind: "user", text: "Make the brush smear softer." },
  userPictures: {
    id: "act_0031",
    ts: "2026-11-14T09:00:06.000Z",
    kind: "user",
    text: "Like this one?\nAttached image: /Users/dev/smear-studio/.fardesk/attachments/20261114T090006000Z-picture-1.png",
    pictures: [{ path: "/Users/dev/smear-studio/.fardesk/attachments/20261114T090006000Z-picture-1.png", width: 1200, height: 900, blur: "HFgGzZiPhYmIiHh4iIiIeH+I93iI" }],
  },
  assistant: {
    id: "act_0002",
    ts: "2026-11-14T09:00:20.000Z",
    kind: "assistant",
    text: "I will adjust the blend falloff in PaintEngine.swift.",
  },
  assistantPlan: {
    id: "act_0041#plan",
    ts: "2026-11-14T09:00:22.000Z",
    kind: "assistant",
    text: "**Plan**\n\n# Soften the brush smear\n\n1. Lower the falloff.\n2. Add a test.",
    origin: "plan",
  },
  assistantSession: {
    id: "act_0042",
    ts: "2026-11-14T09:00:24.000Z",
    kind: "assistant",
    text: '**Message from "api-gateway"**\n\nThe tests are green.',
    origin: "session",
  },
  assistantCommand: {
    id: "act_0043",
    ts: "2026-11-14T09:00:26.000Z",
    kind: "assistant",
    text: "```\ntotal 8\n-rw-r--r--  1 dev  README.md\n```",
    origin: "command",
  },
  toolRunning: {
    id: "act_0003",
    ts: "2026-11-14T09:00:30.000Z",
    kind: "tool",
    tool: "Bash",
    title: "Running swift test",
    status: "running",
    hasDetail: false,
    durationMs: null,
  },
  toolOk: {
    id: "act_0004",
    ts: "2026-11-14T09:01:10.000Z",
    kind: "tool",
    tool: "Bash",
    title: "Ran swift test - 31 passed",
    status: "ok",
    hasDetail: true,
    durationMs: 40250,
  },
  toolError: {
    id: "act_0005",
    ts: "2026-11-14T09:02:00.000Z",
    kind: "tool",
    tool: "Edit",
    title: "Failed to edit PaintEngine.swift",
    status: "error",
    hasDetail: false,
    durationMs: 0,
  },
  files: {
    id: "act_0006",
    ts: "2026-11-14T09:03:00.000Z",
    kind: "files",
    title: "Edited PaintEngine.swift",
    changed: ["Sources/PaintEngine.swift", "Tests/PaintEngineTests.swift"],
  },
  questionPending: {
    id: "act_0007",
    ts: "2026-11-14T09:04:00.000Z",
    kind: "question",
    requestId: "req_a1",
    text: "Which export format should I use?",
    options: ["PNG", "JPEG"],
    state: "pending",
  },
  questionSeveral: {
    id: "act_0021",
    ts: "2026-11-14T09:04:10.000Z",
    kind: "question",
    requestId: "req_a5",
    text: "Which export format should I use?",
    options: ["PNG", "JPEG"],
    questions: [
      { text: "Which export format should I use?", options: ["PNG", "JPEG"], multiSelect: false },
      { text: "What should the file keep?", options: ["Layers", "Metadata", "Colour profile"], multiSelect: true },
    ],
    state: "pending",
  },
  /** A gate with a preview: the thing being decided (here an email) comes with the option, as the terminal shows it. */
  questionWithPreview: {
    id: "act_0022",
    ts: "2026-11-14T09:04:20.000Z",
    kind: "question",
    requestId: "req_a6",
    text: "Send this email now?",
    options: ["SEND", "Do not send"],
    questions: [
      {
        text: "Send this email now?",
        options: ["SEND", "Do not send"],
        multiSelect: false,
        header: "Send",
        optionDetails: [
          { label: "SEND", description: "Sends the email as shown.", preview: "To: someone@example.com\nSubject: Re: Export settings\n\nHello,\n\nhere are the export settings we agreed on.\n\nBest regards" },
          { label: "Do not send" },
        ],
      },
    ],
    state: "pending",
  },
  questionAnswered: {
    id: "act_0008",
    ts: "2026-11-14T09:04:30.000Z",
    kind: "question",
    requestId: "req_a2",
    text: "Describe the brush name.",
    options: [],
    state: "answered",
  },
  questionChat: {
    id: "req-req_a5",
    ts: "2026-11-14T09:05:00.000Z",
    kind: "question",
    requestId: "req_a5",
    text: "Pick a colour space.",
    options: ["sRGB", "Display P3"],
    state: "answered",
    answer: "Chat about this",
  },
  /** A request row that knows its tool call (#249): the transcript row with id `toolUseId` replaces it in the app. */
  questionAnsweredNamesItsCall: {
    id: "req-req_a6",
    ts: "2026-11-14T09:05:10.000Z",
    kind: "question",
    requestId: "req_a6",
    text: "Pick a colour space.",
    options: ["sRGB", "Display P3"],
    state: "answered",
    answer: "Display P3",
    toolUseId: "toolu_01colourspace",
  },
  questionExpired: {
    id: "act_0015",
    ts: "2026-11-14T09:05:30.000Z",
    kind: "question",
    requestId: "req_a4",
    text: "Pick a colour space.",
    options: ["sRGB", "Display P3"],
    state: "expired",
  },
  permissionPending: {
    id: "act_0010",
    ts: "2026-11-14T09:06:00.000Z",
    kind: "permission",
    requestId: "req_b1",
    tool: "Bash",
    title: "Run swift test",
    summary: "swift test --parallel",
    cwd: "/Users/dev/smear-studio",
    destructive: false,
    state: "pending",
  },
  permissionAllowed: {
    id: "act_0011",
    ts: "2026-11-14T09:06:30.000Z",
    kind: "permission",
    requestId: "req_b2",
    tool: "Edit",
    title: "Edit PaintEngine.swift",
    summary: "",
    cwd: "/Users/dev/smear-studio",
    destructive: false,
    state: "allowed",
  },
  permissionDeniedDestructive: {
    id: "act_0012",
    ts: "2026-11-14T09:07:00.000Z",
    kind: "permission",
    requestId: "req_b3",
    tool: "Bash",
    title: "Remove build folder",
    summary: "rm -rf .build",
    cwd: "/Users/dev/crawler",
    destructive: true,
    state: "denied",
  },
  permissionExpired: {
    id: "act_0013",
    ts: "2026-11-14T09:08:00.000Z",
    kind: "permission",
    requestId: "req_b4",
    tool: "Bash",
    title: "Run crawler tests",
    summary: "npm test",
    cwd: "/Users/dev/crawler",
    destructive: false,
    state: "expired",
  },
  system: { id: "act_0014", ts: "2026-11-14T09:09:00.000Z", kind: "system", text: "Session resumed" },
  questionAtComputerTypable: {
    id: "act_0016",
    ts: "2026-11-14T09:10:00.000Z",
    kind: "question",
    requestId: "req_a5",
    text: "Which export format should I use?",
    options: ["PNG", "JPEG"],
    state: "terminal",
    typable: true,
  },
  questionAtComputerOnly: {
    id: "act_0017",
    ts: "2026-11-14T09:10:30.000Z",
    kind: "question",
    requestId: "req_a6",
    text: "Which export format should I use?",
    options: ["PNG", "JPEG"],
    state: "terminal",
    typable: false,
  },
  permissionAtComputerTypable: {
    id: "act_0018",
    ts: "2026-11-14T09:11:00.000Z",
    kind: "permission",
    requestId: "req_b5",
    tool: "Bash",
    title: "Run swift test",
    summary: "swift test --parallel",
    cwd: "/Users/dev/smear-studio",
    destructive: false,
    state: "terminal",
    typable: true,
  },
  permissionAtComputerOnly: {
    id: "act_0019",
    ts: "2026-11-14T09:11:30.000Z",
    kind: "permission",
    requestId: "req_b6",
    tool: "Bash",
    title: "Run swift test",
    summary: "swift test --parallel",
    cwd: "/Users/dev/smear-studio",
    destructive: false,
    state: "terminal",
    typable: false,
  },
  dialogColdResumePending: {
    id: "req-req_d1",
    ts: "2026-11-22T09:12:00.000Z",
    kind: "dialog",
    requestId: "req_d1",
    dialogKind: "cold_resume_quota",
    payload: {
      inactiveSince: 1795338000000,
      contextTokens: 182000,
      percentOfFiveHourLimit: 14,
      trigger: "resume",
      focusedAction: "resume",
      offersLookUp: false,
      offersSummary: true,
    },
    choices: ["resume", "new_conversation", "compact", "dismiss"],
    state: "pending",
  },
  dialogColdResumeAnswered: {
    id: "req-req_d2",
    ts: "2026-11-22T09:13:00.000Z",
    kind: "dialog",
    requestId: "req_d2",
    dialogKind: "cold_resume_quota",
    payload: { inactiveSince: 1795338000000, contextTokens: 90000, percentOfFiveHourLimit: 6, trigger: "idle", focusedAction: "none", offersLookUp: false, offersSummary: false },
    choices: ["resume", "new_conversation", "dismiss"],
    state: "answered",
  },
  dialogColdResumeExpired: {
    id: "req-req_d3",
    ts: "2026-11-22T09:14:00.000Z",
    kind: "dialog",
    requestId: "req_d3",
    dialogKind: "cold_resume_quota",
    payload: { inactiveSince: 1795338000000, contextTokens: 120000, percentOfFiveHourLimit: 9, trigger: "resume", focusedAction: "new_conversation", offersLookUp: true, offersSummary: false },
    choices: ["resume", "new_conversation", "dismiss"],
    state: "expired",
  },
  ...planActivityFixtures,
};

/** Rows of kinds already above that mark a turn in the conversation; the app must show each as a row of the feed. */
const markerFixtures: FixtureCases<"Activity"> = {
  /** The row of a compact boundary (a /compact, or Claude Code compacting on its own). */
  systemCompacted: { id: "act_0032", ts: "2026-11-14T09:09:30.000Z", kind: "system", text: "Conversation compacted" },
  /** The first row of a cleared conversation: the /clear command as it was typed. */
  userClear: { id: "act_0033", ts: "2026-11-14T09:09:40.000Z", kind: "user", text: "/clear" },
};

export const activityFixtures: FixtureCases<"Activity"> = { ...kindFixtures, ...markerFixtures };

/** The daemon's own cold question number `n` (request `req_d<n>`, asked at 09:(11 + n)), in the given state. */
const fardeskColdQuestion = (n: number, state: "pending" | "answered"): Extract<Activity, { kind: "dialog" }> => ({
  id: `req-req_d${String(n)}`,
  ts: `2026-11-22T09:${String(11 + n)}:00.000Z`,
  kind: "dialog",
  requestId: `req_d${String(n)}`,
  dialogKind: "cold_resume_quota",
  payload: { inactiveSince: 1795338000000, contextTokens: 150000, trigger: "send", focusedAction: "none", offersLookUp: false, offersSummary: true, askedBy: "fardesk" },
  choices: ["resume", "new_conversation", "compact", "discard"],
  state,
});

/** Kept out of `everyActivityKind`: one more pending request there would change what the app tests count. */
export const coldAskActivityFixtures: FixtureCases<"Activity"> = {
  /** The daemon's own cold question (#237, feature `cold-resume-ask`): Claude Code's kind and card, `askedBy: "fardesk"`, "discard" instead of "dismiss". */
  dialogColdResumeAskedByFardesk: fardeskColdQuestion(4, "pending"),
};

/**
 * What a coding agent other than Claude Code asks through the core gate (#152, the Codex app-server): an ordinary
 * permission or question whose words the agent wrote itself. The Codex adapter's tests build the same rows from the
 * recorded exchanges (agents/codex/approvalFixtures.test.ts). Kept out of `everyActivityKind` like the cold question.
 */
export const agentRequestActivityFixtures: FixtureCases<"Activity"> = {
  permissionCodexCommand: {
    id: "req-req_c1",
    ts: "2026-11-14T09:12:00.000Z",
    kind: "permission",
    requestId: "req_c1",
    tool: "Bash",
    title: "Allow command?",
    summary: "/bin/zsh -lc 'touch probe-escalated.txt'\n\nMay I run touch outside the read-only sandbox to create the requested empty file?",
    cwd: "/Users/dev/work/demo",
    destructive: false,
    state: "pending",
  },
  permissionCodexFileChange: {
    id: "req-req_c2",
    ts: "2026-11-14T09:12:30.000Z",
    kind: "permission",
    requestId: "req_c2",
    tool: "Edit",
    title: "Allow edit?",
    summary: "Add notes.txt (+1)\n\nhello probe",
    cwd: "/Users/dev/work/demo",
    destructive: false,
    state: "pending",
  },
  questionCodex: {
    id: "req-req_c3",
    ts: "2026-11-14T09:13:00.000Z",
    kind: "question",
    requestId: "req_c3",
    text: "Which colour should the probe use?",
    options: ["Red", "Blue"],
    questions: [
      {
        text: "Which colour should the probe use?",
        options: ["Red", "Blue"],
        multiSelect: false,
        header: "Colour",
        optionDetails: [{ label: "Red", description: "Use red for the probe." }, { label: "Blue", description: "Use blue for the probe." }],
      },
    ],
    state: "pending",
  },
};

/** The daemon's cold question with the outcome of the app's messages it holds (#239), also as stream events and a page. */
export const heldMessageActivityFixtures: FixtureCases<"Activity"> = {
  /** The same question with the app's messages it holds back (#239, feature `message-outcome`): they wait for the answer; their words show on the card (L-6). */
  dialogColdResumeHoldsMessages: {
    ...fardeskColdQuestion(5, "pending"),
    messages: [
      { clientMessageId: "5b0c8e1a-7d2f-4a63-9e14-3c8f6a2d9b70", state: "held", text: "Run the tests again and fix what fails." },
      { clientMessageId: "9e2d4c1b-3a5f-4e87-b6d0-1f7c8a9e2b34", state: "held", text: "Then write a short summary." },
    ],
  },
  /** Answered "discard": the messages were not sent, with the reason the app shows under each. */
  dialogColdResumeNotSent: {
    ...fardeskColdQuestion(6, "answered"),
    messages: [
      {
        clientMessageId: "5b0c8e1a-7d2f-4a63-9e14-3c8f6a2d9b70",
        state: "not_sent",
        reason: "You chose not to send it: the chat was idle for 3 h and sending it would read 150k tokens again.",
      },
    ],
  },
  /** Answered "new_conversation" (#246): the message went out as the first one of the new chat, whose id it names. */
  dialogColdResumeSentToNewChat: {
    ...fardeskColdQuestion(7, "answered"),
    messages: [{ clientMessageId: "5b0c8e1a-7d2f-4a63-9e14-3c8f6a2d9b70", state: "sent", sessionId: "7c3e9a14-2b6d-4f80-a1c5-9d2e4b7f6a03" }],
  },
};

export const activityPageFixtures: FixtureCases<"ActivityPage"> = {
  withNextPage: {
    items: [
      { id: "act_0002", ts: "2026-11-14T09:00:20.000Z", kind: "assistant", text: "Looking at the brush code." },
      { id: "act_0003", ts: "2026-11-14T09:00:30.000Z", kind: "system", text: "Session resumed" },
    ],
    nextBefore: "act_0002",
  },
  everyActivityKind: { items: Object.values(kindFixtures), nextBefore: "act_0001" },
  coldQuestionsWithMessages: { items: Object.values(heldMessageActivityFixtures), nextBefore: null },
  lastPageEmpty: { items: [], nextBefore: null },
};
