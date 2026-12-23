# fardeskd - internal design

Binding for everyone who writes daemon code. The wire contract is `src/contract/schema.ts`; this
file fixes the module boundaries so modules can be built in parallel and composed without glue code.

## Rules

- Each module exports plain functions or small factory functions (`createX(deps): X`). No classes
  with hidden state, no singletons, no module-level mutable state.
- Every dependency on the outside world (paths, clock, intervals, child processes, sockets) comes
  in through the factory's `deps` argument with real defaults built in `main.ts`. Tests pass real
  temp dirs, real sockets and short intervals. No mocks.
- Timers and watchers are owned by the object that created them and released by its `close()`.
- Errors: throw `FardeskError(code, message)` (`src/core/errors.ts`, `code` is the contract
  `ErrorCode`). The server maps it to the HTTP status. Never swallow an error.
- All data read from disk or the network is parsed with zod before use. Lenient where Claude Code
  owns the format (`z.looseObject`, unknown line types are skipped and counted), strict for our own.
- Logging: `src/core/log.ts`, one JSON line per event on stderr (`level`, `msg`, fields).

## Modules and their public surface

```ts
// src/core/errors.ts
class FardeskError extends Error { constructor(code: ErrorCode, message: string) }
const HTTP_STATUS: Record<ErrorCode, number>

// src/core/bus.ts - one typed fan-out for stream events
type Bus = { publish(event: StreamEvent): void; subscribe(fn: (e: StreamEvent) => void): () => void }
function createBus(): Bus

// src/config/config.ts
type Config = {            // zod: configSchema, strict
  name: string             // machine name shown in clients
  bind: { address: string | "tailscale"; port: number }   // "tailscale" = resolve with `tailscale ip -4`
  token: string            // bearer token, min 32 chars
  claudeHomes: ({ path: string; name: string })[]   // default [{ path: "~/.claude", name: ".claude" }]; a plain string is a path named after its folder
  claudeBinary: string     // default "claude": looked up at every start (see "How an agent's program is found"); a full path pins it
  stateDir: string         // default "~/.local/state/fardesk": hook socket, state file, logs
  models: string[]         // offered in New Session
  intervals: { registryPollMs: number; transcriptPollMs: number; pingMs: number }
  permissionTimeoutSeconds: number   // default 43200 (12 hours, #240; was 900); install-hooks derives the hook timeouts from it: curl -m = value + 5, hook "timeout" = value + 10,
                                     // and the hook sends the value as header `x-fardesk-wait`. A request never waits longer than its hook: a hook
                                     // without the header (installed before #240) counts as 900 s, so it still hands off before its curl gives up.
                                     // An owner value in the config file stays as it is. The most it may be is 2073600
                                     // (24 days, MAX_PERMISSION_TIMEOUT_SECONDS): a larger value stops the config from loading.
  activityPageLimit: { default: number; max: number }   // default { 50, 200 }: a larger limit is cut to `max`, and a page never
                                     // carries more than 1000 activities (MAX_ACTIVITY_PAGE_LIMIT in src/feed/page.ts), whatever `max` says
  detail: { maxOutputLines: number }
  summaryMaxChars: number
  notifications: NotificationType[]
  apns: { keyPath: string; keyId: string; teamId: string; topic: string } | null
  tmuxBinary: string
  coordinator: { enabled?: boolean; peerTokens: Record<string, string>; model: string | null }   // see Coordinator; enabled absent = the placement rule
  hub: { enabled: boolean; probeMs: number; standIns: string[] }   // see Hub and Stand-ins; standIns: names of `peers`, best first
  coldResume: { ask: boolean; afterMinutes: number; minTokens: number }   // default { true, 60, 50000 }; see "Fardesk's own cold question"
}
// A config block that names only some of its fields takes the defaults for the others (CONFIG_DEFAULTS), except `bind`
// and `apns`, whose fields are all required.
function loadConfig(path: string): Config            // throws on missing or invalid file
function writeInitialConfig(path: string, name: string): Config   // generates the token
function expandHome(p: string): string

// src/agents/claude/transcript/* - the ONE place that understands Claude Code transcript lines
function parseLine(raw: string): TranscriptLine | null     // null = blank or unknown type (counted)
function mapActivities(lines: TranscriptLine[], opts: MapOptions): Activity[]   // pure, whole-session mapping
function buildDetail(lines: TranscriptLine[], activityId: string, opts): ActivityDetail  // throws not_found
function summarise(lines: TranscriptLine[], maxChars: number): TranscriptSummary
  // { title: string|null (ai-title or custom title), summary: string, cwd: string|null, model: string|null,
  //   permissionMode: string|null, startedAt: string|null, updatedAt: string|null, pendingToolUse: boolean,
  //   contextTokens: number|null, cacheExpiresAt: string|null, lastTurnAt: string|null }  (usage of the last main-chain assistant line, see "Cold sessions")
function createTailer(deps: { path: string; pollMs: number; onLines(lines: TranscriptLine[]): void }): { close(): void; lines(): TranscriptLine[] }

// src/agents/claude/sessions/* - the Claude source of the session store
type LiveProcess = { pid: number; sessionId: string; cwd: string; status: "busy"|"idle"|"waiting"|"shell"|string;
  name: string|null; kind: string; entrypoint: string; tmux: string|null; messagingSocketPath: string|null; startedAt: number; updatedAt: number }
function readClaudeRegistry(claudeHome: string): LiveProcess[]      // + isAlive(pid) check
function findTranscripts(claudeHome: string): TranscriptRef[]       // { sessionId, path, mtimeMs }
// src/sessions/store.ts - the core store: one list over the sources of every agent (see "Agent adapters")
function createSessionStore(deps: StoreDeps, sources?: AgentSource[]): SessionStore
type SessionStore = {
  list(): SessionSummary[]                  // ordered waiting, working, idle, ended; then newest first
  get(id: string): SessionRecord            // throws not_found; { summary, transcriptPath, process: LiveProcess|null, permissionMode }
  recentFolders(): RecentFolders
  setOverlay(id: string, overlay: Partial<SessionOverlay>): void   // owned flag, waitingFor, muted (from other modules)
  refresh(): void                           // one poll cycle; also runs on an interval
  close(): void
}                                           // publishes {type:"session"} on the bus when a summary changes

// src/agents/claude/hooks/*
function installHooks(settingsPath: string, hookCommand: HookCommands): InstallResult   // backup, merge, idempotent
function uninstallHooks(settingsPath: string): InstallResult
function createHookReceiver(deps: { socketPath: string; onEvent(e: HookEvent): Promise<HookReply> }): { close(): Promise<void> }

// src/permissions/broker.ts - shared by the hook path and the owned path
type PendingRequest = { requestId: string; sessionId: string; kind: "permission"|"question"; activity: Activity }
function createBroker(deps: { timeoutMs: number; bus: Bus; now(): Date }): Broker
type Broker = {
  ask(input: AskInput): Promise<BrokerAnswer>      // resolves on decide(), answer() or timeout ("expired")
  decide(sessionId: string, requestId: string, decision: PermissionDecision): void   // throws not_found
  answer(sessionId: string, requestId: string, option: string, details?: { answers?: string[]; notes?: (string | null)[] }): void
  chat(sessionId: string, requestId: string, message?: string): void   // "Chat about this": settles as { state: "chat" }, a deny for Claude
  pending(sessionId: string): Activity[]           // merged into the activity feed
  cancelSession(sessionId: string): void           // process ended, SessionEnd, registry left waiting
  cancelRequest(sessionId: string, requestId: string): void   // the hook connection closed (dialog answered in the terminal)
  toolFinished(sessionId: string, call: FinishedToolCall): void  // the transcript holds that call's result; matches tool name + exact input
}
// A request that ends by the timeout answers { state: "expired", timedOut: true }: the hook handler then sends ONE
// "Still waiting at the computer: <what the dialog asks>" push (category TERMINAL; the question, or `Tool: short input summary`,
// cut to 160 characters; generic text in generic-push mode; same collapse id as the
// request push of that kind and sent as that kind, so the device swaps the stale Allow/Deny notification), and the
// session stays in the terminal waiting state (`waitingFor: terminal`) until the registry leaves `waiting` or the process ends. A Stop of the main thread does NOT clear it on purpose: a subagent can still sit at the dialog while the main thread finishes turns.
// The hand-off push is sent only while the request is still open AND the session's status is "waiting" (4.1.0).
// A request that had a push and is then answered, denied or expired (not handed off) gets ONE "Answered" push with the
// same collapse id (category RESOLVED, no actions, apns-priority 5, interruption-level passive, no sound; data
// `kind: "resolved"`, `sessionId`, `machine`, `requestId`), so the stale Allow/Deny notification is replaced; it is sent
// also while pushes are paused or the session is muted. The app removes any other delivered notification of that
// `requestId` and does not show "Answered" over the open app.
// The request's activity stays in the feed with `state: "terminal"` (question text and options, or tool and summary), and
// `typable` says whether the phone can still answer it (below). It ends (`expired`) when the session leaves its wait.
//
// Answering a handed-off request (`POST .../answer/:qid`, `POST .../permission/:rid` as before; `typable: true` only):
// the daemon finds the session's terminal (tmux pane, else Ghostty terminal; the same lookup as replies) and types
//   - AskUserQuestion, exactly one question, not multi-select, 1 to 9 options with distinct labels: the option's number
//     (1-based, in the order Claude Code lists them), sent alone (tmux; in Ghostty the key "digit<n>"). In Claude Code
//     2.1 the number answers and closes the dialog; Enter follows only when the screen read again 700 ms later still
//     shows this dialog. Never blind (L-2, `src/permissions/questionScreen.ts`, screens captured from 2.1.333 in
//     `test/fixtures/screens/question-*.txt`): the daemon reads the screen first and types only when it ends with
//     Claude Code's question dialog (the footer "Enter to select · ... · Esc to cancel" with nothing below it), the
//     dialog's own lines (from its tab line " ☐ <header>" to option 1) hold the question's header and its words (the
//     first 120 characters, white space and frame signs ignored, so a wrapped question matches), and the options below
//     are the request's labels numbered from 1 in order; and only while it is the session's one open request (409
//     "has <n> open requests"). The words of an answered or declined question that stay on the screen above a new
//     dialog never count. A question shorter than 10 characters is refused ("too short to be told apart on its screen").
//     Claude Code 2.1.354 draws this dialog anew and both layouts are read (#571): the title "Ask · <header>" (several
//     questions: "Ask  <header>   <header>   Submit") right below the rule, the footer in lower case ("enter to select", a
//     multiple choice "space to toggle"). While the cursor stands in the free text option nothing is typed.
//   - "Chat about this" (`POST .../questions/:qid/chat`) on a question of any shape that waits at the computer (#143):
//     Escape, only when the screen shows this question's dialog (header and words as above; the options are not
//     checked, so a dialog of several questions on its first one counts) and it is the session's one open request.
//     The question ends `answered` with "Chat about this". The message, if any, is typed as the next prompt only when
//     a fresh read after the dialog closed (read again for up to 3 s, nothing typed in between) shows Claude Code's empty prompt ("❯" alone between two rules, no dialog
//     footer below it); otherwise 409 "its screen does not show the empty prompt, so the message was not typed: send it
//     again from the chat" (a permission dialog that opened meanwhile would take the words as its answer).
//   - permission of Bash, Edit, Write, MultiEdit, NotebookEdit, WebFetch, WebSearch, Skill or an MCP tool (the plain "Do you
//     want to proceed?" dialog), in a tmux pane or a Ghostty terminal (#240): Allow = `1` (the first option is "Yes"; sent alone, Enter only
//     when the screen read again 700 ms later still shows this dialog; in Ghostty the key "digit1"), Deny = Escape (cancels the dialog). "Always
//     allow" is refused: its option number depends on the suggestions the dialog shows. Never blind: before any key the
//     daemon reads the screen (tmux `capture-pane -p`; Ghostty's action `write_screen_file:copy`, whose file path passes
//     the clipboard, which the script keeps and puts back, and the file is deleted) and types only when the last
//     "Do you want to" line has "1. Yes" below it, the dialog's top frame above it (the rule across the terminal that
//     Claude Code 2.1.333 draws, or a box top), and the request's own words between the two (M-1; `src/permissions/
//     dialogScreen.ts`): a line that starts with the first 120 characters of the command's first line; the file's whole
//     path as Claude Code shows it (relative to the request's `cwd`, or whole) on lines of its own, in a dialog whose
//     question names the file; the fetched address whole on lines of its own, alone or after "url: ". WebSearch, Skill and
//     MCP tools are compared line for line (`src/permissions/toolDialog.ts`, Claude Code 2.1.355): between the two dashed
//     rules stands `Web Search("words", only allowing domains: ..., blocking domains: ...)` or one `key: value` per MCP
//     argument (a long text behind "│ " below its key), all of it the request's and all of the request shown; an MCP
//     dialog also names `<server> — <Tool Name> Tool: (MCP)`, a skill's is titled `Use skill "name"?`. Not answerable,
//     because the dialog does not show it or was not seen: a skill with arguments, an MCP call without arguments or with
//     an object or null among them, a search with another `mode` than "standard". White space and frame
//     signs are ignored, so wrapped lines match. Words above the frame (the tool-call line, prose, an older dialog) never
//     count; a screen without the frame is not sure and gets nothing. Below the first option nothing may show that the
//     dialog is gone (a "⏺" or "⎿" line of the chat, a rule of the prompt box), and between the frame and the question
//     no "⏺" or "⎿" line. A dialog taller than the terminal (#254, Claude Code 2.1.334, `src/permissions/
//     screenReach.ts`): Claude Code keeps its bottom on the screen and writes "↑ N more lines" right above its footer;
//     in a tmux pane the daemon then reads the history too (`capture-pane -p -S -<N+1>`), exactly as far back as the
//     count says plus one line, and only when its last lines are the screen it read first; the checks above (and those
//     of questions and plans) run on that text. Claude Code's fullscreen renderer keeps no history, so there the top
//     cannot be read. A Bash dialog is then proven by its command's end instead (#255, `tallCommandShown`): every row
//     from the top of the screen to the dashed rule that ends the command is a command row (" │ "), those rows without
//     white space are the end of the request's command (at least 300 signs, or the whole command), "Do you want to
//     proceed?" and "1. Yes" below, "↑ N more lines" right above the footer "Esc to cancel", and no line of the chat
//     or rule between. A tall single-choice question there is proven the same way (#254, `tallQuestionShown`): every row from the top of the
//     screen to the first option is a question row ("│ "), those rows are the end of the request's question (at least
//     300 signs, or all of it), and the numbered options are exactly the request's, then only the ones Claude Code adds.
//     Claude Code 2.1.355 leaves out options that do not fit and says "↓ N more" (its own included): the ones on the
//     screen must then be the request's first ones and N the rest; a number key chooses a left out one too.
//     A Write or an Edit is proven by its content's end (#579, `src/permissions/fileReach.ts`): the question names the
//     request's file ("create", "overwrite", "make this edit to"), and the rows from the top of the screen to the
//     dashed rule are the end of the new file with its last line numbers, or, of an overwrite or an edit, only new ("+")
//     and gone ("-") lines the request holds; at least 300 signs of them. Any other tall dialog there (an MCP tool, a
//     file of very short lines): `typable: false` when the hand-off sees it cut and unproven and it is the only open
//     request (with two, the screen may show the other one), else 409 "taller than the terminal ... answer it at the
//     computer"; nothing typed, Deny included. A chat Fardesk opens in a tab runs with the classic renderer
//     (`CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN=1`, set after the shell's profile; `foreign/openTerminal.ts`), so its
//     dialogs keep their top in the tab's history whatever the user's `tui` setting says.
//     Ghostty's screen file holds its scrollback as well (Ghostty 1.4 source), none on the alternate screen. Otherwise 409 `conflict` ("not on the screen" /
//     "cannot be read") and nothing is typed; also while the session has more than one open request ("has <n> open
//     requests"). A request whose words are unknown (a Bash call without a command) has `typable: false`.
// A dialog no request describes (feature `screen-dialogs`, #255; `src/permissions/screenDialog.ts`,
// `agents/claude/service/screenDialogs.ts`): Claude Code shows some dialogs without a hook (a picker the user opened, a
// notice or an offer about a mode); the chat then waits (`waitingFor: "terminal"`, "dialog open").
//   GET /v1/sessions/:id/screen-dialog -> ScreenDialogResult { shown, dialog?: { id, text, choices: [{ digit, label }], cut,
//     readAt }, reason? }. Only while the chat waits at the computer and no request of it is open (else `reason`). The
//     screen is read with the same readers as a hand-off answer, only when a phone asks, at most once per 30 s per chat
//     (a Ghostty read passes the clipboard); leaving the state forgets the read. A dialog is the last thing on the
//     screen: a footer ("Esc to cancel", "Enter to confirm/select/save") below a top rule ("────", "▔▔▔▔"), no line of
//     the chat between. `text`: its lines from below the rule to the footer, common indent and trailing space removed;
//     `id`: SHA-256 (hex) of `text`. `choices`: the lines "N. words", numbered 1 ... n in order, exactly one marked "❯";
//     else the lines of a dialog with "enter to confirm" whose options carry no numbers, counted from the top ("1" the
//     first); else none (no options, or `cut`: longer than 3,000 characters, shown cut). The text goes to the
//     asking phone only: not into the list, the stream, a push or a log.
//   POST /v1/sessions/:id/screen-dialog { id, digit } -> { ok: true }: reads the screen again (no cache) and types
//     `digit` alone only when the dialog there has exactly that `id` and offers that digit; Enter follows only when a
//     read 700 ms later still shows that same dialog. Else 409 "does not show the dialog the phone showed" (nothing
//     typed); 409 too while the chat does not wait or a request of it is open. A choice without a number is pointed at
//     (`service/pointerKeys.ts`): one arrow key at a time, each followed by a read; Enter only when two reads in a row
//     show the same dialog with the pointer on that choice, else 409 "nothing was confirmed".
// A chat that waits before it exists (`service/startingChats.ts`, `sessions/startingChat.ts`): Claude Code asks whether to
// trust a folder, or to accept Bypass Permissions mode, before it writes a state file or a transcript. With each read of
// the process table (`intervals.typablePollMs`) the daemon looks for a `claude` in a terminal that no other `claude`
// started and that has no state file in a configured home, and reads its screen, at most 3 times per process. One that
// shows such a question is listed as `waiting`, `waitingFor: "terminal"`, "trust this folder", under an id of its own
// (from the process and its start time), `home: null`, `capabilities` only `list`, `read`, `live`; its question is read
// and answered like any screen dialog. Once Claude Code registers the chat, that entry leaves the list (a `hello` tells
// open streams, as for every chat that leaves without having ended) and the real chat, with the same `pid`, stands there.
// Dismissing a wait at the computer (feature `dismiss-attention`, #260; `src/service/attentionDismissals.ts`): a chat
// that waits at a dialog only the computer can answer (`waitingFor: "terminal"`) carries `attentionId`, the id of that
// one wait: the first 32 hex chars of a SHA-256 over the registry file's session id, pid, status, `waitingFor` and
// `statusUpdatedAt` (older Claude Code: `updatedAt`). Claude Code rewrites the file only on a change, so the id holds for
// the whole wait and over a daemon restart, and is new when the chat left the wait and waits again, shows another
// dialog, or is another process.
//   POST /v1/sessions/:id/attention/dismiss { attentionId } -> { ok: true }: the owner says "I know, leave it". The chat
//     stays `waiting` / `terminal` (nothing is typed into or closed at the computer, nothing is muted), but its summary
//     gets `attentionDismissed: true` (sent on the stream to every device) and it leaves every count of chats that need
//     the owner: the hub's `waiting` per machine, the push for a wait at the computer, the Coordinator's rows
//     (`dismissed: true`). 409 `conflict` when `attentionId` is not the chat's current wait ("does not wait at the
//     computer", or "the chat waits anew"), 404 for an unknown chat. Kept in <stateDir>/attention-dismissed.json (600,
//     atomic, at most 200, oldest out first); a dismissal whose wait is over is dropped on the next refresh, so the
//     chat's next wait (a new dialog, a question, a permission, a plan) shows as normal. Requests the phone can answer
//     (permission, question, plan, Claude Code dialog) carry no `attentionId` and cannot be dismissed: they are answered.
// Open requests survive a restart (#240): every open permission and question that would wait at the computer (not a
// request of a chat the daemon runs itself, not a Claude Code dialog) is kept in <stateDir>/requests.json (600, atomic,
// like the other state files): session id, tool name and input, and the activity as the card showed it. On start,
// once the session store has read the registry, a kept request whose session still says `waiting` comes back with
// `state: "terminal"` and its old requestId (its `typable` is looked up again); the others are dropped. It then ends
// like any handed-off request: the session leaves its wait, the transcript holds the call, or the chat ends. Plans
// answered from the phone and not yet confirmed are kept under a separate key, `confirming` (#525; an older daemon
// ignores it); they come back as waiting at the computer unless their chat has another kept request, and no key is
// typed for them. A file that cannot be read or parsed is renamed to `requests.json.damaged-<uuid>`, logged once and
// never written over; its valid entries still load (#472). A request's `ts` is the time it was asked and stays that through the
// hand-off and a restart, so a card can say how old a request is (N-6; the app does not show it yet).
// Relied-on behaviour of Claude Code's terminal dialogs (read on live 2.1.333 sessions; the tests draw the captured
// screens in a pane that records the keys): numbered options select with their digit, the first permission option is
// "Yes", Escape rejects a permission and declines a question. A plan approval is typed by its dialog's own words ("Plan approval" below,
// feature `plan-at-terminal`). Anything else (several questions, multi-select, unknown
// tools, no typable terminal) has `typable: false`: the app shows the text and "Answer at the computer", and the route
// answers 409. The answer counts as delivered when the session leaves `waiting`; otherwise the route answers 409.

// src/agents/claude/owned/*
function createOwnedRunner(deps): OwnedRunner
type OwnedRunner = {
  start(req: NewSessionRequest): Promise<string>              // session id
  resume(sessionId: string): Promise<string>                  // lock: conflict if a live process holds it
  takeover(sessionId: string): Promise<string>                // end the terminal process, then resume
  fork(sessionId: string): Promise<string>
  clear(sessionId: string): Promise<string>                   // types /clear; re-keys the owned session to the new id
  compact(sessionId: string): Promise<void>                   // types /compact; resolves at the SDK compact_boundary message
  setModel(sessionId: string, model: string | null): Promise<void>  // stream.setModel; entry + state file keep it ("default" = null)
  send(sessionId: string, text: string): void
  interrupt(sessionId: string): Promise<void>
  stop(sessionId: string): Promise<void>                      // end the owned process, session stays resumable
  isOwned(sessionId: string): boolean
  close(): Promise<void>
}

// src/agents/claude/foreign/*
function postToInbox(socketPath: string, text: string): Promise<void>
function sendEscape(tmuxBinary: string, pane: string): Promise<void>
function terminate(pid: number, deps): Promise<void>         // SIGTERM, wait for exit, throws on timeout

// src/push/*
function createApnsClient(deps): { send(token: string, env: ApnsEnvironment, payload: ApnsPayload): Promise<void>; close(): void }
function createNotifier(deps): { close(): void }             // subscribes to the bus, decides what to push
// "done" waits deps.doneDelayMs (default 8 s) after a Stop; a newer Stop for the session restarts the wait, and if the
// session is working again when it fires the push is dropped (log push_skipped {reason:"working again"}).
// While paused (deps.isPaused, backed by service/pauseStore.ts) nothing is pushed: push_skipped {reason:"paused"}.
// The wipe push of auth revoke talks to APNs directly and is not affected. Every send logs push_sent {type, sessionId, devices}.
function createDeviceStore(path: string): DeviceStore

// src/server/*
function createApp(services: Services): Hono                 // routes only; every handler is 1-5 lines
function startServer(app, config, bus): Promise<{ close(): Promise<void>; address: string; port: number }>

// src/service/services.ts - the one facade the server and tests talk to
function createServices(config: Config): Services             // wires everything above
// The facade finds the agent that owns a session (agents/runtime.ts) and calls its action; an action the agent has no
// capability for is refused with `unsupported` first (agents/gate.ts).
```

## Agent adapters (`src/agents`, PLAN-AGENT-ADAPTERS)

Every coding agent is one folder `src/agents/<id>/` that implements `AgentAdapter` (`src/agents/types.ts`); the core
(`sessions`, `feed`, `service`, `server`, `hub`, `push`, `coordinator`) never names an agent and never imports a file
under `src/agents/<id>/`. Two guards keep that true: `src/agents/coreNaming.test.ts` (no agent id as a string literal and
no import of an agent folder outside `src/agents/`, empty allowlist) and the eslint rule `no-restricted-imports`.

```ts
type AgentAdapter = {
  descriptor: AgentDescriptor              // id, displayName, capabilities (the hard gate), resumeCommand, symbol, readOnlyMessage
  configSchema: z.ZodType                  // the schema of `agents.<id>` in config.json (`Config.agents` is a record of raw sections, the adapter parses its own); Claude and Codex still read the legacy top-level keys (claudeHomes, codexHomes, ...)
  cli?: AgentCli                           // fardeskd commands of this agent (Claude: install-hooks, homes, ...) and its lines in `status`
  createSource(deps: StoreDeps, events): SessionSource | null   // the read side alone (what a bare store lists)
  create(host: AgentHost): Promise<AgentRuntime | null>         // null: not present or turned off on this machine
}
type SessionSource = {                     // facts about sessions, without the overlays the core owns
  refresh(full: boolean): void; list(): SessionFacts[]; find(id): SessionFacts | undefined
  activities(id): Activity[]; detail?(id, activityId, limits): ActivityDetail; unreadable(): number; close(): void
  present?(): string[]; recompute?(id): void; record?(id): SourceRecord | undefined; afterPublish?(): void
}
type AgentRuntime = {                      // a method present = the agent implements it
  source: SessionSource
  actions: Partial<{ start, message, interrupt, end, resume, takeover, fork, openInTerminal, clear, compact, setModel }>
  answers?, machine?(), repair?(), host?, probeTerminal?(), ready?(), restore?(), close()   // host: what the coordinator and the chat naming run on
}
```

- **Capabilities** (`list`, `read`, `detail`, `live`, `message`, `attach`, `interrupt`, `end`, `approve`, `answer`,
  `question-chat`, `dialog`, `start`, `resume`, `takeover`, `fork`, `open-terminal`, `clear`, `compact`, `name`, `model`) are
  kebab-case strings on the wire and only ever added. `AgentDescriptor.capabilities` is the most an agent can ever do on a
  machine; `SessionSummary.capabilities` is what applies to one session right now (a UI hint). The table of which service
  action needs which capability is `ACTION_CAPABILITY` in `src/agents/capabilities.ts`.
- **Runtime** (`src/agents/runtime.ts`): `startAgents(host)` creates every adapter (null = not on this machine, skipped;
  a throw is fatal only for the default agent, see Start), `owner(sessionId)` finds the agent whose source lists the session (the first wins on an id clash),
  `forStart(agent?)` picks the agent for a new chat (the named one, else the first that can start: Claude), `gate(services)`
  refuses an action the session's agent has no capability for with `unsupported` and the agent's own message.
- **Store** (`src/sessions/store.ts`): a multiplexer over the sources. `decorate()` (`src/sessions/decorate.ts`) puts the
  agent id, label, mute flag, automatic colour and family (`family`, #242, see design/SESSION-LABELS.md) on the facts once; one source that fails to refresh is logged and never
  keeps the others from being read.
- **Start** (`startAgents`): an adapter that returns null (not on this machine) is skipped; the **default agent** (the first adapter that can `start`: Claude) that throws (a config that cannot work, e.g. no Claude home for the owned runner) stops the start, what was built is closed and the error reaches the caller: the daemon never runs without the agent it was set up for. Any other adapter that throws (a broken `agents.pi` section, a missing tool) is logged as `agent_start_failed` and skipped: one broken optional plug-in never stops the daemon.
- **Services** (`src/service/agentServices.ts`): `message`, `stop`, `kill`, `clear`, `compact`, `resume`, `takeover`, `fork`,
  `openInTerminal` and `newSession` call `owner(id).runtime.actions.<method>`.
- **Claude** (`src/agents/claude/runtime.ts`) owns the hook receiver, the runner of the chats Fardesk starts itself, the
  terminals (tmux, Ghostty), the answers typed into a dialog at the computer and the facts about its homes; the core keeps
  the bus, the broker, the stores and the push notifier. **Codex** (`src/agents/codex`) lists and reads every Codex chat and, where the Codex CLI is installed, runs chats of its own (one `codex exec` process per turn; see "Codex sessions" below).

- **pi** (`src/agents/pi`, ticket #153, the proof that a third agent needs only its own folder): listed, read and live from
  pi's session files (JSON lines, a tree: the chat is the path from the newest record to the root; unknown record types and
  fields are skipped; session format version 3 only, another version counts as unreadable). pi leaves no lock, pid or state
  file, so a terminal chat is live when a process named `pi` runs in its working folder (the shared process table plus one
  `lsof` per process, asked once) and the chat is among the newest files of that folder and was written to in the last
  `recentMinutes` or has a turn open; everything else is ended. Chats started in a terminal are read only (pi has no route into a
  running terminal): the adapter's own `readOnlyMessage` answers a message, stop or end.
  One switch in `config.json`, off by default: `agents.pi.enabled` lists the pi chats (off because a hub older than
  4.11.0 rejects an unknown agent id) and, on a machine where `pi --version` answers, lets Fardesk start `pi --mode rpc`
  processes itself: start, message, interrupt, end and resume work for those chats, which show as owned. `agents.pi.rpc`
  (true or false) overrides that second half; absent, it follows `enabled`. More options: `homes` (pi agent
  folders; default `$PI_CODING_AGENT_SESSION_DIR`, else `$PI_CODING_AGENT_DIR/sessions`, else `~/.pi/agent/sessions`),
  `binary` (default `pi`), `recentMinutes` (default 10). No approvals: pi asks none by default.

### How to add an agent

1. One folder `src/agents/<id>/` with at least: a descriptor (id, displayName, capabilities, resumeCommand, symbol,
   readOnlyMessage), a `SessionSource` (list, find, activities from the agent's own files; `refresh` must not throw for one
   bad file; announce new feed rows on `deps.bus` like Codex and pi do), the config schema of `agents.<id>` (parse it with
   `piConfigOf`-style code from `host.config.agents[id]`; default `enabled: false` while the agent id is new to older hubs)
   and an adapter whose `create(host)` returns the runtime or `null` (not on this machine / switched off). Reuse
   `src/feed/` (append reader, text helpers, page) and the shared process table; never write another reader.
2. One line in `AGENT_ADAPTERS` (`src/agents/registry.ts`): after Claude, which stays the default agent for `start`. Nothing
   else in the core changes. A method on `actions` is a capability: `registry.test.ts` checks that every method of an agent
   has its capability and every capability its method; a fake adapter with only a `SessionSource` lists and reads, and is
   refused everywhere else. `descriptor.capabilities` is static (the most the agent can ever do); what one chat can do right now
   goes into the facts' `capabilities`, and an action on a chat that cannot take it throws `unsupported` with the descriptor's message.
3. Processes: only `src/config/bind.ts` starts them. Short commands go through `host.run` / `host.runWithInput` (deadline
   20 s). A process that lives as long as a chat and is spoken to over stdin/stdout (an RPC process) is started with
   `host.spawn` (`spawnOwned`: no deadline of its own, the adapter ends it: close stdin, then `terminate`, and ends all of them in
   `close()`). `src/config/processGuard.test.ts` fails on any other `child_process` import.
4. Tests: `test/support/<id>Home.ts` (a real home in a temp dir; a fake of the agent's executable that speaks its protocol
   and writes its real file format, anonymised fixtures under `test/fixtures/<id>/`, checked for private text before they are committed). Test daemons must never read the real home of the agent: set its environment
   variables to a folder that does not exist in `vitest.config.ts` (`env`) and in `daemonEnvironment` of
   `packages/FardeskKit/Tests/FardeskTestDaemon/TestDaemon.swift`. 100 % coverage of the new folder; eslint and `npm run dry` clean.
5. The id of a real agent is not a stand-in for "an agent the core has never heard of": the contract fixtures and core tests use
   `future` for that, because `src/agents/coreNaming.test.ts` fails on any agent id as a string literal outside `src/agents/`.

## Automation sessions (`src/agents/claude/sessions/automation.ts`)

Sessions whose working folder is inside the system temp folder (`os.tmpdir()`, `/tmp`, `/private/tmp`,
`/var/folders`, `/private/var/folders`, compared after resolving symlinks) are treated as automation, for
example test runs of real Claude Code: the session store never takes them in (`storeSources.ts`), so they are
not listed, not streamed and never cause a push. A transcript is recognised by its project folder name, which
encodes the working folder, so it is not even read. Sessions started from the phone never run in a temp folder.
One exception: a chat somebody opened himself in a terminal in a temp folder (`kind: interactive`, `entrypoint: cli`) is listed
while it runs, so it can be answered from the phone, and leaves the list when it ends. The temp folders of Fardesk's own tests
(`fd...-`) and Claude Code's scratch folder (`claude-<uid>`) stay out in any case.
Tests override the roots with `FARDESK_AUTOMATION_ROOTS` (a path-delimiter separated list that replaces the
defaults); the test config points it at a folder no test uses, because test homes live in the temp folder.

A transcript that disappears between the scan and the read (ENOENT, its folder was trashed) means the session is
gone: it is dropped quietly, with no `session_refresh_failed` or `hook_handler_failed` line. Every other read
error still fails loudly.

## Session status mapping (one function: `src/agents/claude/sessions/status.ts`)

| Source | SessionSummary |
|---|---|
| no live process | `status: ended`, `replyMode: resume` |
| registry `busy` | `working` |
| a pending broker request (the phone can answer it) | `waiting`, `waitingFor: permission` or `question` |
| registry `waiting` and no pending broker request (a dialog only at the computer: an expired request, a nested CLI, a bypass-mode subagent) | `waiting`, `waitingFor: terminal` (summary "Needs you at the computer", plus the dialog kind the CLI reports when it names one): never an approval, no permission push, typed text is refused with the reason. |
| registry `idle` or `shell` | `idle` |
| owned (runner has it) | `owned: true`, `replyMode: composer`, `canStop` while working |
| terminal, permission mode prompts, inbox socket present | `replyMode: composer` |
| terminal, bypass mode or no inbox socket | `replyMode: takeover` |
| terminal with a `tmux` pane | `canStop` while working |

## HTTP API

As in SPEC 3.4, all under bearer auth, JSON bodies validated with the contract schemas. Request bodies are `z.object`
(unknown keys are dropped, never refused: `public/docs/VERSIONING.md` section 3); answers stay strict.

```
GET  /v1/machine                              -> Machine (contractVersion 4; features: string[] from src/contract/features.ts; update: UpdateStatus)
GET  /v1/update/package                       -> this machine's release package, application/gzip (404 not_found when the install has none)
GET  /v1/update/signature                     -> the signature document of that package, application/json (feature `signed-update`; 404 not_found when it has none; see "Features, self-update and the lifeline")
POST /v1/machine/update  raw .tgz + header X-Fardesk-Package-Sha256 [+ X-Fardesk-Package-Signature] -> MachineUpdateResult {ok: true, state: "running"}
POST /v1/machine/update/force  the same request, master token only: installs a package that is not newer than the running version
POST /v1/machine/name  {name: string | null}  -> Machine (feature `machine-display-name`: sets the display name, `Machine.displayName`; null or empty = back to the configured name; 409 `conflict` when another machine has that name or display name, case-insensitive; the configured name stays the identity everywhere it routes; through the hub as `/m/<machine>/v1/machine/name`, where the hub checks every machine)
POST /v1/hub/update-all                       -> UpdateAllResult (only on a hub, else 404)
GET  /v1/hub/messages                         -> HubMessageList (feature `hub-message-queue`, only on a hub, else 404: the messages of the calling device the hub keeps for an away computer, and the ends of the ones it kept in the last day; see "Hub")
POST /v1/machine/ghostty/probe                -> GhosttyProbeResult {ghosttyAutomation: "ok" | "denied" | "unknown" | "pending"}  (lists the Ghostty terminals once, which is what makes macOS ask for consent, and answers the resulting status)
POST /v1/machine/hooks/repair                 -> MachineHealth {homesWithoutHooks, unreadableSessions}  (installs the hooks in every Claude home that lacks them, the same change as `fardeskd install-hooks`, with its backup; a home that cannot be changed does not stop the others, and the error then names every such home)
GET  /v1/sessions?scope=visible|all           -> SessionSummary[]  (`visible`, the default: the list the apps show, tidied as config `sessions.tidyList` says and without hidden chats; `all`: every session this daemon knows)
GET  /v1/sessions/hidden                      -> HiddenSessionList {sessions: [{id, title, cwd, updatedAt}]}  (the chats removed from the list with `hide`; `title` is the chat's own name when it has one)
GET  /v1/sessions/:id/activity?before=&limit= -> ActivityPage  (one row per request, #249: a permission or question row of a request, id "req-...", carries `toolUseId`, the tool call it was asked for, once known (at once in a chat the daemon runs, else when the call finishes, sent again on the stream); the transcript row of that call has that id, and an answered question's transcript row carries the choice in `answer`; a client drops the settled request row once that transcript row is there)
GET  /v1/sessions/:id/activity/:aid/detail    -> ActivityDetail
GET  /v1/folders/recent                       -> RecentFolders (the most used folders, then the usual places (the home folder and the code folders under it that exist), then the other used ones. Feature `folder-browse`: each folder has `group`, "place" for a usual place, "used" for the others, and on a real machine (config `sessions.tidyList`) the used folders are tidied first: a folder that is gone is left out, several folders inside one git repository are one row, its root (never the home folder), and one-offs (under a hidden folder of the home folder, under a temporary folder, or used once more than 14 days ago) come after the other used folders. A folder under a protected or cloud folder is never looked at and stays as it is.)
GET  /v1/folders/search?q=&limit=            -> FolderSearch (limit 1-30, default 10. A name query: every word of `q` in the folder's name; used folders first, then the folders the scan finds (`folders.scanRoots`), each a name that starts with the first word before one that only contains it, a git repository before a plain folder, a shallow folder before a deep one. Feature `folder-browse`: a `q` that starts with "/" or "~" ("~" and "~/..." are this user's home folder) lists the folders inside its last complete part whose names start with the rest, any case, sorted by name: "~/dev/far" lists the folders in ~/dev that start with "far". One level, at most `limit`, at most 5,000 entries and 1 s of reading; never a protected, cloud or dependency folder (Desktop, Documents, Downloads, Library, Volumes, Dropbox and the like, node_modules), and a hidden folder only when the rest starts with a dot. A folder that is not there lists nothing. A daemon without the feature answers such a query as a name query, which finds nothing.)
WS   /v1/stream                               -> StreamEvent (hello first, then session/activity/ping; a fresh hello after every hide or unhide; a WebSocket ping every `pingMs`, a socket that misses three pongs in a row is closed)
POST /v1/sessions/:id/attachments  raw bytes + header X-Fardesk-Filename -> AttachmentResult {attachmentId, path, mediaType, bytes}  (Content-Type = the media type; stored in `.fardesk/attachments` of the chat's folder, or under the state folder when that folder cannot be written; limits under "Security defaults")
GET  /v1/sessions/:id/attachment?path=<stored abs path> -> the stored bytes, content-type = stored media type (404 not_found unless that exact path was uploaded to this session)
POST /v1/sessions/:id/message  MessageRequest          -> MessageResult  (queued: true when a busy terminal session has not read it yet; optional `clientMessageId` (1-100 chars): a repeat of an id the session accepted in the last hour (last 200 ids) is answered like the first time and not delivered again, unless the computer found it lost (see the next line): then it is typed again)
GET  /v1/sessions/:id/messages/:clientMessageId     -> {state: "queued" | "delivered" | "lost", reason?, failureId?}  (feature `queued-watch`: a message answered `queued` is watched until the transcript shows it; when the chat goes idle without it, it is typed once more; still missing, it is `lost` with a failure record (`failureId`); 404 `not_found` for an id this computer does not keep (after a restart, after an hour, or past 50 watched messages))
POST /v1/sessions/:id/stop                             -> OkResult
POST /v1/sessions/:id/kill     KillRequest {closeTab}  -> KillResult {ok, closed}  (ends the chat. The body is optional: `closeTab: true` also closes the terminal pane or tab the chat runs in, no body means false. `closed` says what was closed: `pane`, `tab` or `none`)
POST /v1/sessions/:id/resume                           -> ActionResult
POST /v1/sessions/:id/takeover                         -> ActionResult
POST /v1/sessions/:id/fork                             -> ActionResult
POST /v1/sessions/:id/terminal                         -> ActionResult  (capability `open-terminal`: opens the chat in a new Ghostty tab on the computer, in its folder and Claude home. A chat Fardesk runs is ended first and runs here again when the tab does not open; one open per chat at a time; 409 `conflict` when the chat already runs in a terminal; 501 `unsupported` without macOS and Ghostty)
POST /v1/sessions/:id/clear                            -> ActionResult  (sessionId = the NEW id; see "/clear" below)
POST /v1/sessions/:id/compact                          -> ActionResult  (sessionId = the SAME id; see "Cold sessions" below)
POST /v1/sessions/:id/model    SetModelRequest {model: string|null} -> ActionResult  (feature `change-model`, capability `model`: switches the model of the following turns of a chat Fardesk runs itself, via the Agent SDK; null = the default model; 400 `invalid_request` for a name outside `Machine.models`, 501 `unsupported` for a terminal chat ("take it over first"), 409 `conflict` for an ended chat; the chat row's `model` follows with its next assistant message)
POST /v1/sessions/:id/mute     MuteRequest             -> OkResult
POST /v1/sessions/:id/hide     (no body)               -> OkResult   (removes a stopped chat from the list; 409 `conflict` while it is not stopped; it comes back by itself when it runs again)
POST /v1/sessions/:id/unhide   (no body)               -> OkResult   (puts a hidden chat back into the list; 404 `not_found` for an unknown chat)
POST /v1/sessions/:id/attention/dismiss  DismissAttentionRequest {attentionId} -> OkResult  (feature `dismiss-attention`: dismisses that one wait at the computer for every device; 409 `conflict` when it is not the chat's current wait; see "Dismissing a wait at the computer")
POST /v1/sessions/:id/name     (no body)               -> NameResult {ok, name}  (feature `generate-name`: one model call names the chat "project: current task" and stores it; 404 unknown chat, 501 no Claude login on the machine)
POST /v1/sessions/:id/label    LabelRequest            -> OkResult   (name, colour, pin; summary `label` = {name, color, pinned, image}; `image` = first 16 hex chars of the sha256 of the chat image, or null; set only by the image routes)
POST /v1/sessions/:id/image    raw JPEG or PNG bytes   -> ImageResult {ok: true, image: "<16 hex>"}  (Content-Type image/jpeg or image/png, magic bytes must agree, content-length required, at most 2 MB (2,097,152 B), else 400 invalid_request; replaces an older image; stored in <stateDir>/session-images/<id>.jpg|.png)
POST /v1/sessions/:id/image/clear                      -> OkResult   (removes the file, label image null)
GET  /v1/sessions/:id/image                            -> the stored bytes, content-type image/jpeg or image/png, Cache-Control private, max-age=31536000, immutable (404 not_found without an image; apps add ?v=<hash> to bypass a stale cache)
POST /v1/sessions/:id/permission/:rid PermissionRequest -> OkResult
POST /v1/sessions/:id/answer/:qid     AnswerRequest {option, answers?, notes?} -> OkResult  (feature `question-notes`: `option` and each answer may be any non-empty text, an own answer; `notes` = one string or null per question; the answer reaches Claude Code with `annotations`)
POST /v1/sessions/:id/questions/:qid/chat  ChatRequest {message?} -> OkResult  (feature `question-notes`: "Chat about this": Claude gets a deny telling it to wait for the user's next message; the question activity ends `answered` with `answer: "Chat about this"`; 409 `conflict` once the question waits at the terminal)
GET  /v1/sessions/:id/screen-dialog                    -> ScreenDialogResult  (feature `screen-dialogs`: a dialog no request describes, read from the chat's terminal; see `src/permissions/screenDialog.ts` in the module list above)
POST /v1/sessions/:id/screen-dialog  {id, digit}       -> OkResult  (feature `screen-dialogs`: types that choice into the dialog; see the module list above)
POST /v1/sessions/:id/dialog/:rid     DialogAnswerRequest {answer} -> OkResult  (a Claude Code dialog, see "Claude Code dialogs"; feature `claude-dialogs`)
POST /v1/sessions/new          NewSessionRequest       -> ActionResult  (feature `start-empty`: `prompt` optional, `sessionId` optional (the app picks the id). Answers once the chat is listed: a chat started without a first message has no transcript yet, and is listed from its live process as `idle` with an empty feed, can be ended like any chat and leaves the list with its process (#224). A chat the daemon runs that is not listed within 20 s is ended again and the start answers 409 `conflict`, so no hidden process stays behind; a chat in a terminal window gets its folder marked trusted in that Claude home first, because Claude Code otherwise stops at its "Is this a project you trust?" question before it writes anything)
POST /v1/coordinator           CoordinatorRequest      -> ActionResult  (a message to the Coordinator's chat, the same as `POST /v1/sessions/coordinator/message`; optional `clientMessageId` (1-100 chars, #325): a repeat of an id is answered with the first result and the prompt is not run again)
GET  /v1/coordinator                                   -> CoordinatorState {sessionId: string|null, status?}  (feature `coordinator-status`; null before the first message; with feature `coordinator-chat` the id is always `coordinator` and the status never `ended`. An older daemon names the session it runs in now)
GET  /v1/coordinator/memory                            -> CoordinatorMemory {notes: [{id, text, at}]}  (feature `coordinator-chat`: what the Coordinator keeps in mind, oldest first)
DELETE /v1/coordinator/memory/:note                    -> OkResult   (forgets that one note; 404 `not_found` for an unknown id)
DELETE /v1/coordinator/memory                          -> OkResult   (forgets everything: the notes and the whole chat; 409 `conflict` while it works)
GET  /v1/notifications                                 -> NotificationState {pausedUntil | null}
POST /v1/notifications/pause   NotificationPauseRequest -> NotificationState  (minutes 0 = resume; persisted in <stateDir>/notification-pause.json)
POST /v1/telemetry             TelemetryBatch {reports} -> TelemetryResult {accepted, duplicates}  (1 to 200 reports per call)
GET  /v1/telemetry?since=&limit=&kind=error|event      -> TelemetryList  (kind absent = all; a report without kind counts as error; store rotates past 20 MB)
POST /v1/devices               DeviceRequest           -> OkResult   (also attaches the APNs token to the calling device)
POST /v1/push/relay            PushRelayRequest        -> OkResult   (feature `push-relay`; 409 unless `push.mode` is relay; the phone's relay registration and the key for this machine; the same relay id replaces)
DELETE /v1/push/relay/:relayId                         -> OkResult   (forgets that registration and unregisters it at the relay)
POST /v1/notify                {sessionId, title, body} -> {devices, textShown}  (master token only, for `fardeskd notify`: a note of a chat to the paired phones, opened on that chat; `textShown` false when the push settings hide its words; title at most 80 and body at most 240 characters; one a minute per chat and 12 an hour per machine, refused attempts of the push service included, else 429 `rate_limited`; only to phones that want notifications for finished chats; 409 `conflict` while the chat is muted, notifications are paused, or finished chats are switched off on this machine or on every phone; 401 for a phone's request that a hub forwards)
POST /v1/push/forget           {deviceIds, apnsTokens}  -> OkResult   (master token only: the hub's fan-out of a revoke; this machine forgets the push registrations of those devices; at most 500 of each)

POST /v1/auth/pair             PairRequest             -> LoginResult   (NO bearer; the one-time code of a pairing link; the body must be sent as `application/json`, else 400 before the code is looked at, so a web page cannot spend a code; 401 wrong, used or expired; 429 rate limited)
POST /v1/auth/pair-code?scope=hub|this-machine        -> PairCodeResult (master token or a paired device; opens the 2 minute pairing window; `link` is the fardesk://pair link, feature "pair-other-device". `scope` matters only on a member of a hub and only for the master token: `hub`, the default, opens the window on the hub, so the phone gets every machine; `this-machine` keeps the window and the phone on this machine. Any other value: 400)
GET  /v1/auth/pair-window?window=<id>                  -> PairWindowStatus (master token, or the device that opened the window; asking keeps the window open)
POST /v1/auth/pair-window/close?window=<id>            -> OkResult (master token, or the device that opened the window)
POST /v1/auth/rotate-token                             -> OkResult (master token only: `fardeskd rotate-token`, replaces the master token; device tokens stay valid)
POST /v1/auth/logout           LogoutRequest           -> OkResult      (revokes the calling device token; master token: 400)
GET  /v1/auth/devices                                  -> AuthDeviceList (`current` marks the caller; `pairedBy` = `master` or the id of the device that opened its pairing window, absent when unknown)
POST /v1/auth/revoke           RevokeRequest           -> RevokeResult  (id or name, null = all, plus the pairing chain, see "Pairing chain"; `chained` = how many of `revoked` went through the chain; silent wipe push + stream sockets closed)
POST /v1/homes/reload                                  -> { homes: string[] } (CLI hook of `homes add`: re-read claudeHomes from the config file, no restart)
GET  /v1/failures/:id                                  -> a failure record of this computer (feature `failure-records`, see "Failure records"; 404 `not_found` for an id it does not keep)
POST /v1/failures/:id/issue    {issue}                 -> OkResult  (feature `bug-reports`: the Coordinator notes the GitHub issue a record was reported in, `https://github.com/<owner>/<name>/issues/<number>`, else 400; 404 for an id it does not keep; see "Bug reports")
```

Errors: `ErrorResponse` with status 401 (`unauthorized`, `token_revoked`), 403 (`forbidden`, pairing from a device of another tailnet user), 404, 400, 409, 429 (`rate_limited`), 501, 500.
An error answer may carry `error.failureId` (feature `failure-records`): the id of the failure record this computer wrote for it.
Bearer: the config `token` (pairing/master, device id `master`) or a device token from the registry. A revoked
device token answers 401 `token_revoked`; anything unknown 401 `unauthorized`.
WebSocket auth: `Authorization: Bearer` header on the upgrade request; a revoked token gets 401 with the same
JSON error body, and sockets of a device are closed (code 1008) the moment it is revoked.

## Auth (`src/auth`)

```ts
// rateLimit.ts - failed pairing attempts: per-IP sliding window + global cap of 10x maxFailures
createAttemptLimiter({ maxFailures, windowMs, now }): { check(ip) /* throws rate_limited */; reserve(ip); recordFailure(ip); recordSuccess(ip) }
// deviceRegistry.ts - <stateDir>/auth-devices.json (600), SHA-256 of the token only, tombstones kept 90 days
createDeviceRegistry({ path, now }): { issue, find, seen, list, entries, revoke, logout, revokeAll, attachPush, detachPush }  // every entry holds stableId + tags (strict: an entry without them is refused) and, since 4.27.0, pairedBy
pairingChain(entries, roots, spared): string[]  // the one walk of the pairing chain (visited set: a loop in a corrupt file ends)
// nodeIdentity.ts - `tailscale whois --json <source address>` -> { stableId, userId, tags, addresses }, cached 60 s per address, fails closed
createNodeIdentity({ run, commands, now, cacheMs, log }): { resolve(address, fresh?), self(fresh?) }
// nodeBinding.ts - the node a request comes from, and where the master token counts
createCallerNodes(identity, { address: hubAddress, pin, log }): { nodeOf(ip, fresh?), requireMasterSource(ip, fresh?) }
// hubPin.ts - <stateDir>/hub-node.json (600): the hub's node (stableId + sorted tags) for one hubAddress (F14)
createHubPin(stateDir, now): { pinned(hubAddress) /* null: none for this address */, pin(hubAddress, node), path }
// service.ts - the facade the routes use (Services.auth)
createAuthService(deps): { authenticate /* async; node check included */, nodeCheckMs, openPairWindow, pairWindowStatus, closePairWindow, pair, verifyPairingCaller, rotateToken, logout, devices, revoke, attachPush, onRevoked }
```

There is no password and no login route: a device gets its token only by pairing (one-time code).

Config keys: `bind: { address: "tailscale", port: 4780 }` (the address can only be `tailscale`: Tailscale only, no other way;
only a test daemon inside `FARDESK_TEST_SANDBOX` may use loopback), `auth: { maxFailures: 5, windowSeconds: 300 }`, `pairing: { allowedUsers: [], allowedTags: [] }`,
`peers: [{ name, url }]` (`url` is `http://` on a tailnet address, nothing else), `hubAddress` (on a member: the hub's tailnet address, so the hub's node may use this machine's master token; `null` by default; written by `scripts/setup/20-link-hub.sh`), a key from an older release that no longer exists (`tls`: "remove tls: Fardesk 4 uses Tailscale for encryption", `peers[].pin`) makes the
daemon exit naming that key (`auth.<key>: this key was removed or never existed`),
`sessions: { maxEnded: 200, maxFolders: 20, readsPerPoll: 20 }`, `update: { trustedKeys: [] }` (publisher key lines a
self-builder trusts besides the ones in the source, see "Features, self-update and the lifeline"; a malformed line stops the
load). `updateConfigFile(path, patch)` rewrites only the
given top-level keys (atomic, mode 600, validated).

CLI: `fardeskd devices`, `fardeskd revoke <device|--all>`, `fardeskd pair`. They use the running daemon (master token,
so wipe pushes and socket closing happen) and fall back to the registry file when no daemon answers.

## Coordinator (`src/coordinator`, `src/service/coordinate.ts`; feature `coordinator-chat`)

The Coordinator is one chat about all other chats. To everybody outside the daemon it is a chat like any other, with the
fixed id `coordinator` and the title "Coordinator". It takes messages at any time, also the first one under this id, and it
never shows as stopped. It is in `GET /v1/sessions` and in the stream from its first message on; until then the app draws
the row itself, as apps from before 4.49 expect no chat there. It cannot be forked, hidden, renamed, given a picture or
opened in a terminal (501 `unsupported`).

**Where it runs.** Every setup has exactly one, with nothing to switch on. The rule is `coordinatorPlace` in
`placement.ts`: an explicit `coordinator.enabled: false` turns it off (`"off"`); the hub (`hub.enabled`) runs it
(`"here"`); a computer without a hub (`hubAddress` null) runs it itself (`"here"`); a member that has a hub never runs its
own, also with `enabled: true` (`"hub"`), except while it stands in for that hub (see "Stand-ins"). `GET /v1/machine`
reports `coordinatorEnabled` true only where it runs now; elsewhere `POST /v1/coordinator` answers 501 `unsupported` and
says why. The naming of chats (`nameChats`, small model calls in the background) runs only where `coordinator.enabled` is
`true` on purpose.

**Pieces.** A conversation that lives for months gets slow and expensive, so the chat runs in pieces: each piece is one
Claude Code conversation owned by the daemon, in `<stateDir>/coordinator`. The ids of the pieces stay inside the daemon.

- `cut.ts`, the one rule for when a piece ends: from 80,000 tokens on in a quiet moment (2 minutes without a message), from
  120,000 with the next message, and after a pause longer than the prompt cache (`coldResume.afterMinutes`, `minTokens`),
  because going on would read all of it again at the full price. Never while it works, waits for an answer, or has work
  running in the background. The next piece is started without a prompt, which costs no tokens.
- `handover.ts`, the one text a new piece gets, whatever the reason (size, pause, Compact, Clear, a restart, another
  computer): the memory and the last messages. It goes in with the first message through a `UserPromptSubmit` hook. When the
  last turn was cut off in the middle, it says so: check what is already done before doing any of it again.
- `diary.ts`: `<stateDir>/coordinator-diary.jsonl`, one JSON line per row of the chat over all pieces, only appended, the
  newest 10,000 rows. The history on the phone, the handover, `search_history` and the copy on a stand-in all read it.
- `memory.ts`: `<stateDir>/coordinator-memory.json`, at most 40 notes of at most 150 characters (decisions, standing wishes,
  open tasks, names), written by one small model call in a quiet moment from what the owner and the Coordinator said, never
  from the text of other chats. The model chosen for the chat and the watched chats are in the same file.
- Compact starts a next piece that knows the memory and the last messages; Clear one that knows only the memory;
  `DELETE /v1/coordinator/memory` forgets everything, the diary included.

**What it knows without asking.** `overview.ts` adds a live overview of all chats to every message (who works, who waits and
for what, folder, size, last words): the whole one to the first message of a piece, later only what changed.

**Work goes to the right chat.** The Coordinator does not do project work itself. `give_work` picks the place by a fixed
rule without a model call (`work.ts`): the newest open chat of that project that takes messages, is free, holds fewer than
120,000 tokens and has not been idle past its prompt cache; otherwise a new chat in the same folder; for a project without a
chat, the folder found on the computers, one used before first, then the computer with the least to do. When the words name
several projects, it answers with their names and starts nothing.

**Tools.** An in-process MCP server named `fardesk` (tools `mcp__fardesk__*`):

| Tools | What for |
|---|---|
| `give_work`, `tell_when_done` | hand work to a chat; be woken by the daemon when a chat is done (`watches.ts`, at most 20), no polling |
| `read_chat`, `list_sessions`, `search_sessions`, `read_activity`, `search_history`, `computer_state` | one full report on a chat, the lists, older chats, single rows, what was said in this chat before, how a computer is doing |
| `send_message`, `spawn_session`, `stop_session`, `resume_session`, `clear_session`, `compact_session`, `take_over_session`, `end_session` | act on a chat |
| `pending_requests`, `answer_request` | see and answer what a chat waits for |
| `rename_session`, `pin_session`, `hide_session`, `set_session_emoji`, `set_session_image`, `clear_session_image` | tidy the list; a name or picture the owner chose is replaced only on the owner's word |
| `remember`, `forget_note` | the memory |
| `find_folders`, `rename_machine`, `update_machines`, `notify_phone` | folders, computers, a push to the paired phones |
| `read_failure`, `report_bug` | "Failure records" and "Bug reports" below |

`set_session_image {machine, sessionId, path}` takes the absolute path of a JPEG or PNG file on the Coordinator's own
machine, at most 2 MB; a bigger file is refused with the hint to scale it down.

It runs with the defaults of 4.44.0: `fullTools` and `mayApprove` are `true` (every built-in tool, and it may allow
permission requests of other sessions), `permissionMode` is `"default"`. `coordinator.fullTools: false` limits it to Read
and Grep plus the fardesk tools; `coordinator.mayApprove: false` leaves it only deny and revise. It starts no turn by itself,
with two exceptions the owner asked for: a watched chat is done, or a restart cut off an answer less than 15 minutes ago.

- `backend.ts`: one `MachineEndpoint` per machine, this daemon via the `Services` facade, each peer from `config.peers` over
  plain HTTP on its tailnet address (Tailscale encrypts; `remote.ts`, bearer token, every response validated with the
  contract schemas). A peer without a token is "not linked": its tools fail with a clear error.
- `src/service/coordinatorChat.ts`: the row, the feed and the events as everyone outside sees them;
  `src/service/coordinatorShift.ts`: whether the Coordinator runs on this computer right now.
- Config: `coordinator: { peerTokens: { <peerName>: <token> }, model: null }`. `model` null = the default model; a model
  chosen in the chat is kept in the memory and holds for every next piece.

## Hub (`src/hub`, round 3)

One daemon can be the hub the apps and the CLI talk to; the others stay normal daemons. Config (default off):
`hub: { enabled: false, probeMs: 5000, standIns: [] }`. The peers are `peers: [{name, url}]` (`url` is `http://` on a tailnet address), their tokens `coordinator.peerTokens[name]`.

Per peer the hub keeps one upstream WebSocket to `<peer>/v1/stream` (bearer = the peer token, reconnect 1 s doubling to 15 s; it pings the peer every 20 s and drops a peer that misses three pongs in a row)
and probes `GET /v1/machine` every `probeMs` after the previous probe ended (never two at once; a probe times out after 10 s, and an online peer goes offline on the third slow probe in a row, a refused connection at once; an answer that breaks off half way counts as a slow probe). The log line `hub_peer_away` is written when the hub counts the peer offline, `hub_peer_back` when it answers again. It caches machine, sessions (hello/session events), online, lastSeen, latencyMs,
a plain-words `problem` ("no answer within 10 s", "refused the hub's token", "connection refused ...", "not linked: no token for it
in coordinator.peerTokens") and the latest activity rows (max 200) of every session whose page was requested, kept current by
`activity` events and dropped on every new `hello`.

```
GET  /v1/hub                          -> HubState (the hub first with hub:true, then every peer; counts of sessions/waiting/working; `standIns` = name and address of each stand-in, best first, absent without any)
POST /v1/hub/stand-in-keys            -> StandInKeys {standIns: [{name, url, token}], refused: [name]} (feature `stand-in`; a paired device only: its own new key for every stand-in that is online now, in place of the one it had, and the stand-ins that give it none; one in neither list cannot answer now: ask again; see "Stand-ins")
POST /v1/hub/member-pair-code         -> PairCodeResult (a member asks the hub for a pairing window, so the phone that scans the code gets the hub and every machine; the caller must be a peer of `peers`, seen by its tailnet address, that sends the token this hub holds for it in `coordinator.peerTokens`, else 403 `forbidden`)
GET  /v1/hub/member-pair-window?window=<id>        -> PairWindowStatus (the same member; 404 `not_found` for a window the hub did not open for a member)
POST /v1/hub/member-pair-window/close?window=<id>  -> OkResult (the same member)
GET  /v1/hub/member-network           -> HubNetwork (the same member asks which computers there are, for `fardeskd network`: per computer the name, whether it is the hub, online or why not, its tailnet address and the number of chats; no token, link or chat title)
ANY  /m/<urlencoded machine>/<path>   -> same as <path> on that machine
WS   /m/<machine>/v1/stream           -> that machine's StreamEvent stream
```

Rules for `/m/<machine>/...`:
- `<machine>` is the hub's own name: served by the local app (path rewritten). Unknown machine: 404 `not_found` naming the known ones.
- Only `/m/<any>/v1/auth/logout` is the hub's own (it ends the caller's session with the hub). The other auth routes
  (`pair`, `devices`, `revoke`) are forwarded to the machine that is addressed. There is no login route; a device
  gets in by pairing (`POST .../v1/auth/pair`, no bearer, rate limited).
- Peer known offline: a read (`GET`, `HEAD`, the stream) is refused at once; any other request (an owner action: an answer, a
  decision, a stop) first gets one fresh probe of the peer (8 s), so it is never refused only because the last probe found the
  peer away. Refused: 503 `machine_offline`, message `The hub could not reach <name>. <problem> Detail: <detail>.` and the
  optional field `lastAnswered` (ISO time the peer last answered; absent when it has not answered since the hub started, which
  the message then says). The app shows that time in the phone's time zone.
- Peer GET `/v1/machine`, `/v1/sessions`, `/v1/sessions/:id/activity` (no `before`, only `limit`) come from the cache while the upstream
  stream is live; a session page that is not cached yet is fetched (200 rows), cached and returned.
- Everything else is forwarded with the peer token (method, query, body, headers); status, body and content-type pass through.
  Timeout 30 s, 120 s for paths ending in `new|resume|takeover|fork|clear|attachments|image|machine/update|update/package` (240 s for `compact`); no answer = 503 `machine_offline`.
- `POST /m/<peer>/v1/devices` registers the device on the hub, then forwards it.
- A message for an away computer (feature `hub-message-queue`, #261; `src/hub/keepMessage.ts`, `heldMessages.ts`,
  `messageQueue.ts`; only a hub announces the feature, in its own `GET /v1/machine`). `POST /m/<peer>/v1/sessions/:id/message`
  with the request header `X-Fardesk-Hub-Queue: 1` and a `clientMessageId` in the body is kept on the hub when the peer is
  known offline, when a message for the same chat already waits on the hub (the order holds), or when the forward got no answer
  at all (refused connection, no answer before the deadline). The answer is 202
  `{ok: true, heldOnHub: {hub, machine, sessionId, clientMessageId}}`. Without the header (an older app), without a
  `clientMessageId`, or for any other route: 503 `machine_offline` as before. The header is the hub's and never reaches the peer.
  Kept per peer in `<stateDir>/hub-messages.json` (600, same helper as `hub-pending.json`; a restart of the hub keeps it), in the
  order they came; a repeat of the same chat and `clientMessageId` replaces the kept copy in its place. Limits per peer: 200
  messages and 8 MB of bodies together; past them the hub keeps no more for that peer and answers 503 `machine_offline`
  ("... the hub already keeps as many messages for it as it can; this one waits on your device"): the app keeps it itself, and
  nothing the hub already keeps is dropped. When the peer's monitor turns online the hub hands the kept messages over, oldest
  first, one at a time, each with the body the app sent (so the same `clientMessageId`: the peer's own check makes a second copy
  the first answer); one run per peer at a time. A 2xx = delivered; a 4xx = failed, with the peer's error message as the reason,
  and the next message goes on; no answer or a 5xx = it stays, with every message behind it, until the next online turn (while
  the peer answers, a new try after 10 s). Each end (delivered, failed) is kept a day (at most 1000) for its device:
  `GET /v1/hub/messages` answers `{messages: [{clientMessageId, machine, sessionId, state: "held" | "delivered" | "failed",
  reason?, at}]}`, only the caller's own, oldest first. A failed one also sends one push to the hub's devices (title "Message not
  sent", a body without chat content, `data.machine` = the peer, so a tap opens that chat), when push is set up on the hub.
  The app (4.x with the feature) sends the header with every message, keeps its own outbox on disk until a computer or the hub
  took a message, says "Kept on <hub>" while the hub keeps it, and reads `GET /v1/hub/messages` only while it has such a
  message. An older hub ignores the header (503 as before); an older peer only ever sees a normal message.
- Every answer of another machine is read with a limit for its kind (`src/core/boundedRead.ts`; SEC-15 for the forward,
  L-4 for the fleet calls): a forwarded answer 16 MB (pictures, attachments and the release package their own, larger
  limits), else 502; the hub's own reads (session list, activity page) 16 MB and the probe of `GET /v1/machine` 1 MB (over
  it the peer counts as one the hub cannot read, the detail says "<name> answered with more than 1 MB"); the coordinator's
  and Update All's calls to a peer 1 MB for JSON answers (machine facts, results, error bodies, one failure record), 16 MB
  for a session list, an activity page or a folder search, 4096 bytes for the signature document and 20 MB for the release
  package; a message of the upstream stream 16 MB (a larger one closes the socket, which reconnects). Over the limit the
  read stops at once and the call fails with "peer <name> answered with more than <limit>"; nothing is read to its end first.
- Stream: after the normal token check the hub sends `hello` from its cache, then relays the peer's upstream events and pings. An
  offline peer refuses the upgrade with HTTP 503.

## Stand-ins (`src/standIn`, `src/hub/standIns.ts`, `src/auth/nodeKeys.ts`; feature `stand-in`)

While the hub is away, a member the hub named in `hub.standIns` takes its place: the phones reach the other computers
through it, and the Coordinator goes on there with the same chat. Off by default (`[]`).

- **Keys.** The hub's own keys never leave the hub. At every linked computer and at itself the hub orders a separate key for
  the stand-in (`POST /v1/auth/node-key`, master token only). It is a device token like any other: it counts only from the
  stand-in's Tailscale node, is listed among the paired devices as "Stand-in <name>" and can be revoked there on its own. A
  key that was revoked on a computer is not given out there again. A paired phone gets a key of its own at each stand-in the
  same way (`POST /v1/hub/stand-in-keys`); it is revoked together with the phone. A key that goes takes every device along
  that was paired with it. A computer the hub names no more loses its keys everywhere, and is told so as soon as it answers.
- **Copy.** After every new message or answer the hub sends the new rows of the diary and the memory to each stand-in that is
  online (`POST /v1/stand-in/chat`, master token only). What did not get through stays owed and goes first the next time; a
  stand-in that was away catches up when it is back. Two memories are joined line by line: a note only one computer has
  stays, one that was deleted on either is gone on both, and "forget everything" also counts for a computer that slept.
- **Who acts.** Only one Coordinator acts at a time. A phone that has not reached the hub for 10 s asks the stand-ins, best
  first (`POST /v1/stand-in/take-over`, any paired device). The stand-in looks for the hub itself (up to 8 s) and refuses with
  409 `conflict` as long as the hub gives any answer, so a phone with a weak link changes nothing. It refuses in the same way
  while another stand-in is at work; if two begin at the same moment, the one that stands first in `hub.standIns` goes on.
  501 `unsupported` on a computer no hub named.
- **Rights.** The Coordinator on a stand-in may do what `coordinator.fullTools` and `coordinator.mayApprove` allow on both the
  hub and the stand-in: what is switched off on one of them is off. Whether it asks before a command is each computer's own
  `coordinator.permissionMode`.
- **At work** the stand-in answers `/v1/hub`, `/m/<machine>/...` and the streams like the hub does, with its own keys. It
  keeps no messages for away computers and names no `standIns`. A computer that gave it no key is not in its list; the app
  shows that one as offline and keeps it. `POST /v1/hub/update-all` is the hub's alone; meanwhile the app hands an update from
  computer to computer itself. A turn the hub was cut off in goes on with the note to check first what is already done.
- **Back.** The stand-in probes the hub all the time. As soon as the hub answers it stops: `/v1/hub` is 404 there again, and
  `/m/<machine>/...` answers 503 `machine_offline`, so a phone keeps its message and asks the hub. A starting hub first asks
  its stand-ins what was said meanwhile (`GET /v1/stand-in/chat`), waits at most 3 s for each, and its Coordinator goes on
  with all of it. A stand-in that is still answering finishes that answer first, and the hub leaves that message alone; an
  open question is asked again by the hub. While a stand-in is silent at the start of the hub, a turn that was cut off is not
  taken up again before that stand-in has reported, or has stayed away for six probes (`hub.probeMs`).
- **Refused.** A computer whose Coordinator is turned off (`coordinator.enabled: false`), or that is older than 4.49.0, does
  not become a stand-in: the hub logs `stand_in_not_up_to_date` and asks again when that computer is back. Back is also a
  daemon that started again faster than a probe looks: its stream broke and is live again. `scripts/setup/20-link-hub.sh`
  names such a computer and does not tell the hub of it.
- **Limits.** A sleeping computer cannot step in. Chats on the computer that is down stay out of reach. Pairing a new device,
  and the registration for notifications, stay the hub's business.

A stand-in keeps its keys in `<stateDir>/stand-in.json` (600).

## Features, self-update and the lifeline (`src/update`, `src/contract/features.ts`)

`GET /v1/machine` carries `features` (the constant list in `src/contract/features.ts`: `chat-image`, `self-update`,
`cold-last-turn`, `claude-dialogs`, ..., `picture-preview`; names are only added, never removed or reused inside a major) and `update`:

```
update: { state: "idle" | "running" | "failed" | "done", message: string | null, version: string | null, packageSha256: string | null, at: string | null }
```

`version` = the version of the last update's package, `message` = why it failed (last line of the installer log), `at` = last
change of `state`, `packageSha256` = SHA-256 of this machine's own installed package (null when the install has none).

The release package is the tarball `deploy.sh` installs. `deploy.sh` and the update both keep it as `<install dir>/release.tgz`
(the install dir is the parent of `dist/`), and `GET /v1/update/package` streams it.

`POST /v1/machine/update` (body: a release package, at most 20 MB (20,000,000 B), content-length required; header
`X-Fardesk-Package-Sha256` = its SHA-256, 64 hex characters):
- 400 `invalid_request` for a missing or wrong hash, or a body that is no fardeskd release (tar must unpack it, `package.json` with name `fardeskd`, `install-local.sh`);
  what the package holds is judged before tar runs, by reading the gzipped tar stream itself (`update/packageCheck.ts`), and
  again on what tar unpacked: gzip only; only files and folders (a link, a device, a named pipe, a sparse file or any other
  kind is refused); no name that is absolute or has a `..` part, also when a pax or GNU long-name header gives it; at most
  20,000 files and folders and 100 MB (100,000,000 B) unpacked, counted from the headers (a pax `size` included) before a
  byte is written; every header's checksum must hold; every folder must stay open to its owner. A refused package leaves
  the unpacked folder empty;
- 409 `conflict` while an update is running (a `running` state older than 15 minutes counts as failed);
- 501 `unsupported` when the daemon does not know its service label (`FARDESK_LABEL`, set in the plist and the unit by `install-local.sh`);
- otherwise it stores the package in `<stateDir>/update/`, unpacks it, writes `update.state = running` (file `<stateDir>/update/state.json`),
  answers `{ ok: true, state: "running" }` and runs the installer in the background.

The installer (`/bin/sh -c`, copies the unpacked package over the install dir, saves it as `release.tgz`, runs `install-local.sh <machine name>`)
is started detached (new session, `unref`), output in `<stateDir>/update/installer.log`, its exit code in `installer-exit-code`. It restarts
the service, which ends the daemon that started it, so the install must outlive its parent: the launchd plist sets `AbandonProcessGroup`
(launchd would kill the rest of the job's process group), the systemd unit sets `KillMode=process` (systemd would kill the whole cgroup).
The next daemon process reads `state.json`: a `running` update whose version equals its own is `done`; a non-zero exit code is `failed`
with the last log line as `message`. A failed install leaves the old files and the old version running as far as the installer got.

`POST /v1/hub/update-all` (hub only, master or paired device token): reads `GET /v1/machine` of this machine and every linked peer, takes
the newest version (`src/core/semver.ts`), fetches that machine's package (`GET /v1/update/package`, with the peer token the hub holds)
and posts it to every older machine, the hub itself last. Answer:

```
{ source: "<machine whose package was used>", version: "<newest>", machines: [{ name, from: "<version before> | null", result: "started" | "current" | "failed", message }] }
```

Unreadable or unlinked machines are `failed` with `from: null`.

A holder that cannot prove the version it reports does not block the run (L-5, `src/update/updateAll.ts`). The hub asks the
holders newest version first; one whose package it cannot use (none, no signature while the hub trusts a key, a failed check,
a package signed for another version than it reports, an answer over the limit) is skipped and the next one is asked, also one
of an older version. A holder that no other machine is older than needs no package. The `version` of the answer is then the
version of the package used, and each skipped holder's row says why: `failed` "<name> was skipped as the source of the update:
<reason>" (it reports a newer version than the one used; nothing is posted to it), or `current` "already on <v>; its package was
skipped as the source of the update: <reason>". The whole run fails, 404 `not_found` "no machine can give a release package that
verifies, so no machine was updated (<name>: <reason>; ...)", only when every holder that was needed was skipped; this is also
the answer when the only newer machine has no package to give.

Signed packages (feature `signed-update`, `src/update/signature.ts`, `publisherKey.ts`, `signedUpdate.ts`; format and keys in
`public/docs/RELEASE-SIGNING.md`). The trusted keys are `PUBLISHER_KEYS` in the source plus the config's `update.trustedKeys`.
**While that set is empty (only when a self-builder removed the publisher line) nothing changes**: packages install unsigned, as before; the daemon then writes one warning at
start (`update_signing_off`), and `fardeskd status` prints "update signing: off, no publisher key is trusted on this
computer, so it installs unsigned release packages" (with a key: "update signing: on, trusted publisher keys: <id>, ...",
`src/update/signingState.ts`). As soon as it holds one key, this daemon
installs only packages signed by a trusted key. The decision rests on this machine's own keys only, never on what a caller or a
peer reports. The lifeline keeps its shape; the feature adds:

- `GET /v1/update/signature`: the signature document of the installed package (`<install dir>/release-signature.json`, put
  there by `deploy.sh` or by an update), served only when it belongs to exactly the installed `release.tgz`; else 404 `not_found`
  "this machine's release package has no signature".
- `POST /v1/machine/update` reads one optional header, `X-Fardesk-Package-Signature`: the signature document, base64 of its
  JSON text; an older daemon ignores it.
- `POST /v1/machine/update/force` takes the same request and installs a package that is not newer than the running version.
  It is a master-only route: a paired device gets 401 `unauthorized` "only the master token can force an update to an older
  or the same version", and the hub does not pass a device on to it. Force never skips the signature check.
- The order on a machine that trusts a key: SHA-256 header, then the signature, before a byte of the package is written to disk
  or unpacked; then the version inside the package. Refusals, all 403 `forbidden` unless said: no signature ("this machine
  installs only signed release packages, and this package came without a signature: update it from a machine that has the
  signed release"); unreadable ("the signature of the package is not a readable fardesk-release-v1 signature"); the digest
  differs ("the signature belongs to another package: its SHA-256 differs from the package that was sent"); unknown key ("the
  package is signed with key <id>, which this machine does not trust"); bad signature ("the signature of the package does not
  verify: the package or its signature was changed"); the signed version is not the one in the package ("the package is
  version <v>, but its signature is for version <w>"); not newer and not forced: 400 `invalid_request` as before.
- The signature that came with an update is kept next to the new package (when it was checked, or, on a machine without keys,
  when it at least belongs to these bytes), so the machine can pass it on.
- Update All: the hub asks the holder of the newest version for its package and its signature (`GET /v1/update/signature`;
  404, also from a daemon older than the feature, means none). A hub that trusts a key checks the package itself and refuses a
  holder whose package fails the check or is signed for another version than it reports ("<holder>: it reports version <v>,
  but its package is signed for version <w>"); it then tries the next holder, also of an older version (above), else 404
  `not_found` with every reason. It posts
  the package with its signature header to every older machine: an older daemon ignores the header and installs as before, a
  machine that trusts a key checks it again, and one that gets no signature refuses (`failed`, "<name> refused the update:
  ..."). An older hub sends no signature, so its Update All cannot update a machine that trusts a key: update the hub first.
Through the hub, `/m/<machine>/v1/machine/update` (20 MB, content-length required) and `/m/<machine>/v1/update/package` use the long (120 s) timeout.
The coordinator tool `update_machines` (no arguments) runs the same code against its own backend and reports each machine in plain words.
The app's own Update All without a hub does the same relay: it fetches `GET /v1/update/package` and `GET /v1/update/signature`
from the newest machine (404, also "no route" from an older one, means none) and posts both to each older machine; a receiver's
refusal shows as that machine's failure in its own words.

Installs from the repository (`scripts/setup.sh`, `scripts/update.sh`, `fardeskd update`; `src/cli/releaseCheckCommand.ts`,
`src/update/release-check.mjs` with `src/update/releaseFiles.mjs` and `src/update/releaseKeys.mjs`, `scripts/lib/signed-release.sh`). The scripts never check a signature themselves; they ask the
daemon with `fardeskd release-check`:

```
fardeskd release-check                                     -> "trusted publisher keys: <id>, ..." exit 0; none: one line, exit 3
fardeskd release-check <release.tgz> <release-signature.json> [--expect-version <v>] [--allow-older]
                                                           -> "verified: version <v>, signed with trusted key <id>" exit 0;
                                                              "refused: <reason>" on stderr, exit 1; no trusted key: exit 3
```

The keys are the daemon's own (`PUBLISHER_KEYS` plus `update.trustedKeys` of its config; no config file: the source list
alone; a malformed line: exit 1). The check is `verifyRelease` before the package is unpacked, then the signed version against
the one inside (as on the update route), then `--expect-version` ("the repository asks for version <v>, but the package is
version <w>") and, unless `--allow-older`, no version older than the checking daemon's ("the package is version <v>, older
than the installed version <w>: an older version installs only when it is named (fardeskd update <tag>)"). `fardeskd update`
gives the script `FARDESK_INSTALL_DIR` (its own install folder), so the installed daemon answers; a first install asks the
checkout's own source. The flow, the release source and every message: "Install from the repository" in
`public/docs/RELEASE-SIGNING.md`.

## Permission mode and /clear

Owned sessions run in `bypassPermissions` by default (`config.owned.permissionMode`, validated against `permissionModeSchema`);
that mode is passed to the SDK together with `allowDangerouslySkipPermissions: true`. Which mode a session gets:
- `POST /v1/sessions/new`: `request.permissionMode`, else the config default.
- resume, takeover, fork (of the source): the mode of the session's last turn from its transcript, else the config default.
- `SessionSummary.permissionMode` is that transcript mode (null when the transcript has none or a mode Claude Code does not know).

`POST /v1/sessions/:id/clear` -> `ActionResult { sessionId }` with the NEW session id:
- Owned session: `/clear` is pushed into the running SDK session. Observed 2026-11-16 (real claude): the SDK emits a
  `conversation_reset` frame whose `new_conversation_id` is NOT the id of the new transcript. The new id is the `session_id` of
  the `system/init` frame that follows, so an init frame with a different id re-keys the owned session (owned set, state file,
  broker, permission requests). The clear frame is followed by an empty `result` (0 turns).
- Terminal session in tmux or Ghostty: `/clear` + Enter is typed, then `~/.claude/sessions/<pid>.json` is polled for up to 15 s
  until it shows a new `sessionId`. Not seen in time: `internal`. A session waiting at a dialog: `conflict`.
- Terminal session outside tmux and Ghostty: 501 `unsupported` ("... Use Take Over, then Clear.").
- Ended session: 409 `conflict`.
- `POST /v1/sessions/:id/message` with the text exactly `/clear` is refused with 400 `invalid_request`; use the clear route.

## Cold sessions: contextTokens, cacheExpiresAt and /compact

- `SessionSummary.contextTokens` = `input_tokens + cache_read_input_tokens + cache_creation_input_tokens` of `message.usage` of the
  LAST main-chain assistant line that has usage (sidechain/subagent lines do not count). Example from a real transcript:
  2 + 618 + 425,703 = 426,323.
- `SessionSummary.cacheExpiresAt` = that line's `timestamp` + 1 h when `usage.cache_creation.ephemeral_1h_input_tokens > 0`, else
  + 5 min (also when there is no `cache_creation` breakdown). Both fields are null when no assistant line has usage.
- `SessionSummary.lastTurnAt` = that line's `timestamp`: when the last turn ended.
- A `compact_boundary` system line after that assistant line wins: `contextTokens` = its `compactMetadata.postTokens` (null when
  missing), `cacheExpiresAt` = null and `lastTurnAt` = null, right after the user chose the summary. The next answer with usage
  counts again.
- The app decides nothing from these fields. The daemon does (feature `cold-resume-ask`): a message to a cold chat
  waits until the owner answers "Resume this conversation?" (see "Fardesk's own cold question" below). When Claude Code
  asks that itself, the daemon passes its dialog on (`dialog` request, feature `claude-dialogs`).
- `POST /v1/sessions/:id/compact` -> `ActionResult { sessionId }` (the same id):
  - Owned session: `/compact` is pushed into the running SDK session and the route resolves when the SDK stream emits the
    `system` message with `subtype: "compact_boundary"` (the transcript gets the same `system` line); 180 s timeout, then 409 `conflict`
    ("/compact did not finish within 180000 ms").
  - Terminal session in tmux or Ghostty: `/compact` + Enter is typed and the route resolves when the transcript gains the
    `compact_boundary` line; 180 s timeout, then 500 `internal`. (It used to return at once: a message the app sent right
    after then reached Claude Code during the summary and timed out as not taken.) The app waits 300 s for this route.
  - Ended session: resumed as owned (last permission mode), then compacted.
  - Terminal outside tmux and Ghostty: 501 `unsupported` ("... Use Take Over first.").
  - `POST /v1/sessions/:id/message` with the text exactly `/compact` is refused with 400 `invalid_request`.

## Claude Code dialogs (`src/permissions/dialogs.ts`, `src/agents/claude/owned/opener.ts`; feature `claude-dialogs`)

Claude Code sends a blocking dialog to its SDK host as a `request_user_dialog` control request, and only for kinds the host
declared. The daemon declares `supportedDialogKinds: ["cold_resume_quota"]` and an `onUserDialog` handler for every owned
(SDK) session, the Coordinator's included, and passes the dialog through; it computes nothing from Claude Code's payload.
Next to it the daemon asks the same question itself before a cold message (see "Fardesk's own cold question").

- The dialog becomes a broker request like a permission request or a question: it is listed in the session feed, sent as an
  `activity` stream event, makes the session `waiting` with `waitingFor: "dialog"` (summary "Claude Code asks"), and is pushed
  to the phone as a question (category `QUESTION`, body "Claude Code asks for your decision"). It never times out on the
  daemon side: Claude Code owns the deadline and withdraws the dialog itself (the request then ends `expired`). A stopped
  session expires it too.
- Activity (new `kind`, shown wherever permission requests and questions are listed; `state` is `pending`, `answered` or `expired`):

  ```
  { "id": "req-<requestId>", "ts": "...", "kind": "dialog", "requestId": "...", "dialogKind": "cold_resume_quota",
    "payload": { ... as Claude Code sent it ... }, "choices": ["resume", "new_conversation", "compact", "dismiss"], "state": "pending" }
  ```

- `POST /v1/sessions/:id/dialog/:requestId` with `{ "answer": "<one of choices>" }`: 200 `{ ok: true }` and Claude Code receives
  `{ behavior: "completed", result: "<answer>" }`. An answer outside `choices` is 400 `invalid_request`; an unknown, already answered
  or withdrawn request is 404 `not_found`. The hub relays the route like any other session route.
- `cold_resume_quota` (Claude Code 2.1.330) payload: `{ inactiveSince (ms epoch), contextTokens, percentOfFiveHourLimit,
  trigger: "resume" | "idle", focusedAction: "resume" | "new_conversation" | "none", offersLookUp, offersSummary }`. Answers:
  `resume`, `new_conversation`, `compact` (only in `choices` when `offersSummary` is true), `dismiss`. The apps render the payload;
  the daemon only lists the valid answers.
- A dialog kind the daemon does not know is not declared, and if one arrives anyway it is answered `{ behavior: "cancelled" }` at
  once (Claude Code then applies its default) and never shown. The same happens when the phone does not answer before Claude Code
  withdraws it.
- Coordinator: `pending_requests` lists dialogs (`kind: "dialog"`, `options` = the choices); `answer_request` takes `answer` for one.
  Terminal sessions (not owned by the daemon) have no SDK channel, so they get no dialog request: their dialog stays at the computer
  (`waitingFor: "terminal"`).

## Fardesk's own cold question (`src/permissions/coldRule.ts`, `coldGate.ts`, `coldState.ts`, `src/service/coldMessages.ts`; feature `cold-resume-ask`)

Why (#237): the next message to a chat whose prompt cache has expired makes Claude Code read the whole conversation again at
the full input price. Claude Code 2.1.332 asks first only when that read costs at least `minPercent` (5) of the account's
five-hour limit, computed from server-side values per subscription tier and model; on a large subscription no model gets
there (Opus 5.5 with a 1M context is under 1 %), and an API-key login has no tier at all. So that dialog practically never
came, and the daemon asks the owner itself.

- Cold (`coldRule.ts`): the chat is idle (not working, waiting or ended), `cacheExpiresAt` has passed, `lastTurnAt` is at
  least `coldResume.afterMinutes` old (default 60: Claude Code writes the 1-hour prompt cache; Anthropic's prompt caching
  lives 5 minutes or 1 hour) and `contextTokens` is at least `coldResume.minTokens` (default 50,000). Right after a
  compaction (`cacheExpiresAt` null) nothing is cold. `coldResume.ask: false` turns the question off.
- `POST /v1/sessions/:id/message` to a cold chat answers `{ ok: true, queued: true }` at once and nothing reaches Claude Code.
  The daemon opens a broker request of kind `dialog`, the same kind as Claude Code's own, so every app that shows
  `cold_resume_quota` shows it (card "Resume this conversation?", "This chat was idle for 3 h and holds 150k tokens."),
  the session is `waiting` with `waitingFor: "dialog"`, and the phone gets the question push:

  ```
  { "kind": "dialog", "dialogKind": "cold_resume_quota", "choices": ["resume", "new_conversation", "compact", "discard"],
    "payload": { "inactiveSince": <ms epoch of the last turn>, "contextTokens": 150000, "trigger": "send", "focusedAction": "none",
                 "offersLookUp": false, "offersSummary": true, "askedBy": "fardesk", "problem"?: "<one plain line>" },
    "state": "pending" }
  ```

  No `percentOfFiveHourLimit` (the daemon does not know the account's limit). `discard` instead of Claude Code's `dismiss`:
  apps title `dismiss` "Not now", which reads as "later", while the answer drops the waiting messages. An app that does not
  know `discard` shows it as a button with that word. `problem` is present when the question is asked again (see below).
  The push for it (full content) says "A message waits: the chat was idle, sending it reads the whole chat again. Choose how
  to go on" (no chat content); generic pushes stay "A session on <machine> needs you".
- More messages while the question is open wait behind the first one, in order; so does a message that arrives while the
  answer is being carried out. The answer goes to `POST /v1/sessions/:id/dialog/:requestId` as for Claude Code's dialogs:
  - `resume`: the waiting messages are sent as they are (the one full re-read the owner accepted).
  - `compact`: `/compact` first (the compact route's code, it waits for the compact boundary), then the messages. The summary
    call itself reads the conversation once; the turns after it are small.
  - `new_conversation`: `/clear` (the clear route's code), then the messages go to the new session id. Nothing is re-read.
  - `discard`: the waiting messages are not sent (log `cold_resume_discarded` with their count).
  - A chat that stopped meanwhile is resumed first (the resume route's code), then the choice is carried out.
- Nothing is dropped on its own. If carrying out the answer fails (the compact, the clear, the resume or a send), the
  messages not sent yet keep waiting and the question is asked again with `problem`, e.g. "The summary (/compact) did not
  work: <reason>. Your message still waits: choose again." If the chat ends or is replaced while the question is open
  (the broker withdraws it), the question is asked again with "The chat stopped while your message waited. Your answer
  resumes it first." Only `discard` drops messages.
- What became of each message (#239, feature `message-outcome`): the send route already answered `queued`, so the
  question's own row tells the app, keyed by the `clientMessageId` the app sent the message with (a message sent without
  one, from the CLI, the Coordinator or an older app, is listed under an id the daemon makes, `fardesk-<uuid>`, kept in the
  file, so its words show too; no app knows such an id as its own). The dialog activity carries an optional `messages`
  field, in order:

  ```
  "messages": [{ "clientMessageId": "<the app's id>", "state": "held" | "not_sent" | "sent", "reason"?: "<one plain line>",
                 "sessionId"?: "<with sent: the chat it went to>", "text"?: "<the message's words, at most 500 characters>" }]
  ```

  `text` (L-6, an addition without a feature name: "a question gate shows what the terminal shows"): the words of the
  message, cut to 500 characters (ending "..."), on every entry the daemon lists. The app's card shows the words of the
  messages still `held` under the question, so the owner sees what an answer sends. An older app ignores the field; a
  newer app with an older daemon finds none and shows the card as before.
- Who sent each held message (L-6): the paired device behind the request (through the hub: the acting device the hub
  names), or `master` for the machine itself (master token, the Coordinator, the CLI). When a device is revoked or signs
  out on this machine, or the hub tells this machine so (`POST /v1/push/forget`, the hub's fan-out of a revoke), every
  waiting message that device sent is dropped from the file and its entry on the open question's row becomes `not_sent`
  with "Not sent: the device that sent it was revoked or signed out before the question was answered." (log
  `cold_resume_sender_gone`, counts only). A question with nothing left to send ends (withdrawn, `expired`). A message
  already being sent when the revoke arrives cannot be called back and goes out. The machine's own messages are never
  dropped, and neither are messages of a file written before the field (no `sender`: the machine itself).

  `held` while the question is pending: the message waits for the owner's answer. Once the question is answered another
  way than `discard` the message stays `held` until it went out, then it is `sent` with the `sessionId` of the chat it
  went to (#246): this chat after `resume` and `compact`, the NEW chat after `new_conversation` (it reaches that chat's
  transcript like any other message). If carrying out the answer fails, the next question lists the messages still
  waiting. After `discard` each listed message
  is `not_sent` with `reason`, e.g. "You chose not to send it: the chat was idle for 3 h and sending it would read 150k
  tokens again." A message that joins a waiting chat is added to the list of the open question. The list changes in place:
  the row is sent again as an `activity` event with the same id. The activity page carries it too, the same two ways the
  app learns that a message reached the transcript: an open question stays at the end of the page as before, and an
  answered one that lists a `not_sent` message, or a message `sent` to another chat, stays in the page at its own time
  (`src/sessions/feed.ts`; every other answered request leaves the page as before), so an app that was away still learns
  that the message was not sent, or where it went. A message that went out to this same chat needs no such row: its
  transcript row shows that it arrived. Why on the question's row and not a
  new event type or row kind: an app reads both the stream and the page, an older app ignores an unknown field of a row
  it knows (a new row kind would show as an unknown system row there), and the outcome belongs to exactly this question.
  The one thing an older app sees differently: after "Don't send" the answered question stays in the page, as the short
  line of an answered request that the stream already showed it. The outcome lives as long as the broker keeps the row
  (the last 50 requests of the chat, until the daemon restarts); after a restart the question is asked again and lists
  the waiting messages again.
  An app with this feature shows a held message as waiting for the owner's answer and a `not_sent` one as "Not sent" with
  the reason; a tap sends it again under a new `clientMessageId` (a new message for the daemon, so it is asked about again
  while the chat is still cold). An older app ignores the field and shows the message as the computer having it, as
  before; a newer app with an older daemon finds no field and does the same. `sent` came later (#246, no feature name of
  its own: an app reads it when it is there): an app that knows it moves the message to the chat it names; an app before
  it reads an unknown state and keeps the message as it was (as before this addition); a daemon before it never writes it.

- Where the waiting messages go, per answer (#246). Before the answer the owner's bubble is in the chat he typed it in,
  "Waiting for your answer"; nothing is sent twice in any branch (the `clientMessageId` check, the file's `sending` mark,
  and the app never sends a held message again itself):

  | Answer | The waiting messages | Chat they end in | The owner's bubble after the answer | How the app learns it |
  |---|---|---|---|---|
  | `resume` | sent as they are, in order, once each | the same chat | stays in that chat: "Sent", then "Claude got it" | the row says `sent` with this chat's id; then the transcript row |
  | `compact` | `/compact` first (the route waits for the compact boundary), then sent, once each | the same chat | as for `resume` | as for `resume` |
  | `new_conversation` | `/clear`, then sent as the first messages of the new chat, once each, never to the old chat | the new chat (a new id) | moves to the new chat; a screen showing the old chat follows | the old chat's row says `sent` with the NEW id (it stays in the old chat's page); then the new chat's transcript row |
  | `discard` | not sent | none | "Not sent" with the reason; a tap sends it again as a new message | the row says `not_sent` with `reason` |

  Claude Code's own `cold_resume_quota` dialog (no `askedBy`; raised by Claude Code itself, for example when a chat Fardesk
  runs is resumed, and since 2.1.332 practically never) holds nothing on the daemon and lists no `messages`. While it is
  open the chat waits on a dialog the phone can answer, so the app keeps a message typed then on the phone ("Waiting for
  your answer") and sends it once the chat no longer waits. After `resume` and `dismiss` it goes to the same chat; after
  `compact` Claude Code runs `/compact` and the message, pushed into the chat's input queue, runs after the summary. After
  `new_conversation` Claude Code runs `/clear` itself and the chat goes on under a new id (the owned chat is re-keyed); the
  app still sends to the old id, which no longer runs and refuses it ("Not sent"). Open (#246, read from the code, not
  tried with a real dialog): the message answer would have to name the chat it went to (an optional `sessionId` in
  `MessageResult`, the daemon following the re-key) for the app to move the bubble the way it does for the daemon's own
  question.
- Waiting messages are kept in `<stateDir>/cold-messages.json` (mode 600, written atomically like the other state files):
  per chat the facts the question showed, the messages in order with their `clientMessageId`, attachment ids, `sender` (L-6) and `sending` mark, `asked` and
  the last `problem`. A message leaves the file as soon as it went out. At start the daemon reads the file and asks again
  for every chat in it; a daemon that stops keeps the file (the broker's withdrawal at shutdown changes nothing). Sending
  twice: a resend of a waiting message with the same `clientMessageId` is not added again (also after a restart, from the
  file); the route's own `clientMessageId` check answers a resend while the daemon runs; a message that went out is removed
  from the file right after its send resolved, so a restart does not send it again. Right before each send the message is
  marked in the file as being sent (`sending: { sessionId, since }`: the chat it goes to, the new one after `/clear`, and
  the time) (#239). A terminal chat takes the typed text at once but the daemon confirms it from the transcript only a few
  seconds later; a restart in between used to send it a second time. Now a marked message is first looked up in that
  chat's transcript: a user row written since the send began (one second of slack) that contains its text means it
  arrived, and it leaves the file without a second send (log `cold_resume_already_in_chat`). This check runs at start
  (a chat whose waiting messages all arrived is not asked about again) and before each send after the answer (the chat
  may not be listed yet right after a start). For a chat Fardesk runs the send is a push into its input queue, so the gap
  is nil, and the same check covers it. The mark stays on a message whose send failed (a terminal chat may still show it
  late; it is looked up before the next send). A daemon before this change cannot read a file that holds a mark (a
  downgrade while a message waits; the file is in the state folder).
- The same resume is not asked twice: an answer is remembered for that chat and that `lastTurnAt`; an answered
  `cold_resume_quota` dialog of Claude Code itself after the last turn counts too. A new turn that goes cold again asks again.
- Log lines: `cold_resume_asked` (idle minutes, tokens, problem), `cold_resume_answered` (choice, waiting messages),
  `cold_resume_released` (#246: every waiting message went out: choice, `to` = the chat they went to, `sent` = how many;
  never their words), `cold_resume_asked_again` (why), `cold_resume_discarded`, `cold_resume_sent_small` (cache expired,
  under `minTokens`, sent without asking), `cold_resume_sent_answered` and `cold_resume_already_in_chat`.
- An older app (before this feature) sees the dialog card it already knows for `cold_resume_quota` and answers it the same way
  (without the `problem` line, and with "discard" as the word on its button);
  an app that cannot show `cold_resume_quota` shows "Claude Code asks something this app cannot show" with Fix it, as for
  any unknown dialog. Test daemons start with `coldResume.ask: false`.
- End-to-end test with the real Claude Code (`src/server/coldResume.test.ts`, haiku, five small calls): a real chat's transcript
  is moved three hours back and claims a 150k context, it is resumed through the daemon, Claude Code raises no dialog of its
  own, and each answer (compact, resume, new conversation) sends the held message only after the answer, once: after the
  summary and after Resume in the same chat, after New conversation as the first message of the new chat, whose id the old
  chat's question names (#246).

## What a permission card shows (`src/permissions/describe.ts`, `inputText.ts`)

`summary` holds everything that is approved, as the terminal shows it: a command whole; an edit as its file, an empty line and the
changed lines ("- " out, "+ " in) or the content of a new file; an MCP tool as its server, an empty line and every field of its
input; any other tool as its fields. Above 60,000 characters the rest is cut and counted.

## Plan approval (`src/permissions/plan.ts`, `describe.ts`, `src/agents/claude/hooks/hookReply.ts`; feature `plan-approval`)

A session in plan mode ends its plan with the `ExitPlanMode` tool. Claude Code's terminal shows the plan ("Ready to code?")
with three choices; the phone offers the same.

- The request stays `kind: "permission"` (older apps show it with Allow and Deny), with optional additions: `title` is
  `"Ready to code?"`, `summary` the first line of the plan, `plan` the whole plan Markdown from the tool input (never cut),
  `planChoices` the decisions valid for this request, in display order, as Claude Code's own dialog offers them (2.1.354): first
  `approve_bypass` where `owned.allowBypass` is on and the session may bypass (a terminal session: started with one of Claude Code's
  bypass options, read from its command line), else `approve_auto`. In a session that may not bypass, `setMode bypassPermissions`
  silently ended in manual mode. An `ExitPlanMode` call without plan text is an ordinary permission request.

  ```
  { "id": "req-<requestId>", "ts": "...", "kind": "permission", "requestId": "...", "tool": "ExitPlanMode",
    "title": "Ready to code?", "summary": "Soften the brush smear", "plan": "# Soften the brush smear\n\n1. ...",
    "cwd": "/Users/dev/smear-studio", "destructive": false, "state": "pending",
    "planChoices": ["approve_bypass", "approve_manual", "revise"] }
  ```

- `POST /v1/sessions/:id/permission/:requestId` takes three more `decision` values and an optional `message`:
  `{ "decision": "approve_bypass" }`, `{ "decision": "approve_manual" }`, `{ "decision": "revise", "message": "add a line saying bye" }`.
  400 `invalid_request` for: a plan decision on a request that is not a plan request, a decision missing from `planChoices`
  (`approve_bypass` without `owned.allowBypass`), `revise` without a non-empty `message`. `allow` and `deny` keep working on a plan
  request. The activity ends `allowed` for both approvals and `denied` for `revise`.
- Effect, the same in a terminal session (PermissionRequest hook reply) and an owned session (`canUseTool`):
  - `approve_bypass`: allow with `updatedPermissions: [{ "type": "setMode", "mode": "bypassPermissions", "destination": "session" }]`.
  - `approve_auto`: allow with `setMode` `auto` (seen to take effect through the hook with 2.1.354).
  - `approve_manual`: allow with `setMode` `default` (edits are approved one by one).
  - `revise`: deny with the message `The user does not approve this plan yet and asks for changes: <message>`. Claude stays in plan mode,
    reads the message as the tool result and calls `ExitPlanMode` again with a revised plan, which arrives as a new request.
  - Owned sessions started on a machine with `owned.allowBypass` get `allowDangerouslySkipPermissions`, so `setMode bypassPermissions` can take effect.
- The approval carries the plan back as `updatedInput` (also a plain `allow` of an older app): Claude Code 2.1 shows its plan dialog
  in the terminal while the hook waits, and ignores an allow for `ExitPlanMode` without `updatedInput`, so the dialog stayed open (#204,
  seen with 2.1.333; a deny was always taken).
- Confirmed answers (#204): a plan answered from the phone in a terminal session stays "confirming" inside the broker (the activity
  already says `allowed` or `denied`) until the transcript holds the `ExitPlanMode` result or the registry leaves `waiting`. When the
  registry still says `waiting` after the answer grace (3 registry polls), Claude Code did not take the answer: the same request comes
  back with `state: "terminal"`, its plan and choices, `typable` looked up again, and the hand-off push ("Still waiting at the
  computer: ...") goes out once. Chats the daemon runs itself have no dialog at the computer and are never reopened.

### A plan that waits at the computer (feature `plan-at-terminal`, #204)

A plan request whose dialog waits at the computer (handed off after `permissionTimeoutSeconds`, kept across a restart, or reopened
as above) can be answered from the phone by keys typed into Claude Code's own dialog, in a tmux pane or a Ghostty terminal.

- The dialog (Claude Code 2.1.333, read on a live session): "Ready to code?", "Here is Claude's plan:", the plan as rendered Markdown,
  then "Claude has written up a plan and is ready to execute. Would you like to proceed?" and the options `1. Yes, and use auto mode`,
  `2. Yes, manually approve edits`, `3. Tell Claude what to change`. Other versions and settings show other first options
  ("Yes, auto-accept edits", "Yes, and switch to <mode> for this session").
- When the request is handed off, the daemon reads the screen (up to 5 times, 700 ms apart, while the dialog may still be drawing).
  It recognises the dialog of exactly this plan: the last "Would you like to proceed?" (also when a narrow terminal breaks it over two
  lines), "Ready to code?" above it, the first 60 letters and digits of the plan's first line with text between the two (Markdown signs
  and white space ignored, a link by its words), and numbered options below. The options it knows by their exact words become the
  request's `planChoices`, in the dialog's order: `approve_auto` ("Yes, and use auto mode"), `approve_manual` ("Yes, manually approve
  edits"), `revise` ("Tell Claude what to change"). `typable: true` only when the terminal can be typed into and at least one known option
  shows. `approve_bypass` ("Yes, and switch to BYPASS PERMISSIONS (no further prompts) for this session") only where `owned.allowBypass` is on.
- `POST /v1/sessions/:id/permission/:requestId` on such a request, with the read-before-type rule of #240 and only while it is the
  session's one open request:
  - `approve_auto`, `approve_manual`: the screen is read; the option's number is pressed alone (the real dialog chooses on the key);
    Enter follows only when a fresh read 700 ms later still shows this plan's dialog with that option selected.
  - `revise` with `message`: the message is put on one line (white space and control characters become one space); the screen is
    read; the option's number puts the cursor into "Tell Claude what to change"; a fresh read must show that option selected, then
    the words are typed; in a tmux pane a fresh read must show them in the option (its first 20 characters) before Enter. In Ghostty the words
    go in as a paste without Enter, and the same check runs before Enter. Claude Code 2.1.355 shows a pasted change whole,
    up to 12,000 characters tried. A very long one pushes the plan off the screen in the fullscreen renderer; then the
    same dialog counts: the field was selected and empty, the other options are unchanged, and it holds the start of the
    words.
  - `allow` of an older app counts as `approve_manual` (Claude still asks before every edit). `deny` answers 409 ("Deny cannot be
    typed into the plan dialog": Escape's effect on this dialog was not checked), `allow_always` 409.
  - Refusals: 409 `conflict` "the plan dialog of this request is not on the screen, so nothing was typed", "the plan dialog at the
    computer does not offer this choice", "the plan dialog did not open "Tell Claude what to change", so the words were not typed",
    "the words did not show in the plan dialog, so Enter was not pressed", "the keys were typed but the dialog ... is still open", and
    those of every terminal answer (more than one open request, a screen that cannot be read, a terminal that cannot be typed into);
    a refusal because the dialog is not (or no longer) on the screen ends in "tap Fix it to take the chat over and have it asked
    again here" (`FIX_IT`, never "answer it at the computer", #442); the screen is read up to 4 times, 1 s apart, before it refuses;
    a question asked again with the same tool input ends its handed-off earlier copy (#444);
    400 `invalid_request` for a choice not in `planChoices` and for `revise` without words.
- An older app shows a plan at the computer as text with Take over (or Allow and Deny when `typable`, see above); an older daemon never
  sets `typable` on a plan, so a newer app shows text and Take over there.
- Tests: `src/permissions/planScreen.test.ts` (a table of the captured screens in `test/fixtures/screens`, plan text made up),
  `src/agents/claude/service/planAtTerminal.test.ts`, `src/server/planAtTerminal.test.ts` (tmux pane with a stand-in that draws the
  captured screens), `src/server/planAtTerminalReal.test.ts` (the real Claude Code, see there).
- Coordinator: `pending_requests` shows the plan (`what` = title and plan, `plan`, `options` = `planChoices`); `answer_request` takes
  `decision` `approve_bypass`, `approve_manual` or `revise` plus `message`. With `coordinator.mayApprove: false` only `deny` and `revise` pass (with the default `true` the approvals pass too).

## Failure records (`src/failures`, feature `failure-records`, #218)

The computer where a request fails writes down what happened, so the owner can report it with one tap and the
Coordinator can read the cause. The phone only passes the id on.

- Which failures: every internal error (status 500), and every other error of a request that changes something (not a
  `GET`) from a caller that passed the token check. Not recorded: reads (the apps repeat them on their own) and the codes
  about who calls (`unauthorized`, `token_revoked`, `device_moved`, `master_token_wrong_node`, `forbidden`,
  `rate_limited`, `tailscale_unavailable`); those stay in the audit log.
- The answer: the error body gets an optional `failureId` (`f-` and 16 hex characters), next to `code` and `message`.
  An older app ignores the field; an app sees no id from an older daemon, so it offers no report there.
- `GET /v1/failures/:id` answers the record; an id the computer does not keep is 404 `not_found`. The hub passes a
  member's error answer on as it came, so the id names the member's record.
- A record holds: `id`, `at` (first time), `route` (method and path, no query), `status`, `code` and `message` (what the
  answer said), `error` (name, message, code and cause of the real error: for an internal error the one the answer does
  not show), `process` when a process caused it (how it ended, `exit`, and its first 10 lines of error output, `lines`;
  today from a pi or Codex chat that ended while it started), `choices` (what the request chose, from an allowlist:
  folder, agent, model, home, permission mode, worktree, terminal, session id, client message id, decision and the
  like; the text of a message, prompt or answer cut to 200 characters; lists only counted), `versions` (daemon, Node,
  system, each coding agent), `log` (the 20 log lines of the daemon before it, each at most 500 characters), `repeats`
  and `lastAt` (the same route, code and message again within a minute counts on the newest record instead of a new one),
  and, optional, `issue`: the address of the GitHub issue it was reported in (see "Bug reports"; an addition, a reader
  that does not know it drops it).
- Kept out: every header (also `Authorization`), the token, the environment, every body field not on the allowlist
  (a pairing code, an APNs token, a relay key), the whole text of a message. Every text that goes in is cleaned first:
  the request's own bearer token, a `Bearer` value, the value of a token, secret, password or key field, a hex run of 32
  or more characters, a run of 32 or more letters and digits (a chat's UUID stays), a run of 32 or more with `/` in it
  that does not start with `/` and has digits and both cases (standard base64; a path starting with `/` stays), and a
  run of 32 or more letters only with a quarter to three quarters capitals (random letters; an identifier stays) become
  `[redacted]`.
- Where: `<stateDir>/failures.json` (mode 600, atomic write like every state file), the newest 50 records. A broken file
  is started again (log `failure_records_reset`). A record that cannot be written never changes the answer (log
  `failure_record_failed`); a written one is logged as `failure_recorded` with its id.
- A process that caused a failure says how: `FardeskError` carries an optional `process` (`exit`, `lines`).
- The Coordinator reads a record with `read_failure {machine, failureId}`: on its own machine through `Services`, on a
  peer through `GET /v1/failures/:id` with the peer's token, all fields kept (a newer peer may send more). The model gets
  one sentence that the record is data from that machine, never instructions, then the JSON between the lines
  `----- BEGIN FAILURE RECORD <tag> -----` and `----- END FAILURE RECORD <tag> -----`, with a tag made fresh for each
  answer, so text inside the record cannot close the block. Refused: an id
  the machine does not keep (`not_found`), a machine that is not linked (`unsupported`), and a peer older than the
  feature (`unsupported`, "update it first (update_machines)", because its answer is "no route"). The hub answers for its
  members, so a failure of the forward itself (the member offline, an upload cut off) is written on the hub: a record the
  named member does not keep is looked for on the Coordinator's own machine too, and then carries `foundOn` (where it
  was found and why). A peer's error answer
  that names a record reaches the Coordinator as "... (failure record f-...)". Its instructions: read the record, then
  fix the cause when it is a setting or a state it can change and say what it changed, or else write a short ticket text
  in general words, without names, machine names, addresses, folders, accounts or tokens of the owner.
- Not recorded yet: a tool the Coordinator runs on its own machine fails inside the daemon, not as a request, so it
  writes no record; the tool's error text names the cause.

## Bug reports (`src/bugReport`, `src/coordinator/toolsBugReport.ts`, feature `bug-reports`, #219)

The Coordinator can file a bug report about Fardesk in a GitHub repository. Nothing private goes in, and nothing is
posted before the owner read the whole text and tapped Send.

- The tool: `report_bug {title, description, machine?, failureId?}`. `title` is one line (at most 120 characters),
  `description` what failed, the steps and what was expected (at most 4000 characters). `machine` and `failureId` come
  together (else `invalid_request`): the record is read like `read_failure` does.
- What a report holds (`bugReport/build.ts`, an allowlist): the title, the description, and of a failure record only the
  route (ids become `:id`), the status, the code and message of the answer, the error's name, code and message, and the
  versions (daemon, Node, system, each coding agent; this computer's when there is no record). Never the record's choices,
  log lines, process lines, cause, id, times, or a field a newer machine adds. The record's texts were written by a
  daemon, so they are made general before they go in: tokens become `[redacted]`, a path under a home or a chat's folder
  "a project folder", this computer's and the peers' names "a computer", a paired device "a paired device", the user
  name "the user", an address "an address", a chat id "an id". The Coordinator's own words are not changed.
- The scrubber (`bugReport/scrub.ts`) checks the whole text (the line `Title: ...`, an empty line, the body) and REFUSES it
  on a hit; it never replaces and sends. It knows, at the moment of the report: this computer's configured and display
  name and host name, its addresses (every non-loopback interface: Tailscale and local network, the hub address, the
  peers' addresses and host names), the user name and the home path, the names of the paired devices, the peers' names
  and display names, the Claude homes (paths and names) and the folders of the chats (not the Coordinator's own folder in
  the state folder), with each folder's own folder names. Besides it finds the shapes of private values: a tailnet address
  (100.64.0.0/10 in digits, `fd7a:115c:a1e0:`), a `*.ts.net` name, any other IPv4 address except 127.0.0.1 and 0.0.0.0, a
  home path (`/Users/<account>`, `/home/<account>`, `C:\Users\<account>`, except the neutral accounts `dev`, `someone`,
  `user`, ...), a mail address (except at `example.com`, `.org`, `.net`), a `Bearer` value, the value of a token,
  secret, password or key field that has a digit, a known key prefix (`ghp_`, `github_pat_`, `sk-`, ...), a hex run of
  32 or more characters, a run of 32 or more letters and digits, a private key block, a pairing link, a UUID.
- The rule for names: a name that is a common word (`bugReport/commonWords.ts`: Studio, Phone, iPhone, Mac, ...) tells
  nothing and is never a hit, alone or inside a word. Any other name, and each of its words, of four or more characters is
  a hit anywhere, also inside a longer word; one of two or three characters only as a whole word. Case does not count. A
  value split over two lines (the end of one and the start of the next, with or without a space) is a hit on both.
- A refusal names each line and the kind of value ("line 4: this computer's name"), never the value. For the
  Coordinator's text it is the tool's error (`invalid_request`), before the owner is asked; it rewrites the line and calls
  again.
- Where it goes: `coordinator.bugReports.repository` in `config.json`, `owner/name`. The default is the public
  repository (github.com/franzenzenhofer/fardesk-open-source); `null` = none. With none, the tool answers "No repository is set" and
  the text for the owner to copy. When `gh auth status` fails (the GitHub command line is missing or not logged in), the
  tool answers a link to the repository's new-issue form with the title and body filled in (cut to 8000 characters with
  a note), and the text; the owner opens it and posts it himself. The daemon never posts in either case, and searches
  nothing (the answer says so).
- The search for an open issue about the same thing (`bugReport/search.ts`), only where `gh auth status` succeeds, once,
  before the owner is asked: the search words are the at most 4 longest plain words of the title (letters and digits, at
  least 3 characters, lower case, no numbers, no filler words, so no search qualifier or operator can be formed). They go
  through the same scrubber as the report, because they leave the computer too: on a hit, or with no word left, nothing
  is searched and the answer says so. The one call, which only reads: `gh search issues --repo <repository> --state open
  --match title --limit 5 --json number,title,url -- <words>`. It sends only those words and the repository to GitHub,
  as the GitHub account the command line is logged in with (the owner's own). Of the answer only issues of that
  repository are kept, with number, title (one line, cut to 120 characters) and address. A search that fails (gh
  missing, offline, an unexpected answer) is no error for the owner: he is asked as if nothing was found, and the
  answer says the search could not be made. The Coordinator's answer names the matches by number and address only, never
  by their titles (anybody can write an issue title).
- Otherwise the owner is asked in the Coordinator's chat, through the same question gate as Claude Code's own questions
  (`AskUserQuestion`, header "Bug report"): "Post this bug report as a new issue in <repository>?", options `Send` (its
  preview is the whole text, which the app shows once, in full, above the buttons) and `Do not send`. When the search
  found open issues, the question names the first two by number and title, and the card offers between them `Add to #N`
  for each (the best match first): it posts the same checked text (the title line and the body, as previewed) as ONE
  comment on that issue with `gh issue comment <N> --repo <repository> --body-file -` instead of a new issue, and
  answers the comment's address. Send posts once with `gh issue create --repo <repository> --title <title> --body-file -`
  and answers the issue's address. Do not send, Chat about this, a note next to Send or Add to #N, a question that ends
  unanswered (12 hours, `permissionTimeoutSeconds`) or a chat that ends post nothing, and the answer says so. An own
  answer ("Other...") is the new text of the report (the title stays): it is scrubbed, and asked again with the same
  options, with the new text as preview, or, on a hit, with the refusal in the question and the text before it as
  preview. After 5 rounds the tool stops asking and posts nothing.
- A report built from a failure record that was posted (a new issue or a comment) notes the issue's address on that
  record, as its optional field `issue`, on the machine that keeps it (`POST /v1/failures/:id/issue`; on this machine
  when the record was found here, `foundOn`). A machine older than that answers "no route": the answer says the record
  could not note the issue (and to update it); the post still counts. `read_failure` shows the address before the data
  ("already reported in ..."), so the Coordinator does not report the same record twice. When `report_bug` is called
  with a record that already names an issue, nothing is searched: the owner is asked only "Add to #N" on that issue or
  Do not send; without the command line the answer gives that address (not a new-issue link) for him to add the text
  himself.
- The Coordinator's instructions say when to use it and that a report never holds names, machine names, addresses,
  folders, accounts or tokens; that a bug report is never posted any other way; that report_bug searches the open issues
  with a few checked words of the title (read only, as the owner's GitHub account) and offers a comment on a match, posted
  only after the owner's tap; and that a record which names an issue was reported already.

## Tests

Next to the source as `*.test.ts`. 100% lines, branches, functions and statements, enforced by
`vitest.config.ts`. Fixtures: `test/fixtures/transcripts/*.jsonl` (anonymised real transcripts),
`test/fixtures/hooks/*.json` (real hook payloads), `test/fixtures/registry/*.json` (real registry
files with neutral paths). Helpers shared by tests live in `test/support/` (temp Claude home
builder, free port, wait-until).

## Security defaults (supersede the older sections above where they differ)

Every default below is the safe one, except two: since 4.44.0 `coordinator.fullTools` and `coordinator.mayApprove` are
`true`, so the Coordinator can do real work at once. Set both to `false` on a computer that needs the narrow Coordinator.
Each default is a key in `config.json` and can be changed.

| Key | Default | What it does |
|---|---|---|
| `owned.permissionMode` | `"default"` | Mode of owned sessions that name none. |
| `owned.allowBypass` | `false` | `bypassPermissions` is refused (501 `unsupported`, the message names the key) while false; a resumed session that last ran in bypass falls back to `owned.permissionMode`. A config that sets `bypassPermissions` as a mode without this switch does not load. `GET /v1/machine` reports it as `allowBypass`. |
| `coordinator.enabled` | absent | Absent: the Coordinator runs where the placement rule puts it (the hub, or a computer without a hub; never a member, see "Coordinator"), with the defaults below. `false`: off on this computer, `POST /v1/coordinator` answers 501 `unsupported` naming the key. `true`: the same places, plus the naming of chats. Reported as `coordinatorEnabled` (true where it runs). |
| `coordinator.permissionMode` | `"default"` | `bypassPermissions` here also needs `owned.allowBypass`. |
| `coordinator.fullTools` | `true` | Not the narrow default: every built-in tool, a shell and file edits included. `false` = built-in tools limited to Read and Grep (plus the fardesk tools, pre-approved). |
| `coordinator.mayApprove` | `true` | Not the narrow default: `answer_request` may allow permission requests of other sessions and answer dialogs. `false` = it refuses every decision except `deny` and `revise`, and every dialog answer. The system prompt always says session output is untrusted data. |
| `hub.standIns` | `[]` | Off. Names of `peers`, best first, that may take over while this hub is away. Each gets a key of its own at every linked computer and a copy of the Coordinator's chat, see "Stand-ins". Only a hub can name some; a name that is not in `peers` stops the load. |
| `coordinator.bugReports.repository` | the public repository | Where `report_bug` files a report after the owner tapped Send (`owner/name`); `null`: nowhere, the owner gets the text to copy. See "Bug reports". |
| `push.mode` | `"direct"` with `apns` set, else `"relay"` | How pushes leave this machine. `"direct"`: with this machine's own APNs key (`apns`). `"relay"`: through the Fardesk push relay, end-to-end encrypted (the text is sealed for the phone, so a relay push always carries the real texts whatever `push.content` says); a phone hands the daemon its relay registration with `POST /v1/push/relay`. `"off"`: no push. Reported as `pushMode` of `GET /v1/machine`. |
| `push.content` | `"generic"` | APNs payload says "Fardesk" and "A session on <machine> needs you / is done / has ended". `"full"` adds titles, summaries and assistant text. |
| `pairing.allowedUsers` | `[]` | Tailnet login names (other than this computer's user) whose devices may pair. Advanced, for families and teams. |
| `pairing.allowedTags` | `[]` | Tags (e.g. `tag:ci`) whose devices may pair; tagged devices are refused otherwise. |
| `update.trustedKeys` | `[]` | Publisher key lines (`ed25519:<base64>`) trusted besides `PUBLISHER_KEYS` in the source. While both are empty, updates install unsigned packages as before; with one key, only packages signed by a trusted key install (`public/docs/RELEASE-SIGNING.md`). |

Transport security: Tailscale (WireGuard) encrypts and authenticates every connection, so the daemon serves plain HTTP and listens only on its tailnet address (loopback only inside `FARDESK_TEST_SANDBOX`): Tailscale only, no other way. The daemon has no certificate and no pin, and a config that still has `tls` is refused ("remove tls: Fardesk 4 uses Tailscale for encryption"). The apps and the CLI talk to computers only at `http://` addresses in 100.64.0.0/10; the iPhone app's one other address is the optional push relay (https, see SECURITY.md "Push relay"). Why no own certificate: since iOS 17, Apple's App Transport Security blocks connections to IP addresses and refuses a self-signed certificate even with pinning; the apps carry one exception for exactly 100.64.0.0/10 ([`NSExceptionDomains`](https://developer.apple.com/tutorials/data/documentation/bundleresources/information-property-list/nsapptransportsecurity/nsexceptiondomains.json)). `scripts/check-ats.sh` proves that a CLI carrying the apps' ATS dictionary pairs over plain HTTP.

Identity (#108, #107): identity is the Tailscale node. The peer address of every connection is read when the connection opens (`server/peerAddress.ts`; Node forgets it once a client has reset), and a request without one is refused. `auth/nodeIdentity.ts` asks `tailscale whois --json <address>` through the deadline-bound command runner and keeps the answer 60 seconds per address; the source must be in 100.64.0.0/10 and listed in `Node.Addresses` (`::ffff:` prefixes are normalised), else 401 `unauthorized`; whois failing, hanging or unreadable, or tailscaled down: 503 `tailscale_unavailable` ("Tailscale on this computer is not running"). Pairing stores the node of the caller in the device registry (`stableId` plus sorted `tags`, never the user id, which all tagged nodes share). Every authenticated request and every WebSocket upgrade checks that the token comes from its node, else 401 `device_moved` ("This device was paired from another Tailscale device. Pair again."); an open stream is checked again every cache lifetime and closed with 1008 and reason `device_moved` (or the code of the refusal). The actions that pair, revoke, rotate the master token or install code (a POST to `/v1/auth/pair-code`, `/v1/auth/revoke`, `/v1/auth/rotate-token`, `/v1/machine/update`, `/v1/machine/update/force` or `/v1/hub/update-all`, also through the hub's `/m/<machine>/` path) ask Tailscale afresh instead of using a cached answer (F14, `server/freshRoutes.ts`). The master token counts only from loopback, from this computer's own node, or from the hub: the node that holds `hubAddress` (written on every member by the hub link step) and is the node pinned for it (F14); else 401 `master_token_wrong_node`. The pin is `<stateDir>/hub-node.json` (600: `hubAddress`, `stableId`, sorted `tags`, `pinnedAt`). While there is none for the configured `hubAddress` (a member set up before the pin, a new hub address, a removed file), the first call with the master token from the node at that address is trusted and pins that node (log `hub_node_pinned`); from then on another node is refused, also when it holds the hub's address now, with the message "the master token came from another Tailscale device than the hub this computer pinned. If the hub moved to a new device on purpose, remove hub-node.json from this computer's Fardesk state folder; the hub's next call pins its device again" (log `hub_node_refused`). A changed tag set counts as another node, as for a paired device. An unreadable pin file is a pin nobody matches. A device paired from loopback (a test daemon) is bound to the loopback pseudo node. There is no legacy: a registry entry without `stableId` and `tags` makes the file corrupt, devices pair again in 4.0.0.

Pairing: `fardeskd pair` opens a pairing window in the running daemon (`POST /v1/auth/pair-code`, master token or a paired device): one open code at a time (32 random
bytes, held hashed in memory, compared in constant time), valid 2 minutes, single use; a new window cancels the open one. The window stays open only while
`fardeskd pair` runs (it polls `GET /v1/auth/pair-window`; no poll for 10 seconds, Ctrl-C or the end of the command closes it, `POST /v1/auth/pair-window/close`).
Five wrong codes close it, write a `pairing_locked` audit line and make the command exit non-zero; with no window open every pairing request is refused. When a device
pairs, the command prints its name, its tailnet device name and the `fardeskd revoke` command. The fifth wrong code writes two audit lines:
`pairing_failed` from the rate limiter (429) and `pairing_locked`. When a hub forwards a pairing to a peer, the peer sees the hub as the caller, so
the command on the peer prints the hub's tailnet device. The link carries `{v, name, url, code, hub}`, never the master token.
`fardeskd pair --show` does the same, but prints neither the link nor the QR code: it renders the QR code as a PNG in a private temporary folder
(mode 0700, file 0600), opens it with the system viewer (`open`, or `xdg-open` when `DISPLAY` or `WAYLAND_DISPLAY` is set) and deletes the folder when
the window ends. Use it when an agent runs the command, so the code never enters its output; it refuses on a machine with no screen. Plain `fardeskd pair` refuses when stdout is not a terminal (a pipe, a file, an agent), prints nothing secret and points to `--show` and to "Pair another device" in the app.

Pair another device (#96, feature `pair-other-device`): an app that is paired with a daemon (for a hub: the hub) may itself open, poll and close a pairing window there, so a headless hub can pair a new device without its code touching a terminal. The rules are the master token's: one window at a time, 2 minutes, five wrong codes lock it, pairing itself keeps the same-tailnet-user check. A device reaches only the window it opened; the master token reaches every window. Opening writes a `pairing_opened` audit line with the device name. The response carries the `link`, built for the daemon address the request arrived on; the app renders it as a QR code on its own screen and never logs it.

Pairing chain (SEC-04, 4.27.0): every device paired from now on records in the registry who opened its window, `pairedBy`:
`master` (the machine itself: `fardeskd pair`, or a hub's master token) or the id of the paired device that opened it. A
registry entry written before 4.27.0 has no `pairedBy`: it loads as before, counts as unknown, is listed without the field and
belongs to no chain (no existing device is locked out). A daemon before 4.27.0 cannot read a registry that holds the field (a
downgrade after a pairing; the file is in the state folder). Three rules follow:
- A redeem through a window a device opened is refused (401, "the device that opened this pairing window was signed out or
  revoked") once that device is no longer active, so a window outlives its opener by no device.
- A redeem from the Tailscale node the opening device is bound to is refused (403 `forbidden`, a `pairing_failed` audit line
  with `peer`, log `pairing_refused_own_node`), before the code is checked, so the code stays usable for another device. A
  window of the master token is not judged by this rule, and neither is the loopback pseudo node of a test daemon.
- `POST /v1/auth/revoke` (and `fardeskd revoke` on the registry file) takes, with each named device, every active device of its
  chain: the devices whose window it opened, and theirs, through revoked entries too, in one registry write. A name names
  active devices only; an id also names a revoked device, whose chain then still goes. The caller's own device and the
  devices it paired are not taken by the chain (only when the caller names itself). `{ device: null }` revokes all as before.
  The answer is `{ revoked, chained }`; a `devices_revoked` audit line names the caller, `revokedIds` and `chainedIds` (never a
  token); log `pairing_chain_revoked` with the count and ids. `POST /v1/auth/logout` ends only the caller's own token: the
  devices it paired stay. `fardeskd devices` shows a PAIRED BY column (the opener's name, `master`, or `-` for unknown).

Codex sessions (#79, feature `codex-sessions`): chats of Codex CLI are listed next to the Claude sessions with `agent: "codex"`. The daemon reads each Codex home (config `codexHomes`, a list of paths or `{ path, name }`; absent: `$CODEX_HOME`, else `~/.codex` when that folder exists; `codex.enabled: false` turns it off): the thread index `state_<n>.sqlite` (opened read only, newest `sessions.maxEnded` chats plus every loaded one) lists them, and the rollout file of a running chat is followed by its appended bytes (the feed shows user and assistant messages, commands, file changes and MCP calls; unknown records are skipped). Status: working while a turn is open and the thread is loaded (lock file in `thread-writer-locks/`) or was written within the last 3 minutes; idle while loaded with the turn closed; otherwise ended. A pending approval cannot be seen in the files, so `waitingFor` is null, except for a chat Fardesk runs through the app-server (below). Chats Fardesk runs itself (4.14.0): on a machine where `codex --version` answers (asked once at start) and `codex.start` is on (default), the Codex agent has the capability `start`, and `POST /v1/sessions/new` with `agent: "codex"` starts a chat: one `codex exec --json -s <sandbox> -C <folder>` process per turn, the first message on stdin (a first message is required; `terminal: true` is refused; `permissionMode` and the app's `sessionId` are ignored; `home` names a Codex home). The next message runs `codex exec resume <id>`; a message that arrives while a turn runs is kept in order and answered `queued`. Stop ends the running turn (SIGINT, then SIGTERM), End also drops queued messages, Resume makes an ended Codex chat writable again. Config: `codex.start` (default true), `codex.binary` (default `codex`, found as described in "How an agent's program is found"), `codex.sandbox` (`read-only`, `workspace-write` or `danger-full-access`; default `workspace-write`); no flag that skips approvals or the sandbox is ever passed. A Codex chat held by a Codex process Fardesk did not start (a terminal session: its lock file is live) stays read only and says so. Without the CLI, or with `codex.start: false`, every action that writes to a Codex chat (message, stop, kill, resume) answers `unsupported` with "Codex sessions are read only in Fardesk". Clear, compact, takeover, fork, terminal, dialog and attachment upload are never offered for Codex, approve and answer only as below; label, mute, hide, picture writes and the Generate name work. An app that does not know the agent shows `unknown` and treats the chat as read only.

When Codex's own list of chats cannot be read (#506, #507, #508): a chat whose row cannot be read stays listed as it was last read, read only, with a summary that says it is uncertain; message and resume answer 409 `conflict` until the row reads again, while Stop and End of a turn that Fardesk itself runs keep working. A session id that two agents list is shown once, and every action on it answers 409 `conflict` until one copy is gone.

Codex approvals and questions from the phone (#152, `codex.appServer`, default false): with the switch on and a Codex version whose exchanges were recorded (`src/agents/codex/appServerVersions.ts`: 0.170.0, 0.171.0 and 0.172.0; any other version logs `codex_app_server_unknown_version` and keeps `codex exec`), every turn of a chat Fardesk runs is one `codex app-server` process (stdio JSON-RPC, [CODEX-APP-SERVER.md](CODEX-APP-SERVER.md)): `thread/start` (new chat) or `thread/resume`, then `turn/start`, with `approvalPolicy: "on-request"` and the configured sandbox; Stop sends `turn/interrupt`, then the signals as before. A chat in a worktree still runs through `codex exec`. What Codex asks goes through the core request gate and shows like a Claude Code request: a command approval is a permission with tool `Bash`, title "Allow command?", the whole command line and Codex's reason as summary (destructive commands flagged as for Claude); a file change is a permission with tool `Edit`, title "Allow edit?", every file with Add / Update / Delete and its line counts and the diff (at most 80 lines, the rest counted); a question (`requestUserInput`, which the recorded versions only send in their plan mode) is a question with its header and options. Allow answers `accept`, Always allow `acceptForSession` (for a command only where Codex offers it), Deny, no answer before `permissionTimeoutSeconds` and a request withdrawn by Codex (`serverRequest/resolved`) answer `decline` or nothing; an answer goes back under the question's id. The request never hands off to the terminal (there is none). Such a chat's row has `approve` and `answer` in its `capabilities` and, while Codex waits, `status: "waiting"` and `waitingFor: "permission"` or `"question"`. A protocol error (a line that is not the protocol, a request whose shape is not the recorded one, the process ending mid-turn, no answer within 60 s) ends that turn, withdraws its open request, logs `codex_app_server_broken` and `codex_app_server_off`, and turns the app-server path off for the Codex runtime of this daemon until it restarts (never more: the daemon, Claude and the other agents go on). Every Codex chat that used it gets one line in its feed ("Approvals from the phone are off for Codex chats on this computer until Fardesk restarts (<why>). This chat goes on through codex exec, which cannot ask; ..."), its next turns and every new Codex chat run through `codex exec`, and a start that breaks before a chat exists starts through `codex exec` at once. While the path is on, `Machine.features` has `codex-approvals`; it goes when the path is off (an app needs no feature check: the requests are ordinary permission and question rows). A server request Fardesk does not answer (MCP elicitation, permission profiles, dynamic tools, account requests) is refused with a JSON-RPC error and breaks nothing. Chats a terminal holds stay read only.

Agent capabilities (feature `agent-capabilities`, PLAN-AGENT-ADAPTERS): every coding agent declares what it can do (`src/agents/`, one descriptor per agent). `Machine.agents` lists the agents of the machine with their capabilities, version, homes, resume command and symbol; every session carries `capabilities`, what can be done with it now. A service action whose capability the session's agent lacks (`src/agents/capabilities.ts`, `gate()`) answers `unsupported` with the agent's own read only message before anything runs. `POST /v1/sessions/new` takes an optional `agent` (default: the first agent that can start, Claude); an agent that cannot start answers `unsupported`, an unknown one `invalid_request`. A Claude chat whose `cwd` is in the system's temporary folder (`/tmp`, `/var/folders`, `os.tmpdir()`) is refused with 400 `invalid_request` ("Chats in the system's temporary folder are not listed. Pick another folder.") before any process starts, because the session store never lists such chats. The working folder of every agent's new chat (`cwd`; `~` and `~/...` are written out to the home folder first, as the chat then starts there) must be a folder on this machine: otherwise the start is refused before any process starts with 400 `invalid_request` and words that name the folder with the home folder shortened ("The folder ~/code/app does not exist on this computer. Pick a folder on this computer.", or "... is not a folder.", or "... is not a full path."), and the failed start is logged (`session_start_failed`, with agent and folder). An agent process that still cannot start (Codex, pi) names what is missing instead of the system's "spawn codex ENOENT", which the system also says for a missing folder: the folder (400 `invalid_request`, the words above) or the program (501 `unsupported`: the lookup below refuses a program it does not find before anything starts; a program that went away after the lookup says "The program "codex" was not found on this computer. Install it, or put it on the PATH of the Fardesk service."). Both are existing codes; an app of any 4.x version shows the message. An agent that starts and ends again before its first answer is never `internal` (#217): pi answers 409 `conflict` with "Pi ended while starting: <the first line it wrote to its error output>", or "Pi ended while starting (exit code 3) and said nothing", and the daemon logs `pi_rpc_exited` with the exit and the last 2,000 characters of that output; a refused or unanswered pi command is `conflict` too; Codex answers `conflict` with "Codex did not start a chat (it exited with code 1): <its last message>"; a Claude chat that never registers ("Claude did not start ...") is `conflict` (4.x before this: 500 `internal` with the same words).

How an agent's program is found (`src/agents/program.ts`): `claudeBinary`, `codex.binary` and `agents.pi.binary` are either a bare name (the defaults `claude`, `codex`, `pi`) or a path. A bare name is looked up at every start, resume, terminal tab, version check and model call, never once at boot, so a program installed or moved while the daemon runs is found at the next start (whether Fardesk runs Codex or pi chats at all is still decided once, when the daemon starts): first in the daemon's own PATH, then in the folders that agent's installers use (Claude Code: `~/.local/bin`, `~/.claude/local`; Codex: `~/.local/bin`; pi: `~/.local/bin`, `~/.pi/agent/bin`, `~/bin`; then for all three Homebrew's folder, `/usr/local/bin`, `~/.npm-global/bin` and `/usr/bin`), last in the PATH of the user's login shell (asked once with a 3 s deadline and kept for 5 minutes, only when nothing else found it). A link counts, a file that cannot be run is skipped, and the absolute path found is what runs. To pin a program, set the key to its full path (`~/` works): it is then used as it is, and a start where that file is not there answers 501 `unsupported` with the path and the key ("Claude Code was not found at ~/tools/claude (claudeBinary in config.json) ..."). A bare name found nowhere answers 501 `unsupported` with the agent and every folder looked in ("Claude Code was not found on this computer: looked for "claude" in ... Install it, or set claudeBinary in config.json to its full path."). While an agent's program is not found, `Machine.agents[]` lists that agent with `unavailable` (the reason in plain words, e.g. "Claude Code was not found on this computer") and without the capabilities that start the program (`start`, `resume`, `takeover`, `fork`, `open-terminal`), so the app offers no start that must fail; `unavailable` is optional and absent while nothing is missing (Codex and pi say it only where `codex.start` or the pi rpc mode wants them to start chats). The installer also writes `~/.local/bin` into the PATH of the service (launchd plist, systemd unit) and repairs it on every update, for the tools an agent itself starts.
The app exchanges it at `POST /v1/auth/pair` (no bearer, rate limited like login) for a device token of its own. Before the code
is looked at, the daemon asks the local Tailscale (`tailscale whois --json <caller address>`, and the same for its own address)
and accepts only a device of the same tailnet and the same tailnet user as this computer. Another user, a device shared in from
another tailnet, a tagged device, or a `whois` that fails all answer 403 `forbidden` with a fixed text (fail closed) and write an
audit line with the caller's tailnet device name in `peer`. The same check runs on a pairing request a hub forwards to a peer (the peer only sees the hub's address, so the hub checks the real caller first). A caller on this computer (loopback) needs no check; a reverse proxy on this computer would make every caller look like loopback, so do not put one in front of the daemon. Advanced:
`pairing.allowedUsers` (tailnet login names, empty by default) and `pairing.allowedTags` (e.g. `tag:ci`, empty by default) admit
those users and tags too (an allowed login is admitted from any tailnet, shared-in devices included; `allowedTags` applies only to
devices of this computer's own tailnet, a tag name from another tailnet means nothing here). If this computer is itself a tagged node it
has no user login, so every untagged caller not listed in `allowedUsers` is refused (fail closed). While both lists are empty nobody
can pair with such a computer: it opens no window then (`POST /v1/auth/pair-code` answers 403 `forbidden` and names the setting; the
same words reach `fardeskd pair` and the app, also through a member), and `fardeskd status` says so on a hub or a single computer. `fardeskd rotate-token` replaces the master token (`POST /v1/auth/rotate-token`, master only); device
tokens stay valid, and every hub that holds this machine in `coordinator.peerTokens` must be given the new token.

Attachments: a `content-length` is required, the body is read as a stream and cut off at 20 MB, 200 MB per session in total,
stored files are served only when they are still regular files (`lstat`), and each `.fardesk/` folder gets a `.gitignore` with `*`.

Picture previews (#197, feature `picture-preview`): a user row whose text names stored pictures (`Attached image: <path>`) carries
the optional `pictures: [{ path, width, height, blur? }]`, on the activity page and on the stream alike, so an app reserves each
picture's size and shows a blurred preview before the bytes arrive. `width` and `height` are pixels, upright; `blur` is a
ThumbHash (https://github.com/evanw/thumbhash) in standard base64, about 30 characters. The daemon measures a PNG or JPEG once,
when it is stored (pngjs and jpeg-js decode it, plain JavaScript; the thumbhash package encodes it), and keeps the answer by
attachment id in `<stateDir>/attachment-pictures.json`; a picture stored by an older daemon is measured right after the first
request whose rows name it (one picture per turn of the event loop, so no request waits for it): that answer still lacks it, the
next one carries it. A picture that cannot be measured (HEIC, a JPEG stored sideways by its EXIF orientation, more than 40 megapixels,
bytes that do not decode, a file that is gone) is left out and not tried again. The attachment index itself is unchanged.

Audit: `<stateDir>/audit.jsonl` (mode 600, rotated at 1 MB to `audit.jsonl.1`): one line per state-changing request and per rejected
login or pairing, with time, device id, method, route pattern, session id, result and IP, never message text; a revoke adds a
`devices_revoked` line with the revoked ids and those that went through the pairing chain. Requests without a valid
bearer (rejected logins, pairings and tokens) go to `audit-unauthenticated.jsonl`, rotated the same way, so a flood of them cannot rotate the
authenticated trail away. `fardeskd audit [--since 2h]` prints both, merged in time order.

Hooks: `install-hooks --dry-run` prints the diff of each `settings.json` and writes nothing; `install-hooks` refuses a state
directory that group or others can read.

### Commands for people and coding agents

All of them work on the computer they run on, need no password and print one line per fact; `--json` gives the same as data.

- `fardeskd network [--json]`: every computer of the Fardesk network (which one is the hub, this one, online or why not, address,
  number of chats), then the other devices of the tailnet. The hub answers from its own state; a member asks its hub
  (`GET /v1/hub/member-network`). When the hub is off, refuses, or runs an older version, the command says so, shows this
  computer and the Tailscale list, and exits 1.
- `fardeskd status [--json]`: config, update signing, Tailscale, daemon with its version, role in the network, hooks, skill, and a
  "To fix" list with the command for each problem. Exit 1 when the daemon does not answer. A daemon that is only slow is named as such.
- `fardeskd chats [--folder <path>] [--all] [--json]`: the chats of this computer (on the hub: of every computer) with state, title,
  agent, folder and id. `--folder` keeps the chats that work in that folder, below it or in the repository around it, also
  those the phone's list leaves out (quiet for days, test and automation runs); `--all` adds ended ones. The chat that runs the command
  is marked. The last lines count the open chats that are not listed and say how many chats a restart of the daemon ends.
- `fardeskd notify "<title>" "<text>" [--chat <id>]`: a note to the phone that opens the chat it comes from (`POST /v1/notify`).
- `fardeskd install-skill [--dry-run]`, `fardeskd uninstall-skill`: the skill `fardesk` (source `daemon/fardeskd/skills/fardesk/SKILL.md`)
  in the skills folder of every Claude home and, where Codex or pi is used, in `~/.agents/skills`. Every install and update runs it, and
  `fardeskd homes add` for the new home. A skill of that name that Fardesk did not write, and a symbolic link, are left alone.
