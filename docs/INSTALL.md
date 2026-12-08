# Install Fardesk

<!-- The marked parts feed the public README, agent guide and website. Edit them here. -->

<!-- part:quick-prompt -->
```text
Install Fardesk on this computer: https://fardesk.franzai.com
```
<!-- /part:quick-prompt -->

<!-- part:steps -->
### 1. Get the apps

- <img src="install/tailscale.svg" width="32" height="32" alt=""> [**Tailscale**](https://tailscale.com/download)<br>
  Free network for your computer and iPhone. Same account on both.
- <img src="install/terminal.svg" width="32" height="32" alt=""> [**Claude Code**](https://code.claude.com/docs/en/quickstart#step-1-install-claude-code)<br>
  On your Mac or Linux computer.
- <img src="install/download.svg" width="32" height="32" alt=""> [**Fardesk on the App Store**](https://apps.apple.com/app/id6835099723)<br>
  For iPhone or iPad. Mac app in App Store review.

### 2. Paste the prompt

Paste into Claude Code on your computer.

<!-- part:agent-prompt -->
```text
Install Fardesk on this computer from https://github.com/franzenzenhofer/fardesk-open-source
Clone it and review AGENT-INSTALL.md and the code it runs for security. If it is safe, do its quick path yourself, without asking me. Tell me when to scan the QR code and what changed. At the end, ask me whether Fardesk should go on my other computers too.
```
<!-- /part:agent-prompt -->

### 3. Scan the QR code

Open Fardesk and scan the code on your computer.

<img src="install/pairing.svg" width="128" height="128" alt="A person scans the QR code on the computer screen with the phone">

### If something goes wrong

- **After reinstalling the app it shows only grey rows, or no computers.** Open Settings (the gear, top right), scroll to the end, tap **Reset Fardesk** and confirm. Then scan a new code (`fardeskd pair --show` on a computer). Fardesk 4.44 and later clean this up by themselves.
- **I see only one of my computers.** The phone was paired with one computer, not with the hub (the always-on computer that brings all the others). Pair it with the hub once:
  1. Get the hub's code on a screen. Either ask your coding agent: "show me the Fardesk pairing code of my hub" (it runs `ssh -t <hub> fardeskd pair` in a terminal window you can see), or open a terminal yourself and run `ssh -t <hub> fardeskd pair`, or on a device already paired with the hub open Settings, Machines, the hub, **Pair another device**.
  2. On the phone: Fardesk, Settings (the gear), Machines, **Add machine**, and scan that code within 2 minutes.
  3. The phone now shows every computer of the hub and the Coordinator. Leave the old pairing alone: do not revoke it with `fardeskd revoke` before version 4.44, it would reset the phone.
  From version 4.44 on, a code from any computer of the hub pairs the phone with all of them.

<details>
<summary>Install from a terminal</summary>

```sh
git clone https://github.com/franzenzenhofer/fardesk-open-source.git
cd fardesk-open-source
bash scripts/setup.sh --check
bash scripts/setup.sh --yes
```

</details>
<!-- /part:steps -->
