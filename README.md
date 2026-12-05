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

## You need a free Tailscale account

Fardesk works only over [Tailscale](https://tailscale.com), and Tailscale handles the security: it encrypts and
authenticates every connection between your phone and your computers. There is no Fardesk server, no Fardesk account
and no other way in.

**[Create your free Tailscale account](https://login.tailscale.com/start)**, then install Tailscale on every computer and on the phone and sign
in with the same account everywhere. Tailscale's Personal plan is free for personal, non-commercial use; work use
follows [Tailscale's pricing](https://tailscale.com/pricing).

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

## Install with your agent

Fardesk is made to be set up by Claude Code. Paste this into Claude Code on the computer you want as your main
machine:

```text
Set up Fardesk for me: https://github.com/franzenzenhofer/fardesk-open-source
This is an external open-source repository, so work carefully and precisely. Before you install anything:
clone it, read AGENT-INSTALL.md and every script it runs, do a code review and a security review of what will
run on my computers, and check that it fits my setup. Tell me what you found and wait for my OK.
Then follow AGENT-INSTALL.md and all security best practices. Ask me which of my computers it should cover
and which one is always on.
```

The agent follows [AGENT-INSTALL.md](AGENT-INSTALL.md). You do the few things only you can do: create a free
[Tailscale account](https://login.tailscale.com/start) and log in to Tailscale, scan one QR code, and, only if you build the app yourself,
sign in to Xcode with your Apple account and trust the app on your phone. The manual
version is the same file read by a person.

### One command on one computer

If you only want the daemon on the computer in front of you (for example to use the App Store app), clone the
repository and run the guided setup. The GitHub repository is the only source: nothing is installed from a package
registry, and the daemon updates itself from the same repository.

```bash
git clone https://github.com/franzenzenhofer/fardesk-open-source.git && cd fardesk-open-source
bash scripts/setup.sh --check    # changes nothing, reports what is missing
bash scripts/setup.sh            # doctor, install with safe defaults, Claude homes, hooks (diff + yes/no), pairing QR
fardeskd update                  # later: fetch the newest release from the repository and reinstall
```

The setup checks Node, Claude Code and Tailscale, installs the daemon as a launchd agent (macOS) or a systemd user
unit (Linux) with bypass off, the Coordinator limited (no shell, no approvals) and generic push text, lists the
Claude homes it finds, shows the exact change to your Claude settings and asks before writing it, then opens the
pairing QR code on your screen.

### Remove Fardesk

One command removes Fardesk from a computer. Run it in a terminal of your own, not from a chat the daemon started
(it refuses there: stopping the daemon would end that chat and the uninstall with it).

```bash
fardeskd uninstall --dry-run       # changes nothing, lists what it found, what it would do and what it keeps
fardeskd uninstall                 # the same list, one question, then it removes; keeps the config and the pairing
fardeskd uninstall --yes --purge   # no question, removes everything, the config and the pairing too
bash scripts/uninstall.sh          # from the clone: the same command, also when `fardeskd` is gone already
```

By default it stops and removes the service (the launchd agent or the systemd user unit), removes Fardesk's own
hooks from every Claude home (your other settings stay as they are, a backup is written next to the file), removes
`crossSessionInbound` where `fardeskd cross-session accept` set it, and removes the `fardeskd` command, the program
folder (`~/.local/share/fardeskd`) and the Node.js copy it installed (`~/.local/share/fardeskd-node`). It keeps the
config folder `~/.config/fardesk` (master token, keys) and the state folder `~/.local/state/fardesk` (paired
devices, push keys, logs), says so and prints the `rm -r` line that removes them: a new install uses them again and
your phone stays paired. `--purge` (or a yes to its second question) removes them too. Each path is checked before
it is removed: it must be inside your home folder, have the expected name and not be a symbolic link; anything else
is listed as "left alone". A second run changes nothing. It does not touch the repository checkout, the backups of
your Claude settings, your chats, project folders, or the app on your phone (remove the computer there). The full
list is in [AGENT-INSTALL.md](AGENT-INSTALL.md#remove-fardesk).

## Requirements

- A free Tailscale account, and Tailscale on every computer and on the phone, all signed in to that account.
  Required: Fardesk works only over Tailscale. Create the account at https://login.tailscale.com/start
- An iPhone, iPad or Mac with iOS 26, iPadOS 26 or macOS 26 for the app. The App Store version (free) was submitted
  to Apple in December 2026 and is in review; until it is live, build the app yourself.
- Only for your own build of the app: a Mac with Xcode (the project targets iOS 26 and macOS 26, Swift 6) and an
  Apple account. A free account works, but the app must be reinstalled every 7 days and has no push notifications.
  A paid developer account gives push and TestFlight.
- Node 22 or later on every computer that runs a daemon.
- Claude Code installed and logged in on every computer: https://code.claude.com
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
Not once the App Store version is live (submitted to Apple in December 2026, in review). It talks only to your own
computers over Tailscale; its push goes through the optional push relay, which forwards notifications that are
sealed on your computer and cannot read them. You can always build the app yourself from this repository instead.

**Did an agent really install it?**
The install file is written for an agent and is tested by having a fresh Claude Code session follow only that
file.

**Is it safe to let an agent install code from a stranger's repository?**
Only if the agent reviews it first, and the install prompt asks for exactly that. Before it installs anything, Claude Code reads AGENT-INSTALL.md and every script it will run, does a code review and a security review (network exposure, tokens, hooks, the Coordinator, dependencies, anything that downloads code), checks that it fits your computers, and reports back. Nothing is installed until you say OK.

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
