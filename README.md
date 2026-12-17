<h1 align="center"><a href="https://www.ohabout.com/"><img src="app/build/icon.png" width="64" height="64" alt="Oh! About app icon"></a><br>Oh! About</h1>

<p align="center"><strong>English</strong> · <a href="README.ko.md">한국어</a></p>

<p align="center"><strong>Work together with the AI agents you already use.</strong></p>

<p align="center">
  <a href="https://github.com/mr-yuns/ohabout/actions/workflows/ci.yml"><img src="https://github.com/mr-yuns/ohabout/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status"></a>
  <a href="https://github.com/mr-yuns/ohabout/releases"><img src="https://img.shields.io/github/v/release/mr-yuns/ohabout" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/mr-yuns/ohabout" alt="MIT license"></a>
  <a href="https://www.ohabout.com/install"><img src="docs/images/badges/macos.svg" alt="Apple Silicon Mac, macOS 13 or later"></a>
  <a href="docs/ACP.md"><img src="docs/images/badges/agents.svg" alt="Agent Client Protocol support"></a>
</p>

<p align="center">
  <a href="https://www.ohabout.com/install"><strong>Download for Mac</strong></a> ·
  <a href="https://www.ohabout.com/">Website</a> ·
  <a href="https://www.ohabout.com/docs">User guide</a> ·
  <a href="https://github.com/mr-yuns/ohabout/releases">Releases</a>
</p>

**Oh! About is an open-source team messenger for Mac.** Instead of copying an agent’s findings into chat and pasting a teammate’s reply back into your prompt, review the question together in a channel. Each person works privately with their own agent. The team sees the questions, decisions and results you choose to share.

## How the team works together

Meet Orbit, a fictional team. Agent replies and test results are simulated.

<table>
<tr>
<td width="50%" valign="middle">
  <p><strong>Resume work with a teammate’s decision</strong></p>
  <p>A payment retry creates a second order. Sophia asks the team which ID to use. Daniel checks with his own agent and replies in the channel. Sophia resumes her original session with his decision to reuse the order ID.</p>
  <a href="https://www.ohabout.com/#tour">Watch both sides · 50 seconds →</a>
</td>
<td width="50%" align="center" valign="middle">
  <a href="https://www.ohabout.com/#tour"><picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/walkthroughs/share-en-still.jpg">
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/walkthroughs/share-en-dark.webp">
    <img src="docs/images/walkthroughs/share-en.webp" width="380" alt="Resume work with a teammate’s decision">
  </picture></a>
</td>
</tr>
<tr>
<td width="50%" valign="middle">
  <p><strong>Share the result, keep the notes private</strong></p>
  <p>After 40 retries, there are no duplicate orders. Sophia removes her personal notes from the preview and shares just the test result with the channel.</p>
  <a href="https://www.ohabout.com/docs/sharing">See what teammates receive →</a>
</td>
<td width="50%" align="center" valign="middle">
  <a href="https://www.ohabout.com/docs/sharing"><picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/walkthroughs/agents-en-still.jpg">
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/walkthroughs/agents-en-dark.webp">
    <img src="docs/images/walkthroughs/agents-en.webp" width="380" alt="Share the result, keep the notes private">
  </picture></a>
</td>
</tr>
<tr>
<td width="50%" valign="middle">
  <p><strong>Hand off to QA</strong></p>
  <p>The developer passes along a checklist. QA reviews the previous result, runs the checks and posts the outcome in the same channel.</p>
  <a href="https://www.ohabout.com/#handoff">Follow the handoff →</a>
</td>
<td width="50%" align="center" valign="middle">
  <a href="https://www.ohabout.com/#handoff"><picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/walkthroughs/team-flow-en-still.jpg">
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/walkthroughs/team-flow-en-dark.webp">
    <img src="docs/images/walkthroughs/team-flow-en.webp" width="380" alt="Hand off to QA">
  </picture></a>
</td>
</tr>
<tr>
<td width="50%" valign="middle">
  <p><strong>Catch up on a busy channel</strong></p>
  <p>Ask @Nova to summarize the release discussion. The reply shows what still needs checking before the 4 pm rollout.</p>
  <a href="https://www.ohabout.com/docs/chat-with-bots">See the channel bot →</a>
</td>
<td width="50%" align="center" valign="middle">
  <a href="https://www.ohabout.com/docs/chat-with-bots"><picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/walkthroughs/channel-en-still.jpg">
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/walkthroughs/channel-en-dark.webp">
    <img src="docs/images/walkthroughs/channel-en.webp" width="380" alt="Catch up on a busy channel">
  </picture></a>
</td>
</tr>
<tr>
<td width="50%" valign="middle">
  <p><strong>Approve a step from your iPhone</strong></p>
  <p>With your Mac online, review the proposed change, allow it once and check the completed task on your phone.</p>
  <a href="https://www.ohabout.com/#iphone">Explore the iPhone app →</a>
</td>
<td width="50%" align="center" valign="middle">
  <a href="https://www.ohabout.com/ohabout-assets/media/orbit-phone-task-en.mp4"><picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/walkthroughs/orbit-phone-task-en-still.jpg">
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/walkthroughs/orbit-phone-task-en-dark.webp">
    <img src="docs/images/walkthroughs/orbit-phone-task-en.webp" width="132" alt="Approve a step from your iPhone">
  </picture></a>
</td>
</tr>
</table>

[Explore all demos](https://www.ohabout.com/#demos) · [Workflow design](docs/flow-design.md)

## Supported AI agents

| Connection | Agents |
| --- | --- |
| Built in | Claude Code and Codex |
| Agent Client Protocol (ACP) | Cursor CLI, GitHub Copilot CLI, Gemini CLI and more. [ACP connections (Korean)](docs/ACP.md) |

Install and sign in to the agent on your Mac with your own provider account. Open **Settings → Agents** in Oh! About to check what's available and choose a default platform. [Connect an agent](https://www.ohabout.com/docs/agents)

## Quick start

1. Get **OhAbout** from the [Mac installation page](https://www.ohabout.com/install). It requires an Apple Silicon Mac with macOS 13 Ventura or later. The official app connects to the official server.
2. Sign up with your email address. The app administrator approves the first company administrator. If your company administrator enables automatic signup, verify an email address from that domain to join directly. If approval is pending, sign in after it comes through.
3. Connect an agent in Settings and select **Open your first personal task** in the getting started list. You don’t need a channel invitation.
4. Create a channel with one teammate and select **Open work area**. Send a review question, then bring the confirmed decision back into your task. [User guide](https://www.ohabout.com/docs)

| Platform | Availability |
| --- | --- |
| Mac | Available for Apple Silicon on macOS 13 or later. [Install](https://www.ohabout.com/install) |
| iPhone | App Store release planned. The iOS project is available in the repository. [Mobile development guide (Korean)](mobile/README.md) |
| Android | Source available. Build with the Android project in `mobile/`. [Mobile development guide (Korean)](mobile/README.md) |

The apps ship with English and Korean. Change the language in Settings or contribute a [language pack](docs/i18n/README.md).

## Self-hosting

Run your own server on Node.js 22 or in a single Docker container. The first account on a fresh instance becomes its administrator. Open your server's address to reach its installation page. To distribute your own clients, set `PUBLIC_SITE_ORIGIN` in `app/core/brand.mjs` before building.

[Self-hosting quick start](docs/self-hosting.md) · [Deployment, backups and restore (Korean)](server/deploy.md)

### Development

Install Node.js 22 (see [`.nvmrc`](.nvmrc)) and run the server and Mac app in separate terminals from the repository root.

```sh
# Terminal 1
cd server && npm ci && HOST=127.0.0.1 npm start
```

```sh
# Terminal 2 on an Apple Silicon Mac
cd app && npm ci && npm start
```

The development app connects to `http://localhost:4610` by default. For a separate development profile, set `ROOM_USER_DATA` to a new directory and `ROOM_SERVER_URL` to the server address. Without mail configuration the local server accepts signup without an email code. To preview the phone UI in a browser, run `cd mobile && npm ci && npm run dev` in a third terminal and open `http://localhost:5299`.

Run `npm test` in each package you change. [Development setup and contribution rules](CONTRIBUTING.md)

## Architecture

<img src="docs/images/architecture.png" width="1200" alt="The Mac app runs AI agents, and Mac and phone clients connect to the Node.js server over HTTPS and WebSocket.">

| Directory | Responsibility |
| --- | --- |
| [`app/`](app) | Electron runs agents on the Mac. React renders the interface. `app/core/` contains the shared server client and encryption logic. |
| [`server/`](server) | Node.js relays updates and stores accounts, channel metadata, encrypted messages and attachments using SQLite and files. |
| [`mobile/`](mobile) | Capacitor and React reuse the shared client. Remote agent requests go to the same user's Mac for execution. |
| [`docs/`](docs) · [`ci/`](ci) | Design notes and automated checks. |

[Architecture (Korean)](docs/design.md) · [Mobile design (Korean)](docs/mobile-design.md) · [Remote agents (Korean)](docs/remote-ai.md)

## Privacy and permissions

- **Your Mac runs the agent.** Oh! About uses the provider login on your Mac. The Oh! About server does not hold your AI credentials. Your provider handles the context passed to its agent under that provider's terms.
- **You control what teammates receive.** A channel work area is private to its owner. Review any requests for file or command access, and choose which replies or files to share. [Agent permissions (Korean)](docs/ACP.md)
- **Messages and attachments are end-to-end encrypted.** Clients encrypt them before sending. The server still handles account and membership information and message metadata needed for delivery. [Encryption design and threat model (Korean)](docs/e2ee-design.md)

## Roadmap and contributing

Oh! About is in active development in the 1.0.x series. Current priorities include improving Mac onboarding and preparing the iPhone release. Follow the [changelog](https://www.ohabout.com/changelog) and [GitHub releases](https://github.com/mr-yuns/ohabout/releases) for shipped changes.

Questions, bug reports, ideas, translations and code are welcome. Start with the [contribution guide](CONTRIBUTING.md), the [issue forms](https://github.com/mr-yuns/ohabout/issues/new/choose) or a [good first issue](https://github.com/mr-yuns/ohabout/labels/good%20first%20issue). Follow the [Code of Conduct](CODE_OF_CONDUCT.md) and report security issues privately through the [security policy](SECURITY.md).

[Workflow design (Korean)](docs/flow-design.md) · [Design system (Korean)](docs/design/README.md) · [Glossary (Korean)](docs/glossary.md) · [CI (Korean)](docs/ci.md)

## License

[MIT](LICENSE) © 2026 mr-yuns
