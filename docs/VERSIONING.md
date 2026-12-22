# Versions and compatibility

Fardesk 4 is the line that goes public. From the first public release on, an app and a daemon of the same major
version always work together, in any combination of older and newer: a phone can be updated before its machines,
a machine before the phone, and one machine before another. Nothing breaks; at most a new feature waits until the
machine that has to do it is updated, and the app says so and offers the update with one tap.

## 1. One number, three meanings

- `VERSION` (`4.2.0`): the release. The same number ships on every output of a release (daemon, CLI, apps).
- Major (`4`): the compatibility line. Every app 4.x works with every daemon 4.x.
- `contractVersion` in `GET /v1/machine` is the major (`4`). It changes only with the major.

## 2. Inside a major: only additions

Allowed in 4.x:

- a new field in an answer (old apps ignore it);
- a new optional field in a request (old daemons ignore it, see 3);
- a new route, a new enum value, a new feature name.

Example, 4.2: Claude Code's own dialogs. New activity kind `dialog`, new `waitingFor` value `dialog`, new route
`POST /v1/sessions/:id/dialog/:requestId`, new feature `claude-dialogs`; nothing existing changed (see "Claude Code dialogs" in
DAEMON.md). An older app that does not know the kind skips the activity (3) and sees the session as waiting; the machine row
offers **Update** for apps and daemons without the feature.

Example, question notes: new optional `notes` in `POST /v1/sessions/:id/answer/:qid`, an `option` or answer that may be the
user's own text (before, only an option label), a new route `POST /v1/sessions/:id/questions/:qid/chat`, a new optional
`answer` on a question activity, new feature `question-notes`. A request of 4.5.0 (`{ option }` or `{ option, answers }`) works
unchanged; the app shows own text, notes and "Chat about this" only on a machine that lists the feature.

Example, generate name: a new route `POST /v1/sessions/:id/name`, a new result type `NameResult`, new feature
`generate-name`. An older app never calls it; a newer app shows the Generate button only on a machine that lists the feature.

Example, machine display name: a new optional `displayName` on `Machine` and `HubMachine`, a new route `POST /v1/machine/name`, new feature
`machine-display-name`. The configured name stays the identity (routes, pairings, peers); an older app shows the configured name and never
calls the route; a newer app shows the name editor only on a machine that lists the feature.

Example, push relay: a new optional `pushMode` on `Machine`, new routes `POST /v1/push/relay` and `DELETE /v1/push/relay/:relayId`, a new request
type `PushRelayRequest`, new feature `push-relay`. An older app never calls the routes; a newer app offers the relay only for a machine that
lists the feature and reports `pushMode: "relay"`. An older daemon pushes directly as before.

Example, agent capabilities: `SessionSummary.agent` is any non-empty string (an agent id), a new optional `SessionSummary.capabilities` (what can be
done with this chat now), a new optional `Machine.agents` (id, display name, capabilities, version, homes, resume command, symbol of each coding
agent), a new optional `NewSessionRequest.agent`, new feature `agent-capabilities`. An older app ignores the new fields and shows an agent it does
not know as a chat it cannot write to; a newer app on an older daemon applies the rules the old app applied. A hub keeps unknown agent ids and
unknown fields of its peers and passes them on.

Example, empty new chats: `NewSessionRequest.prompt` becomes optional and a new optional `NewSessionRequest.sessionId` names the id the app
picked, new feature `start-empty`. An older app always sends a prompt and no id, so nothing changes for it; a newer app creates an empty
chat only on a machine that lists the feature, and on an older daemon still asks for the first message in the New Session sheet.

Example, plan at the computer: a new plan decision `approve_auto` (only in `planChoices` of a plan that waits at the computer),
`typable` now also on such a plan, new feature `plan-at-terminal`. An older app shows the plan there as text with Take over, or with
Allow and Deny (Allow counts as "Yes, manually approve edits", Deny answers 409); an older daemon never marks a plan `typable`, so a
newer app shows it as before.

Example, dialogs no request describes: new routes `GET`/`POST /v1/sessions/:id/screen-dialog` (types `ScreenDialogResult`,
`ScreenDialogAnswerRequest`), new feature `screen-dialogs`. An older app keeps showing "dialog open" with "answer at the
computer"; a newer app asks for the dialog's words only on a machine that lists the feature.

Example, dismissing a wait at the computer: new optional fields `SessionSummary.attentionId` and `attentionDismissed`, a new
route `POST /v1/sessions/:id/attention/dismiss` (type `DismissAttentionRequest`), new feature `dismiss-attention`. An older
app ignores both fields and keeps showing a dismissed wait as needing the owner (only on that phone); a newer app shows
Dismiss only on a machine that lists the feature, so an older daemon shows the wait as before.

Example, messages kept on the hub: a new request header `X-Fardesk-Hub-Queue: 1` on a message, a new optional
`MessageResult.heldOnHub` in the hub's 202 answer, a new route `GET /v1/hub/messages` (type `HubMessageList`), new feature
`hub-message-queue` (a hub announces it in its own `GET /v1/machine`). An older app never sends the header and keeps getting 503
`machine_offline` for an away computer; an older hub ignores the header and answers 503 as before, so a newer app keeps the message
itself; a peer of any 4.x version only ever gets a normal message.

Example, when an away computer last answered: a new optional `lastAnswered` (ISO time) on a hub's `machine_offline` error
body. An older app ignores it and shows the hub's words, which name the computer and the problem; a newer app adds the time in
the phone's time zone. An older hub sends no field and its words as before.

Example, words that are not Claude's: a new optional `origin` on an assistant activity: `"plan"` (a plan Claude wrote to be read), `"session"`
(a message another session sent into the chat) or `"command"` (what a `!` command of the user printed). An older app ignores it and shows the row
as text, whose first line names a plan or a session; an older daemon sends no such rows.

Never in 4.x: removing or renaming a field, a route or an enum value; changing a field's type or meaning; making an
optional field required. A change of that kind waits for the next major.

## 3. Both sides read tolerantly

- **Daemon:** request bodies are parsed with `z.object` (unknown keys are dropped), never `z.strictObject`; the hub
  also reads a peer's `/v1/machine` with unknown keys dropped. A newer
  app may send a field an older daemon does not know: the daemon ignores it. The app never relies on that (see 4).
- **Hub:** what a peer sends reaches the app untouched. Activity rows, sessions and the machine of a newer peer keep
  their unknown kinds, fields and enum values on the way through the hub's cache; a page the hub cannot read is passed
  on as it came and not cached; one unreadable session is skipped, the others are listed (4.14.0).
- **App:** unknown keys in answers are ignored. Every field added after 4.2.0 is optional in the app's model. Every
  enum the daemon sends has an `unknown` case (a status, a reason, an agent kind, an activity kind that a newer
  daemon added), shown neutrally ("Unknown state, update the app") instead of failing the whole list.
- **Tests:** `CompatibilityTests` decode every fixture with extra unknown fields and unknown enum values added; a
  daemon test posts every request with an unknown extra field. Both must pass.

## 4. Features, not version numbers

`GET /v1/machine` lists what the daemon can do: `features: ["chat-image", "self-update", ...]`. The app decides by
feature, never by comparing version numbers: no "Image" section for a machine without `chat-image`, but a line
"Update <machine> to give chats an image" with the Update button. Feature names are added, never removed or reused
inside a major.

## 5. The lifeline: always able to update

Three things never change their shape, in any major, so any app can update any daemon it can reach:

| Route | Answer |
|---|---|
| `GET /v1/machine` | at least `contractVersion`, `version`, `features`, `update`: `{ state: idle \| running \| failed \| done, message, version, packageSha256, at }` (the last update; `message` = why it failed, `version` = the version it installs, `packageSha256` = SHA-256 of this machine's own package) |
| `GET /v1/update/package` | this machine's own installed release package (the same tarball `deploy.sh` installs, kept as `<install dir>/release.tgz`), `application/gzip`; 404 `not_found` when the install has none |
| `POST /v1/machine/update` | body: a release package (at most 20 MB), header `X-Fardesk-Package-Sha256`; 400 on a wrong hash or a body that is no release, 409 while an update runs; otherwise answers `{ ok: true, state: "running" }` at once, installs it in a background process that survives the service restart, and `update.state` tells the rest |

How an update spreads (push, so no machine needs credentials for another):

1. One machine gets the new release the normal way (owner deploy, or `scripts/setup.sh` and `fardeskd update` from the GitHub repository).
2. Every app and the coordinator see that the others run an older version (Settings > Machines shows each machine's
   version; a line "2 machines can be updated" with **Update all**).
3. **Update all** (app via `POST /v1/hub/update-all`, or coordinator tool `update_machines`): the hub (it holds a
   token for every machine) fetches the package from the newest machine and posts it to each older one, itself last.
   It answers `{ source, version, machines: [{ name, from, result: started | current | failed, message }] }`. Without
   a hub the app does the same relay itself (about 2 MB per machine). Each machine checks the SHA-256, installs,
   restarts through launchd or systemd; the app shows each machine's progress until its version changes (`update.state`
   `running`, then `done` once the new daemon runs, or `failed`). A failed install says why in `update.message` (the
   last line of the installer log).

Trust: the package comes from a paired machine of the same tailnet over Tailscale, like every other call; only a
holder of that machine's token (the paired phone, its hub) can post one, and the hash is checked before installing.
A machine that trusts a publisher key also checks the package's signature first (feature `signed-update`, a new route and
an optional header next to the unchanged lifeline; [RELEASE-SIGNING.md](RELEASE-SIGNING.md)).

## 6. The app is older than a daemon

A daemon lists `minAppVersion` in `/v1/machine` only when a feature it is about to rely on needs it. Inside a major
this stays empty, because of 2 and 3. When the app sees a daemon of a newer major, it shows "This machine runs
Fardesk 5. Update the app." and keeps using the lifeline only.

The app words a mismatch by the machine's `contractVersion` (`ContractVersion.mismatchText`): a machine of an older
major shows "This computer runs an older Fardesk. Update this computer." with the update button, a machine of a newer
major shows "This computer runs a newer Fardesk. Update the app."

The compatibility rule is a gate: the client tests of the current checkout run against the daemon of the previous
release, built from its release tag. A test of a feature the previous release does not have is skipped there, because
the app never calls a feature the machine does not list (section 4).

## 7. The next major

A daemon 5 keeps serving contract 4 on `/v1` for the whole of major 5, and the new shapes under `/v2`. An app 5
talks `/v2` to daemons of contract 5; to a daemon of contract 4 it shows that machine with **Update** only (the
lifeline). So mixed fleets keep working during the move, and every old machine is one tap from the new version.
