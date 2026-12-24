# Changelog

All notable changes to Fardesk are in this file. The format follows
[Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/) and the versions follow
[Semantic Versioning 2.0.0](https://semver.org/): a breaking change raises the major number, a new feature the
minor number, a fix the patch number, and every release ships a higher version than the one before.
The daemon, the app and the command-line tool share one version and are updated together.

## [Unreleased]

## [4.49.2] - 2026-12-24

### Changed
- The install guide and the README say that the Mac app is in the App Store, like the one for iPhone and iPad.

### Fixed
- A question in a terminal that was still being drawn when the phone first looked shows up within seconds. Before, the phone could say for half a minute that there was nothing to answer.

## [4.49.1] - 2026-12-23

### Fixed
- The Coordinator is told on which computer it runs. While it stood in for the hub it ran a command to find out, and waited there for a permission.
- A computer that is a tagged device in Tailscale and allows nobody by name no longer shows a pairing code that no device could use. It names the setting that lets a person in, in `fardeskd pair`, in the app and in `fardeskd status`.
- The setup leaves the Coordinator on at a computer that `FARDESK_STAND_INS` names, with the same tools as on the hub. Before, the install step turned it off there, and the hub step then refused that computer as a stand-in.

## [4.49.0] - 2026-12-23

### Added
- The Coordinator is the first chat of the list, above all computers, with the Fardesk icon. It is one chat with one history, whatever happens inside it: a restart, a Clear, a long pause or another computer.
- It remembers what was agreed in a few short lines. Tap its title to read them, delete one, or forget everything.
- With every message it gets what changed in your other chats and computers, so it answers without looking things up first.
- Work you give it goes to a chat that knows the project and is free, else to a new chat on the right computer. A fixed rule compares what waking a large chat costs with a fresh start.
- It can report on one chat, search the text of all chats, look at a computer, and tell you when a chat is done.
- Stand-ins (`hub.standIns`, off by default): computers that go on for the hub while it is down. Each gets keys of its own, valid only from that computer and revocable one by one, and a copy of the Coordinator's chat. The app switches there and back by itself.

### Changed
- The Coordinator stays fast in long conversations: it goes on in a fresh session before the old one gets large or cold, and the next one is started in advance.
- The Coordinator button in the header and its row at the end of the list are gone.

## [4.48.1] - 2026-12-22

### Fixed
- The list scrolls when the swipe starts beside the New button, and a chat there opens. Before, the whole strip next to the button took every touch.
- The permission to write or change a long file can be answered from the phone after the dialog moved to the computer, also in the fullscreen view of Claude Code. A permission that cannot be answered there no longer shows buttons that are then refused.
- With the app lock for actions, a message stays in the reply field and in its draft until Face ID has answered. An app that ends while it asks loses nothing.

## [4.48.0] - 2026-12-22

### Added
- A skill named `fardesk` for Claude Code, Codex and pi. It tells an agent what Fardesk is, shows it the live state and your computers, and how to write for a phone. Every install and update brings it, `fardeskd uninstall` removes it, and a skill of that name that is not ours stays as it is.
- `fardeskd network`: every computer with its role, address and state, on a hub and on a computer linked to one.
- `fardeskd chats`: the chats of this computer (on a hub: of every computer), who else works in a folder, and what a restart of the daemon would end.
- `fardeskd notify`: a short note from an agent to your phone that opens its chat. Muted chats, paused notifications and the kinds you switched off are respected.
- `fardeskd status --json`, with the command that fixes each problem.
- The question whether to trust a folder, and the one to accept Bypass Permissions mode, can be answered from the phone. A chat that waits there is listed and sends its notification before it has started, and the screen goes on to the chat itself after the answer.
- Permissions for a web search, a skill and the tools of MCP servers can be answered from the phone after the dialog moved to the computer.

### Changed
- The New button and the button for new rows have a clear border, and every point of them takes the tap.
- One search field with one X in Older chats.

### Fixed
- A plan answered on the phone is still followed up after a restart of the daemon, and is no longer dropped from a long history.
- A question taller than the terminal can be answered from the phone, also when the newest Claude Code leaves out some of its options.
- A chat that leaves the list without having ended leaves it on an open phone too.
- A long change to a plan is no longer refused in the fullscreen view of Claude Code.
- A message is never typed twice when very many are on their way at once.
- Drafts, first messages and failure reports survive an interrupted write, a restart of the app and a cleared cache.
- A reply from a notification, a message sent again and Fix it no longer empty what you were typing in that chat.
- The New button reports its own place and size to accessibility tools, not the width of the screen.
- Removing a computer or signing out stops everything still on its way for it, so nothing comes back later.
- An update counts as done only when the new version answers.
- The update card says what a restart does to the chats on that computer, and no longer names a computer the update may not come from.
- A damaged file with open requests is set aside, never written over.
- A Codex chat whose entry cannot be read stays in the list, read only, instead of disappearing.
- The push relay keeps the address of a phone that is still in use.
- With the newest Node version, a state folder with a path too long for the hooks stops the start with a clear message, instead of a daemon that hears nothing.

## [4.47.0] - 2026-12-22

### Added
- A plan, a whole permission request and a `!` command can be read and answered on the phone.

### Changed
- Long chats open sooner, and older messages load ahead while you read upwards.

### Fixed
- A drag that starts on a message scrolls the chat.

## [4.46.0] - 2026-12-21

### Added
- Fix it repairs blocked chats, messages, updates and the search from the device you hold.
- The questions of Claude Code 2.1.354 show as cards.

### Changed
- Clearer words where a decision is needed.

## [4.44.1] - 2026-12-12

### Fixed
- Drafts, voice recordings, attachment limits, the push relay, the Live Activity, the bell, the device list, older chats and the camera.
- Running chats stay in place after a change of the time zone, and the daemon stays responsive with very long Codex prompts.

## [4.44.0] - 2026-12-08

### Changed
- Installing the app again keeps working with the same pairing.
- A pairing code shown on a member pairs the phone with the hub, so one scan brings every computer.
- The Coordinator has its full tools by default. `coordinator.fullTools` and `coordinator.mayApprove` narrow it.

## [4.43.4] - 2026-12-07

### Changed
- The install guide in the README and on the website is three steps: get Tailscale, Claude Code and the app; paste one prompt into Claude Code; scan the QR code. A one-line quick install prompt sits at the top.
- Every gate run also tests the app version people have from the App Store against the daemon of the checkout, so a daemon change that would break the store app fails the gates.

### Fixed
- A chat transcript deleted while the daemon was reading it could end the daemon. The daemon now treats it as a deleted file and goes on.

## [4.43.3] - 2026-12-07

### Added
- `bash scripts/setup.sh --yes` installs without a single question: the hooks and the Claude homes are added and printed. The install prompt for Claude Code now has the agent do every step itself; what is left for a person is signing in to Tailscale and scanning the QR code.

### Changed
- `setup.sh --check` on a new computer ends with "check done" instead of "check failed": a missing daemon is what the setup installs, not a problem.
- On a computer without a screen, when an agent runs the setup, the install finishes and the "Next" list says how to pair, instead of ending with a problem.
- A first install is faster and smaller. The signature of the downloaded daemon package is checked by plain Node modules in the checkout, so `bash scripts/setup.sh` no longer installs the checkout's development packages first: on a signed install, no package from the registry runs before the signature is checked. The daemon also no longer downloads the Agent SDK's bundled copy of Claude Code (about 160 MB), because it always uses the Claude Code installed on the computer.
- A long message sent while the chat works reads whole and shows two blue checks; every message Claude received shows two blue checks.

### Fixed
- The bug report privacy check matches a folder name only as a whole word, so a folder named like a common word no longer blocks a report.

## [4.43.2] - 2026-12-07

### Added
- The install steps live in one file, docs/INSTALL.md: six steps from Tailscale to notifications, each with its command and how you know it worked. The README, AGENT-INSTALL.md and the website show the same text.
- Every public release carries its signed daemon package as a GitHub release named after the version; `bash scripts/setup.sh` and `fardeskd update` download it from the repository the checkout was cloned from and check the signature. No setting is needed.
- The setup ends with a short "Next" list: the PATH line for `fardeskd` when it is missing, pairing, notifications, another computer.

### Fixed
- A fresh clone could not install: the setup asked for a release source that was only set on the publisher's machines. An install from 4.43.0 or 4.43.1 whose `fardeskd update` stops with "no release source is set" updates once with `git pull && bash scripts/update.sh` in its checkout.
- The setup no longer says Tailscale is off on a Mac that has only the Tailscale app (no `tailscale` command on PATH).
- On a computer without a screen (a server, an SSH session) the setup prints the pairing QR code into the terminal instead of stopping with "pairing failed".
- The README no longer says the App Store app is in review: it is out for iPhone and iPad; the Mac app is in review.

## [4.43.0] - 2026-12-04

### Added
- Updates are signed: daemons install only release packages signed with the publisher key (see docs/RELEASE-SIGNING.md).
- A hub's "could not reach" answer carries the optional field `lastAnswered`; the app shows the time in the phone's own time zone ("It last answered at 14:42.").

### Changed
- The app's privacy manifest declares the one collected data type: the push address the optional relay keeps (Device ID, app functionality, not linked, no tracking).
- The hub tries an action for a computer it last saw away with one fresh check instead of refusing it from the old state; the action goes through when the computer answers.
- A probe answer that breaks off half way counts as a late answer, not as a computer that is gone, and the hub's away and back log lines follow the state it reports.
- The hub's message for an unreachable computer says plainly that the hub could not reach it.

### Fixed
- Chat search, the folder finder and the tunnel retry no longer crash in debug builds (a compiler fault with a sleep closure as a default argument).

## [4.42.1] - 2026-12-03

### Fixed
- The logos on the computer chips stand on the middle of the capital letters of the text beside them.

## [4.42.0] - 2026-12-03

### Added
- Each computer chip shows the system of its computer as a logo in place of the status dot, in the dot's colours: the Apple logo, the logo of the Linux distribution, the Windows logo, or a plain computer when unknown.
- The daemon reports its Linux distribution as the optional field `distro` of the machine info (feature `os-distro`).

### Changed
- The computer chips scroll sideways in one line again; the wrapping and folding of 4.41.0 are gone.

## [4.41.0] - 2026-12-03

### Added
- The hub keeps a message for a computer that is away when the app asks, and delivers it once when the computer is back; the bubble says where the message waits.
- The app keeps unsent messages on disk, so they survive a restart.
- Dismiss on a "Needs you at the computer" wait clears it on every device; a new wait shows again; the dialog at the computer is untouched.

### Changed
- The computer chips wrap and go compact when that saves a line; more than five computers fold to four chips and "+N".

### Fixed
- A tap on a computer without chats now scrolls to its header.
- A filter that hides all chats of a computer now says so.
- The update swap ends by its own deadline, and the installer waits for the daemon after its last restart.

## [4.40.0] - 2026-12-02

### Added
- The phone shows the words and choices of a dialog that no request describes, and types the chosen one.
- The new-chat sheet says why an agent cannot start.

### Changed
- Button labels on cards wrap instead of being cut.
- Checks and test runs are faster; no check was dropped.

### Fixed
- Under "Only chats that need you" the list shows exactly the chats the count counts.
- Every process start of the daemon failed with a descriptor error when the tmux folder held thousands of stale socket files; the scan now holds at most 16 at a time.

## [4.38.1] - 2026-12-02

### Added
- The daemon reads a dialog that no request describes and types a chosen answer only into that very dialog.

### Changed
- Chats that Fardesk starts use the classic terminal look.

### Fixed
- A long Bash dialog in the fullscreen look is proven by the end of its command before a phone answer is typed.

## [4.38.0] - 2026-12-02

### Changed
- One card build for every "needs you" card: one frame, one button stack, one order rule.
- Fix it is a full button everywhere, and its helper gets the chat going instead of only reporting.

### Fixed
- The chat header's state line fits between its buttons at 320 pt, and the failed-start card shows every way on.
- A first message that a young chat refuses because a dialog is open waits and goes again.
- A dialog taller than the terminal is read as far back as it reaches before a phone answer is typed.
- The daemon looks up an agent's program at every start and reports one it cannot find; the installers write the user's own bin folder into the service's search path.

## [4.37.1] - 2026-12-02

### Changed
- An update package is checked before and after it is unpacked (size, count and kinds of entries).
- The sensitive actions ask Tailscale afresh.

### Fixed
- The Mac chat header shows its title once and its state line whole.

## [4.37.0] - 2026-12-02

### Changed
- There is always one Coordinator: on the hub, or on the only computer when there is no hub. It is on by default with limited rights; `coordinator.enabled: false` turns it off.

## [4.36.1] - 2026-12-02

### Fixed
- A name or picture the user asks for now shows; it is stored as the user's own choice.
- The name request asks for a different name than the chat has; the same name twice is an error the app shows.
- A request that the system refuses while the tunnel comes back is tried again after 0.25, 0.75 and 2 seconds; if it stays, the app says so in plain words.

## [4.36.0] - 2026-12-02

### Added
- A bug report looks for an open issue first and can be added to it as a comment, only after the user's tap.

### Changed
- App, API routes and contract schema are split by responsibility; no change of meaning.

## [4.35.0] - 2026-12-01

### Changed
- The Codex app-server path knows a third recorded Codex version.

### Fixed
- The selected chat row can be read in the dark look (its words were white on white on the iPad and the Mac).

## [4.34.0] - 2026-12-01

### Changed
- A request answered at the terminal is matched only inside its dialog and on the whole path.
- The relay is checked by every address it resolves to, and the connection goes to the checked address.
- A member computer takes the master token from the hub only from the pinned Tailscale node.

## [4.33.1] - 2026-12-01

### Changed
- The Codex app-server path knows Codex 0.172.0 next to 0.170.0.

## [4.33.0] - 2026-12-01

### Added
- Full uninstall: a plain uninstall keeps the pairing, `--purge` removes config and state too, a state folder elsewhere is removed only when it carries Fardesk's marker, and `scripts/uninstall.sh` works after the program is gone.

### Changed
- The public security documents say what the code does.
- A warning shows while signing is off and enforces nothing.
- Failure records reach the Coordinator as data.

### Fixed
- The pairing route refuses a body that is not marked as JSON.
- The model check of a terminal chat and the helper folder name are hardened.

## [4.32.0] - 2026-12-01

### Added
- The Coordinator can file a bug report: the text is checked for private values, the user sees it whole and taps Send, or gets a prefilled link where the GitHub command line is not logged in. Daemon only.

## [4.31.0] - 2026-12-01

### Added
- Approvals and questions of Codex chats can be answered from the phone; the switch is off by default.

### Changed
- The row being read stays put, and updates wait while a finger is on the feed.
- Older messages load by themselves.

## [4.30.0] - 2026-12-01

### Changed
- A tap on a folder in the new-chat sheet chooses it, and a new chat says how its start goes.
- An answered question shows once; a settled plan keeps its row.
- Every answer a computer gives to a fleet request has one size limit.

### Fixed
- The name prompt always renames a title that is shared with other chats.
- Update All skips a computer that cannot prove its version.
- Held messages go with a revoked sender.
- The screen is read before a key is typed for a question.

## [4.29.1] - 2026-12-01

### Fixed
- The daemon reads a process's start time in the C locale. On a computer set to German, from 1 December on no chat counted as running and every new chat failed.

## [4.29.0] - 2026-12-01

### Added
- A plan approved from the phone closes its dialog in the terminal, and a plan that waits at the terminal is answered from the phone.

### Changed
- A working chat shows one moving sign of work and the running step's words once.
- A message that is on its way keeps the app awake when it goes to the background.
- Ticks follow state changes, buttons release softly, and the "new" pill counts new rows.

### Fixed
- The install waits for the daemon by the clock, up to 90 seconds, and says how long it took.
- The report to the Coordinator takes only a real record id and a cleaned computer name.

## [4.28.0] - 2026-12-01

### Added
- Setup and `fardeskd update` install only a verified package while a publisher key is trusted; the app passes the signature on.

### Fixed
- A message held by the cold question shows in the chat it went to, and the Coordinator follows a clear.
- A new chat of an agent other than Claude Code has its reply field.
- An empty new chat says that it waits for its first message, and the keyboard goes when a start fails.
- A search hit keeps space above and below it at 320 pt.
- No key is typed into a terminal that has two open requests.

## [4.27.0] - 2026-12-01

### Changed
- The pairing chain is recorded: who opened a pairing window is kept, and a revoke also takes the devices that device paired.

### Fixed
- A tap on a chat row opens the chat again, and the rows have their own insets back.

## [4.26.0] - 2026-12-01

### Added
- "Report to the Coordinator" on every failure of a computer.

## [4.25.0] - 2026-12-01

### Added
- Signed update packages, checked before unpacking. The check is enforced only when a publisher key is trusted.

## [4.24.0] - 2026-12-01

### Added
- Failure records on the computer, and a Coordinator tool to read them.

### Changed
- The README says what the push relay is and keeps.

## [4.23.0] - 2026-12-01

### Added
- Chats that belong together get a family look: the same colour and emoji with a small variation; a look the user picked is never touched.
- Licences in Settings.
- Privacy manifests for the app's extensions, and the relay screen says what the relay keeps.

### Fixed
- Resend works on a message that holds only pictures.

## [4.22.0] - 2026-12-01

### Added
- Every waiting permission can be allowed or denied from the phone: a request waits 12 hours instead of 15 minutes, a chat in a Ghostty tab is answered after a screen read, open requests survive a restart, and the card shows Deny and Allow first.
- The phone shows a held message and a message that was not sent; a restart no longer sends a message twice.
- Resend in the long-press menu of an own message.
- `fardeskd uninstall` removes Fardesk from a computer with one command.

## [4.20.0] - 2026-12-01

### Added
- The reply field grows from 35 to 98 pt (142 pt on iPad and Mac) and has a place for quote and edit banners.
- Unsent text, pictures and files are kept per chat, also across a restart.
- The row under every search result list opens the Coordinator with a prepared text that the user sends.

### Changed
- A lighter chat list: a row redraws only when its own content changes.

## [4.19.0] - 2026-12-01

### Added
- Info in the long-press menu of a message shows each step of its way with the time and the reason of a wait or failure.

### Changed
- Small motion: the working dots pulse as a wave only while in view, the step that runs is named while a message waits behind it, the upload ring has no jump, and notices slide in.

## [4.18.1] - 2026-11-30

### Added
- Find a folder in the new-chat sheet: a name searches, a path lists the folders inside.

### Changed
- Search ranks every match first, marks only the shown hits and shows at most 50 per section.

## [4.18.0] - 2026-11-30

### Added
- The daemon browses folders by path.
- "Generate name" sits on a row of its own under the name field.

### Changed
- The new-chat sheet has choices only and one Create button.
- A failed start shows a card with a way on; a failed pi start says why.

### Fixed
- An empty chat is listed, can be ended and leaves no hidden process.

## [4.17.5] - 2026-11-30

### Changed
- Fardesk asks before a message re-reads a cold chat, and waiting messages survive a restart.

### Fixed
- A new chat starts only in a folder of that computer and says which folder is missing; the sheet shows only that computer's folders.

## [4.17.4] - 2026-11-30

### Changed
- The feed rebuilds once per burst of changes, and only a row added at the end animates.

### Fixed
- The "No machine answers" banner no longer flashes on start or resume.
- A chat that is resumed after days of rest no longer shows a false stall alert.

## [4.17.3] - 2026-11-30

### Added
- Pictures in a chat carry their size and a blur preview, reserve their space and fade in.
- Rows are measured before they are drawn.

### Changed
- Search on the main list and in Older chats runs through one engine and no longer rebuilds the list under typed words.
- The computer chips are navigation only, so the needs-you count shows once; New takes a tap on its whole capsule.

## [4.17.2] - 2026-11-30

### Added
- A failed own message shows a red badge, "Not sent" and a tap to try again; the upload ring has Cancel.

### Changed
- A failed send says why; a slow upload has 15 minutes; the hub says why a forward failed.

## [4.17.1] - 2026-11-30

### Fixed
- With a picture attached and the keyboard open, the reply field and Send are no longer hidden under the keyboard.
- The reply field is empty after Send.
- The feed follows a streamed answer again.
- A message to an ended Coordinator chat resumes it, and a chat just created keeps its summary.
- A cancelled follow ends cleanly.
- A sleeping computer no longer fills the hub log.

## [4.17.0] - 2026-11-30

### Added
- Measurements of how fast a chat feels: tap to rows drawn, send to bubble on screen, stream event to row drawn, and scroll smoothness.

### Changed
- The ring of a message that is being sent takes its turn from the shared motion presets.

### Fixed
- A running chat is recognised by the process start its record names.
- The Coordinator survives a restart, and a message to an ended Coordinator chat resumes it.

## [4.16.1] - 2026-11-30

### Fixed
- A chat in a second Claude home uses the account of that home and no longer inherits a login token from the daemon's environment.
- The address check before an upload reads the whole build and treats a failed scan as an error.

## [4.16.0] - 2026-11-26

### Changed
- A chat opens on its newest row, and the feed follows its end. Only the user's own scrolling stops the following.
- Load earlier keeps the place while the older rows settle.
- Delivery marks have two states: moving dots while the agent works, a hard edge under the header.

## [4.15.2] - 2026-11-26

### Changed
- The line for a quiet turn takes its words from the same state as the check marks and shows only after 45 seconds of quiet.

### Fixed
- A long pasted message shows clean.
- After a send the chat rests on its real end, also under a long own message.
- A queued message says the true reason: it goes after the message above, the connection is slow, or the computer does not answer.
- The chat's navigation bar has a solid background, so chat text no longer shows through the title.

## [4.15.1] - 2026-11-26

### Added
- "Still working. Your message is read at the next step." under the last message while the agent works without a word.

### Changed
- A picture from a PNG source is sent as PNG only when that is the smaller file; a phone screenshot of 2,654 KB goes out as a JPEG of about 194 KB.

### Fixed
- A chat opened from the list is no longer blank or resting below its last row.
- The daemon logs the message of an unexpected request error, not only its name.

## [4.15.0] - 2026-11-26

### Added
- Change model: Actions > More > Change model lists Default and the computer's models and marks the current one. A chat the daemon started keeps the model across a resume.
- A small muted agent mark under the time of every chat row.

### Changed
- The list header is one toolbar item with exactly four fixed icons (filter, Coordinator, notifications, settings), so nothing slides into an overflow menu at any width.
- The filter menu names every item once: All, the agents, then homes only for an agent that has several.
- About 95 texts are shorter, and "chat" replaces "session" in visible labels.
- A faster chat: the feed no longer redraws on every scroll frame, an open chat fetches its newest page on return and on reconnect, and a message typed into a stopped chat is a bubble at once.
- A haptic tap on every Actions item.

### Fixed
- The first prompt of every chat the daemon starts is streamed to the phone.
- A Claude chat in the system temp folder is refused at once instead of starting a hidden chat.

## [4.14.0] - 2026-11-25

### Added
- New chat asks which agent runs it when the computer has more than one: Claude Code, Codex or pi. A computer with
  the Codex CLI starts Codex chats and takes messages for them (one `codex exec` turn at a time, sandbox from
  `codex.sandbox`, default `workspace-write`); a computer with pi and `agents.pi.enabled` starts pi chats.

### Fixed
- One oversized or malformed stream frame from a paired device no longer ends the daemon.
- Push through the relay works for every computer of a phone, not only the last one registered; a refused push no
  longer removes the registration at once; cleared notifications no longer use up the hourly budget.
- A message that failed over the network is sent again on its own; messages of one chat keep their order.
- Logging out, a remote wipe and forgetting a machine clear the widget, the Live Activity and unsent messages.
- App lock: nothing stays visible above the lock screen, and a cold start keeps notifications and the widget
  redacted.
- A tool that still runs is no longer shown as failed when a parallel tool finished first; a chat is not shown as
  ended because of one unreadable poll; a crashed Codex chat no longer stays "working".
- The hub passes what a newer machine sends through untouched, keeps revokes and device registrations for a machine
  that is offline, and gives attachment downloads the same limits as uploads.
- A `+` in a path or search text arrives as a `+`; long names with emoji are cut where the daemon cuts them.
- Install: dependencies are installed next to the running daemon and swapped in only when complete; the launchd
  job is never stopped for a file that cannot be loaded; Linux installs keep running after logout.
- Many smaller fixes in the daemon, the app, the command-line tool and the setup scripts.

## [4.11.3] - 2026-11-25

### Fixed
- New Session no longer fails while macOS waits for Allow on "node wants access to control Ghostty": without
  Ghostty control (not yet allowed, refused, or the dialog still open) or without a running Ghostty, the chat starts
  without a terminal tab and the app says why. The daemon asks once at start, so the dialog appears at install
  time; error texts name the dialog and the System Settings path; the machine's settings show the state with
  Check again; while the dialog waits, no further AppleScript calls pile up behind it (#157).
- "Chat about this" on every question, also on one that waits at the computer: Escape goes to that terminal
  first, then the message (#143).
- The Mac app no longer hangs at launch behind a keychain password dialog (#156).

## [4.7.0] - 2026-11-24

### Changed
- Snappier everywhere. In the app: approval, plan and question cards leave the moment they are answered; a working
  chat no longer re-sorts the list on every line; coming back to the app never flickers to "Connecting"; pull to
  refresh shows each machine as it answers; opening a chat asks the machine and reads its cache at the same time.
  On the computer: new lines reach the phone through a file watcher, a finished turn and a delivered message update
  the status at once, connections stay open between requests, the daemon answers sooner after a restart, and the
  "done" notification comes after 8 seconds instead of 20 ("needs you at the computer" after 20 instead of 60).

### Added
- Emoji pictures: a chat without its own picture shows a big emoji with a small companion on a soft colour, a little
  tilted, drawn by the app from the chat's id. Settings > Appearance > Pictures chooses between Emojis (the default)
  and Abstract patterns.

### Fixed
- A release to TestFlight no longer stops on one dropped connection to App Store Connect: such a call is tried three times (#90).
- A request that carries the machine token no longer starts two helper processes each time: the daemon remembers for a few seconds that Tailscale runs.
- The daemon's error lines in its log carry a time, like its other lines (#128).
- The command-line tool says why it cannot reach the daemon (Tailscale down, daemon not running after waiting a few
  seconds for a restart, request timed out, or the daemon's own error code and message) instead of always "no daemon answers" (#97).
- Demo mode: the "Demo" tag no longer floats over the navigation bar and blocks zoom. The notice is content now: the
  first row of the sessions list (with "Leave demo") and a line at the top of the session, new session and Settings
  screens. It grows with Dynamic Type.
- Session row swipes: left to right always starts with Open (a full swipe opens), with Allow or Answer second when the session waits; Pin
  moved to the long-press menu. Right to left shows Deny, Stop and End session. Every swipe button is a solid dark
  fill with a white label and an icon (contrast at least 4.5:1, in light mode, dark mode and Increase Contrast); the
  blank white button is gone.
- Demo mode: what does nothing in the demo (Coordinator, Live Activity pin, notification switches, Add Machine, Delete
  machine, Log Out, the Devices section) is greyed out, decided in one place; what works stays enabled.

## [4.6.0] - 2026-11-24

### Added
- Row actions happen at once: Remove from list, Pin, Unpin and End this chat change the list in the moment of the tap,
  animated and with a haptic. The computer is told after; when it refuses, the change is undone and the list says why.
  The same holds for a new name or colour, for the request cards (Allow, Deny, answers) and for the rows in Settings.
- Chat pictures are colourful: a chat without its own picture shows a disc in one of twelve clear colours with a
  pattern, so chats are told apart at a glance. A stopped chat shows its picture in grey.
- A chat whose title does not say what it is about (it usually comes from the terminal tab) gets a short name of its
  own, like chats that share a title already did. A fitting title is kept; your own name is never replaced.
- The update notice says which machines can be updated, from which version to which, and what the update does. It
  has a calm button and, below it, "Talk with the coordinator about this".
- New app icon: a chat bubble with a desktop screen inside, on orange.

## [4.0.0] - 2026-11-21

Breaking: daemon, app and command-line tool must all be 4.0.0, the machine configs change (the `tls` section and the
`pin` of every peer go, peer addresses become `http://`), and every device pairs once more. The owner migration
script does the config change for a whole fleet.

### Security
- Transport security is Tailscale (WireGuard) alone: the daemon listens only on its tailnet address and speaks plain
  HTTP there, and the app, the command-line tool and the hub talk only to `http://` addresses in 100.64.0.0/10.
  Why there is no own certificate any more: since iOS 17, App Transport Security blocks connections to IP addresses and
  refuses a self-signed certificate even with pinning, so the pinned TLS of 3.x could not work on a real phone. The
  apps carry one App Transport Security exception for exactly 100.64.0.0/10 (the app and the widget extension).
- Identity is the Tailscale node: a device token counts only from the node it paired from (Tailscale stable ID, plus
  tags for tagged nodes, never the shared user id), checked with `tailscale whois` on every request and on open
  streams. Another node answers 401 `device_moved` and the app returns to the pairing screen ("This device was paired
  from another Tailscale device. Pair again."); the master token counts only from this computer or the hub's node
  (401 `master_token_wrong_node`); Tailscale not answering is 503 `tailscale_unavailable` (fail closed). The peer
  address is read when the connection opens, so a client that resets keeps its known address.
- Tailscale is mandatory and the pairing screens say so: with Tailscale off, the iPhone shows no scanner, only what to
  do; the Mac app, the command-line tool and `AppModel.pair(link:)` refuse to pair with the same words.
- New gate `scripts/check-ats.sh`: a CLI carrying the apps' exact App Transport Security dictionary pairs with a
  sandbox daemon over plain HTTP.

### Changed
- The pairing link carries no `pin` and a `http://` address; peers in the config are `{ name, url }`; the contract
  version is 3.
- The iPhone pairing screen fits without scrolling: the Tailscale status, the scanner (aspect-fill camera with a
  square target frame) and one instruction line; a camera button at the bottom right of the scanner reads the code from
  a photo. The paste-link field is only on the Mac.

### Removed
- The machine key and certificate, `fardeskd pin`, the certificate pin in pairing links, peers and hub settings, and
  `fardesk hub --pin`. A config that still has `tls` is refused with "remove tls: Fardesk 4 uses Tailscale for encryption".

## [3.1.0] - 2026-11-21

### Added
- `fardeskd pair --show`: the pairing QR code opens as an image on the computer's screen and is never printed, so a
  command run by an agent does not see it; the image is deleted when the pairing window ends.
- The `fardeskd` command is on PATH after an install (`~/.local/bin/fardeskd`, written by the install script).

## [3.0.0] - 2026-11-21

Breaking: daemon and app must both be 3.0.0, and every device pairs once more (scan the code that
`fardeskd pair` shows; with a hub, pair with the hub once).

### Security
- Tailscale only, no other way in: the daemon listens only on its tailnet address, peers must be tailnet addresses,
  and the app and the command-line tool refuse any machine address outside 100.64.0.0/10, also for saved machines.
- Encrypted and pinned: every machine has its own key and certificate; the daemon serves HTTPS only and the app talks
  to a machine only when its key matches the pin from the pairing code.
- No password login any more: devices pair only with a one-time code (two minutes, same tailnet user).

### Added
- The iPhone app scans the pairing QR code on its first screen; pasting a link stays as the second way.
- Colours: 64 presets plus the system colour picker; automatic colour coding (on by default) gives every session a
  colour that stays the same on phone and Mac.
- A session shows which Claude home (account) it belongs to; the list can be filtered by home, and a new session can
  start in a chosen home.
- Demo mode: "See a demo" on the first screen and in Settings shows sample sessions on three pretend machines, so every
  screen (list, session, reply, approve, new session, settings) can be tried without a computer. A "Demo" tag stays on
  screen, nothing in the demo is saved, sent or connected, and leaving it returns to where the app was (the first
  screen on a clean install).

### Changed
- Breaking: the app has no built-in settings any more. The build-time settings for a machine list, a hub and a machine order
  (and the matching app entries in
  `fardesk.env`) are gone. Machines exist only through pairing, so every device is paired again once after the
  update. The machine order is a setting inside the app (Settings, Edit, drag) and stays on the device.
  `FARDESK_BUNDLE_PREFIX` and `FARDESK_TEAM_ID` remain: they are the identity of a build, not of a user.

## [2.1.0] - 2026-11-21

### Added
- Answer a question or a permission request from the phone even after it moved to the computer: the app keeps
  showing it with its options, and a tap types the answer into the terminal dialog where the session can be typed
  into (a single-choice question; allow or deny for a plain permission in tmux).
- Every "needs you" notification names the question or the tool.
- Pairing accepts only a device of the same tailnet user (checked with `tailscale whois`); a pairing code lives two
  minutes, only while `fardeskd pair` runs, and five wrong codes close the window.

### Changed
- A question or permission stays answerable in the app for 15 minutes (was 2) before it moves to the computer;
  the hook timeouts follow the setting.

## [2.0.1] - 2026-11-21

### Fixed
- The daemon no longer waits forever for a tool that hangs: every external command (ps, tailscale, osascript, tmux)
  has a hard deadline, and concurrent reads of the process table share one call. A slow or stuck `ps` used to pile
  up until the computer ran out of processes, and the machine then looked offline in the app.
- Finding Claude homes reads the environment of `claude` processes only, never of other programs.
- Sessions in the system temp folder (tests, scripts) are not listed and send no notifications.
- The session list stays still while you use the app: going back from a chat never reorders it. The freshest
  chats move up when you come back after at least two minutes away, or when you pull to refresh. A session that
  needs you, a new session and pin changes show at once. Opening or switching a chat lands at the newest message.
- Delivery marks: one check for sent, two checks when Claude has the message.

## [2.0.0] - 2026-11-21

### Changed
- Breaking: a session's `waitingFor` can now be `terminal`, a question that is open only at the computer.
  Daemon and app must both be 2.0.0.
- The daemon waits for Tailscale instead of exiting when it is stopped, rebinds when the tailnet address
  changes, and `fardeskd status` says the Tailscale state in plain words.

### Added
- `fardeskd homes` and `fardeskd homes add <path>`: the daemon finds every Claude Code home on the computer
  (including those used through `CLAUDE_CONFIG_DIR`), lists the ones it does not read yet, and adds one without a
  restart.
- An offline machine shows since when it is offline.
- A second notification when a permission question moves from the phone to the computer, replacing the
  first one.
- Issue and pull request templates; CONTRIBUTING explains how outside changes are applied.

### Fixed
- "Needs approval" no longer shows when there is nothing to approve, and a message from the phone is no
  longer held behind it without a reason.
- A permission request answered at the computer, or whose tool call already finished, disappears from the
  phone at once.
- The setup scripts work in the public repository (a shared helper file was missing).

## [1.8.5] - 2026-11-18

Earlier versions: see the commit history of this repository.
