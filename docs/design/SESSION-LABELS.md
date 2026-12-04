# Session labels: rename, colour, pin (2026-11-17)

Goal: colour code and rename sessions from the session menu, and pin them with a swipe action on the list.

## Contract (daemon <-> app)

Every `SessionSummary` gets one new field, always present:

```json
"label": { "name": "Release work", "color": "#1AA1FB", "pinned": true },
"autoColor": "#0B9371"
```

- `name`: string 1-80 chars after trim, or `null` (no custom name: the app shows `title`). `title` itself never changes.
- `color`: the user's own colour, `#RRGGBB` in upper case, or `null`. Any such colour is valid (the system colour picker
  can choose any); anything else (a name, lower case, `#FFF`) is a 400 `invalid_request`. There are no colour names on
  the wire.
- `autoColor`: the colour the daemon gave the session (automatic colour coding), always one of the 64 presets, or `null`
  while it has none yet. The user's `color` wins over it.
- `pinned`: boolean.

### The 64 presets

Defined once in `daemon/fardeskd/src/contract/palette.ts` and generated into
`daemon/fardeskd/schema/fixtures/LabelPalette/presets.json` (name and colour, in picker order = hue order). The app's table
(`LabelPalette`) must equal that file (`LabelPaletteTests`). They are never red, orange, green or grey (those mean state,
COLOUR-CODING.md), all visible on white and on black (contrast at least 2:1, WCAG 2.1) and every two at least 7 apart in
CIEDE2000 (`palette.test.ts`, `LabelPaletteTests`, with the reasons for the numbers).

### Automatic colour coding

On by default (Settings, "Automatic colours", per device). The daemon assigns each session its colour once, in
creation order (oldest first, then session id): the preset farthest in CIEDE2000 from every colour shown for the other
sessions of the machine (user picks included), so taken or too-close colours are skipped; with all 64 in use the least
used one repeats. The assignment is kept in `auto-colours.json` in `stateDir`, so it is the same after a restart and on
every device. The user's colour always wins; with the switch off only user-picked colours show. The colour is shown as the
bar next to the session, never as text colour.

New route, same shape as `/mute`:

`POST /v1/sessions/:id/label` with a strict body where every key is optional (a patch):
`{ "name"?: string | null, "color"?: "#RRGGBB" | null, "pinned"?: boolean }`.
An empty name after trim is stored as `null`. Unknown session id: the same error as `/mute`. Answers `{ ok: true }`.
The hub proxy `/m/<machine>/v1/...` forwards it unchanged.

Who set it (4.6.0): the label carries `nameSource` and `imageSource`, each `user` or `auto` (absent = the
user). The daemon's own naming and the coordinator write as `auto` and are refused (`conflict`) where the user set
a value; the coordinator replaces a user's value only when the user asked for exactly that
(`by: "auto-on-request"`). The user's own write always wins and removes the mark. Chats whose title does not help in
the list get a short name of their own from one small model call per batch (`coordinator.nameChats`): chats that show
the same title, and chats whose title (it usually comes from the terminal tab) does not say what the chat is about. A
title that fits is kept, and each chat is looked at once a day at most. Every automatic name reads "project: current task"
(e.g. "fardesk: question card", at most 40 characters), also the coordinator's `rename_session`.

Emoji pair (feature `chat-emoji`, owner 2026-11-24): `label.emoji = { main, companion }`, two single emojis that rhyme or pun
(shark + bark, elephant + pants). The coordinator sets it with `set_session_emoji`, its default way to give a chat a
picture; it is written as automatic, so it never covers a picture the user chose (`auto-on-request` aside). The app draws
it exactly like its own emoji pictures (colour and tilt from the chat id), in either picture style. Absent = the app's
own pair from the chat id (`EmojiPicture.pairs`, word games too).

### Families (#242, feature `chat-family`)

Chats that belong together get a family look. Every `SessionSummary` may carry `family`: an opaque key of 16 hex
characters, the same for every chat of one project on that machine, absent for a chat without a family and from an older
daemon. The daemon decides the family (`sessions/familyRoot.ts`, `sessions/familyStore.ts`):

- The project is the root of the git repository the chat's folder is in; a linked worktree belongs to the repository it was
  made from. Without a repository, the folder itself.
- No family for a catch-all folder: the filesystem root, the home folder and every folder above it, and a folder that is not
  a repository but directly holds repositories (a folder of projects). A repository at the home folder (dotfiles) is no
  project for the folders below it.
- A chat made from another chat under a new id (fork, a resume, takeover or clear that gave a new id) joins the family of
  the chat it came from. A Fix it helper starts in the folder of the chat it fixes, so it is in that family too.
- The key is a hash of a random seed of the machine and the project folder, never the path. Seed and joined chats are kept in
  `families.json` in `stateDir` (owner only, atomic write), so the keys stay the same after a restart.

The family look: same hue and big emoji per family, a small step per chat. Who decides what:

- Daemon, `autoColor`: a family gets one base preset (far from the colours in use, or the colour its oldest chat already
  had, so an existing family keeps its look), kept in `families.json`. Each chat of the family takes a preset of nearly the
  same hue (within 15 degrees, at most 5 per family, closest first; `familyColours` in `colour/autoColour.ts`), so
  chats of one family differ by at least 7 in CIEDE2000. A chat without a family is coloured as before.
- Daemon, the abstract picture (`service/autoImage.ts`): the colour of the disc comes from the family, the pattern from the
  chat id. The image hash includes the family, so devices fetch the new picture.
- App, the emoji picture (`EmojiPicture`, drawn on the device from `family`): the big emoji and the base colour of the
  ground come from the family key; the companion, a lighter or deeper step of the ground and the tilts from the chat id.
  A word-game pair the coordinator chose for the chat replaces the two emojis, the family ground stays.
- Names: the daemon's namer and the Generate button mark the chats of one family alike in the prompt ("family: A") and
  list the names the family already has, so a new name takes the same project part ("Project: mobile", "Project: flow
  test"). The coordinator's `list_sessions` rows carry `family`, `name` and `emoji` when a chat has one; its tools keep the
  project part, the main emoji and the picture's motif and colour of a family. The app's "suitable image" request names the
  family's colour and motif (from `EmojiPicture.familyLook`) and the other chats of the family.
- Never touched: the user's own colour (`label.color`, it wins over `autoColor`), the user's own picture and a pair or name
  the user set. The label store refuses automatic writes on them.

Generate: on a machine with the feature `generate-name` the Session sheet has a Generate button next to the Name field.
`POST /v1/sessions/:id/name` (no body) names that one chat with one small model call in the same form, writes it for the
user (it replaces their own name: they asked for it) and answers `NameResult {ok, name}`.

Storage: `labels.json` in `stateDir`, strict zod, same helper as `mutes.json`; an entry whose name and colour are
null and pinned is false is removed. A pinned ended session stays in the list even past `listEnded` /
`listEndedWithinHours` (pinning means "keep it here").

## App

- Long-press menu and the Session info sheet: "Rename..." (text field alert, empty = back to the original title),
  "Colour" submenu (the eight vivid system colours red, orange, yellow, green, teal, blue, purple, pink as a palette row,
  "More colours" = Apple's colour picker, which opens on its grid, "No colour"), "Pin" / "Unpin". The info sheet's Colour row
  is the system colour well (`ColorPicker`, no opacity) plus "No colour". Standard parts only (owner, 2026-11-24); the
  64 presets are for automatic colours, the picker never shows them as a grid of its own.
- Row: shows `label.name ?? title`; a coloured bar on the leading edge (the user's colour, else `autoColor` while "Automatic colours" is on); a pin glyph when pinned.
- Swipe from the leading edge (left to right): Pin / Unpin, next to the existing unblock swipe.
- Pinned sessions come first inside their machine section, then the usual order.
