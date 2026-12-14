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

Oh! About is an open-source app for teams that work with AI. Use Claude Code, Codex or another supported agent on your Mac to investigate a request. Bring a teammate into the decision, continue the work in your private work area, then share the answer and files you reviewed in the original channel.

<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="docs/images/ohabout-preview-en-dark-still.webp">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/ohabout-preview-en-still.webp">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/ohabout-preview-en-dark.webp">
  <img src="docs/images/ohabout-preview-en.webp" width="1176" height="744" alt="A release channel with a teammate's request and a private Codex work area drafting the announcement">
</picture>

The Orbit release channel is a fictional example.

## What you can do

- **Work from a channel.** Open your private work area when you are ready. The first time you open it, Oh! About starts your agent session. Open it again to pick up where you left off. Teammates can each open their own work area.
- **Ask a teammate for a decision.** Send a question in the channel, then continue with the answer in your work area. Choose the reply and files to share back with the team.
- **Give a bot a place in the conversation.** Mention a personal bot with `@` for a chat reply. The owner chooses who can use it and handles requests for file edits or commands in their work area. With service bots enabled, channels can also receive events from GitHub, GitLab, Jira, Slack, Gmail and Google Calendar.
- **Keep the conversation in one place.** Use channels and direct messages, with threads, reactions, mentions, pins, polls, scheduled messages, search and channel games. [Feature details (Korean)](docs/features.md)

| Example | How it works |
| --- | --- |
| Prepare a release | Ask your agent to summarize changes. Ask a teammate which changes customers need to hear about, then share the reviewed announcement and attachments. |
| Investigate an issue | Open the work area from the issue channel, give the agent relevant project context, then reply with the findings and the file you want a teammate to review. |

## Supported AI agents

| Connection | Agents |
| --- | --- |
| Built in | Claude Code and Codex |
| Agent Client Protocol (ACP) | Cursor CLI, GitHub Copilot CLI, Gemini CLI and more. [ACP connections (Korean)](docs/ACP.md) |

Install and sign in to the agent on your Mac with your own provider account. Open **Settings → Agent connections** in Oh! About to check what's available and choose a default platform. [Connect an agent](https://www.ohabout.com/docs/agents)

## Quick start

1. Get **OhAbout** from the [Mac installation page](https://www.ohabout.com/install). It requires an Apple Silicon Mac with macOS 13 Ventura or later. The official app connects to the official server.
2. Sign up with your email address. The app administrator approves the first company administrator. If your company administrator enables automatic signup, verify an email address from that domain to join directly. If approval is pending, sign in after it comes through.
3. Connect an agent in Settings and select **Open your first personal task** in the getting started list. You don’t need a channel invitation.
4. To work with teammates, select **Open work area** in a channel. Review the result and choose which replies and files to share. [User guide](https://www.ohabout.com/docs)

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
