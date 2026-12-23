# Install Fardesk with Claude Code

This file is written for a coding agent (Claude Code) and for the person who asked it. A person can follow it
by hand: run the same commands, and do the steps marked HUMAN.

## What the user pastes into Claude Code

<!-- generated:agent-prompt from docs/INSTALL.md: edit the source there -->
```text
Install Fardesk on this computer from https://github.com/franzenzenhofer/fardesk-open-source
Clone it and review AGENT-INSTALL.md and the code it runs for security. If it is safe, do its quick path yourself, without asking me. Tell me when to scan the QR code and what changed. At the end, ask me whether Fardesk should go on my other computers too.
```
<!-- /generated:agent-prompt -->

## Before you install: review it (the user asked for this)

This repository is external code for the user. Do not install or run anything from it before these steps:

1. Read this file and every script it will run (`scripts/setup/*.sh`, `deploy/*.sh`, `daemon/fardeskd/package.json`
   scripts, `apps/Fardesk/project.yml`).
2. **Code review:** what each script changes on each machine (files written, services installed, ports opened,
   Claude Code hooks added to `~/.claude/settings.json`).
3. **Security review:** network exposure (the daemon must bind to the Tailscale address only), tokens and where they
   are stored, what the hooks send, what the Coordinator may do, dependencies (`npm audit --omit=dev` in
   `daemon/fardeskd`), and anything that downloads or runs remote code.
4. **Compatibility:** OS versions, Node, Xcode, Tailscale, Claude Code on each of the user's computers; existing
   Claude Code hooks that the install would touch.
5. The user asked for the install, so go on without asking. Stop and report (in plain words, with file paths) only
   when the review finds a real problem: code that sends data outside the tailnet, a listener on another address,
   a download that is not checked, or a change to files the install does not name.

## Quick path: one computer, one command

When the user wants the daemon on this computer (the usual case with the App Store app), the install is yours from
start to end: after the review above, follow the steps in [docs/INSTALL.md](docs/INSTALL.md), the one source of the
install steps (the README and the website show the same text), and ask the user nothing. For an agent this means:

1. `bash scripts/setup.sh --check`: changes nothing, lists what is missing (Node 22.13+, git, npm, Claude Code,
   Tailscale). Install what it names yourself with the computer's package manager (on a Mac `brew install node git`,
   `brew install --cask tailscale`; on Linux the distribution's packages, Node from nodejs.org when the packaged one is
   older than 22.13, Tailscale with its install script from tailscale.com), then run the check again until it ends with
   **check done**. HUMAN, only when it is not done yet: sign in to Tailscale (`tailscale up` prints a login link: hand
   it to the user) and, at any later time, Disable key expiry for this computer in the Tailscale admin console.
2. `bash scripts/setup.sh --yes`: downloads the signed release package of the checkout's version from the GitHub
   release of the repository it was cloned from, has the daemon check the signature, and installs it (launchd on macOS
   through the detached install, a systemd user unit on Linux) with the safe defaults. `--yes` installs the Claude
   Code hooks and adds the Claude homes it finds without asking; it prints both diffs and keeps a backup of every
   settings file it changes. Then add `~/.local/bin` to the PATH in the user's shell profile when the "Next" list says so.
3. Pairing never goes through you: the code must not enter your output. On a computer with a screen the setup opens the
   QR code as a picture on that screen by itself (and waits up to 2 minutes for the scan): tell the user to scan it.
   HUMAN, only on a computer without a screen: run `fardeskd pair` in their own terminal there (also over SSH) and scan.
   A new code at any time: `fardeskd pair --show`.
4. HUMAN, in the app: allow notifications and turn on Settings, Notifications, the Fardesk relay. A computer without
   its own push key needs nothing more.
5. Later updates: `fardeskd update` (or `bash scripts/update.sh`). It fetches the repository the install was made
   from, checks the signed package of the newest version, moves the checkout to the newest `main` (or to a branch or
   tag you name), refuses a checkout with local changes, and reinstalls the service. The repository on GitHub is the
   only source; nothing comes from a package registry.

6. At the end of the quick path, always ask: "Do you want Fardesk on your other computers too?" Offer the devices you
   see in `tailscale status` (computers only, not phones). On **no**, you are done. On **yes**, install Fardesk on
   each chosen computer (over SSH when you have access, otherwise the user pastes the same prompt into Claude Code
   there) and link them all to ONE hub, the computer that is always on, with the full flow below (Steps 1 to 3 and
   5). The phone then scans the hub's code once and gets every computer. Without a hub the phone has to pair with
   each computer on its own, so say that when the user has no always-on computer.

### Adding a computer later

Install Fardesk there (quick path, or `bash scripts/setup/10-daemon.sh "<name>"` with the computer added to
`FARDESK_MACHINES` in `fardesk.env`), then join it to the existing hub: run `bash scripts/setup/20-link-hub.sh`. It
writes the computer into the hub's `peers` and gives the hub its token (`deploy/set-hub-peers.sh`), and it writes
the hub's tailnet address into the new computer's config (`deploy/set-config.sh`, which runs on that computer).
Both are safe to run again. A phone that was paired with one computer instead of the hub needs the hub's code
(see Troubleshooting).

The sections below are the full flow for several computers, a hub and an own build of the app.

## Several computers: first, ask the user (before you change anything)

The quick path above ends with the question about other computers. The full flow below applies when the user says
yes, or asked for several computers, a hub or an own build of the app from the start. Ask in plain words and wait
for the answers. Do not guess.

1. Which computers should Fardesk cover? Offer what you can see: this computer, and the devices in
   `tailscale status`. For each chosen computer ask how you reach it (for example an SSH host name), or whether
   the user will run the install there themselves.
2. Which of them is always on, to be the hub that the phone talks to? "None" is a valid answer: then the phone
   talks to each computer directly.
3. Which computer builds the app (a Mac with Xcode), and does the user have an Apple developer account?
4. Tell the user, in one short paragraph, what stays off by default and why: sessions started from the phone
   keep Claude Code's normal permission prompts, push text is generic, and the one Coordinator (on the hub, or on
   each computer when there is no hub) is on with full tools (it can run shell commands and edit files) and may
   answer permission requests of other sessions. Say in one sentence that text in a chat can try to instruct the
   Coordinator (prompt injection). To narrow it, set `coordinator.fullTools: false` and `coordinator.mayApprove: false`
   in `config.json`; `FARDESK_COORDINATOR=false` turns it off. Narrow or turn it off if the user asks for that.

Then show the plan (computers, hub, build Mac) and go ahead once the user agrees.

## What you are installing

- `fardeskd`: a daemon (Node) on each computer. Listens on the computer's Tailscale address, port 4780.
- An optional hub: one of the daemons that the phone talks to for all the others.
- The app (iPhone and Mac), built from `apps/Fardesk` with Xcode under the user's own bundle id.

Everything is configured through `fardesk.env` (made from `fardesk.env.example`, ignored by git) and the setup
scripts in `scripts/setup/`. Each script is safe to run again and has a `--check` option that only verifies.

## Requirements (check them, do not install silently)

| Need | Where | How to check |
|---|---|---|
| Tailscale, logged in, on every computer and the phone | all | `tailscale status`, `tailscale ip -4` (an address in 100.64.0.0/10) |
| Node 22 or later | every computer with a daemon | `node --version` |
| Claude Code, logged in | every computer with a daemon | `claude --version`, then a login check by the user |
| macOS with Xcode and XcodeGen | the build computer | `xcodebuild -version`, `xcodegen --version` |
| `jq`, `ssh`, `rsync` | the computer you run this from | `command -v jq ssh rsync` |
| tmux or Ghostty | optional; Ghostty needs Automation consent (Step 2) | `command -v tmux` |
| One always-on machine | optional, for a hub | a small Linux server or a Mac that stays awake |

## Rules for the agent

1. Never edit a tracked file. All choices go into `fardesk.env` or a machine's `~/.config/fardesk/config.json`
   (through the setup scripts).
2. Never print a token, a pairing code, a link or a password in the chat or in logs. Show the QR code only on
   the user's own screen (`fardeskd pair --show`); plain `fardeskd pair` refuses when its output is not a terminal.
3. Tailscale only, no other way: never set `bind.address` to anything but `tailscale` and never list a peer
   outside the tailnet. If the daemon refuses an address, that is the safety check working: stop and report.
4. Do not turn on bypass mode, full push content or `cross-session accept` unless the user asked. The Coordinator's
   full tools and approvals are the default from 4.44.0: name the risk (question 4 above) and narrow
   them when the user asks. Before you do, show the user the risk paragraph from README.md and wait for a yes.
5. At every failed check: stop, report the exact output and what you tried. Do not work around a check.
6. Do not run anything that needs `sudo` without telling the user why.

## Step 0: doctor

Run `bash scripts/setup/00-doctor.sh`. It checks the table above and validates `fardesk.env`.

HUMAN: install Tailscale and log in on every computer and on the phone; log in to Claude Code on every computer.

HUMAN: in the Tailscale admin console (Machines, the "..." menu of each computer), choose **Disable key expiry** for
every computer that runs fardeskd. Tailscale node keys expire after 180 days by default; an expired key logs the
computer out of the tailnet, and Fardesk (Tailscale only) can no longer reach it until someone logs in there again.
Check: `tailscale status --json` shows no `KeyExpiry` for those computers.

Check: the doctor ends with no FAIL line.

## Step 1: configuration

1. `cp fardesk.env.example fardesk.env`.
2. Fill in the machines (`FARDESK_MACHINES`, name and SSH target per machine, `local` for this computer), the
   hub (`FARDESK_HUB`, empty for none), and a bundle prefix the user owns, for example `com.theirname`.
3. Leave `FARDESK_ALLOW_BYPASS=false`, `FARDESK_COORDINATOR` empty (the one Coordinator, on), `FARDESK_PUSH_CONTENT=generic`.
   Set `FARDESK_COORDINATOR=false` only if the user wants no Coordinator, and `FARDESK_COORDINATOR_FULL_TOOLS=false`
   only if the user wants it narrowed.

Check: `bash scripts/setup/00-doctor.sh --check` passes.

## Step 2: daemons

For each machine: `bash scripts/setup/10-daemon.sh "<machine name>"`. It installs and starts the daemon, writes
the safe defaults into that machine's config and prints the change to `~/.claude/settings.json` that the hooks
need.

HUMAN: read the hook change once and confirm it.

HUMAN, on a Mac with Ghostty: right after the daemon starts, macOS asks `"node" wants access to control "Ghostty"`.
Click Allow. Fardesk needs it to open new chats in a Ghostty tab and to type answers into a terminal. To allow it
ahead, or after a Don't Allow: System Settings > Privacy & Security > Automation > node > Ghostty. Without it,
New Session still works: the chat starts without a terminal tab, and the app's machine settings say "Ghostty
control: needs Allow" with a Check again button.

Checks, per machine:
- `fardeskd status` prints `daemon: answers GET /v1/machine`, and nothing under "To fix".
- `fardeskd network` lists every computer of the setup, the hub first, each one `online`.
- `fardeskd status` names the skill `fardesk` as installed. It tells every coding agent on the computer what Fardesk is, how to ask
  for its state, and what to leave to the person. A chat that was open before the install may need a new session to see it.
- The listening address is the Tailscale address, not `0.0.0.0`: `lsof -iTCP:4780 -sTCP:LISTEN` (macOS) or
  `ss -ltn 'sport = :4780'` (Linux).
- `~/.config/fardesk/config.json` has mode 600.
- `fardeskd homes` lists no `found, not configured` line. Someone who runs Claude Code under `CLAUDE_CONFIG_DIR`
  has more than one Claude home, and the sessions of a home outside `claudeHomes` are invisible. The setup script
  lists the homes it finds; adding one edits its `settings.json`, so ask the user and then run
  `fardeskd homes add <path>` (or `10-daemon.sh` with `--add-homes`). Never add a home on your own.

## Step 3: hub (skip if there is none)

`bash scripts/setup/20-link-hub.sh`. Note for the user: the hub then holds a token for every other machine, so it
is the machine to protect most.

Optional: `FARDESK_STAND_INS` in `fardesk.env` names computers that take the hub's place while it is down (best first,
computers that are usually on). The phone then switches by itself. Each stand-in gets its own key at every computer, so
ask the user before you set it. The same script writes it. On a computer that was installed before you named it here, run
`10-daemon.sh` once more first: it turns the Coordinator on there.

Check: asking the hub for `/v1/hub` lists every machine as online (`bash scripts/setup/90-verify.sh --check` does
this).

## Step 4: the app

`bash scripts/setup/30-app-config.sh` writes `apps/Fardesk/Config/Local.xcconfig` (ignored by git) and generates
the Xcode project. Then `bash scripts/setup/40-app-run.sh`. The file holds only the identity of the build (bundle
prefix, team id): the app has no machine built in, machines come from pairing (Step 5) and their order is set in
the app's settings.

HUMAN: sign in to Xcode with an Apple account, choose the team, connect the iPhone, enable developer mode on it,
and trust the developer certificate on the phone (Settings, General, VPN and Device Management).

Check: `xcodebuild` finishes without error and the app is installed on the phone.

## Step 5: pair the phone

`bash scripts/setup/50-pair.sh` runs `fardeskd pair --show`: the QR code of the hub (or of the one machine, if there is no hub)
opens as a picture on that machine's screen and is never printed, so it does not enter your output. A machine without a
screen (a headless hub) refuses: then the user runs `fardeskd pair` in their own terminal there (an SSH session works;
it prints the code into that terminal, never into yours), or pairs from an app that is already paired (Settings, Pair
another device), which shows the code on its own screen.

HUMAN: open the app and scan the QR code. The pairing window lives 2 minutes, only while the command runs, and takes one device.

Check: `fardeskd devices` on the hub lists the phone, and running `50-pair.sh` again opens a new window with a different code.

## Step 6: optional parts, one at a time, only if the user asks

- Push notifications: `bash scripts/setup/60-apns.sh`. HUMAN: create an APNs key in the Apple developer portal.
  Needs a paid Apple developer account.
- TestFlight: `bash scripts/setup/70-testflight.sh`. HUMAN: create the app record and an App Store Connect API key.
- Bypass mode (`FARDESK_ALLOW_BYPASS=true`), full push content
  (`FARDESK_PUSH_CONTENT=full`): show the risk text, get a yes, rerun `10-daemon.sh`.

## Step 7: verify and report

Run `bash scripts/setup/90-verify.sh`. Report to the user: the machine list, the bind address of each daemon,
which optional parts are on, and how to undo everything (see "Remove Fardesk" below): `fardeskd uninstall` on each
machine.

Then check that `git status --porcelain` is empty in the clone (no tracked file was changed).

## Remove Fardesk

`fardeskd uninstall` removes Fardesk from one computer. Tell the user to run it in a terminal of their own: started
from a Claude session that the daemon runs (which may be you), it refuses, because stopping the daemon would end that
session and the uninstall half way. You may run `fardeskd uninstall --dry-run` and show the user its list.

```bash
fardeskd uninstall --dry-run       # changes nothing: what it found, what it would do, what it keeps, what it never touches
fardeskd uninstall                 # the same list, one question, then it removes; a second question about what it keeps
fardeskd uninstall --yes           # no question (for scripts): removes, keeps the config and the pairing
fardeskd uninstall --yes --purge   # removes everything, the config and the pairing too
bash scripts/uninstall.sh [same options]   # from the clone: the same command, also when `fardeskd` is gone already
```

What an install puts on a computer, and what each run does with it:

| What | Default | `--purge` |
|---|---|---|
| Fardesk's own hook entries in the `settings.json` of every Claude home (the configured ones and any home folder whose settings carry a Fardesk hook) | removed; the user's other entries stay as they are, a backup is written next to the file | removed |
| The skill `fardesk` in the skills folder of every Claude home and in `~/.agents/skills` (Codex, pi), only the copy that Fardesk wrote | removed | removed |
| `crossSessionInbound` where `fardeskd cross-session accept` set it (a value with no record of that stays) | removed | removed |
| The service: the launchd agent `~/Library/LaunchAgents/<bundle prefix>.fardeskd.plist` (with `.previous` and `.new`), or the systemd user unit `~/.config/systemd/user/fardeskd.service` with its link in `default.target.wants` | stopped, then removed | stopped, then removed |
| The `fardeskd` command `~/.local/bin/fardeskd` | removed | removed |
| The program folder `~/.local/share/fardeskd` (program, dependencies, release package, install scripts) | removed | removed |
| The Node.js copy `~/.local/share/fardeskd-node` (only from `deploy/install-signed-node.sh`) | removed | removed |
| The config folder `~/.config/fardesk` (master token, peer tokens, APNs key, helper scripts) | kept | removed |
| The state folder `~/.local/state/fardesk`, or the `stateDir` of the config (paired devices, push keys, logs, audit); with another `stateDir` also the install logs in `~/.local/state/fardesk` | kept | removed |

What is kept is the config and the pairing: a new install uses them again, and the phone needs no new pairing. The
command names each kept folder and prints the line that removes it later (`rm -r ...`); `--purge` (or a yes to the
second question) removes them right away.

Every path is checked before anything is removed: inside the home folder (also after resolving its parent folders),
the expected name, not a symbolic link; a launcher, plist or unit counts only when it starts the Fardesk program, and a
state folder off the default path counts only when it holds the marker `.fardesk-state` that the daemon writes there
at every start (a `stateDir` in the config alone never names a folder to remove). A
path that fails the check is listed as "left alone" and not touched. A part that is already gone is listed as "gone"
and the rest goes on, so a computer where parts were removed by hand still ends clean. A service that does not stop
ends the command before anything else is removed. A second run changes nothing and ends with exit code 0.

Never touched: the clone of the repository, the backups of Claude settings files (`settings.json.fardesk-bak-*`),
chats and their transcripts in the Claude homes, attachments in `.fardesk` folders of project folders, linger on
Linux, and the app on the phone (the user removes the computer there).

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| macOS asks about incoming connections, or the daemon crashes at start | The Node binary is unsigned. Use `deploy/install-signed-node.sh`. |
| Sessions started by the daemon say "not logged in" | The service does not see your login. Run `claude` once as the same user, then restart the service. |
| A new chat says "Claude Code was not found on this computer" (or Codex, pi), or the app offers no new chat for that agent | The daemon looks for the program at every start: its own PATH, the agent's usual install folders (`~/.local/bin` first), then the PATH of your login shell; the message lists every folder it looked in. Install the agent and start the chat again (Claude Code needs no restart; Codex and pi are checked when the service starts, so restart it), or pin it with its full path in `~/.config/fardesk/config.json` (`claudeBinary`, `codex.binary`, `agents.pi.binary`) and restart the service. |
| Daemon cannot read a folder (Desktop, Documents) | macOS privacy settings: give the daemon's Node binary access in System Settings, Privacy and Security. |
| Typing into a terminal session does nothing | The session is not in tmux or Ghostty. Use Take Over in the app, or start the session in tmux. Ghostty needs the automation permission. |
| New chats start "without a terminal tab", or an error names `"node" wants access to control "Ghostty"` | macOS waits for Allow on that Mac, or it was refused. Click Allow there, or turn it on in System Settings > Privacy & Security > Automation > node > Ghostty; then Check again in the app's machine settings. |
| `fardeskd` exits with a bind error | The address is not a Tailscale address. Check `tailscale ip -4`; do not work around it. |
| After reinstalling the app it shows only grey rows, or no computers | Open Settings (the gear, top right), scroll to the end, tap Reset Fardesk and confirm, then scan a new code (`fardeskd pair --show` on a computer). Fardesk 4.44 and later clean this up by themselves. |
| The app shows only one of the user's computers | The phone was paired with one computer, not with the hub. Do it for the user: open a terminal window the user can see that runs `ssh -t <hub> fardeskd pair` (the code shows there, never in your own output), tell them to scan it in the app (Settings, Machines, Add machine) within 2 minutes, then check `fardeskd devices` on the hub lists the phone. Do not revoke the old pairing on the other computer with a daemon before 4.44: its wipe push resets the phone. From version 4.44 on, a code from any computer of the hub pairs the phone with all of them. |
| The phone cannot reach the machine | Tailscale must be on and logged in on the phone; check that both are in the same tailnet and that no access rule blocks port 4780. |
