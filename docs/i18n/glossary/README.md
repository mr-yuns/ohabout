# Language glossaries

[Translation guide](../README.md) · [번역 안내](../README.ko.md)

Each language pack keeps its own glossary here, so that one product term is translated the same way on every screen. The file is `docs/i18n/glossary/<code>.md`, named after the pack (`ja.md`, `pt-BR.md`).

Korean and English are not here: [docs/glossary.md](../../glossary.md) is the source for both. It lists each product term in Korean with its English name, the words not to use, and notes. Read it before you choose a translation, and translate from its **English** column.

## File format

One table, English term → your translation, plus a note when the choice needs explaining. Keep the English terms as they appear in docs/glossary.md.

```md
# Japanese glossary (ja)

| English | 日本語 | Note |
| --- | --- | --- |
| channel | チャンネル | |
| direct message | ダイレクトメッセージ | "DM" only on the phone list switch, like English |
| bot instructions | ボットの指示 | |
```

Add the file in the same pull request as your first translations and update it whenever you settle on a term.

## Terms to start with

Copy this table into your file and fill in the second column. The English names come from docs/glossary.md; check the Korean rows there for what each term means and where it is used.

| English | Translation | Note |
| --- | --- | --- |
| workspace | | |
| channel | | |
| direct message | | |
| message | | |
| thread / reply | | |
| mention | | |
| search | | |
| member | | |
| owner (person in charge) | | |
| invite / invite only | | |
| bookmark | | |
| resources | | |
| preview | | |
| attach / download | | |
| archive / unarchive / unpin | | |
| select / enter / use | | |
| show / open | | |
| Agents / agent task | | |
| bot | | |
| nickname | | |
| service bot | | |
| bot platform / platform / default platform | | |
| workspace platform | | |
| work area | | |
| bot instructions / bot instruction template | | |
| Ask bot / Ask AI / Ask workspace | | |
| Let others call my bot | | |
| usage history | | |
| channel memory / bot memory | | |
| task / to-do | | |
| background task / scheduled run | | |
| chat view | | |
| approval mode / approve | | |
| working folder / reference folder | | |
| branch | | |
| progress stages / advance stage | | |
| records | | |
| workflow style / my style | | |
| flow | | |
| role in charge | | |
| split / split request | | |
| take over / hand off / withdraw / send back | | |
| decision request | | |
| draft message | | |
| queued requests | | |
| first-time setup | | |
| verification code | | |
| safe run | | |
| release notes | | |

Never translate a term with security or encryption vocabulary; docs/glossary.md explains the plain words Oh! About uses instead.
