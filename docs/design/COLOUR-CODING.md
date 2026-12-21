# Colour coding

The rule (2026-11-17): red is only ever used for something that is broken. Grey is for something that is not
active or offline. Orange is for something that needs the user's attention - a clear orange. Green is for
everything that is online or just okay, active.

## The rule

The app is black and white. Colour means state, and there are exactly four state colours:

| Colour | Meaning | Swift (`StateColor`) | Meaning enum (`StateTone`) |
|--------|---------|----------------------|----------------------------|
| Red | Broken: an error, a failure, or an action that breaks something (End session, Revoke, Log Out, Deny) | `StateColor.broken` = `Color.red` | `.broken` |
| Orange | Needs you: a permission, a question, a choice, a login only you can do | `StateColor.needsYou` = `Color.orange` (system orange, never brown, gold or amber) | `.needsYou` |
| Green | OK: online, working fine, active, done, live | `StateColor.ok` = `Color.green` | `.ok` |
| Blue | Your turn (owner, 2026-11-25): a session that finished its turn and waits for your next message. Its badge, its dot and its words are blue everywhere a state is shown (`SessionBadge.colourHex`) | `StateColor.yourTurn` = `Color.blue` | `.ready` |
| Grey | Inactive: stopped, offline, connecting, queued, plain information | `StateColor.inactive` = `Color.secondary` | `.inactive` |

- **One mapping for a chat's state** (owner, 2026-11-25): the badge colours live in `SessionBadge.colourHex` (green
  working, blue your turn, orange needs you, grey stopped, and grey with the computer mark for a wait at the computer the
  owner dismissed, #260). The list badge, the dot and word in the chat title and the
  words at the start of a row's second line all take their colour from it, so one state never has two looks. The agent
  avatars have their own soft tile colours (`LIST-ROW.md`).
- **Blue means "your turn", plus the two delivery checks, and nothing else** (no blue sheets; the exceptions are the owner's own message bubble, owner 2026-11-25, and links in chat text, owner 2026-12-14). The
  footer under your own message (owner, 4.1.0 and 2026-11-26): the time, then one slot of fixed width for the mark, so
  the footer never moves when the state changes (`DeliveryFooter`, `DeliveryFooterView`). Grey dotted ring, still =
  queued, or held on the computer until you answer its question in the chat (the wait in words replaces the time); grey
  dotted ring, one turn a second = sending; one grey check = the
  computer has it (the agent reads it at its next step); two blue checks = Claude got it. There is no mark in between.
  Red only for a failed message: no mark, red "Not sent" where the time was and a red "!" beside the bubble. While the agent works, three moving dots stand at the end of the chat. And (owner, 2026-11-24) the words
  "Your turn" at the start of a list row's second line, with a small blue dot before them, so a chat waiting for you
  stands out; the rest of that line stays grey (`StateColor.yourTurn`, `PreviewLead.yourTurn`). When jobs Claude started
  still run after its turn, the lead reads "Your turn · 1 job running" in green, without a dot (`PreviewLead.jobsRunning`).
- **Text and buttons stay black and white** (`.primary`, `.secondary`, `FardeskButtonStyle`). The app tint is `.primary`.
  The only coloured text is a state word next to its dot (e.g. "3 needs you") and "Not sent" under a failed message.
- **No permanent spinner for "working".** A working session is a green dot or glyph; the row glyph may pulse
  (`symbolEffect(.pulse)`), nothing else. No spinner in titles or in the rows of the chat list.
  A spinner is allowed only for a wait that ends by itself: something the user started (pairing, a login, a notice
  or step running, loading earlier messages, resuming an older chat, asking the Coordinator, a reset), a picture or
  a list being read (a chat picture, an attached picture, devices, hidden or older chats), the first hub connect
  and the app's start, and the small grey teaser of a running step between two messages in a chat. A message on its
  way has its own turning dotted ring instead.
- **One spinner, and it never blips.** Every spinner is the shared one in
  `apps/Fardesk/Sources/DesignSystem/Spinner.swift` (a layout test fails on a bare `ProgressView` anywhere else); its
  timing is `SpinnerTiming` in `FardeskStore`. It is invisible for the first 50 ms of the wait, so a wait that ends at
  once shows nothing, then it fades in. Where it stands beside words that do not wait for it (inside a button), it
  stays at least 0.5 s once visible. Where it stands in the place of the content (a picture, a status symbol, a
  list being read), it goes the moment the content is there. It is grey like the text around it.
- **One source of truth.** State meaning lives in `packages/FardeskKit/Sources/FardeskStore/StateTone.swift`
  (pure, unit tested in `StateToneTests`). Colours live only in
  `apps/Fardesk/Sources/DesignSystem/StateColor.swift`. No view writes `.red`, `.orange`, `.green`, `.blue`
  or `.gray` itself.

## Every state

| Where | State | Colour |
|-------|-------|--------|
| Session (`SessionStatus`) | working | green |
| | waiting (permission or question, `WaitingReason`) | orange |
| | idle ("Your turn") | blue |
| | ended ("Stopped") | grey |
| Session title line | dot + status word | the colour of the session's list badge (`SessionBadge.colourHex`, `StatusDotWord`) |
| Your own message in the chat | the bubble | iMessage blue with white words in light and dark mode (owner, 2026-11-25; `ChatStyle.ownFill` `#007AFF` light, `#0A64D8` dark) |
| A link in chat text (#449) | the words of an address or a markdown link | blue and underlined on a card: `#0A5FD0` on the light card (5.3:1), `#5AA9FF` on the dark card (6.9:1), both at least 4.5:1 (`LinkPalette`, tested); white and underlined in your own blue bubble. Set on the link runs (`ChatStyle.cardLink`, `ownLink`), not by the tint. The second exception to "blue means your turn" (owner, 2026-12-14) |
| Deny on a card | the words of the button | red (`FardeskButtonStyle` destructive) |
| Every card that waits for you | icon and title line | orange (`CardFrame`, the tone of `CardHeader`) |
| The card of a new chat that could not start | icon and title line | red (same frame, `CardHeader.failure`) |
| Session row glyph (STATES.md) | three dots (working, pulses) | green |
| | exclamation (needs your approval or answer), computer (needs you at the computer) | orange |
| | reply arrow (your turn) | black |
| | stop sign (stopped) | grey |
| | never a pause sign, never a check mark | |
| Session row edge | no colour picked: live | black bar |
| | no colour picked: stopped | grey bar |
| | colour picked: live / stopped | the colour / grey bar plus the colour |
| Chat picture (`SessionBadge.showsPictureInColour`) | live | in colour (the generated picture: one of twelve colours, told apart, not a state) |
| | stopped | the same picture in grey |
| Machine connection (`ConnectionState`) | online | green |
| | connecting | grey |
| | offline | grey (row dimmed) |
| | logged out (token refused, log in again) | orange |
| Hub (`HubStatus`) | connecting | grey spinner + grey text |
| | reachable | nothing shown |
| | unreachable | red symbol |
| Footer under your own message (`DeliveryFooter`) | queued (waits for the computer or a message above) | grey dotted ring, still; grey words instead of the time |
| | sending (also a temporary error that goes again by itself) | grey dotted ring, one turn a second; time |
| | the computer has it (`sent`, `delivered`) | one grey check; time |
| | held on the computer until you answer its question in the chat (`held`: the chat was idle long, #239) | grey dotted ring, still; grey "Waiting for your answer" instead of the time; a wait, not a failure; no Discard |
| | not sent on your answer ("Don't send" to that question) | as failed for good: no mark, red "Not sent", red "!"; the computer's reason on the details screen; a tap sends it again as a new message |
| | Claude got it (the transcript row) | two blue checks; time |
| | failed for good (a refusal; a temporary error stays "sending") | no mark; red "Not sent" instead of the time; red "!" beside the bubble; a tap on the bubble tries again; Discard and the reason in its long-press menu |
| | a picture uploading | white ring on a dark disc over the picture, Cancel in its middle (not a state colour) |
| Notices (`ActionFeedback.State`) | running | grey spinner |
| | succeeded | green check |
| | failed | red cross |
| | info | grey |
| Step log (`StepLog.State`) | running | grey spinner |
| | done | green check |
| | failed | red cross |
| Request card (permission or question) | shield | orange |
| Machine TOC chip | dot online / offline | green / grey |
| | "N live" | grey; no needs-you count: the chips are navigation only |
| Row at the top of the list | "N needs you", the one place of the count; a tap shows only those chats | orange |
| Row swipes | Pin, Unpin (left to right) | black |
| | End this chat (right to left, live) | red |
| | Remove from list (right to left, stopped) | grey |
| Voice recording | record dot, level meter (mic is live) | green |
| | Stop and send | green |
| Errors (login, pairing, attachment, dictation) | error text | red |
| Destructive buttons (`role: .destructive`, `.fardeskDestructive`) | End session, Revoke, Log Out, Delete | red |

## Label colours (session colour labels)

The colour of a session is a dot or bar next to it, never the colour of its text: text stays black or white. It is the
user's own pick (`#RRGGBB`, any colour) or, with "Automatic colours" on (off by default since 4.1.0: colouring
every row made them all look active), the daemon's `autoColor`, always one of the 64
presets in `daemon/fardeskd/src/contract/palette.ts`. The presets are never red, orange, green or grey, so a label colour is
never mistaken for a state; `palette.test.ts` and `LabelPaletteTests` check this (CIEDE2000 distance of at least 15 to the
four state colours), that every preset has a contrast of at least 2:1 on white and on black (WCAG 2.1 contrast ratio,
https://www.w3.org/TR/WCAG21/#dfn-contrast-ratio) and that every two presets are at least 7 apart. A colour chosen with the
system picker is the user's own choice and is not checked. The menus offer Apple's eight vivid system colours,
red, orange and green included (owner, 2026-11-24: "really go all in"): a colour the user picks is a label, shown as the
ring around the chat picture, never as a state dot or badge, so it does not compete with the state colours.
