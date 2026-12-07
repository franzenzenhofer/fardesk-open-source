<img src="apps/Fardesk/Resources/Assets.xcassets/AppIcon.appiconset/icon-256.png" width="128" height="128" alt="Fardesk app icon: a white chat bubble with a desktop screen inside, on orange">

# Fardesk - fast iPhone app to manage your Claude sessions

[![Version 4.43](https://img.shields.io/badge/version-4.43-blue)](https://github.com/franzenzenhofer/fardesk-open-source)
[![iOS 26](https://img.shields.io/badge/iOS-26-000000?logo=apple&logoColor=white)](https://developer.apple.com/ios/)
[![macOS 26](https://img.shields.io/badge/macOS-26-000000?logo=apple&logoColor=white)](https://developer.apple.com/macos/)
[![Swift 6.2](https://img.shields.io/badge/Swift-6.2-F05138?logo=swift&logoColor=white)](https://swift.org)
[![Node 22+](https://img.shields.io/badge/Node-22%2B-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![For Claude Code users](https://img.shields.io/badge/for-Claude%20Code%20users-555555)](https://code.claude.com)
[![Tailscale](https://img.shields.io/badge/network-your%20own%20tailnet-242424?logo=tailscale&logoColor=white)](https://tailscale.com)
[![No cloud for sessions](https://img.shields.io/badge/sessions-no%20cloud-16A34A)](#read-this-first-security-model)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)
[![Website](https://img.shields.io/badge/web-fardesk.franzai.com-FF6E0D)](https://fardesk.franzai.com)
[![GitHub stars](https://img.shields.io/github/stars/franzenzenhofer/fardesk-open-source?style=social)](https://github.com/franzenzenhofer/fardesk-open-source)
[![#agentswelcome](https://img.shields.io/badge/%23agentswelcome-set%20up%20by%20Claude%20Code-0066cc?style=for-the-badge&labelColor=0d1117&logo=probot&logoColor=white)](AGENT-INSTALL.md)

Fardesk is an iPhone and Mac app that shows every Claude Code session on all your computers in one list, tells
you when one needs you, and lets you answer from your phone. A small daemon on each computer does the work;
everything runs on your own machines inside your own Tailscale network.

Site: https://fardesk.franzai.com - Source: https://github.com/franzenzenhofer/fardesk-open-source

<p>
  <img src="docs/screenshots/01-pocket.png" alt="Your AI coders. In your pocket. Every Claude Code session on every computer you own, in one list" width="32%">
  <img src="docs/screenshots/02-live.png" alt="They build. You watch live. A working session with its task list" width="32%">
  <img src="docs/screenshots/03-allow.png" alt="It asks. You say yes. Allow a command with one tap" width="32%">
</p>
<p>
  <img src="docs/screenshots/04-answer.png" alt="Answer from anywhere. A question from Claude with answer options to tap" width="32%">
  <img src="docs/screenshots/05-plan.png" alt="Approve the plan. Ship it. A plan with its approve buttons" width="32%">
  <img src="docs/screenshots/06-private.png" alt="Your machines. Your network. The list of computers in dark mode" width="32%">
</p>

*The screens in the pictures show demo data from made-up machines, not real work.*

## Install in 6 steps

<!-- generated:steps from docs/INSTALL.md: edit the steps there, not here -->
You need:

- A Mac or a Linux computer with Claude Code. This is where your sessions run and where the small Fardesk daemon goes.
- An iPhone or iPad with iOS 26 or iPadOS 26. The Mac app (macOS 26) is in App Store review; until it is out, the Mac app is built from the source with [AGENT-INSTALL.md](https://github.com/franzenzenhofer/fardesk-open-source/blob/main/AGENT-INSTALL.md).
- A free [Tailscale account](https://login.tailscale.com/start). Fardesk works only over Tailscale.

About 10 minutes. Steps 1 to 3 you may have done already.

### 1. Put Tailscale on the computer and the phone

Install [Tailscale](https://tailscale.com/download) on the computer and the Tailscale app on the phone, and sign in on both with the same account. On a Mac the Tailscale app is enough.

Then open the [Tailscale admin console](https://login.tailscale.com/admin/machines), click the "..." of the computer and choose **Disable key expiry**, so the computer does not drop off your network after a few months.

Done when: both show **Connected**.

### 2. Check Node, git and Claude Code on the computer

Run these in a terminal on the computer:

```
node --version
git --version
claude --version
```

Node must be 22.13 or newer: get it from [nodejs.org](https://nodejs.org). No git on a Mac: run `xcode-select --install`. No Claude Code: install it from [code.claude.com](https://code.claude.com), then run `claude` once and log in.

Done when: all three print a version.

### 3. Get the app

Install [Fardesk from the App Store](https://apps.apple.com/app/id6835099723) on the iPhone or iPad. It is free.

Done when: the app opens and says **Connected to Tailscale**. If it says Tailscale is off, turn Tailscale on in the Tailscale app.

### 4. Install the daemon on the computer

Run this in a terminal on the computer:

```
git clone https://github.com/franzenzenhofer/fardesk-open-source.git
cd fardesk-open-source
bash scripts/setup.sh --check
bash scripts/setup.sh --yes
```

The check changes nothing and lists what is missing; on a new computer it ends with **check done**, because the daemon is what the setup installs. The setup asks nothing: it downloads the signed release, checks its signature, installs the daemon `fardeskd` so that it starts with the computer, and adds the Fardesk hooks to your Claude Code settings (it prints exactly what it adds, and keeps a backup). Without `--yes` it asks before each change instead. At the end it lists what is left to do, for example one line that puts `fardeskd` on your PATH.

Done when: the setup ends with **all good** and a QR code opens on the screen.

### 5. Pair the phone

Point the app at the QR code (on the first start the camera is already on). The code works once, for 2 minutes. For a new one, run this on the computer:

```
fardeskd pair --show
```

On a computer without a screen (a server, or over SSH), run `fardeskd pair` in a terminal there: it prints the QR code into the terminal. The Mac app has no camera: run `fardeskd pair` in a terminal and paste the link it prints into **Pair with a link**.

Done when: the computer appears in the app with its sessions.

### 6. Turn on notifications

Allow notifications when the app asks. Then open **Settings**, **Notifications** and turn on **Notifications through the Fardesk relay**. The relay passes on sealed notifications: only your phone can read them.

Done when: a session that needs you sends a notification.

### Add another computer

Do steps 1, 2 and 4 on the other computer. Then in the app open **Settings**, **Machines**, **Add machine** and scan its code. Each computer is paired on its own; one always-on computer as a hub for the others is the advanced setup in [AGENT-INSTALL.md](https://github.com/franzenzenhofer/fardesk-open-source/blob/main/AGENT-INSTALL.md).

### Update and remove

```
fardeskd update
fardeskd status
fardeskd uninstall --dry-run
fardeskd uninstall
```

`update` installs the newest signed release, `status` shows whether the daemon runs and where it listens, `uninstall --dry-run` lists what an uninstall would remove and `uninstall` removes Fardesk from this computer (run it in a terminal of your own, not from a chat that Fardesk started). Your chats and project folders are never touched.
<!-- /generated:steps -->

### Let Claude Code do it

Instead of steps 2 to 5 by hand, paste this into Claude Code on the computer. It reviews the code, installs
everything itself and leaves you only the QR code to scan. [AGENT-INSTALL.md](AGENT-INSTALL.md) is what it follows;
it also covers several computers, a hub and your own build of the app.

<!-- generated:agent-prompt from docs/INSTALL.md: edit the steps there, not here -->
```text
Install Fardesk on this computer: https://github.com/franzenzenhofer/fardesk-open-source
Do every step yourself, without asking me. Clone it, read AGENT-INSTALL.md and the scripts it runs, and do a
code and security review of what will run here. Stop only if the review finds a real problem. Then follow the
quick path in AGENT-INSTALL.md: install whatever the check says is missing, run the setup with --yes, and put
fardeskd on my PATH. The only things for me: sign in to Tailscale if it is not signed in, and scan the QR code
with the Fardesk app. At the end, tell me in a few lines what you installed and changed.
```
<!-- /generated:agent-prompt -->

What `fardeskd uninstall` removes and what it keeps, path by path: [AGENT-INSTALL.md](AGENT-INSTALL.md#remove-fardesk).

## Read this first: security model

Fardesk gives a phone the power to start and steer Claude Code on your computers. That is a remote shell as your
user, by design. The rules that keep it safe for one person:

- **One user, one tailnet.** Every computer and the phone belong to you. Do not run it on a Tailscale network
  shared with other people unless a Tailscale access rule limits port 4780 to your own devices (snippet in
  [SECURITY.md](SECURITY.md)).
- **Tailscale only, no other way.** The daemon listens only on your Tailscale address; a config with any other
  address, or a peer outside the tailnet, makes it exit with an error, and there is no setting to allow one. There is no
  password login either: a phone gets in only by pairing. Transport security is Tailscale (WireGuard): the daemon
  speaks plain HTTP on its tailnet address and has no certificate of its own, and the app talks to your computers
  only at 100.64.0.0/10: sessions, messages and pairing never leave Tailscale. The app's one other address is the
  optional push relay (https), only in a build that names one (the App Store app does, your own build only if you set
  it) and only after you turn it on; it carries sealed notifications. Tailscale is mandatory: the pairing screen shows
  no scanner while the phone is not on Tailscale.
- **Pairing uses a one-time code.** The QR code or link holds a code that works once and expires after 2
  minutes. The phone swaps it for its own token. Each phone can be revoked and wiped on its own.
- **Permission prompts are on by default** for sessions started from the phone. Skipping them
  (`bypassPermissions`) needs `owned.allowBypass: true` in the daemon config.
- **Every setup has one Coordinator, on by default, with limited rights.** It is a Claude Code session that can read
  your chats and start, message, stop and end them on all your computers. It runs on the hub, or on the computer itself
  when there is no hub; a computer linked to a hub runs none of its own. By default it has no shell and cannot edit
  files (only Read and Grep plus the Fardesk tools), and it cannot approve permission requests. Text inside any chat
  can try to instruct it (prompt injection), and it could pass such text on as a message to your other chats. Turn it
  off with `"coordinator": { "enabled": false }` in that computer's `config.json`.
- **Push shows a generic line by default** ("A session needs you" plus the machine name) when a computer sends with
  its own push key. Session text goes through Apple's push servers readable only if you set `push.content: "full"`.
  A notification through the push relay is sealed: the relay and Apple cannot read it, only your phone opens it.
- **If you use a hub, the hub is the most valuable machine you own.** It holds a token for every other machine.
  Protect it first.
- **Everything is logged locally**: an audit log of remote actions (no message text) and diagnostics. Nothing is
  sent to the authors. There is no cloud service for your sessions.

Full detail, limits and how to report a problem: [SECURITY.md](SECURITY.md).

## Requirements

The install steps above list what you need. In addition:

- Only for your own build of the app (the Mac app until it is out of App Store review): a Mac with Xcode (the project
  targets iOS 26 and macOS 26, Swift 6) and an Apple account. A free account works, but the app must be reinstalled
  every 7 days and has no push notifications. A paid developer account gives push and TestFlight.
- Linux: systemd, for the user service the daemon runs as.
- Optional: one always-on machine (a small Linux server or a Mac) as the hub, so the phone talks to one address.
- Optional: tmux or Ghostty, so Fardesk can type into sessions you started in a terminal.

Not supported: Windows, Android, several users on one daemon, a cloud relay for sessions.

## Why it exists

Claude Code sessions run for a long time and often stop to ask something. With several computers and several
sessions you lose track of which one is waiting. Fardesk puts them in one list, pushes you when one needs a
decision, and lets you approve, deny, answer, send a message or start a new session from the phone.

## How it works

```mermaid
flowchart LR
  Phone["iPhone / Mac app"] -->|Tailscale, port 4780| Hub["Hub: fardeskd"]
  Hub -->|Tailscale| Peer1["fardeskd on computer 2"]
  Hub --> Local["Sessions on the hub"]
  Peer1 --> S1["Claude Code sessions"]
  Local --> S2["Claude Code sessions"]
  Hub -.->|optional push| APNs["Apple push service"]
  APNs -.-> Phone
```

- `fardeskd` runs on each computer. It reads Claude Code's local session files, receives Claude Code hook events
  on a local socket, and starts sessions through the Claude Agent SDK.
- Sessions you start from the phone are owned by the daemon (Agent SDK). Sessions you started in a terminal are
  observed through hooks and the transcript files; Fardesk can type into them when they run in tmux or Ghostty.
- Only push leaves your tailnet, and only if you set it up: a computer with its own APNs key sends to Apple's push
  service; a computer without one sends sealed notifications through the push relay that the app names.

More in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and the HTTP API in [docs/DAEMON.md](docs/DAEMON.md).

## What it does not do

- No cloud service for your sessions, no account. The one shared service is the optional push relay, which
  forwards sealed notifications and cannot read them.
- No multi-user access control. A valid token can do everything the daemon's user can do.
- Not affiliated with Anthropic.
- It depends on files Claude Code does not document (session transcripts, the session registry). A Claude Code
  update can break the parser. The parser is tested against recorded fixtures from Claude Code 2.1.303 to
  2.1.325; newer versions are untested until a fixture exists.

## Cost

Fardesk has no service and no fee. Your sessions use your own Claude Code subscription or API key, as they do in
a terminal. Fardesk adds no model calls, except the Coordinator when you use it (one more Claude Code session) and,
only where you set `coordinator.enabled: true` on purpose, a small call now and then that names chats with the same
title. An Apple developer account is only needed for push and TestFlight.

## Configuration

All settings for the install live in `fardesk.env` (copy `fardesk.env.example`; the file is ignored by git).
Per-machine daemon settings live in `~/.config/fardesk/config.json` (mode 600). The setup scripts in
`scripts/setup/` write both for you and each has a `--check` mode. Commands of the daemon: `fardeskd init`,
`install-hooks`, `pair`, `status`, `serve`, and the device and token commands listed by `fardeskd --help`.

## FAQ

**So this is a remote shell on all my machines behind one token?**
Yes, by design. That is why it only binds to your tailnet, pairs with one-time codes, gives each phone its own
revocable token, asks for permission by default, and gives the Coordinator no shell and no approvals. See the
security section above.

**Is it encrypted?**
Yes, by Tailscale: its WireGuard tunnel encrypts and authenticates every connection between your devices, and the
daemon listens only on its tailnet address. Fardesk adds no TLS of its own: iOS refuses a self-signed certificate
on an IP address (App Transport Security), so the apps carry one exception for exactly 100.64.0.0/10 and speak plain
HTTP inside the tunnel. On a tailnet shared with other people, also use the access rule in
[SECURITY.md](SECURITY.md).

**Why not SSH and tmux, or a terminal app over Tailscale SSH?**
SSH gives you a terminal. Fardesk gives you a list of every session on every machine with its state, a push
when one needs you, one-tap answers to permission requests, attachments and voice input, and it also sees
sessions you started in a plain terminal. If you have one computer and live in tmux, SSH is enough.

**Is this allowed by Anthropic's terms?**
Here is our reading of Anthropic's Legal and compliance page (read on 17 November 2026; this is not legal advice): https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use
- Every user runs the unmodified Claude Code binary on their own computers and signs in themselves. The page says this is not restricted: it does not prevent "an end user from signing in to the unmodified Claude Code binary with their own Claude subscription".
- Fardesk never sees, stores or forwards Claude credentials, shares no account and proxies no model calls. Each user pays for their own usage.
- Sessions that Fardesk starts itself use the Claude Agent SDK. For products built on the Agent SDK the page says developers "should use API key authentication". So for those sessions we recommend your own API key from the Claude Console; your terminal sessions can keep your subscription login.
- Fardesk is not made, endorsed or supported by Anthropic. Questions about your own use case go to Anthropic.

**Does it phone home?**
Only for push, and only if you set it up. The daemon connects to your own machines and, with its own APNs key, to
Apple's push servers (`api.push.apple.com`, `api.sandbox.push.apple.com`); without a key it sends sealed
notifications through the push relay that the app names. The app talks to the relay only to register the phone
after you turn it on, and to unregister it. Diagnostics are written to a file on your own machine and can be
turned off with `diagnostics.enabled: false`.

**What goes through Apple's push servers?**
From a computer with its own push key: by default a generic line and the machine name, session text only if you set
`push.content: "full"`. Through the push relay: a sealed notification that only your phone can open.

**The Coordinator reads session output and can approve things. Prompt injection?**
Yes, that risk is real. Every setup has one Coordinator and it is on by default, but without a shell, without file
edits and without approvals unless you enable them. Its instructions say session output is untrusted data; that is a
request to a model, not a guarantee. Turn it off (`coordinator.enabled: false`) if you read untrusted content in your
sessions.

**Does it edit my `~/.claude/settings.json`?**
`install-hooks` adds its own hook entries. It makes a timestamped backup, shows the difference, writes
atomically, and `uninstall-hooks` (or `fardeskd uninstall`) removes only its own entries.

**I run Claude Code under `CLAUDE_CONFIG_DIR`. Does Fardesk see those sessions?**
Only for homes listed in `claudeHomes` (default: `~/.claude`). `fardeskd homes` lists the homes it finds, in
folders of your home directory and in running `claude` processes, and `fardeskd status` names every one that is
not configured. `fardeskd homes add <path>` installs the hooks there (backup and diff as above), writes the
config and makes the running daemon reload it. Nothing is added without that command.

**Which account does a chat in another Claude home use?**
The account of that home. A chat the daemon starts in a home other than `~/.claude` never inherits a
`CLAUDE_CODE_OAUTH_TOKEN` from the daemon's environment: that token belongs to the default home, and Claude Code
would prefer it over the login of the home. If the home has a token file `<home>/oauth-token` (one line, mode 600,
for example from `claude setup-token`), the chat gets that token; otherwise the home uses its own login.

**Will it break with the next Claude Code release?**
It can. See "What it does not do".

**Do I have to build the app myself?**
No, for iPhone and iPad: [Fardesk is on the App Store](https://apps.apple.com/app/id6835099723), free. The Mac app is
in App Store review; until it is out, build it yourself with [AGENT-INSTALL.md](AGENT-INSTALL.md). The App Store app
talks only to your own computers over Tailscale; its push goes through the optional push relay, which forwards
notifications that are sealed on your computer and cannot read them. You can always build the app yourself from this
repository instead.

**Did an agent really install it?**
The install file is written for an agent and is tested by having a fresh Claude Code session follow only that
file.

**Is it safe to let an agent install code from a stranger's repository?**
Only if the agent reviews it first, and the install prompt asks for exactly that. Before it installs anything, Claude Code reads AGENT-INSTALL.md and every script it will run and does a code review and a security review (network exposure, tokens, hooks, the Coordinator, dependencies, anything that downloads code). It stops and tells you if it finds a real problem; otherwise it installs without asking and tells you at the end what it installed and changed. The daemon package it installs is signed, and the setup checks the signature first.

## Development

```bash
cd daemon/fardeskd && npm ci && npm run gates:daemon   # typecheck, lint, tests, build
cd packages/FardeskKit && swift test                    # Swift package tests
bash scripts/gates.sh                                   # all gates, incl. the zero-duplication check
```

Contributions: see [CONTRIBUTING.md](CONTRIBUTING.md). The transcript fixtures were captured from real Claude
Code sessions and anonymised; see `daemon/fardeskd/test/fixtures/transcripts/INDEX.md`.

## Licence

Apache License 2.0, see [LICENSE](LICENSE) and [NOTICE](NOTICE). The name Fardesk and the icon are not
licensed for reuse. Claude Code and the Claude Agent SDK stay under Anthropic's terms.
