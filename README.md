<h1 align="center"><a href="https://www.ohabout.com/"><img src="app/build/icon.png" width="64" height="64" alt="Oh! About app icon"></a><br>Oh! About</h1>

<p align="center"><strong>English</strong> · <a href="README.ko.md">한국어</a></p>

<p align="center"><strong>Work together with the AI agents you already use.</strong></p>

<p align="center">
  <a href="https://github.com/mr-yuns/ohabout/actions/workflows/ci.yml"><img src="https://github.com/mr-yuns/ohabout/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status"></a>
  <a href="https://github.com/mr-yuns/ohabout/releases"><img src="https://img.shields.io/github/v/release/mr-yuns/ohabout" alt="Latest release"></a>
  <a href="https://www.ohabout.com/install"><img src="https://www.ohabout.com/badge/downloads.svg" alt="Downloads"></a>
  <a href="https://www.ohabout.com/"><img src="https://www.ohabout.com/badge/visits.svg" alt="Visits in the last 30 days"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/mr-yuns/ohabout" alt="MIT license"></a><br>
  <a href="https://www.ohabout.com/install"><img src="docs/images/badges/macos.svg" alt="Apple Silicon Mac, macOS 13 or later"></a>
  <a href="docs/ACP.md"><img src="docs/images/badges/agents.svg" alt="Agent Client Protocol support"></a>
</p>

<p align="center">
  <a href="https://www.ohabout.com/install"><strong>Download for Mac</strong></a> ·
  <a href="https://www.ohabout.com/">Website</a> ·
  <a href="https://www.ohabout.com/docs">User guide</a> ·
  <a href="https://github.com/mr-yuns/ohabout/releases">Releases</a>
</p>

**Oh! About is an open-source team messenger for Mac, with an iPhone app on the way.** Instead of copying an agent’s findings into chat and pasting a teammate’s reply back into your prompt, review the question together in a channel. Each person works privately with their own agent. The team sees the questions, decisions and results you choose to share.

## How the team works together

Meet Orbit, a fictional team. Agent replies and test results are simulated.

<table>
<tr>
<td width="50%" valign="middle">
  <p><strong>Resume with a decision</strong></p>
  <p>How do we prevent duplicate orders? A teammate checks with their agent. Bring their decision back to your original task in one click.</p>
  <a href="https://www.ohabout.com/#tour">Watch 50 seconds →</a>
</td>
<td width="50%" align="center" valign="middle">
  <a href="https://www.ohabout.com/#tour"><picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/walkthroughs/share-en-still.jpg">
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/walkthroughs/share-en-dark.webp">
    <img src="docs/images/walkthroughs/share-en.webp" width="380" alt="Resume with a decision">
  </picture></a>
</td>
</tr>
<tr>
<td width="50%" valign="middle">
  <p><strong>Share just the result</strong></p>
  <p>40 retries, no duplicate orders. Remove private notes from the preview before posting the result.</p>
  <a href="https://www.ohabout.com/docs/sharing">See the preview →</a>
</td>
<td width="50%" align="center" valign="middle">
  <a href="https://www.ohabout.com/docs/sharing"><picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/walkthroughs/agents-en-still.jpg">
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/walkthroughs/agents-en-dark.webp">
    <img src="docs/images/walkthroughs/agents-en.webp" width="380" alt="Share just the result">
  </picture></a>
</td>
</tr>
<tr>
<td width="50%" valign="middle">
  <p><strong>Hand off to QA</strong></p>
  <p>QA runs the developer’s checklist and posts the results in the same channel.</p>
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
  <p><strong>Catch up in chat</strong></p>
  <p>Ask @Nova what still needs checking before the 4 pm release.</p>
  <a href="https://www.ohabout.com/docs/chat-with-bots">See the bot →</a>
</td>
<td width="50%" align="center" valign="middle">
  <a href="https://www.ohabout.com/docs/chat-with-bots"><picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/walkthroughs/channel-en-still.jpg">
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/walkthroughs/channel-en-dark.webp">
    <img src="docs/images/walkthroughs/channel-en.webp" width="380" alt="Catch up in chat">
  </picture></a>
</td>
</tr>
<tr>
<td width="50%" valign="middle">
  <p><strong>Approve on iPhone</strong></p>
  <p>With your Mac online, review the change, approve it once and check the result from your phone.</p>
  <a href="https://www.ohabout.com/#iphone">See iPhone demos →</a>
</td>
<td width="50%" align="center" valign="middle">
  <a href="https://www.ohabout.com/ohabout-assets/media/orbit-phone-task-en.mp4"><picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/walkthroughs/orbit-phone-task-en-still.jpg">
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/walkthroughs/orbit-phone-task-en-dark.webp">
    <img src="docs/images/walkthroughs/orbit-phone-task-en.webp" width="132" alt="Approve on iPhone">
  </picture></a>
</td>
</tr>
</table>

[Explore all demos](https://www.ohabout.com/#demos) · [Workflow design](docs/flow-design.md)

## What you can do

- **Channels and direct messages.** Use threads, scheduled messages, bookmarks, polls and games. Photos are sent without their location, and messages you send while offline go out when you reconnect. [Messages guide](https://www.ohabout.com/docs/threads-files-and-search)
- **Agent tasks.** See what an agent is doing in one line, comment on changed files line by line and repeat a request on a schedule. Type / anywhere in a request to find skills and commands. [Work area guide](https://www.ohabout.com/docs/agent-workspace)
- **Tools.** Add a plugin, MCP server or skill once and use it with the agents you have connected. You can also bring in tools you already use with Claude or Codex. [Tools guide](https://www.ohabout.com/docs/agent-workspace#tools)
- **Progress stages.** Everyone starts from the channel's goal and materials, then hands finished work to the next person.
- **Bots.** Teammates mention your bot with @. Service bots work at a set time or when something arrives from GitHub, GitLab, Jira, Slack or Google. [Service bots guide](https://www.ohabout.com/docs/service-bots)
- **iPhone (not on the App Store yet).** Reply to messages, give work to your Mac's agents and service bots, and approve their requests.

## Supported AI agents

| Connection | Agents |
| --- | --- |
| Built in | Claude Code and Codex |
| Agent Client Protocol (ACP) | Cursor CLI, GitHub Copilot CLI, Gemini CLI and more. [ACP connections (Korean)](docs/ACP.md) |

Install and sign in to the agent on your Mac with your own provider account. Open **Settings → Agents** in Oh! About to check what's available and choose a default platform. [Connect an agent](https://www.ohabout.com/docs/agents)

## Quick start

1. Get **OhAbout** from the [Mac installation page](https://www.ohabout.com/install). It requires an Apple Silicon Mac with macOS 13 Ventura or later. The official app connects to the official server.
2. Sign up with your email address. The app administrator approves the first company administrator. If your company administrator enables automatic signup, verify an email address from that domain to join directly. If approval is pending, sign in after it comes through.
3. Connect an agent in Settings and select **Open your first agent task** in the getting started list. You don’t need a channel invitation.
4. Create a channel with one teammate and select **Open work area**. Send a review question, then bring the confirmed decision back into your task. [User guide](https://www.ohabout.com/docs)

| Platform | Availability |
| --- | --- |
| Mac | Available for Apple Silicon on macOS 13 or later. [Install](https://www.ohabout.com/install) |
| iPhone | Not on the App Store yet. The iOS project is available in the repository. [Mobile development guide (Korean)](mobile/README.md) |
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
- **Messages and attachments are end-to-end encrypted.** Clients encrypt them before sending, and the server stores only encrypted content. It still handles account and membership information and message metadata needed for delivery. When someone resets a forgotten password with an email code, other members' apps give them access to their channels again without asking. This means that someone who takes over a member's email, or who can change the server itself, could gain access to that member's channels by posing as them. [Encryption design and threat model (Korean)](docs/e2ee-design.md)

## Roadmap and contributing

Version 1.0.0 is the first official release of Oh! About for Mac. Next up: a smoother start on Mac and the iPhone release on the App Store. Follow the [changelog](https://www.ohabout.com/changelog) and [GitHub releases](https://github.com/mr-yuns/ohabout/releases) for shipped changes.

Questions, bug reports, ideas, translations and code are welcome. Start with the [contribution guide](CONTRIBUTING.md), the [issue forms](https://github.com/mr-yuns/ohabout/issues/new/choose) or a [good first issue](https://github.com/mr-yuns/ohabout/labels/good%20first%20issue). Follow the [Code of Conduct](CODE_OF_CONDUCT.md) and report security issues privately through the [security policy](SECURITY.md).

[Workflow design (Korean)](docs/flow-design.md) · [Design system (Korean)](docs/design/README.md) · [Glossary (Korean)](docs/glossary.md) · [CI (Korean)](docs/ci.md)

## License

[MIT](LICENSE) © 2026 mr-yuns
