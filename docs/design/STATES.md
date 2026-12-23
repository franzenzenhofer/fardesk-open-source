# STATES.md - every state, every screen (4.1.0)

Owner: the product manager. Every 4.1.0 ticket takes its acceptance
from this file; a build is accepted only when each row below matches the demo screenshots. Code that implements a
row names it (`STATES.md S3`). Change a row here first, then the code.

Design principle (owner, 2026-11-22): do not make the app more complicated. Very clean, but every piece of
information that is shown makes sense to a non-specialist at a glance: what it is, what state it is in, what to do.

Words in the tables are the exact strings. `<...>` is filled from data. "·" is the separator `FeedSymbol.separator`.
"Today" notes describe 4.0.1 (commit 518232e) where it differs; file:line refers to that commit.

## Rules that hold for every row

1. **Attention is always actionable.** Every session that counts as "needs you" (orange, counted in the bottom
   bar "3 need you") shows exactly one card in its chat the moment the chat opens, and that card has at least one
   button that does something. No orange row without a card, no card without a button. Test: `AttentionInvariant`.
2. **One status word per state**, one icon per state, one colour per state, from one table in `FardeskStore`
   (`SessionPresentation` + `SessionRowGlyph`). App, CLI, widget, Live Activity and push use the same words.
3. **No pause sign and no check mark as a status** anywhere. "Can resume" is never a status.
4. **Colour means state** (`public/docs/design/COLOUR-CODING.md`): green working, orange needs you, black your
   turn, grey stopped / offline, red broken or destructive. The only other colours are the user's own labels.
5. **Nothing runs on a swipe alone.** One button per side, `allowsFullSwipe: false`, an action runs on tap.
6. **The row is the owner's design kit** (`LIST-ROW.md`): agent avatar with the state badge, title with the time,
   one muted preview "State · newest line". No home chip, no chevron, no tags.
7. **Power settings live in Settings**, never on the list or the chat.
8. **Demo:** everything that needs a real machine is greyed out and not tappable (row D1).

## Row anatomy (list)

See `LIST-ROW.md` (since 2026-11-22). In the table below, "List icon" is the badge on the avatar there
(working, in background, needs you, your turn, stopped) and "Colour bar" is the ring around the avatar: only the
user's colour, no black or grey bar.

## Session states - list and swipes

| ID | State (daemon) | List icon + colour | Status word + sentence | Colour bar | Swipe left to right | Swipe right to left |
|----|----------------|--------------------|------------------------|------------|---------------------|---------------------|
| S1 | working | `ellipsis.circle.fill`, green, pulses | "Working" · what it does now (daemon `summary`) | black; manual colour if set | Pin / Unpin | End this chat |
| S2 | working in the background (idle, a background job of the agent still runs; A3) | `ellipsis.circle`, green outline, no pulse | "Your turn · 1 job running" (green, no dot; "2 jobs" for more) · what runs | black; manual colour | Pin / Unpin | End this chat |
| S3 | waiting, permission | `exclamationmark.circle.fill`, orange | "Needs your approval" · `<tool>: <summary>` | black; manual colour | Pin / Unpin | End this chat |
| S4 | waiting, question | `exclamationmark.circle.fill`, orange | "Needs your answer" · the question | black; manual colour | Pin / Unpin | End this chat |
| S5 | waiting, terminal (any source, see S5a-c) | `desktopcomputer`, orange | "Needs you at the computer" · the dialog text, if known | black; manual colour | Pin / Unpin | End this chat |
| S5d | waiting, terminal, dismissed from a phone (#260, feature `dismiss-attention`) | `desktopcomputer` badge, grey | "Waiting at the computer" · the dialog text, if known; not in "N need you", not under "Only chats that need you", no push | black; manual colour | Pin / Unpin | End this chat |
| S6 | idle | `arrowshape.turn.up.left.circle.fill`, black | "Your turn" · last line of the answer | black; manual colour | Pin / Unpin | End this chat |
| S7 | ended | `stop.circle`, grey | "Stopped" (no sentence) · 2h | grey; plus the manual colour bar next to it if set | Pin / Unpin | Remove from list |
| S8 | hidden (removed from list, new daemon set) | not in the list | - | - | - | - |
| S9 | waiting, reason unknown (`waitingFor == nil`) | should not happen; `exclamationmark.circle.fill`, orange | "Needs you" | as S5 | as S5 | as S5 |
| S10 | starting (placeholder while a session starts) | `ellipsis.circle.fill`, grey | "Starting" · "Starting Claude on <machine>" | black | none | none |

Notes:
- Today (4.0.1): working `play.circle.fill` (`SessionRowGlyph.swift:14`) but `circle.dotted` in `FardeskSymbol.swift:5`
  (two tables disagree); idle `pause.circle.fill` "Idle"; ended `checkmark.circle` "Ended" + "Can resume"
  (`SessionPresentation.swift:41-58`); home chip in the row (`SessionRow.swift:41`); time column + chevron
  (`SessionRow.swift:49-50`).
- Swipes today: leading Open (+ Allow / Answer), trailing Deny, Stop, End session, full swipe on both sides
  (`SessionSwipePlan.swift:13-27`, `SessionRowSwipes.swift:19-23`). 4.1.0: exactly the two columns above.
- "End this chat" runs on tap, without a second dialog: a stopped chat can always be resumed, so nothing is lost
  (product decision, see PRODUCT-MANAGER.md). Fill: red (`SwipeFill.broken`). Pin: black (`SwipeFill.ready`).
  "Remove from list": grey (`SwipeFill.inactive`); undo in Settings > Sessions > Hidden chats.
- A hidden chat that becomes live again (resumed elsewhere) leaves the hidden set and shows again.
- Agent mark: monochrome line mark, 20 x 20, from `agent` on `SessionSummary` (`claude` | `codex`). Same colour as
  the title text. Never a brand colour.
- "All homes" filter menu (owner item 23): shown only when a machine has more than one Claude home. Once other
  agents exist it becomes one grouped menu: All / Claude Code (each home) / Codex / Pi, a group only when it has
  sessions. The home name itself is never on a row; it is in the info sheet.
- Title: up to 2 lines; when longer, it ends with "..." at a word boundary and the chat header shows it in full.

## Session states - chat and push

| ID | Chat header (under the title) | Chat card (what to act on) | Chat footer | Push text | Tapping the push opens |
|----|-------------------------------|----------------------------|-------------|-----------|------------------------|
| S1 | "Working" (green) · machine | none | composer + Stop button; if the terminal cannot be typed into: "Running in a terminal" + "Take over" | none | - |
| S2 | "Your turn · 1 job running" (green) · machine | none | composer | "done" push waits until the background job ends | - |
| S3 | "Needs your approval" (orange) · machine | Permission card: tool, what it will do, folder; buttons Allow, Deny (Allow always when offered) | composer stays below the card | title: chat title; body: `<tool>: <summary>`; actions Allow, Deny | the chat, scrolled to the card |
| S4 | "Needs your answer" (orange) · machine | Question card: the question; one button per option | composer (free answer) | title: chat title; body: the question; action Reply | the chat, scrolled to the card |
| S4b | "Needs your answer" (orange) · machine | Dialog card (feature `claude-dialogs`): Claude Code's own title and words, one button per choice it offers. "Resume this conversation?": "This conversation has been inactive for 3 h and is 426k tokens long. Resuming it will use about 12% of your 5-hour usage limit." with Resume, Start a new conversation, Resume from summary, Not now. A dialog kind this app cannot show: "Claude Code asks something this app version cannot show. Answer at the computer or update the app." with only Not now | composer stays below the card | none from the app | the chat, scrolled to the card |
| S5a | "Needs you at the computer" (orange) · machine | Terminal card (hand-off, terminal can be typed into): "Waiting at the computer", the dialog text, one button per option (question) or Allow / Deny (permission), then "Take over" (where the session allows taking it over) and "Fix it" | composer | "Still waiting at the computer: <request>" (replaces the request push, same collapse id); no actions | the chat, scrolled to the card |
| S5b | same | Terminal card (hand-off, cannot be typed into): "Waiting at the computer", the dialog text, buttons "Take over" (continue the chat on this device; Claude asks again here) and "Fix it", line "Or answer at the computer." On the Mac app, when the session runs on this Mac, "Take over" becomes "Show in terminal" | "Running in a terminal" + "Take over" (the chat cannot be typed into while the dialog waits) | as S5a | the chat, scrolled to the card |
| S5c | same | Terminal card from the registry alone (no request held by the daemon, e.g. after a daemon restart or a dialog that never asked the phone): "Waiting at the computer", the dialog name if the registry gives one, else "A dialog is open in the terminal", buttons "Take over" and "Fix it", line "Or answer at the computer." | as S5b | "Needs you at the computer: <dialog name>", once, when the wait has lasted 20 s (`push.terminalWaitAfterSeconds`); none when the hand-off push already said it | the chat, the card visible |
| S5d | "Waiting at the computer" (grey) · machine | The same card as S5a-c with a grey title "Waiting at the computer" and no Dismiss. Before it is dismissed, S5a-c show "Dismiss" last on the card and as a chip directly under the row's line (only on a computer that lists `dismiss-attention`): it dismisses this one wait for every device; nothing reaches the dialog, the chat is not muted, a new wait shows as normal | as S5b | none | the chat, the card visible |
| S9 | "Needs you" (orange) · machine | "Needs you" card (#101): "Claude Code waits for something this app cannot tell. Tap Fix it and a new Claude looks into it." with Fix it; it never says "at the computer" | as S5b | "Needs you" (none for a reason the daemon did not name) | the chat, the card visible |
| S10 | "No progress for N min" (orange) · machine (4.5.0) | Stalled card: "No progress for N min. Tap Fix it and a new Claude looks into it." with Fix it | composer + Stop as in S1 | "No progress for N min: <summary>", once per stall | the chat, the card visible |
| S6 | "Your turn" (black) · machine | none | composer; a message is sent at once, the app asks nothing first | "done": title: chat title; body: last answer, up to 160 characters; actions Reply, Open | the chat, at the end |
| S7 | "Stopped" (grey) · machine | none | status line "Stopped 2 h ago", then buttons Resume, Resume from summary, Start fresh here (no composer) | "ended": body: session summary or "Session ended" | the chat, at the end, footer visible |
| S8 | (opened from Settings > Sessions > Hidden chats) as S7 + "Restore to list" | none | as S7 | none | - |
| S10 | step log "Starting Claude on <machine>..." | none | composer disabled until the session exists | none | - |

Notes:
- A request push (S3, S4) is withdrawn on every device the moment the request is answered anywhere else (phone,
  other device, terminal) or expires: a quiet "resolved" push with the same collapse id replaces it.
- The "Start fresh here" button starts a new chat in the same folder, with the same permission mode and the same
  Claude home. For a live chat the same button clears it ("Clear" = same folder, fresh context).
- Cancel exists only inside dialogs, never as a footer button.
- Info sheet (chat title tap): sections "Name", "Colour", "Pinned" (three, not "Your label"); facts: Machine,
  Claude home (last path part, e.g. `.claude`), Started in (start folder), Folder, Model, Permission mode, Started,
  Last activity.
- Actions menu (owner item 20): "Fix it" is a top-level item (and a button on every at-the-computer card, S5a-c,
  S9). It starts a new chat with a fix prompt (what the stuck chat waits on, its folder, its id) on the session's
  machine; if that machine is offline, on the coordinator's machine; both offline: "Fix it needs <machine> or the
  coordinator online. Both are offline." and nothing starts. Fork moves under "More".

## Never a dead end (4.5.0)

Rule: every state in which a session wants something ends in an answer control or a "Fix it" button, and the owner
hears about it without having the app open. The rule is a test (`NoDeadEndTests`): a new card case that offers
neither does not pass.

- Fix it is on every card that cannot be answered from the phone: the hand-off that cannot be typed into (S5b), the
  registry-only wait (S5c), the wait of an unknown reason (S9), "Loading the approval it waits for...", the dialog kind this app cannot show, and the
  stalled card (S10).
- A permission that waits at the computer and can be answered from the phone (S5a, #240) shows Deny and Allow first,
  the command or file they approve above them, and Fix it underneath as a full flat button (one decision:
  `TerminalRequestPresentation.actions(for:)`). Fix it never types into a terminal blind: its helper reads the
  screen first and presses a key only when the dialog it answers is on it.
- A plan that waits at the computer (#204) shows the plan card: "Ready to code?", the plan with "Show the whole plan",
  and, when the daemon read the dialog on the screen and can type into it (feature `plan-at-terminal`), the dialog's own
  buttons in its order ("Yes, and use auto mode", "Yes, manually approve edits", "Tell Claude what to change" through the
  composer), Fix it underneath as a full flat button. When it cannot be typed: the plan, "Or answer at the computer." and Take over; where
  the chat cannot be taken over either, the card says why it cannot be answered from here, with Fix it. Fix it alone,
  without that reason, is never the card of a plan or a permission (`NoDeadEndTests`).
- One card, one button stack (owner, 2026-12-02: "DRY code! DRY UI!"): every card that waits for the owner and the card
  of a failed start is drawn in one frame (`CardFrame`) from one `CardFace`: title line, where line, the card's content,
  its notes, its buttons. One order rule (`CardFace.stack`): the answers first (the affirmative one solid, Deny red, the
  other choices flat; Deny and Allow side by side), then the ways on in one order, Load again, Chat about this, Fix it,
  each a full-width button. Fix it is the solid button only where nothing else on the card is. A card says "Tap Fix it"
  only when it shows the Fix it button (`CardFaceTests`).
- Stalled (S10): a session that says Working but wrote no transcript line and changed nothing in its registry file for
  10 minutes, or 60 minutes while a tool call runs (`sessions.stallAfterMinutes`, `stallToolAfterMinutes`). The
  daemon reports `stalledSince` only while that holds. The clock starts no earlier than the start of the turn as the
  daemon saw it: a chat resumed days after its last line is not stalled for its first 10 minutes. The push goes once
  per stall and never on the first sight of a turn; the app drops a stall that comes in the same update as the start
  of the turn (an older daemon sent one for a resumed chat, #236).
- A registry status word the daemon does not know is never "Your turn": it shows as a wait at the computer with the
  word, so Fix it is offered.
- Right after an answer from the phone the row does not flash "Needs you at the computer": the registry gets three
  polls to follow.
- A request of a session the daemon owns that got no answer in time ends as expired: nothing waits at a computer
  for it.
- A question with several questions, or with choices of which several may be picked, shows all of them and sends
  one answer per question (feature `question-parts`).
- A question shows what the terminal shows next to its options: each option's description, and its preview (the
  email, code or mock-up being decided) in a monospace box, whole (feature `question-previews`).
- Machine header (feature `machine-health`): "Approvals from <home> do not reach this phone." with Repair (installs
  the hooks, with the usual backup of the settings file), and "N sessions could not be read."
- A message that was not confirmed in time and arrived later is not sent a second time by Retry.
- A session whose process went away in the middle of work says so: `endedWhile` (working or waiting); the ended
  push starts with "Stopped while working" or "Stopped while it waited for you".

## A failure of a computer: Try again, Report (4.24.0, #218)

Rule: every failure that comes from a computer offers Try again, and "Report to the Coordinator" when the computer
wrote a failure record for it (its error answer names a `failureId`, feature `failure-records`). Close or OK alone is
a dead end. The surfaces are one list, `FailureSurface`, and every one draws its controls from `FailureWays`
(`FailureWaysView` in the app); `NoDeadEndTests` fails on a surface without them and on any other view that reads a
failure the model holds.

| Surface | Where | Controls |
|---|---|---|
| Alert "Something went wrong" (a call the owner tapped, outside a chat) | `MachinesView` | Try again, Report to the Coordinator, OK |
| Failed line in a chat or at the top of the list | `NoticeRow` in `StatusViews` | Try again, Report to the Coordinator (small, under the line), Dismiss |
| Failed step (a start, resume, take over, clear, fork, compact, load) | `StepLogView` in `StatusViews` | Try again, Report to the Coordinator, under the step |
| Message "Not sent" | `PendingMessageRow` | a tap on the message and Try Again in its menu; Report to the Coordinator under its footer |
| New chat that could not start (#217) | `NewChatFailureCard` | Try again, Change something, Start with another agent, Report to the Coordinator, Close last |

- One tap, nothing typed. The control then says "Reporting...", then "Reported" (a tap opens the chat that got it and
  sends nothing) or "Kept, sends later". A second tap never sends a second report. From the alert, which closes with
  the tap, the list says what became of it.
- The report goes to the Coordinator when its computer is online, the Coordinator is on and it has
  `failure-records` (its tool `read_failure`). Else to a helper chat on the computer that failed, named
  "Report: could not <action>", started in the home folder (the way Fix it starts one). Else it is kept on the phone,
  on disk next to the offline cache, and goes the next time a computer answers the app: its live connection opens,
  the hub lists it online again, or any call to it works.
- The report text names the record id and the computer, and adds what only the phone knows: what was tapped, the
  screen, the chat id, the app's version, build and system, the time of the failure and of the tap (and of the send,
  when it was kept). Never the text of a message, never a token: the shown reason is cut to 300 characters and
  cleaned like the daemon cleans a record.
- An older computer sends no record id: no Report, Try again stays. The Report control wears the Coordinator's symbol
  and is off in the demo like every session action.

## The list shows what is going on (4.6.0)

- Listed: every session that works or waits, every session with something running in the background, and idle
  sessions that moved within the last 72 hours (`sessions.listQuietAfterHours`). A quiet one returns by itself the
  moment it moves again.
- Stopped sessions: the newest 10 that stopped within the last 28 hours (`listEnded`, `listEndedWithinHours`; an older
  config's `listEndedWithinDays` still counts in days). The helper chats that
  "Fix it" starts leave the list when they end.
- The app shows fewer of them when a computer has many live chats: stopped chats fill its list up to 10 rows, and
  there are always up to 5 of them, so at most max(5, 10 - live chats), the newest first. Pinned chats and chats that
  need the owner are not counted. The stopped chats left out are in "Older chats" (`StoppedChatsLimit`).
- Pinned sessions always stay. Everything else is found under "Older chats" and by the coordinator
  (`search_sessions`), which can also resume it.
- Every chat has a picture: its own, or a default one from its session id (no model call): an emoji picture drawn
  by the app, or the colourful pattern the machine generates (Settings > Appearance > Pictures).
  A stopped chat shows its picture in grey.

## Opening a chat (owner item 21: fast, never stuck)

- The chat opens at once at the newest rows: from the cache if there is one, else the newest page (50 rows) from
  the daemon. Any open card (S3-S5, S9) and the footer show in the first frame that has data.
- Never the full history first: older rows load only when the owner scrolls up ("Load earlier").
- No blocking spinner over the chat. While the newest page loads, the step log row says "Loading the last 50
  rows..."; when it fails, it says why in plain words and the cached rows stay.
- Targets (checked on the demo world and on one live huge chat): first content from cache under 0.5 s, from the
  network under 2 s; a chat of any length opens within the same time as a short one.
- Today (4.0.1): the app already shows the cache first and asks for 50 rows (`AppModel+Actions.swift:42-62`,
  `firstPageRows = 50` in `AppModel+Steps.swift:8`) and records `session.open` timings. Where the time goes on a
  huge chat (daemon reading the whole transcript for one page, the stream, or the app rebuilding derived rows) is
  not measured yet: the ticket measures first, then fixes the slow part.

## Attention sources (why a "needs you" opened a chat with nothing to act on)

Verified against commit 518232e (4.0.1). Each source has a ticket; a fix is accepted when its row above holds.
Tickets: a, b, h -> #109; c, d, e -> #110; f, g -> #112; background work -> #111; invariant tests -> #113
(all under #101 and the 4.1.0 epic #130).

| # | Source | Where (4.0.1) | Effect | Target row |
|---|--------|---------------|--------|------------|
| a | Registry-only terminal wait: Claude Code's registry says "waiting" and the daemon holds no request, so the session is reported `waiting / terminal`. The chat shows cards only for broker activities (pending or handed-off requests), so there is no card. | `daemon/fardeskd/src/sessions/status.ts:80-85` (`waitingOf`), `apps/Fardesk/Sources/SessionFeedOverlays.swift:10-15` | orange row, empty chat | S5c |
| b | Daemon restart: the broker keeps requests only in memory, so after a restart a dialog still open in the terminal has no request; it falls into (a). | `daemon/fardeskd/src/permissions/broker.ts:132-133` (ledger is a `Map` in memory), `broker.ts:243-245` (`close` expires all) | orange row, empty chat | S5c |
| c | After an answer from the phone the broker resolves the request at once (`pendingKind` = null), but Claude Code's registry still says "waiting" until it rewrites its file; until then `status.ts:84` reports a terminal wait. Registry poll: 1 s (`config/config.ts:31`). My inference: the window is one poll or longer, depending on when Claude Code writes the registry. | `status.ts:83-84`, `permissions/broker.ts:137-143` | after answering, the row turns "Needs you at the computer" with no card for a moment | S3 -> S1, no S5 flash (grace: one registry change) |
| d | A handed-off question never expires on tool finish: `isCallOf` returns false for anything but a permission, so only the registry leaving "waiting" or the session ending clears it. | `permissions/broker.ts:213-216`, called from `service/core.ts:81-83` | stale "Waiting at the computer" question card | S1 / S6 |
| e | The app's feed refresh only upserts: a cached pending card that the daemon no longer lists stays on screen. | `packages/FardeskKit/Sources/FardeskStore/SessionFeed.swift:65-77` (`var changed = false`, line 73) | a card for a request that no longer exists | card disappears when the daemon stops listing it |
| f | Pushes are never withdrawn: the notifier pushes only pending requests and nothing on resolve; the app removes delivered notifications only when push is switched off. | `daemon/fardeskd/src/push/notifier.ts:196-199`, `apps/Fardesk/Sources/PlatformPush.swift:38` | an old "needs you" push opens a chat with nothing to do | push withdrawn (S3, S4 notes) |
| g | The hand-off push fires on every broker time-out without checking that the dialog still waits. | `daemon/fardeskd/src/service/hooks.ts:33-34`, `push/notifier.ts:204-208` | "Still waiting at the computer" when nothing waits | S5a push only while it waits |
| h | A handed-off request whose terminal cannot be typed into shows a card with no button: only "Answer at the computer". | `packages/FardeskKit/Sources/FardeskStore/TerminalRequestPresentation.swift:21-25`, `apps/Fardesk/Sources/TerminalRequestCard.swift:20-32` | card with nothing to tap | S5b |

## Machine states (section header in the list)

| ID | State | Header (name + word) | Rows | Tap on the header opens | Words in the sheet |
|----|-------|----------------------|------|-------------------------|--------------------|
| M1 | online | name, green dot, no word | normal | nothing (long press: reorder machines) | - |
| M2 | slow (the hub's probe timed out, or a direct request took longer than 5 s, while the connection stands) | name, grey word "Slow" | normal | reason sheet | "<machine> answers slowly (no answer within 5 s). It may be busy or on a weak network. Fardesk keeps trying." |
| M3 | offline: Tailscale off on this device | every machine: grey word "Offline"; one line at the top of the list: "Tailscale is off on this phone." | cached, dimmed | reason sheet | "Tailscale is off on this phone. Fardesk works only over Tailscale. Open the Tailscale app and turn it on." (from `TailscaleRequirement`) |
| M4 | offline: Tailscale off on that computer, or it is asleep / off | grey word "Offline" · "since 5m" | cached, dimmed | reason sheet | Hub knows (its Tailscale shows the peer offline): "<machine> is not on Tailscale. It is asleep or off, or Tailscale is stopped there. On that computer, turn Tailscale on." Direct mode, no answer: "No answer from <machine>. It is asleep or off, or Tailscale is stopped there." |
| M5 | offline: daemon not running (connection refused) | grey word "Offline" | cached, dimmed | reason sheet | "<machine> is on Tailscale, but Fardesk is not running there. On that computer, run `fardeskd status`." |
| M6 | refused token (logged out) | orange word "Pair again" | cached, dimmed | reason sheet with button "Pair again" (opens the scanner) | "<machine> no longer accepts this device: the pairing was removed, or Tailscale was reinstalled here. Pair again: on that computer run `fardeskd pair`. Or, on a device that is still paired, open Settings > Machines > Pair another device." |
| M7 | unknown (no answer yet, no reason known) | grey word "Connecting", after 10 s "No answer" | cached, dimmed | reason sheet | "No answer from <machine> since <time>. Fardesk cannot tell why yet. Check that the computer is awake and Tailscale runs there." |

Notes:
- The daemon cannot report "waiting for Tailscale" itself: while Tailscale is off it has no tailnet address and
  listens nowhere (it binds only to the tailnet address). The reason in M4 comes from the hub's own Tailscale view
  of its peers; in direct mode from the phone's own check (is the phone on Tailscale, refused or timed out).
- The daemon's stdout log lines carry an ISO-8601 UTC timestamp, so "waiting for Tailscale: stopped" says when.
- Today (4.0.1): the header shows "Offline" + "since"; the hub's `problem` text exists (`MachinePresentation.swift:33`)
  but no tap shows it; there is no slow state.

## Coordinator (the first chat of the list)

One chat row above all computers, drawn like every other row, with the Fardesk icon as its picture. It is always there and
opens in every state. While its computer is away, what was said stays readable; turned off, there is no chat to read.

| ID | State | The row says | Badge |
|----|-------|--------------|-------|
| K1 | available (the Coordinator's machine online and running it: the hub, or the computer that reports one when there is no hub) | its last answer; before the first message "Ask about any chat, or give it work" | like every chat: working, your turn, needs you |
| K2 | turned off on the hub (`coordinator.enabled: false`) | "Turned off on <hub>"; its screen says how to turn it on again | stopped (grey) |
| K3 | hub offline, no stand-in took over | the hub's reason (M2-M7) | stopped (grey) |
| K4 | hub offline, a stand-in took over | its last answer, as in K1; its screen names the computer it runs on now | as in K1 |

While the hub is only being connected (app start) the last answer stays.

While a stand-in is at work, the line at the top of the list says: "The hub (<hub>) does not answer. <computer> stands in for it
until it is back." It is information (grey), not a failure: every other computer works as before, and there is nothing to tap.
"Pair another device" is not offered meanwhile, because a new device pairs with the hub.

## Demo

| ID | State | What shows | What is greyed out and not tappable |
|----|-------|------------|-------------------------------------|
| D1 | demo world (fake data) | one small inline line at the top of the list content: "Demo content", never floating over anything; all rows S1-S7 and machines M1-M7 for browsing; chats open read-only | composer and send, swipe buttons, Actions menu, New session, Fix it, Report to the Coordinator, card buttons (Allow, Deny, options, Take over), footer buttons (Resume, Resume from summary, Start fresh here), Pair again, notification settings, add / remove machine |

## Settings (one level down, iOS-style drill-down)

Machines (order, shown name, hub, add by QR, remove = delete this pairing) · This device (name, paired since,
Tailscale node) · Notifications (each push type, per machine, muted chats with unmute, quiet "done" pushes) ·
Appearance (Automatic colours, default off; list density) · Sessions (show stopped for N days, Hidden chats with
Restore) · Voice · Security (Face ID, lock after N min) · Data (clear cached chats, export diagnostics log) · Demo
· About (app and each daemon version, open source, licences, privacy) · Danger zone (Delete all pairings, Factory
reset; both confirm in a dialog).

## Review checklist (the PM walks this for every build)

For each row ID above: one demo screenshot (the app's built-in demo; at most one iOS simulator, on
the owner-approved machine, shut down right after), then check icon, colour, word,
sentence, bar, swipes, header, card, footer, push. Any extra element on a list row or the chat footer that is not
in this file is a rejection.
