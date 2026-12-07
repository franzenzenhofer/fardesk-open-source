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
Clone it and review AGENT-INSTALL.md and the code it runs for security. If it is safe, do its quick path yourself, without asking me. Tell me when to scan the QR code and what changed.
```
<!-- /part:agent-prompt -->

### 3. Scan the QR code

Open Fardesk and scan the code on your computer.

<img src="install/pairing.svg" width="128" height="128" alt="A person scans the QR code on the computer screen with the phone">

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
