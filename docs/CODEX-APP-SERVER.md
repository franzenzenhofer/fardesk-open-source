# Codex app-server: what Fardesk uses of it

Spike of 2026-12-01 against `codex-cli 0.170.0` (the server marks itself `[experimental]`), recorded again the same day
against `codex-cli 0.172.0` with two more exchanges. The recorded exchanges are in
`daemon/fardeskd/test/fixtures/codex/app-server/<version>/` (ids, paths and host names replaced by made-up ones). They are
the proof for everything below; a Codex version that was not recorded is not trusted (see "Versions").

## Transport

`codex app-server` (default `--listen stdio://`) speaks JSON-RPC 2.0 without the `"jsonrpc"` member: one JSON object per
line on stdin and stdout, logs on stderr. The client sends `initialize` (`clientInfo: { name, title, version }`,
`capabilities: { experimentalApi, requestAttestation }`), then the notification `initialized`. The server answers a
line it cannot parse with nothing (it logs "Failed to deserialize JSONRPCMessage" on stderr) and an unknown method or
thread with an error `{ id, error: { code: -32600, message } }`. `codex app-server generate-json-schema --out <dir>`
and `generate-ts --out <dir>` print the whole protocol of the installed version.

## Methods Fardesk needs

| Step | Client request | Answer / what follows |
|---|---|---|
| New chat | `thread/start { cwd, model?, approvalPolicy, sandbox }` | `{ thread: { id, sessionId, path, ... } }`, notification `thread/started` |
| Next turn of a known chat | `thread/resume { threadId, approvalPolicy, sandbox, excludeTurns: true }` | `{ thread }` (the same id) |
| Message | `turn/start { threadId, input: [{ type: "text", text, text_elements: [] }], effort? }` | `{ turn: { id, status: "inProgress" } }`, then `turn/started`, `item/started` / `item/completed` per item, `turn/completed { turn: { status } }` |
| Stop | `turn/interrupt { threadId, turnId }` | `{}`, then `turn/completed` with `status: "interrupted"` |

`turn/steer { threadId, input, expectedTurnId }` adds a message to a running turn; Fardesk keeps its own queue instead
(as with `codex exec`). The thread id is the session id Fardesk lists: the server writes the same rollout file
(`sessions/.../rollout-<time>-<thread id>.jsonl`) and thread index row as `codex exec` and the terminal, with
`session_meta.originator` = the client name and `source: "vscode"`. A thread loaded in a server holds its writer lock
(`thread-writer-locks/<id>.lock`) until that process ends; `thread/unsubscribe` answers `unsubscribed` but the lock
stays. So Fardesk runs one server process per turn, like `codex exec`, and nothing holds a chat between two turns.

## Requests the server sends (they wait for the client's answer)

| Method | Params Fardesk reads | Answer |
|---|---|---|
| `item/commandExecution/requestApproval` | `threadId`, `turnId`, `itemId`, `command` (the full shell line, e.g. `/bin/zsh -lc '...'`), `cwd`, `reason?`, `availableDecisions` | `{ decision }`: `"accept"`, `"acceptForSession"`, `"decline"` (the model is told and goes on), `"cancel"` (also ends the turn), or an execpolicy amendment (it writes a rule into the Codex home; Fardesk never sends it) |
| `item/fileChange/requestApproval` | `threadId`, `turnId`, `itemId`, `reason?`, `grantRoot?`; the files and diffs are not in the request but in the `fileChange` item of the same `itemId`, sent just before with `item/started` (`changes: [{ path, kind: { type: add / delete / update }, diff }]`) | `{ decision }`: `"accept"`, `"acceptForSession"`, `"decline"`, `"cancel"` |
| `item/tool/requestUserInput` | `questions: [{ id, header, question, isOther, isSecret, options: [{ label, description }] or null }]` | `{ answers: { <question id>: { answers: [text] } } }` |

After an answer the server sends `serverRequest/resolved { threadId, requestId }`; it sends the same when the request
ends without an answer (the turn was stopped). `thread/status/changed` carries `activeFlags: ["waitingOnApproval"]`
or `["waitingOnUserInput"]` while a request waits. `availableDecisions` is a hint: every recorded version listed
`accept`, the amendment and `cancel` and still took `decline` (and 0.171.0 and 0.172.0 took `acceptForSession`, see
"Versions"). Under `approvalPolicy: "untrusted"` Codex asks before every command; under `"on-request"` (what Fardesk
uses) the model asks with a `reason` when the sandbox blocks it, and an accepted command runs outside the sandbox
(recorded in `escalate.jsonl`). Whether a command accepted under `"untrusted"` runs inside the sandbox is not a matter
of the version: it failed with "Operation not permitted" in the first 0.170.0 recording and in the first 0.171.0
recording (the first command of a fresh Codex home), and ran (exit 0) in a scratch folder on 0.170.0 and 0.172.0 and on
0.171.0 once repeated in the same folder and home. Fardesk does not use `"untrusted"`.

A question (`requestUserInput`) comes only from a turn in the plan collaboration mode (`collaborationMode: { mode:
"plan" }`, an `experimentalApi` field) or with the Codex feature `default_mode_request_user_input` (under development,
off in 0.170.0). Fardesk runs chats in the default mode and turns on no feature, so a question is rare; when one comes
it is handled.

## Versions

The table `daemon/fardeskd/src/agents/codex/appServerVersions.ts` holds exactly the versions with a recordings folder
(a test checks both ways), and every recording of every version is replayed by `serverTurnVersions.test.ts`. The
real-Codex test (`serverTurn.real.test.ts`, `FARDESK_REAL_CODEX=1`, another installed version by its path in
`FARDESK_REAL_CODEX_BINARY`) passed against 0.172.0 and against 0.171.0 on 2026-12-01.

| Version | Recorded | Recordings | Where it was found |
|---|---|---|---|
| 0.170.0 | 2026-12-01 | `command` (allowed, declined), `escalate`, `file-change`, `question`, `interrupt`, `resume`, `errors` | `codex` installed with npm |
| 0.171.0 | 2026-12-01 | the same nine as 0.172.0 | the command-line Codex of an owner machine; recorded with `@openai/codex@0.171.0` installed with npm into a folder of its own (`npm install --prefix <folder>`) and run by its path, in a fresh Codex home |
| 0.172.0 | 2026-12-01 | the same seven, plus `always` (Always allow on a command) and `multi-file` (one change of two files, Always allow, then a second change) | the server the Codex desktop app manages (`<Codex home>/packages/app-server-daemon/releases/0.172.0-<platform>/bin/codex`) |

The schema of all three versions marks `requestUserInput` and `collaborationMode` experimental, and the server itself
experimental. Not recorded, so not in the table: 0.153.4 (left in an old Node
folder that no command line reaches).

### 0.172.0 against 0.170.0

Compared field by field (every kind of message, every key path with its JSON type) and through the schemas both print
with `generate-json-schema`:

- The same: every method Fardesk sends and every field it reads. `initialize`, `thread/start`, `thread/resume`,
  `turn/start`, `turn/interrupt` and their answers; `turn/completed`, `error`, `serverRequest/resolved`; the `fileChange`
  item (`changes[].path`, `kind.type`, `kind.move_path`, `diff`); the three requests (their params and answer schemas are
  identical); the decision names and the listed `availableDecisions`; the error answers (`-32600`, the same words).
- Added in 0.172.0 (Fardesk reads objects loosely and ignores them): `thread.daybreakProgramPropagationEnrolled` (not in
  the schema), the error codes `apiKeySpendLimitExceeded`, `projectSpendLimitExceeded`, `organizationSpendLimitExceeded`
  and `bioPolicy`, `environmentId` on MCP tool call items and MCP requests, the notification `thread/search/partial`
  and the request `modelProvider/default/set` (all but the first four came already with 0.171.0, see below). Nothing
  Fardesk uses was removed; the schema lost `position` of a project (the `project/*` methods), in 0.171.0.
- Differences of the recording's setup, not of the version (checked with one 0.170.0 turn in the 0.172.0 setup):
  `reasoningEffort` was `"high"` in the 0.170.0 recordings (from that Codex home's config) and null in a home without
  config; the accepted `untrusted` command above.
- Sent by both versions and left out of the recordings (account and usage data, the host name):
  `remoteControl/status/changed`, `mcpServer/startupStatus/updated`, `account/updated`, `account/rateLimits/updated`,
  `thread/tokenUsage/updated`, `turn/moderationMetadata`, `item/agentMessage/delta`. The 0.172.0 recordings keep
  `turn/diff/updated`, `thread/settings/updated`, `thread/readState/changed` and `thread/goal/cleared` (in the 0.170.0
  schema too).

### What the two new recordings show (0.172.0)

- Always allow on a command (`always`): `availableDecisions` did not list `acceptForSession`; the server still took it,
  and the same command run a second time in that turn ran without a request (outside the sandbox). Fardesk keeps
  answering `accept` there (`acceptForSession` for a command only where Codex lists it): what the server does with an
  unlisted decision is not promised, and the grant lives in the server process, which Fardesk ends with every turn.
- A change of two files (`multi-file`): one `fileChange` item with both files in `changes` and one request for both;
  the card lists both. `acceptForSession` covered the turn's second change (to one of the two files): no second
  request. An update reads `kind: { type: "update", move_path: null }` with a unified diff hunk as `diff`.

### 0.171.0 against 0.170.0 and 0.172.0

Recorded with the same nine exchanges and prompts as 0.172.0, with the same model at low effort, in a fresh Codex home
without config (only a copy of the login file) and a folder with made-up content; compared the same way, field by field
with both recordings and through the schemas all three print:

- The same: every method Fardesk sends and every field it reads, as above. In the schemas the definitions of
  `initialize`, `thread/start`, `thread/resume`, `turn/start`, `turn/interrupt` and their answers, `Thread`, `Turn`,
  `TurnStatus`, `TurnError`, `turn/completed`, `error`, `serverRequest/resolved`, `FileUpdateChange`, `PatchChangeKind`,
  the three requests with their answers and decisions, and `CollaborationMode` are identical in all three versions. The
  recordings of 0.171.0 have exactly the key paths and JSON types of the 0.172.0 recordings, except
  `thread.daybreakProgramPropagationEnrolled`, which only 0.172.0 sends.
- Added in 0.171.0 against 0.170.0 (and kept in 0.172.0), among others: the error code `bioPolicy`, `environmentId` on
  MCP tool call items and MCP requests, the notification `thread/search/partial`, the request
  `modelProvider/default/set`, a `reason` on `account/updated`, `includedThreadIds` on `thread/list`, more kinds of
  realtime items. Removed: `position` of a project. Changed only in 0.172.0, among others: the three spend limit error
  codes, `thread.daybreakProgramPropagationEnrolled`, account and config fields, and a realtime item kind renamed
  (`sessionEndInputSaved` to `sessionInputSaved`). Fardesk uses none of these.
- The new recordings show what 0.172.0 showed: Always allow on a command (`always`) was taken although
  `availableDecisions` did not list `acceptForSession`, and the same command run a second time in that turn ran without
  a request; a change of two files (`multi-file`) is one item and one request, and `acceptForSession` covered the turn's
  second change. In a first take of `always` the model ran the command only once; the recording kept is the second take.
- Left out of the recordings, as for the other versions: the same seven notifications (account and usage data, the host
  name).

## Decision (row 6.2)

Yes: a chat Fardesk runs can move from `codex exec` to the app-server without losing what works. Start, message (one
process per turn, a message during a turn waits its turn), interrupt (`turn/interrupt`, then the signals as before),
end and resume map one to one; the chat is still read from the same rollout files, and a chat that a terminal holds
(its lock) stays read only. The move is pinned to the recorded versions and behind `codex.appServer` (off by default);
see "Codex sessions" in DAEMON.md for what a chat does with it on.
