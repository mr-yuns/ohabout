# Contributing to Oh! About

<p><strong>English</strong> · <a href="CONTRIBUTING.ko.md">한국어</a></p>

Thanks for your interest in Oh! About! Bug reports, feature ideas, documentation fixes and code are all welcome. Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).

New here? Start with an issue labeled [`good first issue`](https://github.com/mr-yuns/ohabout/labels/good%20first%20issue). Leave a comment on the issue you want to take so that nobody works on the same thing twice. If nothing fits, ask where to start with the [question form](https://github.com/mr-yuns/ohabout/issues/new/choose).

The app ships in Korean and English, and most design documents are in Korean. Issues, pull request descriptions and code review can be in Korean or English. Commit messages, pull request titles and branch names are always in English.

## Development setup

- **Node.js 22** is required (the server uses `node:sqlite`). Run `nvm use` at the repository root to pick the version in `.nvmrc`.
- The Mac app (`app/`) builds and runs on macOS only. Installing it prepares the native terminal module (`app/scripts/prepare-pty.mjs`).
- The phone UI (`mobile/`) runs in a browser on any OS. iOS builds need Xcode; Android builds need JDK 21 and the Android SDK.

Each package is installed on its own. Run the server and the app in separate terminals.

```sh
# Server: http://localhost:4610
cd server && npm ci && npm start

# Mac app: development builds connect to http://localhost:4610 (override with ROOM_SERVER_URL)
cd app && npm ci && npm start

# Phone UI: http://localhost:5299
cd mobile && npm ci && npm run dev
```

See the [README](README.md#development), the [mobile guide (Korean)](mobile/README.md) and the [server guide (Korean)](server/deploy.md) for details.

## Tests

Run `npm test` in every package you change. GitHub Actions runs them again when the [release branch](#release-branches) goes to `main`, not on each pull request, so run them before you open one ([CI, Korean](docs/ci.md)).

```sh
cd server && npm test
cd app && npm test
cd mobile && npm test
```

- Add or update tests when you change behavior or fix a bug.
- Do not leave `test.skip` or `.only` behind.

## Commit messages and pull request titles

Write commit messages and pull request titles in **English** using [Conventional Commits](https://www.conventionalcommits.org/). Pull requests are squash-merged, so **the pull request title becomes the commit message on the [release branch](#release-branches)**. The `pr-title` check in CI validates it.

```
<type>(<scope>): <summary>
```

- `type` is one of `feat`, `fix`, `docs`, `refactor`, `test`, `perf`, `build`, `ci`, `chore`, `revert`.
- `scope` is optional and names the area you changed, such as `server`, `app`, `mobile`, `docs`, `ci` or `deps`.
- `summary` uses the imperative mood, starts with a lowercase letter and has no trailing period. Keep the whole title within 72 characters.
- Mark breaking changes with `!` (for example `feat(server)!: ...`) and explain them in a `BREAKING CHANGE:` footer.

```
feat(app): pick a scheduled send time from the composer clock button
fix(server): limit push sender names to 40 characters
docs: add the restore order to the server backup guide
```

Keep each pull request to one topic. You do not need to tidy up the commits inside a pull request; they are squashed into one, but write them in English and in the same format. The `pr-title` check rejects Korean commit messages.

## Release branches

Finished work is collected on a release branch and shipped together. This applies to everyone, maintainers and contributors alike, and to every change, including small fixes and documentation.

```
fix/push-sender-name ─┐
feat/scheduled-send  ─┼─> release/1-0-1 ─> main ─> release 1.0.1
docs/backup-order    ─┘
```

1. The release branch is named after the version that ships next, with hyphens instead of dots: `release/1-0-1` for 1.0.1. There is one at a time. A maintainer creates it from `main`, and creates the next one right after a release.
2. Create your work branch from the release branch, and open your pull request against the release branch, not `main`.
3. When everything for the version is in, a maintainer opens one pull request from the release branch to `main`, titled `feat: release Oh! About 1.0.1`. The full test suite runs there. Once it passes, the branch is merged and the version is released.

**Only the release branch is merged into `main`.** The `pr-title` check rejects every other pull request against it, except the automatic updates from Dependabot. When `main` moves ahead, for example after a Dependabot update, a maintainer merges it into the release branch and pushes the merge commit directly. Do not use a pull request for this: a squash would drop the link to `main` and make the release pull request conflict.

An urgent fix takes the next version number. If `release/1-0-1` is still collecting work, a maintainer creates `release/1-0-2` from it and leaves the fix alone in `release/1-0-1`, branched again from `main`. Work that did not make a release is rebased onto the next release branch.

When a change is visible to users, add a line for it under the upcoming version in `app/src/whats-new.md` ([format, Korean](docs/ci.md)). The maintainer sets the release date in the heading at release time.

## Branch names

Name branches `<type>/<short-description>` in English, with the same types as commit messages and lowercase words joined by hyphens.

```
feat/scheduled-send
fix/push-sender-name
docs/backup-restore-order
```

- `type` is one of `feat`, `fix`, `docs`, `refactor`, `test`, `perf`, `build`, `ci`, `chore`, `revert`.
- The description uses only `a-z`, `0-9` and `-`, and the whole name stays within 50 characters.
- The rules are the same for everyone, maintainers and forks included. The `pr-title` check enforces them on every pull request. A pull request cannot change its branch, so name the branch before you open one.
- The exceptions are the [release branch](#release-branches) (`release/1-0-1`), which only maintainers create, and Dependabot branches (`dependabot/...`).
- Delete your branch once its pull request is merged. GitHub does this for branches in this repository; in a fork, use **Delete branch** on the merged pull request. Start the next change from a new branch off the release branch.

## Pull requests

1. Fork the repository and create a branch from the current [release branch](#release-branches) (for example `release/1-0-1`) following the [branch name rule](#branch-names) (for example `fix/push-sender-name`).
2. Make sure `npm test` passes in every package you changed.
3. Open a pull request against the release branch. GitHub suggests `main` as the base, so change it. Describe what changed, why, and how you tested it. Attach screenshots when the UI changes.
4. A maintainer merges it once review comments are addressed.

Open an issue first for large changes such as new features or changes to the wire protocol, the database schema or encryption. Changes related to end-to-end encryption must match the [encryption design (Korean)](docs/e2ee-design.md).

## UI text and terminology

- UI text follows the [glossary (Korean)](docs/glossary.md). Use one word for one meaning (for example "채널" for channel and "다이렉트 메시지" for direct message).
- Korean UI text uses the polite 해요체 style; short status labels use noun forms.
- Use **OhAbout** for the installed app name and literal operating system labels. Use **Oh! About** in the app interface, notifications, account emails, the official website and GitHub. Keep all identifiers unchanged. Identifiers stay lowercase: `com.ohabout`, `ohabout://`, `ohabout.com`, the internal app name `ohabout` (keychain and data folder), file names and commands.
- `app/test/screenTerms.test.mjs` checks for words the UI must not use.
- Read the [design principles (Korean)](docs/design/principles.md) before adding or changing screens.

## Translations

Oh! About can be used in any language that has a language pack. To translate it into your language, or to improve a translation, follow the [translation guide](docs/i18n/README.md). It shows how to start a pack with `node ci/i18n-new.mjs`, check it with `node ci/i18n-status.mjs`, and what to include in the pull request.

When you add or change UI text in code, put it in the dictionaries (`app/core/i18n/ko` and `app/core/i18n/en`, both complete) and never branch on a specific language in screen code. Every change that touches visible text updates Korean and English in the same pull request; the full checklist (server errors, channel messages, native strings, checks to run) is in [AGENTS.md](AGENTS.md#localization-is-part-of-every-change).

## Official builds and operations

Maintainers handle version numbers, signing and distribution of the official app published at www.ohabout.com. Contributors only need to get their pull request into the [release branch](#release-branches). To run your own server, see the [server guide (Korean)](server/deploy.md).

## Secrets and personal data

- Never commit tokens, keys, passwords, certificates or `.env` / `room.env` files.
- Do not put real names, email addresses or real server addresses in tests or documentation. Use `example.com` for examples.
- If you commit a secret by mistake, revoke it right away and tell a maintainer.

## Security issues

Do not report vulnerabilities in public issues. Report them privately as described in [SECURITY.md](SECURITY.md).

## License

By contributing, you agree that your contributions are released under the repository's [MIT License](LICENSE).
