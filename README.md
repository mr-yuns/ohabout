<h1 align="center"><a href="https://www.ohabout.com/"><img src="app/build/icon.png" width="64" height="64" alt="OhAbout app icon"></a><br>OhAbout</h1>

<p align="center"><strong>English</strong> · <a href="README.ko.md">한국어</a></p>

<p align="center">
  <a href="https://github.com/mr-yuns/ohabout/actions/workflows/ci.yml"><img src="https://github.com/mr-yuns/ohabout/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status"></a>
  <a href="https://github.com/mr-yuns/ohabout/releases"><img src="https://img.shields.io/github/v/release/mr-yuns/ohabout" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/mr-yuns/ohabout" alt="MIT license"></a>
  <a href="https://www.ohabout.com/install"><img src="docs/images/badges/macos.svg" alt="Apple Silicon Mac, macOS 13 or later"></a>
  <a href="docs/ACP.md"><img src="docs/images/badges/agents.svg" alt="Agent Client Protocol support"></a>
</p>

**OhAbout** is a team messenger for Mac and phone. Talk with teammates in a channel, work privately with Claude Code or Codex on your Mac using your own sign-in, and share the replies and files you choose. Messages and attachments are end-to-end encrypted, so the server cannot read them. You can also run the server yourself.

**[Official site](https://www.ohabout.com/) · [Docs](https://www.ohabout.com/docs) · [Changelog](https://www.ohabout.com/changelog)**

<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="docs/images/ohabout-preview-en-dark-still.webp">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/ohabout-preview-en-still.webp">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/ohabout-preview-en-dark.webp">
  <img src="docs/images/ohabout-preview-en.webp" width="1280" height="810" alt="The Mac home screen, a walking club’s group poll and a direct message about where to meet.">
</picture>

## Features

- **Channels and direct messages:** threads, reactions, mentions, pins, polls, scheduled messages, search and channel games.
- **Agents on your Mac:** connect Claude Code, Codex and many agents that speak the [Agent Client Protocol (ACP)](docs/ACP.md), such as Cursor, GitHub Copilot and Gemini CLI. Agents run on your Mac with your own sign-in; the server never holds AI keys.
- **Workspaces and sharing:** each channel has a private workspace where you work with an agent, then choose the text and files to send to the channel.
- **Bots:** mention your agent as a bot in a channel with `@`. Decide whether teammates may call your bot; work that needs file edits or commands is handed off to the owner's workspace.
- **Service bots:** place bots in channels that react to events from GitHub, GitLab, Jira, Slack, Gmail and Google Calendar (when enabled on the server).
- **End-to-end encryption:** the app encrypts messages and attachments before upload; the server stores ciphertext only. [Design (Korean)](docs/e2ee-design.md)
- **Phone apps:** iOS and Android apps for reading channels and for sending work to — and approving actions of — the agents on your Mac. The Mac does the actual work.

## Screenshots

On your phone, open Home to see what needs your attention or open Channels to pick up a conversation.

| Home | Channels |
| --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="server/src/ohabout-site/media/phone-home-en-dark.webp"><img src="server/src/ohabout-site/media/phone-home-en.webp" width="280" alt="Home in the English phone app"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="server/src/ohabout-site/media/phone-chats-en-dark.webp"><img src="server/src/ohabout-site/media/phone-chats-en.webp" width="280" alt="The English channel list on a phone"></picture> |

The conversations and people in these previews are fictional. [Explore the Mac and phone demos](https://www.ohabout.com/).

## Getting started

> **OhAbout is in early development (1.0.x).** Screens and features change often until the 1.1.0 release. See [Releases](https://github.com/mr-yuns/ohabout/releases) and the [changelog](https://www.ohabout.com/changelog) for what changed.

### Use the app

- **Mac app:** download it from the [install page](https://www.ohabout.com/install). Requires an Apple Silicon Mac with macOS 13 or later. The official app connects to the official server (www.ohabout.com).
- **Phone apps (iOS · Android):** not yet on the App Store or Google Play. You can build them from source ([mobile guide, Korean](mobile/README.md)).

The Mac and phone apps support English and Korean. You can change the language in Settings.

### Self-hosting

The server runs as a single Docker container. Setup, configuration, backup and restore, and health monitoring are described in [server/deploy.md (Korean)](server/deploy.md). Opening your server's address in a browser shows install instructions for that server. To ship the apps for your own server, set `PUBLIC_SITE_ORIGIN` in `app/core/brand.mjs` to your server's address before building.

### Development

**Requirements:** Node.js 22 (see [`.nvmrc`](.nvmrc)). The Mac app builds on macOS (Apple Silicon).

Run the server and the Mac app in two terminals.

```sh
# Server: http://localhost:4610 (the database is created under server/data/)
cd server && npm ci && npm start
```

```sh
# Mac app: development builds connect to http://localhost:4610 (override with ROOM_SERVER_URL)
cd app && npm ci && npm start
```

The first account to sign up becomes the server administrator. Without mail settings, the development server lets you sign up without a verification code. Open the phone UI in a browser with `cd mobile && npm ci && npm run dev` (http://localhost:5299).

Run `npm test` in each package you change. Setup, commit conventions and the pull request flow are in [CONTRIBUTING.md](CONTRIBUTING.md).

## Architecture

<img src="docs/images/architecture.png" width="1200" alt="The OhAbout Mac app (with end-to-end encryption and AI agents such as Claude Code, Codex and ACP agents) and the phone app connect to the Node.js server, which relays in real time and stores only encrypted data, over HTTPS and WebSocket.">

The Mac app and the phone app talk to the server over HTTPS and WebSocket.

- **Server (`server/`):** stores accounts, workspaces, channels and encrypted messages and attachments in SQLite and on disk, and relays them in real time. It never receives passwords, message contents or AI credentials.
- **Mac app (`app/`):** the Electron main process (`app/electron/`) runs the agents and the React UI (`app/src/`) renders conversations. Server connection and encryption live in `app/core/`, shared with the phone app.
- **Phone app (`mobile/`):** a React UI inside Capacitor that reuses `app/core`. Phones do not run AI; they send requests to the same user's Mac and stream back the results ([remote agents, Korean](docs/remote-ai.md)).
- **End-to-end encryption:** a value derived from your password locks your private key, and a per-channel key locks messages and attachments. The server only holds locked keys and locked content.

See the [design document (Korean)](docs/design.md) for details.

### Repository layout

| Folder | Contents |
| --- | --- |
| [`server/`](server) | Server (Node.js), Dockerfile, deploy script, official site pages (served only on the official address) |
| [`app/`](app) | Mac app (Electron): `electron/` main process and agent runtime, `src/` UI, `core/` server connection and encryption |
| [`mobile/`](mobile) | Phone app (Capacitor · React) with `ios/` and `android/` native projects |
| [`docs/`](docs) | Design documents and UI guidelines |
| [`ci/`](ci) | Test scripts used by CI |

## Documentation

The design documents are written in Korean.

| Document | Contents |
| --- | --- |
| [Design](docs/design.md) | Goals, principles, components, how it works, safeguards |
| [Features](docs/features.md) | Channels, workspaces, bots, questions and decisions in detail |
| [ACP agents](docs/ACP.md) | Agent platforms, approval modes, sandboxed execution |
| [End-to-end encryption](docs/e2ee-design.md) | Key hierarchy, what the server knows, threat model |
| [Workflow](docs/flow-design.md) | Stages, owners, tasks and automatic progress |
| [Mobile](docs/mobile-design.md) · [Remote agents](docs/remote-ai.md) | Phone app architecture, push, using Mac agents from a phone |
| [Design system](docs/design/README.md) · [Glossary](docs/glossary.md) | Visual principles, per-screen guidelines, UI wording rules |
| [CI](docs/ci.md) · [Server deployment](server/deploy.md) | Automated tests, release-note rules, operations |

## Community

- **Questions, bugs and ideas:** pick a form on the [new issue page](https://github.com/mr-yuns/ohabout/issues/new/choose). English is welcome.
- **First contribution?** Look for issues labeled [`good first issue`](https://github.com/mr-yuns/ohabout/labels/good%20first%20issue), or use the question form to ask where to start.
- **Code:** read [CONTRIBUTING.md](CONTRIBUTING.md) first. Commit messages and pull request titles use English Conventional Commits. Open an issue to agree on direction before large changes.
- **Code of conduct:** everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).
- **Security:** report vulnerabilities privately as described in [SECURITY.md](SECURITY.md), not in public issues.

## License

[MIT](LICENSE) © 2026 mr-yuns
