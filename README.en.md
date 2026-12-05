<h1 align="center"><a href="https://www.ohabout.com/en"><img src="app/build/icon.png" width="64" height="64" alt="ohabout app icon"></a><br>ohabout</h1>

<p align="center"><a href="README.md">한국어</a> · <strong>English</strong></p>

<p align="center">
  <a href="https://www.ohabout.com/en/install"><img src="docs/images/badges/macos.svg" alt="Apple Silicon Mac, macOS 13 or later"></a>
  <a href="docs/ACP.md"><img src="docs/images/badges/agents.svg" alt="Agent Client Protocol support"></a>
  <a href="https://github.com/mr-yuns/ohabout/actions/workflows/ci.yml"><img src="docs/images/badges/ci.svg" alt="CI · GitHub Actions"></a>
</p>

**ohabout** is a team messenger — channels and direct messages — where you work together with AI agents running on your own Mac. Call agents such as Claude Code and Codex with your existing sign-in, then pick exactly which text and files from their work to share with the channel. Messages and attachments are end-to-end encrypted, so the server cannot read them. You can also run the server yourself.

**[Official site](https://www.ohabout.com/en) · [Docs](https://www.ohabout.com/en/docs) · [Changelog](https://www.ohabout.com/en/changelog)**

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="server/src/ohabout-site/media/workspace.webp">
  <img src="docs/images/ohabout-workflow.gif" width="1080" height="675" alt="A weekend plans channel calls a bot, the work continues in a workspace on the Mac, and the note and file are shared back to the same channel. The app interface is in Korean.">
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

| Work in a workspace, share to the channel | Service bots |
| --- | --- |
| <img src="server/src/ohabout-site/media/agents.webp" width="520" alt="An agent's note in the workspace next to a channel, being shared to the channel"> | <img src="server/src/ohabout-site/media/service-bots.webp" width="520" alt="A service bot in a channel receiving requests and replying with results"> |

The conversations and files shown are fictional demo data, and the interface is in Korean. See more on the [homepage](https://www.ohabout.com/en).

## Architecture

```
┌──────────────── User's Mac ──────────────────┐            ┌──────────── Server ────────────┐
│ ohabout Mac app (Electron · React)           │   HTTPS    │ Node.js 22 · SQLite            │
│  · channels and DMs, encrypt/decrypt         │◀──────────▶│ accounts, channels,            │
│  · runs agents                               │  WebSocket │ encrypted messages and files   │
│    Claude Code · Codex · ACP agents          │            │ real-time relay, push          │
└──────────────────────────────────────────────┘            └───────────────▲────────────────┘
                                                                            │ HTTPS · WebSocket
                                                            ┌───────────────┴────────────────┐
                                                            │ ohabout phone app (Capacitor)  │
                                                            │ channels · remote Mac agents   │
                                                            └────────────────────────────────┘
```

- **Server (`server/`):** stores accounts, workspaces, channels and encrypted messages and attachments in SQLite and on disk, and relays them in real time. It never receives passwords, message contents or AI credentials.
- **Mac app (`app/`):** the Electron main process (`app/electron/`) runs the agents and the React UI (`app/src/`) renders conversations. Server connection and encryption live in `app/core/`, shared with the phone app.
- **Phone app (`mobile/`):** a React UI inside Capacitor that reuses `app/core`. Phones do not run AI; they send requests to the same user's Mac and stream back the results ([remote agents, Korean](docs/remote-ai.md)).
- **End-to-end encryption:** a value derived from your password locks your private key, and a per-channel key locks messages and attachments. The server only holds locked keys and locked content.

See the [design document (Korean)](docs/design.md) for details.

## Development

**Requirements:** Node.js 22. The Mac app builds on macOS (Apple Silicon).

Run the server and the Mac app in two terminals.

```sh
# Server: http://localhost:4610 (the database is created under server/data/)
cd server
npm ci
npm start
```

```sh
# Mac app: development builds connect to http://localhost:4610 (override with ROOM_SERVER_URL)
cd app
npm ci
npm start
```

The first account to sign up becomes the server administrator. Without mail settings, the development server lets you sign up without a verification code.

You can open the phone UI in a browser. iOS/Android builds and pointing the phone app at a development server are covered in the [mobile guide (Korean)](mobile/README.md).

```sh
cd mobile
npm ci
npm run dev      # http://localhost:5299
```

### Tests

Run `npm test` in each package.

```sh
cd server && npm test
cd app && npm test
cd mobile && npm test
```

### Repository layout

| Folder | Contents |
| --- | --- |
| [`server/`](server) | Server (Node.js), Dockerfile, deploy script, official site pages |
| [`app/`](app) | Mac app (Electron): `electron/` main process and agent runtime, `src/` UI, `core/` server connection and encryption |
| [`mobile/`](mobile) | Phone app (Capacitor · React) with `ios/` and `android/` native projects |
| [`docs/`](docs) | Design documents and UI guidelines |
| [`ci/`](ci) | Scripts used by CI and deployment |

## Self-hosting

The server runs as a single Docker container. Setup, configuration, backup and restore, and health monitoring are described in [server/deploy.md (Korean)](server/deploy.md). To ship the apps for your own server, set `PUBLIC_SITE_ORIGIN` in `app/core/brand.mjs` to your server's address before building.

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
| [CI and releases](docs/ci.md) · [Server deployment](server/deploy.md) | Automated tests, app versioning and releases, operations |

## Contributing

Bug reports, feature ideas and pull requests are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) first. Report security vulnerabilities privately as described in [SECURITY.md](SECURITY.md), not in public issues.

## License

[MIT](LICENSE) © 2026 mr-yuns
