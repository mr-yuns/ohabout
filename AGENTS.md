# Notes for coding agents

These rules apply to every change in this repository, whatever the task is about (a bug fix, a feature, a refactor, a copy tweak). Read [CONTRIBUTING.md](CONTRIBUTING.md) for branch, commit and pull request rules.

## Localization is part of every change

Oh! About ships in Korean and English, and anyone can add more languages as packs ([translation guide](docs/i18n/README.md)). A change that adds, edits or removes text a person can see is not finished until that text is localized. Do this yourself as part of the same change; do not leave it for a follow-up and do not wait to be asked.

"Text a person can see" includes Mac screens (`app/src`, `app/electron`), phone screens (`mobile/src`), API error messages, mail and push text from the server, messages the app or bots post into channels, workflow notes, native phone strings and the public pages the server serves.

### Where text goes

- **Dictionaries.** Put the text in `app/core/i18n/ko/<area>.mjs` **and** `app/core/i18n/en/<area>.mjs` under the same key. Korean and English must both stay complete; other packs fall back to English, so you don't need to touch them. Keys, `{placeholders}` and function values must match between the two.
- **Screens.** Mac and phone screens call `t('area.key', params)` from `useT()` (`app/src/lib/i18n.jsx`, `@app/lib/i18n.jsx` on the phone) or `t` from `app/core/i18n/index.mjs`. Never write a literal sentence in screen code and never branch on the language (`if (locale === 'en')`). Use dictionary functions `(p, h) => …` with `h.plural`, `h.number`, `h.date`, `h.list` for counts, numbers, dates and word order.
- **Server errors.** Throw `new HttpError(status, code, 'errors.<key>', detail, params)`. The server renders the message in the request's `Content-Language` (`req.locale`). Mail, push and other server text also use `req.locale` or the recipient's saved language.
- **Messages posted into channels** (bot progress and result cards, AI and workflow notes, webhook cards, game lines). Build them with `sharedText(key, params)` (or `sharedTextIn(lang, key, params)` on the server) from `app/core/l10n.mjs`. Post `{ body: text, l10n }`: viewers then see the message in their own language. Keys must be under `L10N_KEY_PREFIXES` (`games.`, `notes.`, `hooks.`). Params are raw values (timestamps, numbers), never preformatted text. Functions in those areas must not loop or size anything by a number, and must not depend on the device time zone. When code later needs to recognize a posted message, compare `l10n.key` and params, not the text.
- **Server copy of the dictionaries.** `server/src/i18n/` must be byte-identical to `app/core/i18n/`. After editing a pack, copy it: `rsync -a --delete app/core/i18n/ server/src/i18n/`.
- **Public pages with their own tables.** `server/src/installPage.mjs`, `invitePage.mjs`, `publicInfo.mjs`, `server/src/ohabout-site/**` and `app/core/appGuideText.mjs` keep a Korean and an English table in the file. Change both tables together.
- **Native phone strings.** iOS `*.lproj` files and Android `values/strings.xml` + `values-ko/strings.xml`: change English and Korean together (`mobile/test/native-strings.test.mjs`).
- **Removing text.** Delete the key from every pack (and the server copy), and make sure nothing still calls it.

### What stays as it is

- Identifiers, codes, file names, commands, stored values, and what people and bots write (message bodies, names, channel names).
- Prompts written for an AI model (`app/electron/prompts.mjs`, `app/electron/gameReferee.mjs`) stay in Korean. Text from those files that a person will see goes through the dictionaries.

### Wording

- Korean uses the polite 해요체 style and the terms in [docs/glossary.md](docs/glossary.md) (`app/test/screenTerms.test.mjs` rejects words the UI must not use, such as "대화방" where the glossary says "채널").
- English follows the English column of the glossary: plain commercial-messenger tone (Slack, Discord), sentence case, straight quotes.
- Never show security or encryption vocabulary in any language (key, fingerprint, signature, security number, …). Say what the person should do instead.
- Use **OhAbout** for the installed app name and literal operating system labels. Use **Oh! About** in the app interface, notifications, account emails, the official website and GitHub. Keep all identifiers unchanged. Identifiers stay lowercase: `com.ohabout`, `ohabout://`, `ohabout.com`, the internal app name `ohabout` (keychain and data folder), file names and commands.

### Before you commit

Run these from the repository root. All must pass.

```sh
node ci/check-hangul.mjs --strict        # 0: no Korean left in code outside the dictionaries
node ci/i18n-status.mjs                  # en and ko at 100%, no errors
diff -r app/core/i18n server/src/i18n    # no output
cd app && node --test test/i18nDict.test.mjs test/i18nPacks.test.mjs test/i18nShare.test.mjs test/l10n.test.mjs test/screenTerms.test.mjs
```

- Don't silence `check-hangul` with `// hangul-ok` or `ci/hangul-allow.txt` to get around localization. They are only for AI-facing text and fixtures, always with a reason.
- When you change existing wording, search the tests for the old sentence and update them: `grep -rn "<old text>" app/test mobile/test server/test app/scripts/shots`. Screenshot scenes (`app/scripts/shots/*.json`) hold server replies verbatim and must match what the server sends now.
- Mention in the pull request that both languages were updated.

## Commits and branches

- Never write a commit message, pull request title or branch name in Korean. All of them are in English, including commits that will be squashed.
- Commit messages and titles are `<type>(<scope>): <summary>`, branches are `<type>/<short-description>`. The full rules are in [CONTRIBUTING.md](CONTRIBUTING.md#commit-messages-and-pull-request-titles).
- Never branch from `main` or open a pull request against it. Start from the current release branch (`release/1-0-1` for version 1.0.1) and merge back into it; only the release branch is merged into `main`, in one pull request per version (Dependabot updates are the exception). If no release branch exists, ask a maintainer. See [Release branches](CONTRIBUTING.md#release-branches).
- Run the tests of every package you changed before merging into the release branch. The full CI runs only on the release pull request.
- Delete the working branch once its pull request is merged, including the local copy. Never reuse a merged branch.
