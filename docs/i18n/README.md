# Translating Oh! About

[한국어](README.ko.md)

Oh! About is written in Korean first and translated into English. Anyone can add another language as a **language pack**. This guide explains how packs work, how to start one, and what to check before you open a pull request.

## How language packs work

- **One folder per language.** A pack is `app/core/i18n/<code>/`, where `<code>` is a BCP 47 language code in canonical case: `ja`, `de`, `pt-BR`, `zh-Hant`, `es-419`. Korean (`ko`) and English (`en`) are packs too.
- **Area files.** The folder has one file per screen family (`common.mjs`, `settings.mjs`, `chat.mjs`, …). Each default-exports a plain object of keys. `index.mjs` collects the areas and exports `meta`:

  ```js
  export const meta = { code: 'ja', name: '日本語', englishName: 'Japanese', dir: 'ltr', fallback: 'en', status: 'beta' };
  ```

  | Field | Meaning |
  | --- | --- |
  | `code` | Same as the folder name. |
  | `name` | The language's name written in that language. The language picker shows this. |
  | `englishName` | The name in English. |
  | `dir` | `ltr`, or `rtl` for right-to-left scripts. Sets `<html dir>`. |
  | `fallback` | The pack to read when a key is missing. Usually `en`. A regional pack can point at its base pack (`pt-BR` → `pt`). |
  | `status` | `beta` while translation is in progress (the picker shows a small "Beta" badge), `complete` when every key is translated. |

- **One registry.** `app/core/i18n/packs.mjs` imports every pack. The language list, the setting check, automatic language choice and the language pickers on the Mac (Settings › Appearance) and the phone (Me › Language) all come from it. A folder that is not registered fails the tests.
- **Missing keys fall back.** A key is looked up in the selected pack, then along `meta.fallback` (for example `pt-BR` → `pt`), then English, then Korean. A half-translated pack is usable: untranslated text shows in English.
- **English is the reference.** Translate from `app/core/i18n/en/`. Keys, `{placeholders}` and function values must match English. English and Korean always have every key.
- **Server messages.** The apps send their language in the `Content-Language` request header, and the server writes API error messages in that language. Requests without it get Korean.
- **Automatic language.** With the setting on Automatic, the app walks the device's preferred languages in order and takes the first registered pack: exact code first, then the base language (`pt-BR` device → `pt` pack), then another region of the same language (`pt-PT` device → `pt-BR` pack; with several, the first registered one wins, and the registry lists packs by code after English). An exact code always wins (`zh-TW` device → `zh-TW` pack). Otherwise Chinese regions pick the script (`zh-TW`, `zh-HK`, `zh-MO` → `zh-Hant`; `zh-CN`, `zh-SG` → `zh-Hans`), and a pack with a script, or a Chinese regional pack such as `zh-TW`, only matches a device with the same script. For a Chinese device whose script is known, a regional pack of that script comes before the plain `zh` pack (the device's own region pack (`zh-Hant-TW` device → `zh-TW`) comes before a script pack such as `zh-Hant`, which comes before other regional packs; among regional packs the device's own region wins; `zh-HK` or `zh-Hant` device with `zh` and `zh-TW` packs → `zh-TW`); if there is none, the plain `zh` pack still applies, and the plain `zh` pack counts as Simplified. A bare `zh` device is read as Simplified (with `zh-CN` and `zh-TW` packs → `zh-CN`). Korean devices and the KR region keep using Korean as before, and anything else uses English.
- **Dates, numbers, lists and plurals** use `Intl` with your pack's code. You don't write date formats.
- **Server copy.** `server/src/i18n/` must be byte-identical to `app/core/i18n/` (`app/test/i18nShare.test.mjs`). Copy your folder there.

## Add a language step by step

Run these from the repository root (Node 22, see `.nvmrc`).

1. Start the pack. It creates the folder with `meta` (status `beta`) and an empty file for every English area, registers the pack in `packs.mjs`, and copies both to `server/src/i18n`:

   ```sh
   node ci/i18n-new.mjs ja --name 日本語 --english Japanese
   # right-to-left languages:
   node ci/i18n-new.mjs ar --name العربية --english Arabic --rtl
   ```

   Your language now appears in both pickers (marked Beta), and everything still shows in English.

   A regional pack falls back to its base pack when that pack exists (`pt-BR` → `pt`). If you create the base pack later, `i18n-new` also points existing regional packs that still fall back to `en` at it (creating `pt` changes `pt-BR` from `en` to `pt`) and lists the files it changed.

2. Translate area by area. Open `app/core/i18n/en/<area>.mjs`, copy the keys you translate into `app/core/i18n/<code>/<area>.mjs` with the same nesting, and translate the values. Start with `common`, `nav` and `settings`; they are on every screen.

3. Check your progress and errors:

   ```sh
   node ci/i18n-status.mjs ja            # translated / total, errors
   node ci/i18n-status.mjs ja --missing  # every key you haven't translated yet
   node ci/i18n-status.mjs --json        # all packs, machine-readable
   ```

   Missing keys are fine. Errors are not: keys English doesn't have, `{placeholder}` mismatches, function values that throw or return nothing, and Korean characters in a non-Korean pack. The command exits with 1 when there are errors.

4. Copy the folder to the server copy and run the tests:

   ```sh
   cp -R app/core/i18n/ja server/src/i18n/
   cd app && node --test test/i18nDict.test.mjs test/i18nPacks.test.mjs test/i18nShare.test.mjs
   ```

5. When `i18n-status` shows 100%, change `status` to `'complete'`. New keys added to English later will show in English until you translate them.

## Writing translations

### Placeholders

Text in braces is filled in by the app. Keep every placeholder, with the same name; move it wherever your grammar needs it.

```js
// en
deletedBy: '{name} deleted this message.',
// ja
deletedBy: '{name} がこのメッセージを削除しました。',
```

### Function values: plurals and word order

When the text depends on a number or needs different word order, use a function `(p, h) => string`. `p` holds the same values the English function reads (`p.n`, `p.name`, …). `h` gives helpers:

| Helper | Use |
| --- | --- |
| `h.plural(n, forms)` | Picks the plural form for your language (`Intl.PluralRules`). Forms are `zero`, `one`, `two`, `few`, `many`, `other`; a form you leave out falls back to `other`. `#` becomes the number, formatted for your language. |
| `h.number(n, options?)` | Formats a number (`Intl.NumberFormat`). |
| `h.date(value, options?)` | Formats a date (`Intl.DateTimeFormat`). |
| `h.list(items, options?)` | Joins a list ("a, b and c", `Intl.ListFormat`). |
| `h.josa(word)` | Korean only (the 이/가 particle). |

```js
// en
unread: (p, h) => h.plural(p.n, { one: '# unread message', other: '# unread messages' }),
// pl: Polish has one, few, many and other
unread: (p, h) => h.plural(p.n, { one: '# nieprzeczytana wiadomość', few: '# nieprzeczytane wiadomości', many: '# nieprzeczytanych wiadomości', other: '# nieprzeczytanej wiadomości' }),
// ja: no plural forms, so one form is enough
unread: (p, h) => `未読メッセージ ${h.number(p.n)} 件`,
```

Pack files don't import anything: everything a function needs comes in `p` and `h` (the server loads the same files and can't reach the rest of the app).

A function may return a different sentence shape for your language. It must always return a non-empty string, without `undefined` or `{` (the tests call every function with sample values).

When English is a function, your value can still be a plain string: write the values it reads as placeholders (`p.name` → `{name}`).

### Tone and terms

- Write like a friendly commercial messenger (Slack, Discord): short, plain, polite. Use your language's usual capitalization for buttons and titles.
- Translate the plain meaning. Oh! About never shows security or encryption vocabulary to users; if a sentence seems to need it, translate what the person should do instead.
- Use one word for one meaning everywhere. Keep your choices in a glossary file: see [glossary/README.md](glossary/README.md). The product terms and their English names are in [docs/glossary.md](../glossary.md).
- Use **OhAbout** for the installed app name and literal operating system labels. Use **Oh! About** in the app interface, notifications, account emails, and as the displayed product name on the official website and GitHub. Keep technical identifiers unchanged. Identifiers stay lowercase: `com.ohabout`, `ohabout://`, `ohabout.com`, the internal app name `ohabout` (keychain and data folder), file names and commands. Names of other products (Claude, Codex, Cursor, GitHub, Slack, …) stay as they are.

### What stays untranslated

- Identifiers: keys, codes, stage ids, file names, commands and anything the app stores or compares.
- What people and bots write: message bodies, names, channel names.
- Some text is still moving into the dictionaries and shows in Korean or English for now: messages that bots, AI agents and the server put into channels, built-in workflow stage names and the official website. Those parts will read from your pack once they move.
- Language names in the picker always use each language's own script (`meta.name`), so they are never translated.

### Phone native strings

The phone app has a few strings that the operating system or native code shows, outside the dictionaries. They exist for English and Korean only for now; any other language shows the English ones.

- iOS: `mobile/ios/App/App/<code>.lproj/InfoPlist.strings` (permission prompts, follow the device language) and `mobile/ios/App/NotificationService/<code>.lproj/` (`InfoPlist.strings`, `Localizable.strings`, `Localizable.stringsdict` for notification text and counts).
- Android: `mobile/android/app/src/main/res/values/strings.xml` (English) and `values-<code>/strings.xml`, with `<plurals>` for counts.
- Notification text follows the language chosen inside the app (the app saves it for the native code); the OS permission prompts can only follow the device language.
- To add a language, add the same files for your code, add the code to `knownRegions` in `App.xcodeproj` and `CFBundleLocalizations` in both `Info.plist` files, and to `PreviewText.supported` (iOS, `PreviewShared/PreviewMessage.swift`) and `PreviewText.SUPPORTED` (Android). `mobile/test/native-strings.test.mjs` checks that every name exists in both languages.
- On iOS, adding a code to `CFBundleLocalizations` is also what lets the app detect that language automatically from the device language.

### Right-to-left languages

Pass `--rtl` (or set `dir: 'rtl'`). The app sets `<html dir="rtl">`, but the layout is not mirrored yet: the screens are designed left to right. Mention any screens that read badly in your pull request.

## Pull request checklist

- [ ] The pack folder and `meta` are in `app/core/i18n/<code>/`, registered in `app/core/i18n/packs.mjs`.
- [ ] `server/src/i18n/` is an identical copy (`cp -R app/core/i18n/<code> server/src/i18n/`).
- [ ] `node ci/i18n-status.mjs <code>` reports no errors.
- [ ] `cd app && node --test test/i18nDict.test.mjs test/i18nPacks.test.mjs test/i18nShare.test.mjs` passes.
- [ ] Placeholders and function values match English; no Korean text in your pack.
- [ ] Terms follow your glossary file (`docs/i18n/glossary/<code>.md`), added or updated in the same pull request.
- [ ] `status` is `beta` unless every key is translated.
- [ ] The pull request title follows [the commit rules](../../CONTRIBUTING.md#commit-messages-and-pull-request-titles), for example `feat(i18n): add Japanese language pack`.
