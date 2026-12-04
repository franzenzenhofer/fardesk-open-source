# Session list row

Owner design kit, 2026-11-22. It replaces the 4.1.0 row (status glyph, agent mark, colour bar). Code:
`apps/Fardesk/Sources/SessionRow.swift` (view, `RowMetrics`), `packages/FardeskKit/Sources/FardeskStore/SessionRowModel.swift`
(what a row shows, `SessionBadge`), assets `avatar-*` and `row-pin` in `apps/Fardesk/Resources/Assets.xcassets`.

```
 ( A )  Title of the chat, one line, tail ellipsis            3h
    (•) State · newest line of the session, up to two     [pin]
        lines, muted
        ----------------------------------------------------  inset divider
```

## Surface

- One white card per machine section, the machine header outside it, rounded corners (the platform's inset-grouped card).
- Inset dividers between rows only: from the title's leading edge to the time's trailing edge. None above the
  first row, none below the last.
- The whole row is one tap target and one VoiceOver button.

## Geometry (points)

| Element | Value |
|---|---|
| Row height | 76 minimum (WhatsApp's pitch), grows with Dynamic Type |
| Avatar | 55 diameter (WhatsApp's size), 13 from the card edge; the mark inside covers about 40 % of the circle |
| Text column | 12 after the avatar; trailing edge 14.5 from the card edge |
| Badge | 24 outer, 3 ring in the card colour, centre +21 / +20 from the avatar centre (mirrored right to left) |
| Pin | 15, trailing on the first preview line |

## Content

| Element | Style |
|---|---|
| Title | 17.5 semibold, primary, one line. The time takes its space first |
| Time | 13.3 regular, secondary, on the title line. Left out while the agent runs (working, in background): it would always say "now" |
| Preview | 14 regular, secondary, up to two lines: the state word, then ` · ` and the newest line (line breaks become spaces). With no line, the state word alone ("Stopped") |
| Pin | `row-pin`, secondary, only on pinned chats |
| Agent mark | 13 pt, tertiary, at the trailing end of the preview line under the time: `mark-claude`, `mark-codex` (one-colour templates), the letter pi for pi; none for an agent without a mark (`AgentMark`) |

## Avatar and badge

The avatar names the agent (`AgentKind`): `avatar-claude`, `avatar-codex`. The kit also has Pi and ChatGPT tiles;
they join when those agents do. The avatar never changes with the state; the badge does:

| State | Badge | Colour |
|---|---|---|
| Working | solid, three white dots | green `#297851` |
| Your turn · 1 job running (jobs Claude started still run) | pale `#F3FBF6`, green outline, three green dots | green `#297851` |
| Needs you (approval, answer, at the computer) | solid, white "!" | orange `#D9480F` (not in the kit; the attention state) |
| Your turn | solid, white reply arrow | blue `#0A60E0` (the same blue as the row's 'Your turn' text) |
| Stopped | solid, white square | grey `#737680` |

A colour the user gave the chat (or an automatic colour, when switched on) is a 3 pt ring around the avatar.

## Chat image

A chat can have its own image (Session info, Image: Choose photo, Take photo, Remove image). The row then draws it
in the same 62.5 pt circle (scaled to fill) instead of the agent avatar; the state badge and the colour ring stay
exactly as they are. The label carries a content hash (`label.image`); the app keeps one 192 px square JPEG per
hash in the Caches folder and in memory, fetches it once, and shows the agent avatar until it has loaded.

A chat without its own image shows a default picture, chosen in Settings > Appearance > Pictures:

- **Emojis** (the default): a big emoji and a small companion on a soft colour, each a little tilted
  (`EmojiPicture`). The app draws it itself from the session id, so it is there with the first frame, the same on
  every device, with no request to the machine.
- **Abstract patterns**: the picture the machine generates, a disc in one of twelve clear colours with a pattern of
  white and deep shapes, also from the session id.

Either way chats are told apart at a glance, like the default pictures of chat apps. `ChatPictureChoice` decides
what a chat shows, in one place for the list, Older chats and the picture editor. While a chat is stopped its picture, generated or its own, is drawn grey (`SessionBadge.showsPictureInColour`);
it is the same picture, and it is in colour again the moment the chat lives.

## Row actions happen at once

A tap on a row action changes the list in the same moment; the machine is told after (`OptimisticRows`).

| Action | What the list does at once | When the machine refuses |
|--------|---------------------------|--------------------------|
| Remove from list | the row leaves, animated | the row comes back, a line at the top of the list says why |
| Pin, Unpin | the row moves to its new place with the pin | the pin is undone, the list says why |
| End this chat | the row turns to Stopped with the line "Ending…" | the row shows the chat as it is, the list says why |

Every action gives a short tap of haptic feedback. A row that leaves, comes back or moves is animated. An "Ending…"
row that the machine still reports as running after 20 seconds shows the machine's state again.
