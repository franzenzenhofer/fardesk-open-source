# Install Fardesk

This file is the one source of the install steps. The README, AGENT-INSTALL.md and the website show the parts between
the `part:` markers, rendered from here; change the steps here, never in a copy.

<!-- part:steps -->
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
<!-- /part:steps -->

## Let Claude Code do it

Instead of steps 2 to 5 by hand, paste this into Claude Code on the computer. It reviews the code, installs everything itself and leaves you only the QR code to scan.

<!-- part:agent-prompt -->
```text
Install Fardesk on this computer: https://github.com/franzenzenhofer/fardesk-open-source
Do every step yourself, without asking me. Clone it, read AGENT-INSTALL.md and the scripts it runs, and do a
code and security review of what will run here. Stop only if the review finds a real problem. Then follow the
quick path in AGENT-INSTALL.md: install whatever the check says is missing, run the setup with --yes, and put
fardeskd on my PATH. The only things for me: sign in to Tailscale if it is not signed in, and scan the QR code
with the Fardesk app. At the end, tell me in a few lines what you installed and changed.
```
<!-- /part:agent-prompt -->
