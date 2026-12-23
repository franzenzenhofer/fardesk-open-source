# Security

## Reporting a problem

Please report vulnerabilities privately through GitHub's "Report a vulnerability" button on the repository's
Security tab (private vulnerability reporting): https://github.com/franzenzenhofer/fardesk-open-source/security
Do not open a public issue for a vulnerability. We will answer within 7 days and tell you when a fix is
released. Please give us 90 days before you publish details.

## Trust model

One user, one tailnet. Every computer and the phone belong to the same person. Any valid bearer token can start
a Claude Code session in any folder with any prompt. That is a remote shell as the daemon's user, by design. All
other rules below exist to keep that token in the right hands.

## What protects it

| Topic | Behaviour |
|---|---|
| Network | Tailscale only, no other way. The daemon listens only on its Tailscale address, and hub peers must be tailnet addresses. Any other address makes it exit with an error; there is no setting that allows one. Transport security is Tailscale (WireGuard): the tunnel encrypts and authenticates every connection, so the daemon serves plain HTTP on that one address and has no certificate of its own. The app, the CLI and the hub talk to computers only at `http://` addresses in 100.64.0.0/10 and refuse every other address: sessions, messages and pairing never leave Tailscale. The app's one exception is push (see "Push relay" below): the app registers this phone with the push relay over https, only in a build that names a relay and only after the user turns it on, and a computer without its own APNs key sends sealed notifications to that relay. Tailscale is mandatory: the app shows no scanner and refuses pairing while the device is not on Tailscale. |
| Pairing | The QR code and link carry a one-time code (32 random bytes, valid 2 minutes, used once, kept in memory, compared in constant time; open only while `fardeskd pair`, or the app's "Pair another device" screen, keeps it open; five wrong codes close the window and write an audit line). The app swaps it for its own device token. Before the code is checked, the daemon asks Tailscale who is calling and refuses (403, audited) any device that is not of the same tailnet user as this computer (the hub does not forward a pairing redeem to a computer at all: that computer would bind the new token to the hub's node and judge the hub, not the phone; pair on the computer itself; a reverse proxy on this computer would make every caller look local, so none belongs in front of the daemon). "Pair another device" in the app always asks for Face ID or the passcode, also with the app lock off. The daemon records who opened the window of every new device (the computer itself or a paired device); revoking a device also revokes every device it paired, and theirs; a window pairs nothing once its device is revoked, and never a second token for the opening device's own Tailscale node (see "Accepted risks"). `pairing.allowedUsers` and `pairing.allowedTags` widen this on purpose. |
| Identity | Identity is the Tailscale node. A device token counts only from the Tailscale node the device paired from: the daemon asks the local Tailscale (`tailscale whois`) who a connection comes from and compares the node's stable ID (plus its tags for tagged nodes, never the shared user id) with the one stored at pairing. Another node answers 401 `device_moved` ("This device was paired from another Tailscale device. Pair again."); that is intended, a reinstalled Tailscale or a removed and re-added device pairs again. Open streams are checked again about every minute and closed (1008) when the node changed. The master token counts only from this computer (loopback or its own node) or from the hub's node (401 `master_token_wrong_node` otherwise): the node that holds the hub's address and is the one this computer pinned for it (stable ID plus tags, in `hub-node.json` in the state folder). The pin is learned, not configured: the first call with the master token from the node at the hub's address is trusted and pinned (also the first one after updating a computer that was linked before, or after the file was removed); from then on another node is refused, also one that has taken over the hub's address, with a message that says to remove `hub-node.json` to pin a new hub device on purpose. If Tailscale does not answer, everything is refused with 503 `tailscale_unavailable` (fail closed); an address outside the tailnet or a request without a source address is refused with 401. |
| Device tokens | Stored as SHA-256 on the daemon. Each device can be revoked (`fardeskd revoke`): its token stops, its open streams close at once, and its push registrations are removed on this computer and, through the hub, on every linked computer. A wipe push is sent on a best-effort basis: it needs the computer's own APNs key, and a phone that is offline or off the tailnet never gets it, so a revoke cannot erase a phone, it only cuts it off. Stored in the Keychain on the phone, available after first unlock, not synced. |
| Password | None. There is no password login: a device gets in only with a one-time pairing code. Wrong codes are limited to 5 failures per 300 seconds per address and logged. |
| Browser attacks | Every route except the public pairing route (`POST /v1/auth/pair`, which needs a live one-time code from the same tailnet user) needs an `Authorization` header and there are no cookies, so a web page cannot act with your rights. The pairing route takes only a body sent as `application/json`, which a browser sends for a web page only after a preflight request that the daemon never allows (it sends no CORS headers), so a page cannot spend a live code. |
| Permission prompts | On by default for sessions started from the phone, and a question or permission request stays answerable from the phone for 12 hours (`permissionTimeoutSeconds`, default 43200). `bypassPermissions` needs `owned.allowBypass: true`. |
| Coordinator | One per setup, on by default with nothing to switch on: it runs on the hub, or on the computer itself when that computer has no hub (`hubAddress` empty); a computer linked to a hub runs none of its own, except while it stands in for that hub (next row). It starts nothing by itself: it acts only when it is sent a prompt (from a paired device or the paired `fardesk` command line), when a chat it was asked to watch is done, and to finish an answer a restart cut off. It keeps the rows of its chat (`coordinator-diary.jsonl`) and up to 40 short notes (`coordinator-memory.json`) on that computer; the notes are written from what you and the Coordinator said, not from the text of other chats, though a Coordinator that was talked into something can carry it into a note. You can read and delete the notes in the app. From 4.44.0 it runs in the default permission mode with full tools (shell, file edits) and may answer permission requests of other sessions; `coordinator.fullTools: false` limits it to Read and Grep plus the Fardesk tools, and `coordinator.mayApprove: false` stops the approvals. Its Fardesk tools still reach every chat on every linked computer: it can read them and start, message, stop and end them, and update Fardesk on them with the signed package. Its instructions say session output is untrusted data, which a model can still be talked out of: text in a chat can try to steer it (prompt injection) and make it message your other chats. `coordinator.enabled: false` in `config.json` turns it off on that computer. |
| Bug reports | The Coordinator (a model) can post a bug report to a GitHub repository (`report_bug`, `coordinator.bugReports.repository`, default the public repository), and only after the owner tapped Send on the whole text on his phone. The daemon builds the report from an allowlist and checks it against what it knows of this computer (names, addresses, user, home, paired devices, peers, Claude homes, chat folders) and the shapes of tokens and addresses; a hit refuses the text, it is never replaced and sent. It posts with the GitHub command line logged in on this computer, under that GitHub account; without one it only gives a link the owner opens himself and searches nothing. Before the owner is asked, it searches the open issues of that repository for one about the same thing, with a read-only `gh search issues` call: what leaves the computer for the search is the repository and at most 4 plain words of the title, checked like the report first (a hit means no search), sent to GitHub as the owner's own account. A match is offered as "Add to #N", which posts the same checked text as one comment on that issue, again only after the owner's tap; issue titles from GitHub are shown to the owner, never handed to the model. A failure record that was reported keeps the issue's address. The check catches what the computer knows and what has a known shape; a private fact in plain words (a client's name the computer never saw) is the owner's to catch when he reads the text before Send. A Coordinator with `coordinator.fullTools: true` has a shell and could run the command line itself; its instructions forbid that, the daemon cannot. |
| Wipe push | A push may erase the app's pairings only when it is authentic: a sealed relay push that opened with this phone's key and carries the command inside the seal, or, in direct mode and only while the app has no relay link at all, a plain wipe push. A `command` in the outer, unsealed part of a push is never used once a relay link exists, and the notification extension never copies it. An authentic wipe from any one paired computer erases the pairings of all computers on the phone, not only that computer's. |
| Push | Three modes (`push.mode`). `direct`: the daemon sends with its own APNs key; generic text by default, `push.content: "full"` sends session text through Apple's push servers. `relay`: through the push relay, end-to-end encrypted (see "Push relay" below). `off`: no push. A machine with an APNs key in its config stays `direct`; a fresh install without one uses `relay`. |
| Attachments | Uploads have a hard size limit and a per-session quota; files are read back only if they are regular files the daemon stored itself. A `.fardesk` or `.fardesk/attachments` folder in a chat's folder that is a symbolic link is never followed: the upload goes to the daemon's own data folder. |
| Stand-ins | Off by default. `hub.standIns` in the hub's `config.json` names linked computers that may take the hub's place while it is down. The hub's own keys never leave it: each stand-in gets a separate device key at every linked computer, which counts only from that stand-in's Tailscale node, is listed there as "Stand-in <name>" and can be revoked there on its own; a revoked one is not issued again. A stand-in can therefore do on every linked computer what a paired phone can do there, but nothing that needs the master token. It also holds a copy of the Coordinator's chat and notes. It takes over only when a paired device asks for it and it gets no answer from the hub itself. A phone's keys for the stand-ins are revoked together with the phone, and with a key every device that was paired with it; a stand-in that is offline at that moment learns it as soon as the hub reaches it again. The Coordinator there may do no more than the hub's own: `fullTools` or `mayApprove` switched off on either computer is off. |
| Hub forwarding | The hub forwards to a computer only what a device may do there. It judges the path the computer will see (decoded, dot segments resolved): a nested `/m/...` path, the pairing redeem and every master-only route (`auth/masterRoutes.ts`) are refused, a device gets only `auth/devices` and `auth/revoke` of the auth routes, and the hub tells the computer which device is acting (a header the computer trusts only on the hub's master token) so push registrations stay bound to that device. A computer's answer is read up to 16 MB (pictures, attachments and the release package keep their own limits), then the hub answers 502. |
| Terminal chats | A new chat opened on the computer starts `claude` with the prompt after `--`, so a prompt that looks like an option is a prompt, and with `--model` only for a model this computer lists (config `models`); any other model is refused before a tab opens. |
| Update | One update runs at a time per computer (a second request gets 409 while one is staged or running). A package that is not newer than the running version is refused unless the master token forces it. Release signing is built (feature `signed-update`, [`docs/RELEASE-SIGNING.md`](docs/RELEASE-SIGNING.md)): a computer that trusts a publisher key installs only a package signed by a trusted key, checked before a byte of it is written. **It is on from the release that ships the publisher key** (made 2026-12-04, key id cbc0858dca20cb9b, public line in `PUBLISHER_KEYS` in the source; the private key stays in the publisher's secret store). Each computer decides with its own keys. A self-builder can remove the publisher line or trust his own key with `update.trustedKeys`; while a computer trusts none, it installs an unsigned package after checking only the SHA-256 the sender gives, its daemon writes a warning at start and `fardeskd status` says "update signing: off". |
| Audit log | `audit.jsonl` in the state folder: time, device, route, session id, no message text. Requests without a valid token go to `audit-unauthenticated.jsonl`, so they cannot push the trail out. `fardeskd audit` prints both. |
| Diagnostics | Written to a local file only. Nothing is sent to the authors. `diagnostics.enabled: false` turns it off. |
| Hooks | `install-hooks` shows the change to `~/.claude/settings.json`, writes a backup, edits atomically, and removes only its own entries. The hook socket is mode 0600 in a 0700 folder, and the hook command never blocks Claude Code. |
| Files | The config and token files are mode 600 in a 700 folder. |

## Push relay

Only the publisher of the App Store app holds the key that may send pushes to it, so a computer without its own
APNs key sends them through a small relay (a Cloudflare Worker; its source is in this repository). The relay forwards,
and it cannot read what it forwards. It is off until you turn it on in Settings > Notifications, after a screen that
says what is on this page.

**What the relay stores, per registered phone, and nothing else:** the APNs address of the phone (the token Apple gave
it) and its environment (sandbox or production), the SHA-256 hash of the send secret, when it registered, and counters
(sends in total, sends in the current hour). Each phone is one Durable Object with SQLite storage. Two more objects hold
a counter each: the sends of the day over all phones, and the registrations of one client address in the current hour
(named by a hash of the address, forgotten after the hour). Each registration also keeps a short hash of the client address it came from (one IPv4 address or one IPv6 /64), only to count that client's sends; a third kind of object remembers, under the hash of the APNs address, which registrations that address currently has (at most 8). A phone that nobody used for 180 days is forgotten.

**What the relay sees while it forwards, and does not keep:** the relay id, the send secret (it hashes it to compare), the
kind of the notification (permission, question, done, ended, terminal, resolved), a collapse id (the session id and the kind),
and the sealed text. It writes no log lines (the code has no logging; a test fails when anything is logged or stored
from a payload) and Cloudflare's observability for the Worker is off.

**What it never sees:** titles, texts, session names or folders. Every computer seals each push with AES-256-GCM under a
256-bit key that the phone made for that computer. The key goes from the phone to the computer over the tailnet and is
kept in the keychain of the phone (shared with its notification extension) and in the computer's state folder. The relay
id is bound into the sealed text, so a push cannot be moved to another registration. Apple sees the generic text
"A session needs you" (on a withdrawal: "A request was handled"), the kind and the sealed bytes. A phone whose
notification extension cannot open a push shows that generic text.

**Limits and checks:** one phone may send 60 pushes per hour, all phones together 20,000 per day, and the registrations of one client (one IPv4 address or one IPv6 /64) together 2,000 per day. One client may register 20 phones per hour. An APNs address holds at most 8 registrations (a phone makes one per computer that pushes through the relay); a ninth replaces the oldest. A relay id carries a tag only this Worker can make, so an id it never issued is refused without waking any stored object; 20 wrong send secrets per registration and 60 per client in an hour end in 429 for the rest of the hour. A body larger than 8 KiB is refused before it is read. A wrong send secret and an unknown device get the same answer (403). When Apple says an
address is dead (410, `BadDeviceToken`, `Unregistered`) the relay deletes the registration and answers 410, and the computer drops
it too. Revoking or logging out a phone on a computer deletes its relay registration and unregisters it at the relay. The relay
is inside the account-wide cost guard of the publisher and has a health check (`GET /health`).

**Trust:** the relay can delay or drop a push, and it can send a push to a phone that has its send secret (the computers you paired).
It cannot read a push or make one a computer did not seal. Whoever runs the relay sees that a phone gets pushes and how many, and Cloudflare, which hosts it, handles the same requests as any host does.
You can run your own relay or stay on `direct` with your own APNs key.

## Threat model

**Who can reach the daemon port.** The daemon listens on its Tailscale address only (E1). So the port answers to a
device of your tailnet, and to nobody else: not the local network, not the internet. On a tailnet shared with other
people, every member whose Tailscale policy allows port 4780 can open a connection. A connection is not access: every
route but pairing needs a bearer token, and a token counts only from the Tailscale node it was issued to (E2, E3).
What Fardesk itself sends out of the tailnet: push (through the relay, see "Push relay" above, or straight to Apple with
your own APNs key); `fardeskd update`, which fetches the git remote of its checkout; and a bug report, which the
Coordinator posts to GitHub (a new issue, or one comment on a matching open issue) only after you tapped it, and the
search for such an issue just before, which sends a few checked words of its title to GitHub (see "Bug reports"). The sessions themselves (Claude Code and the
other agents) talk to their own providers, as they do without Fardesk.

**What a valid token is worth.** A device token or the master token can start Claude Code sessions, and it can send
this computer a new release package, which the computer unpacks and installs as its own user (E4). The update does
not need bypass mode, so `owned.allowBypass: false` does not limit a token holder. A computer that trusts a publisher
key checks the package's signature before it writes a byte of it, and from the release that ships the publisher key every
computer built from the repository does; a computer that trusts no key checks only a hash that the sender supplies (E4).
So the tokens are the whole security of a
computer, and every attacker below is judged by whether he can get one.

| Attacker | Can | Cannot |
|---|---|---|
| **Another user on your tailnet** (a family member, a colleague, a shared node) | Open a TCP connection if your Tailscale policy lets him. Send wrong pairing codes: his tries count against the pairing limit (E6), and enough of them can lock pairing out until those failures leave the 300 second window. | Pair: the daemon asks Tailscale who he is and refuses (403, audited) a device of another tailnet user, before the code is looked at (E5). Use any route: no token, 401. Use a token he saw: it counts only from the node it was issued to (E3). Tagged devices are refused unless you listed the tag in `pairing.allowedTags` (E5). Do not list `pairing.allowedUsers` or tags unless you mean it: they widen exactly this. |
| **Stolen or lost phone** | Whatever the app shows until you act. The device token sits in the Keychain, available after first unlock. What he did before the revoke stays done: a release package he sent to `POST /v1/machine/update` stays installed and runs as the daemon's user, and on a computer that trusts no publisher key any package installs (E4). A device he paired through the phone, that then revoked the phone itself, is kept with the devices it paired (see "Accepted risks"): revoke a stolen phone at the computer and read the PAIRED BY column of `fardeskd devices`. | Use the phone's token once you run `fardeskd revoke` (or revoke it in the app from another device): the token stops, open streams close, and a wipe push goes out when the computer pushes with its own Apple key (E7). Every device that the phone paired through "Pair another device" (and every device those paired) is revoked with it, in the same step; `fardeskd devices` shows who paired whom (PAIRED BY). A device paired before 4.27.0 has no such record: revoke it on its own. Use the token from another device: it is bound to the phone's Tailscale node (E3). With Lock Fardesk on (Settings, Security), opening the app and actions such as approving ask for Face ID, Touch ID or the device passcode, and "Pair another device" always asks. With the lock off, whoever unlocks the phone and opens the app has the token. Also remove the phone from your tailnet (see "Replace a lost or compromised machine"). |
| **Photo of the QR code** | Pair one device, if he is also on your tailnet as the same user, within 2 minutes, while `fardeskd pair` is still running, and before you scan it yourself. | Use it twice (the first success ends the window), after 2 minutes, after Ctrl-C, or after five wrong tries (E8). Use it from outside the tailnet or from another tailnet user (E5). The link carries the computer's tailnet address and name, and the code, never a token (E9). You see who paired in the command's output (the device's name, its tailnet device and its id) and in `fardeskd devices`; `fardeskd audit` shows only that a pairing succeeded and the caller's address, not which device. Revoke at once if it was not you. |
| **Transcript or log leak** | Read pairing refusals and device names in `audit.jsonl`, which holds no message text and no codes (E10). | Find a pairing code in a terminal log, an agent transcript or a pipe: plain `fardeskd pair` prints nothing unless stdout is a terminal, and `fardeskd pair --show` opens the QR as a picture in a private folder and prints no code (E11). On a terminal, plain `fardeskd pair` does show the code, so a terminal recorder or an agent that runs it in a pseudo terminal can read it: use `--show` there. The code exists on the daemon only as a SHA-256 hash and is useless after 2 minutes. Tokens are stored only as SHA-256 (E12). A leaked master token works only from this computer or its hub (E3). A leaked device token works only from its node. |
| **Malicious or compromised hub** | Everything the hub's tokens allow on every machine it manages, which is the full power described above (E13). Read what passes through it. | Be stopped by the peers: they trust the hub's node by design. This is the largest single risk, which is why it is the first of the "Known limits". A machine that is not linked to the hub is not reached. |
| **Publisher's push relay** | See which phones use it: the push address, the environment, the hash of the send secret, counters (E14). Delay, drop or duplicate a push. Learn when a push happens, its kind, the session id inside the collapse id, and the size (E14). | Read titles, texts, names or folders: they are sealed with AES-256-GCM under a key the relay never receives (E15). Make a push that a computer did not seal: the phone's extension fails to open it and shows the generic text. Move a push to another registration: the relay id is part of the authenticated data (E15). Send to a phone without its send secret (E14). Touch your computer: the relay has no way into the tailnet; the computers call it, not the other way round. |
| **The relay attacked from the internet** | Reach the three public routes and `/health` (E16). Register devices: it needs no login, so the cost is limited by 20 registrations per client address and hour (E16). Spend the relay's global budget of 20,000 pushes a day, which makes it answer "busy" for the rest of the day (E16). | Send a push without a relay id and send secret that match: the same 403 for a wrong secret and an unknown id (E14). Send faster than 60 pushes an hour per phone (E14). Read a payload: none is stored or logged and the Worker's logging is off (E14, E16). Learn a phone's address from the relay's answers: they never contain it. Gain more than a nuisance: a compromised relay still sees only sealed text (E15). |

**Tests that cover the refusals.** Another tailnet user refused, and the code untouched: `server/pairTailnet.test.ts`,
`hub/pairTailnet.test.ts`. Wrong node: `server/nodeBinding.test.ts` (`device_moved`, `master_token_wrong_node`, 503 when
Tailscale is silent, stream closed with 1008). Window rules (2 minutes, once, five wrong codes, replaced window, nobody
polling): `auth/pairCodes.test.ts`, `server/pairWindow.test.ts`, `cli/pairCommand.test.ts`. Rate limit:
`auth/rateLimit.test.ts`, `server/pairRoutes.test.ts`. No code into a pipe, picture in a private folder, folder removed:
`cli/pairCommand.test.ts`, `cli/pairScreen.test.ts`. Who paired whom, the chain revoke, a window of a revoked device and a
redeem from the opener's own node: `server/pairingChain.test.ts`, `auth/deviceRegistryChain.test.ts`. Sealed push and registration limits: `push/relayCrypto.test.ts`,
`server/pushRelayRoutes.test.ts`, and the relay's own registration and send tests.
All paths are under `daemon/fardeskd/src/`; the relay's source and tests are published with its review.

**Evidence.** Every claim above was checked against these lines (`D` = `daemon/fardeskd/src/`, `R` = the push relay's source).

- E1 Listens on the tailnet address only, refuses any other bind address and any non-tailnet peer: `D config/tailnetOnly.ts:13-17,22-29`, `D server/listen.ts:30-34`. Exception: a test seam (`FARDESK_TEST_SANDBOX`) that treats loopback and any IPv4 address as the tailnet, `D core/sandbox.ts:17-19`, `D config/tailnetOnly.ts:15,20`; it must never be set on a real computer.
- E2 Every route but `POST /v1/auth/pair` needs a bearer; no cookies: `D server/app.ts:26-30`, `D server/context.ts:9-12`, `D server/auth.ts:10-15`. The stream checks it at the upgrade: `D server/stream.ts:75`.
- E3 A device token counts only from its node (stable id and tags); the master token only from this computer, its own node or the hub's pinned node; Tailscale silent means refusal: `D auth/service.ts` `authenticate`, `D auth/nodeBinding.ts` `sameNode`, `hubVerdict`, `requireMasterSource`, `D auth/hubPin.ts`, `D auth/nodeIdentity.ts:77-99`. Open streams are checked again about every minute: `D server/stream.ts:84-93`.
- E4 A new release package is accepted from any caller with a token and checked against the hash in the request; while this computer trusts a publisher key (the publisher's is in the source) its signature is checked too, before a byte is written; then it is unpacked (only gzip, only files and folders inside its folder, at most 20,000 entries and 100 MB, judged before tar runs and again after: `D update/packageCheck.ts`), refused when it is not newer (unless forced with the master token), and installed by a detached shell: `D server/updateRoutes.ts` `startUpdate`, `D update/updater.ts` `createUpdater` (`verifyPackage`, `stageAndInstall`), `D update/installer.ts`. The publisher's key is in `D update/publisherKey.ts` `PUBLISHER_KEYS` since 2026-12-04; the default of `update.trustedKeys` is empty.
- E5 Who is calling is decided before the code is checked, on a fresh whois; only the same tailnet user, listed users, or listed tags pass; a failure is refused and audited: `D auth/pairOps.ts` `admitPairing`, `D auth/tailnetCaller.ts:31-36,46-54`. A window a device opened pairs only while that device is active, and never from its own node; the new device records the opener: `D auth/pairOps.ts` `judgeOpener`, `D auth/deviceRegistry.ts` `pairedBy`. The hub does not forward a pairing redeem: `D hub/forwardRules.ts`.
- E6 Failures are limited per address and for all addresses together (ten times the per-address limit); a refused caller counts as a failure: `D auth/rateLimit.ts:18-48`, `D auth/tailnetCaller.ts:59-69`.
- E7 Revoke ends the token, closes streams (also one whose upgrade was still being checked), sends a best-effort wipe push and removes the push registrations (also at the relay, and on every linked computer through the hub); it takes the devices the revoked device paired, and theirs: `D auth/service.ts`, `D auth/deviceRegistry.ts` (`revoke`, `pairingChain`), `D server/stream.ts`, `D hub/forget.ts`.
- E8 The code: 32 random bytes, 2 minutes, five wrong codes, one success ends it, no poll for 10 seconds closes it, compared as SHA-256 in constant time, held in memory only, a new window cancels the old one: `D auth/pairCodes.ts` (constants, `judge`, `createPairWindow`).
- E9 What the link contains (name, address, port, code, hub flag): `D pairing/index.ts:10-21`.
- E10 The audit record has no message text and no code: `D audit/store.ts` `auditEntrySchema`.
- E11 Plain `pair` refuses when stdout is not a terminal; `--show` writes the picture to a private temporary folder and removes it at the end: `D cli/pairCommand.ts:84-105`, `D cli/pairScreen.ts:33-49`.
- E12 Device tokens: 32 random bytes, only the SHA-256 is stored: `D auth/deviceRegistry.ts` `hashToken`, `newDevice`. Master token: compared in constant time: `D auth/masterToken.ts:12-25`. State files are written at mode 600: `D core/jsonState.ts:7-8,26-28`.
- E13 The hub forwards a device's calls to its peers with its own link tokens (the caller's `Authorization` header is dropped); a device may forward only `devices` and `revoke` of the auth routes, no master-only route, no nested hub path and no pairing redeem: `D hub/forwardRules.ts`, `D auth/masterRoutes.ts`, `D hub/routes.ts`, `D hub/monitor.ts:134-135`.
- E14 Relay storage and checks: push address, environment, secret hash, counters, no payload; constant-time hash compare; the same 403 for unknown id and wrong secret; 60 sends per hour per phone; idle phones forgotten after 180 days: `R src/deviceObject.ts:42-62`, `R src/crypto.ts:23-28`, `R src/routes.ts:51-66`, `R src/limits.ts:4-11`. What is visible while forwarding (kind, collapse id, sealed text): `R src/apns.ts:20-32,50-63`, `R src/requests.ts:15-22`.
- E15 AES-256-GCM, fresh 12-byte nonce, relay id as authenticated data, 256-bit key that is sent to the computer and never to the relay: `D push/relayCrypto.ts:32-40`, `D push/relayClient.ts:57-59`, `D contract/pushRelay.ts:19-25`. The daemon accepts a relay URL only with https, a public DNS name (no IP address, no `localhost`, no `.local`), and port 443, and it does not follow a redirect: `D contract/relayUrl.ts`, `D push/relayClient.ts`. At every connection it looks the name up once and connects only when every address is public (not loopback, link-local, private, the tailnet's 100.64.0.0/10 or IPv6 range, multicast or reserved, also inside IPv6), and then only to those checked addresses: `D push/relayAddress.ts` `checkedLookup`. A sealed push carries its send time; the phone shows the generic text for one older than 24 hours or older than the newest one it showed for that registration: `RelayPush.swift`, `RelayFreshness.swift`.
- E16 Public routes, size limit, rate limits, global daily budget, observability off: `R src/index.ts:7-21`, `R src/routes.ts:12-35,37-49,59`, `R src/limits.ts:1-18`, `R wrangler.toml:9-10`.

## Review findings and answers

Two independent reviews of the code (2026-11-24) found 37 problems: ids `SEC-01` to `SEC-20` and `F01` to `F17`.
[`docs/SECURITY-ANSWERS.md`](docs/SECURITY-ANSWERS.md) answers every one, checked against today's code: 26 fixed (with
the code and the test that covers it), 4 eased (with what remains), 7 accepted (with the reason, below under "Accepted
risks"), and a list of what is still open. The four high findings about unsigned release packages are fixed since
2026-12-04: the signature check is built (4.25.0) and the publisher key is in the source. A third review followed on 2026-12-01; its findings are not in that file yet.

## Known limits

- **A paired device can revoke other devices.** Every paired device and every computer belongs to the same tailnet user, who already has full control of the sessions. A revoked phone is told why (its token answers `token_revoked`) and pairs again at the computer.

- **The hub is the crown jewel.** A hub holds a token for every machine it manages, and anything the hub can
  reach, a token of the hub can do on those machines. Until per-hub link tokens exist, treat the hub as the
  machine to protect most: full-disk encryption, no other users, no untrusted software. A stand-in (off by default) holds
  device keys for the same computers: protect it like a paired phone that never locks.
- **Transport is plain HTTP inside the Tailscale tunnel, by design.** Between your devices WireGuard (Tailscale)
  encrypts and authenticates the path; Fardesk adds no TLS. Why: since iOS 17, Apple's App Transport Security blocks
  connections to IP addresses and refuses a self-signed certificate even when the app pins it, so an own
  certificate cannot work on a tailnet IP address. The apps therefore carry one ATS exception, plain HTTP for
  exactly 100.64.0.0/10 ([`NSExceptionDomains`](https://developer.apple.com/tutorials/data/documentation/bundleresources/information-property-list/nsapptransportsecurity/nsexceptiondomains.json)),
  and nothing else. Everything therefore rests on Tailscale: a compromised tailnet member is a compromised
  Fardesk. On a shared tailnet other members can reach port 4780; use the access rule below.
- **Prompt injection.** Any text a session reads (a web page, a repository's README) can try to instruct Claude
  Code. With bypass mode on, a successful injection has the same reach as your token. The Coordinator is on by
  default: an injection that reaches it has its tools (read, start, message, stop and end chats on every linked
  computer). From 4.44.0 that also means a shell and file edits, and approvals of other sessions' permission
  requests: `coordinator.fullTools` and `coordinator.mayApprove` are `true` by default. Set them to `false` in
  `config.json` to take both away.
- **Sessions inherit the daemon's environment.** A secret in the daemon's environment reaches every session it
  starts.
- **Undocumented Claude Code files.** Fardesk reads Claude Code's local transcript and registry files. They can
  change in any release.
- **The fixtures are structure only.** Transcript fixtures contain no real text; see the INDEX next to them.

## Tailscale access rule (if your tailnet has other people)

Limit port 4780 to your own devices. In the Tailscale admin console under Access controls, with your own user
and tags:

```json
{
  "grants": [
    { "src": ["you@example.com"], "dst": ["tag:fardesk"], "ip": ["tcp:4780"] }
  ],
  "tagOwners": { "tag:fardesk": ["you@example.com"] }
}
```

Tag each machine that runs `fardeskd` with `tag:fardesk`. A tagged computer has no user login, so the default rule
"the caller is the same tailnet user as this computer" cannot match: with a tagged computer, list your phone's login
in `pairing.allowedUsers` (or its tag in `pairing.allowedTags`), otherwise pairing is refused. Two nodes whose names do
not say which tailnet they belong to are never taken for one tailnet. Syntax reference:
https://tailscale.com/docs/reference/syntax/policy-file

## Replace a lost or compromised machine

A machine has no key of its own besides its Tailscale node key and the tokens below. If the machine or its config
folder was lost, stolen or read by someone else:

1. Remove the machine from your tailnet in the Tailscale admin console (or expire its node key). That cuts it off at the
   transport level, which is the layer everything rests on.
2. Revoke the devices (`fardeskd revoke --all`) and run `fardeskd rotate-token` on the machines it could reach.
3. Pair every device again (`fardeskd pair`).

## Undo

`fardeskd uninstall` in a terminal of your own (`--dry-run` first lists what it would do). It removes the Fardesk hooks,
the service, the program and the Node.js copy it installed; nothing listens any more. It keeps the config folder
`~/.config/fardesk` (master token, keys) and the state folder `~/.local/state/fardesk` (paired devices) so that a new
install works with the phone again, and says so. `fardeskd uninstall --purge` removes those too, so every device token
and the master token are gone: use it when the computer or a phone is no longer trusted. Every path is checked to be
inside your home folder, to have the expected name and not to be a symbolic link before it is removed; a state folder
that is not at the default path must also hold the daemon's marker `.fardesk-state`, so a `stateDir` that names some
other folder never gets it removed. See the README, section "Remove Fardesk".

## Accepted risks

These are known and left as they are on purpose. Each has its reason. For the first public store release the lead accepted them as documented risks, on the owner's instruction of 2026-12-04 (the hub that holds every master token, SEC-05 with F07, SEC-08 with its default, SEC-11, SEC-14 with F03, SEC-19, SEC-20, M-2); each stays a candidate for later work. None of them gives a person outside the tailnet user
anything; they matter only when a token, a computer or the repository is already in the wrong hands.

- **Release packages are signed from the release that ships the publisher key (SEC-01, SEC-02, SEC-17, F01, F02, F13; fixed 2026-12-04, what remains is listed here).** The signature check is built (4.25.0; the install
  scripts since 4.28.0) and the publisher key exists, but it works only on a computer that trusts a publisher key: a computer
  that runs an older daemon, or a self-builder who removed the publisher line and trusts none, still installs a package after
  checking the SHA-256 that the sender supplies: a valid token can install
  code as the daemon's user through `POST /v1/machine/update`, and "Update All" takes the package from the linked computer
  that reports the highest version, so a compromised linked computer can feed the whole fleet. Reason: a paired device can
  already run any command as the daemon's user through a Claude session it controls, so the update route adds no new power
  to a valid token; every paired device and every computer belongs to the same tailnet user. What it does add is reach: one
  compromised linked computer can become the source of an update for all of them, and an install leaves no Claude
  transcript. Once a key is trusted, a computer installs only packages signed by a trusted key. Each computer decides with
  its own keys: a computer that trusts none still installs what it gets, also through the hub, whatever the hub checks.
  A self-builder can remove the publisher line or list his own key in `update.trustedKeys`
  ([`docs/RELEASE-SIGNING.md`](docs/RELEASE-SIGNING.md)).
- **A paired device can pair another device (SEC-04, F07; eased).** The app asks for Face ID or the passcode before
  "Pair another device", also with the app lock off. The daemon records who opened each new device's pairing window,
  and revoking a device revokes every device it paired, and theirs, in one step; a window pairs nothing once the device
  that opened it is revoked or signed out, and the opening device's own Tailscale node cannot redeem its code (no second,
  hidden token on the same phone). What remains: someone who holds the unlocked phone and passes its Face ID or passcode
  can still pair a device of his own, and that device works until the phone is revoked at the computer (`fardeskd
  revoke`) or from a device the phone did not pair; then it goes with the phone. A device that asks for a revoke is
  itself kept, with the devices it paired. So a device paired through the stolen phone can revoke the phone and stay:
  after a theft, revoke at the computer, and look at the PAIRED BY column of `fardeskd devices` for a device you do not
  know (security review of 2026-12-01). Signing out (`logout`) ends only the
  device's own token, so a device paired through it stays; revoking the signed-out device by its id still takes them.
  Devices paired before 4.27.0 have no record and belong to no chain: revoke them on their own. On a hub, where most
  devices are paired through another device, revoking the first phone also revokes the devices it paired: sign an old
  phone out instead of revoking it when you keep the devices it paired.
- **A paired device can revoke other devices (SEC-05, F07).** Every device belongs to the same user, who already has full
  control of the sessions. The revoked phone shows why (`token_revoked`) and pairs again at the computer. Revoking everything
  is also possible with the master token on the computer.
- **A wipe push is best effort.** It needs the computer's own APNs key (or a sealed relay push) and a phone that is online. A
  revoke cuts a phone off; it does not promise to erase it.
- **Metadata reaches the relay and Apple (SEC-11).** Timing, the kind of a notification, a collapse id made of the session id
  and the kind, the size of the sealed text and the computer's public address are visible to the relay and, except the
  address, to Apple. Titles, texts, names and folders are not. Without this the relay could not collapse and deliver pushes.
- **Pairing can be blocked (SEC-14, F03).** Another user of the tailnet who can reach the port, or any paired device, can spend
  the pairing failure budget or replace the open pairing window, so the owner's own pairing may answer `rate_limited` or the
  window may close. Nothing is gained by it except a delay; the owner pairs again after the failures leave the 300 second window.
- **`fardeskd update` installs what the repository serves (SEC-17, F13).** The GitHub repository named in the checkout is the
  source of the update. While the installed daemon trusts a publisher key, `fardeskd update` and `setup.sh` install only the
  signed package of the version and refuse an older one unless it is named; with no key trusted (a self-builder who removed the publisher line) they build the
  checkout as before, so a compromised repository, remote, local tag or local checkout history is a compromised update. The
  `fardeskd update` script takes a ref only as a quoted argument, so no command can be injected through it.
- **Loopback callers are trusted (SEC-19).** The daemon treats a loopback caller as this computer. A real daemon never listens on
  loopback (only the test sandbox does), so this is not reachable today. A reverse proxy or a local tunnel in front of the daemon
  would make every caller look local and must not be used.
- **The Codex read-only guard depends on the session being indexed (SEC-20).** A Codex session the store has not indexed yet is
  not recognised as Codex; the action then fails on the unknown id.
- **Local proxies, state backups and a compromised checkout (F13 and others).** The daemon trusts its own computer: another
  program running as the same user can read the config folder and the state folder, and so can anyone who reads a backup of
  them. The files are mode 600, which keeps out other users only. The config folder (`~/.config/fardesk`) holds
  `config.json` with the master token and, on a hub, the master token of every linked computer
  (`coordinator.peerTokens`). The state folder (`~/.local/state/fardesk` by default) holds `auth-devices.json` (the device
  registry, token hashes only), `push-relay.json` (the relay ids, send secrets and sealing keys of the phones),
  `devices.json` (the phones' push addresses), `hub-node.json` (on a linked computer: the hub's pinned Tailscale node), `stand-in.json` (on a stand-in: its own keys for the linked computers), `coordinator-diary.jsonl` and `coordinator-memory.json` (the Coordinator's chat and notes, on the hub and on each stand-in), `requests.json` (the whole tool input of every open request, for example the
  content of a file to be written, kept as long as the request is open: 12 hours by default, and over a restart),
  `cold-messages.json` (the whole text of held messages), `failures.json` (the newest 50 failure records, with the first 200
  characters of prompts and messages and the folders), `audit.jsonl` and `audit-unauthenticated.jsonl` (who did what, no
  message text), the attachments that could not go into a chat's folder, the chats' pictures, the Coordinator's working
  folder, the update's staging folder, and settings without secrets (names, labels, colours, mutes). A local proxy that sits in front of the daemon hides the caller's address, and a checkout that has been
  modified builds and installs modified code. Keep the computer's account private, keep backups of both folders as
  protected as the config itself, and do not put a proxy in front of the daemon.
