# Oh! About 번역하기

[English](README.md)

Oh! About 은 한국어로 먼저 쓰고 영어로 옮겨요. 다른 언어는 누구나 **언어 팩**으로 더할 수 있어요. 이 안내는 언어 팩이 어떻게 움직이는지, 새 팩을 어떻게 시작하는지, pull request 전에 무엇을 확인하는지 적어요.

## 언어 팩이 움직이는 방식

- **언어 하나 = 폴더 하나.** 팩은 `app/core/i18n/<코드>/` 예요. `<코드>`는 BCP 47 언어 코드이고 대소문자는 정해진 모양대로 써요: `ja`, `de`, `pt-BR`, `zh-Hant`, `es-419`. 한국어(`ko`)와 영어(`en`)도 팩 하나씩이에요.
- **영역 파일.** 폴더에는 화면 묶음마다 파일이 하나씩 있어요(`common.mjs`, `settings.mjs`, `chat.mjs` …). 파일마다 키를 담은 평범한 객체를 default 로 내보내요. `index.mjs` 는 영역을 모으고 `meta` 를 내보내요.

  ```js
  export const meta = { code: 'ja', name: '日本語', englishName: 'Japanese', dir: 'ltr', fallback: 'en', status: 'beta' };
  ```

  | 칸 | 뜻 |
  | --- | --- |
  | `code` | 폴더 이름과 같아요. |
  | `name` | 그 언어 글자로 쓴 언어 이름. 언어 고르기 목록에 이 이름이 보여요. |
  | `englishName` | 영어로 쓴 이름. |
  | `dir` | `ltr`, 오른쪽에서 왼쪽으로 쓰는 언어는 `rtl`. `<html dir>` 을 정해요. |
  | `fallback` | 키가 없을 때 읽을 팩. 보통 `en`. 지역 팩은 기본 언어 팩을 가리킬 수 있어요(`pt-BR` → `pt`). |
  | `status` | 번역 중이면 `beta`(고르기 목록에 작은 "베타" 표시), 모든 키를 옮겼으면 `complete`. |

- **등록표 하나.** `app/core/i18n/packs.mjs` 가 모든 팩을 불러와요. 언어 목록, 설정값 검사, 자동 언어 고르기, Mac(설정 › 화면)과 폰(나 › 언어)의 언어 고르기 목록이 모두 여기서 나와요. 폴더가 있는데 등록이 빠지면 시험이 실패해요.
- **빈 키는 대신 보여 줘요.** 고른 팩 → `meta.fallback` 을 따라(예: `pt-BR` → `pt`) → 영어 → 한국어 순서로 찾아요. 절반만 옮긴 팩도 쓸 수 있고, 아직 옮기지 않은 글은 영어로 보여요.
- **기준은 영어.** `app/core/i18n/en/` 을 보고 옮겨요. 키, `{자리표시자}`, 함수 값은 영어와 맞아야 해요. 영어와 한국어는 늘 모든 키를 가져요.
- **서버 문구.** 앱은 `Content-Language` 요청 머리로 자기 언어를 보내고, 서버는 그 언어로 API 오류 문구를 만들어요. 머리가 없는 요청은 한국어를 받아요.
- **자동 언어.** 설정이 자동이면 기기가 고른 언어를 순서대로 보며 처음 맞는 팩을 써요. 정확한 코드가 먼저, 그다음 기본 언어(`pt-BR` 기기 → `pt` 팩), 그다음 같은 언어의 다른 지역 팩이에요(`pt-PT` 기기 → `pt-BR` 팩. 여럿이면 등록표에서 처음 것이고, 등록표는 영어 다음 코드순이에요). 정확한 코드는 늘 먼저예요(`zh-TW` 기기 → `zh-TW` 팩). 그게 없으면 중국어는 지역으로 글자 체계를 정하고(`zh-TW`·`zh-HK`·`zh-MO` → `zh-Hant`, `zh-CN`·`zh-SG` → `zh-Hans`), 글자 체계가 붙은 팩이나 `zh-TW` 같은 중국어 지역 팩은 체계가 같은 기기에만 맞아요. 글자 체계를 아는 중국어 기기는 기본 `zh` 팩보다 같은 체계의 지역 팩이 먼저예요(기기 지역과 같은 팩(`zh-Hant-TW` 기기 → `zh-TW`)이 `zh-Hant` 같은 체계 팩보다 먼저이고 체계 팩이 다른 지역 팩보다 먼저예요. 지역 팩이 여럿이면 기기 지역과 같은 팩이 먼저예요. `zh-HK`·`zh-Hant` 기기 + `zh`·`zh-TW` 팩 → `zh-TW`). 같은 체계 팩이 없으면 예전처럼 기본 `zh` 팩이고, 기본 `zh` 팩은 간체로 봐요. 지역 없는 `zh` 기기도 간체로 읽어요(`zh-CN`·`zh-TW` 팩 → `zh-CN`). 한국어 기기와 지역 KR 은 예전처럼 한국어이고, 그 밖에는 영어예요.
- **날짜·숫자·목록·복수형**은 팩 코드로 `Intl` 을 써요. 날짜 모양을 직접 쓰지 않아요.
- **서버 사본.** `server/src/i18n/` 은 `app/core/i18n/` 과 바이트까지 같아야 해요(`app/test/i18nShare.test.mjs`). 폴더를 그쪽에도 복사해요.

## 새 언어 더하기

저장소 맨 위 폴더에서 실행해요(Node 22, `.nvmrc`).

1. 팩을 시작해요. `meta`(status `beta`)와 영어의 모든 영역만큼 빈 파일을 만들고, `packs.mjs` 에 등록하고, 둘 다 `server/src/i18n` 에 복사해요.

   ```sh
   node ci/i18n-new.mjs ja --name 日本語 --english Japanese
   # 오른쪽에서 왼쪽으로 쓰는 언어:
   node ci/i18n-new.mjs ar --name العربية --english Arabic --rtl
   ```

   이제 두 고르기 목록에 그 언어가 베타 표시와 함께 보이고, 글은 아직 모두 영어로 보여요.

   지역 팩은 기본 언어 팩이 있으면 그 팩을 대신 보여 줘요(`pt-BR` → `pt`). 기본 언어 팩을 나중에 만들면 `i18n-new` 가 아직 `en` 을 가리키는 그 언어의 지역 팩도 새 팩을 가리키게 고치고(`pt` 를 만들면 `pt-BR` 이 `en` 에서 `pt` 로), 고친 파일을 알려 줘요.

2. 영역별로 옮겨요. `app/core/i18n/en/<영역>.mjs` 를 열고, 옮길 키를 같은 구조로 `app/core/i18n/<코드>/<영역>.mjs` 에 옮겨 적은 뒤 값을 번역해요. 모든 화면에 나오는 `common`, `nav`, `settings` 부터 시작하면 좋아요.

3. 진행 상황과 오류를 봐요.

   ```sh
   node ci/i18n-status.mjs ja            # 옮긴 키 / 전체, 오류
   node ci/i18n-status.mjs ja --missing  # 아직 옮기지 않은 키 전부
   node ci/i18n-status.mjs --json        # 모든 팩, 기계가 읽는 모양
   ```

   빠진 키는 괜찮아요. 오류는 안 돼요: 영어에 없는 키, `{자리표시자}` 불일치, 던지거나 빈 값을 돌려주는 함수 값, 한국어 팩이 아닌데 든 한글. 오류가 있으면 종료 코드가 1 이에요.

4. 서버 사본에 복사하고 시험을 돌려요.

   ```sh
   cp -R app/core/i18n/ja server/src/i18n/
   cd app && node --test test/i18nDict.test.mjs test/i18nPacks.test.mjs test/i18nShare.test.mjs
   ```

5. `i18n-status` 가 100% 가 되면 `status` 를 `'complete'` 로 바꿔요. 나중에 영어에 새 키가 생기면 옮기기 전까지 영어로 보여요.

## 번역 쓰기

### 자리표시자

중괄호 안은 앱이 채워요. 자리표시자는 이름 그대로 모두 남기고, 문법에 맞는 자리로 옮겨요.

```js
// en
deletedBy: '{name} deleted this message.',
// ja
deletedBy: '{name} がこのメッセージを削除しました。',
```

### 함수 값: 복수형과 어순

글이 숫자에 따라 달라지거나 어순이 달라야 하면 함수 `(p, h) => 문자열` 을 써요. `p` 에는 영어 함수가 읽는 값이 똑같이 들어 있어요(`p.n`, `p.name` …). `h` 는 도우미예요.

| 도우미 | 쓰임 |
| --- | --- |
| `h.plural(n, forms)` | 그 언어의 복수형을 골라요(`Intl.PluralRules`). 형태는 `zero`, `one`, `two`, `few`, `many`, `other` 이고, 빠진 형태는 `other` 로 가요. `#` 는 그 언어 모양으로 쓴 숫자가 돼요. |
| `h.number(n, options?)` | 숫자(`Intl.NumberFormat`). |
| `h.date(value, options?)` | 날짜(`Intl.DateTimeFormat`). |
| `h.list(items, options?)` | 목록 잇기("a, b and c", `Intl.ListFormat`). |
| `h.josa(word)` | 한국어 전용(이/가 조사). |

```js
// en
unread: (p, h) => h.plural(p.n, { one: '# unread message', other: '# unread messages' }),
// pl: 폴란드어는 one, few, many, other
unread: (p, h) => h.plural(p.n, { one: '# nieprzeczytana wiadomość', few: '# nieprzeczytane wiadomości', many: '# nieprzeczytanych wiadomości', other: '# nieprzeczytanej wiadomości' }),
// ja: 복수형이 없어 한 모양이면 돼요
unread: (p, h) => `未読メッセージ ${h.number(p.n)} 件`,
```

팩 파일은 아무것도 import 하지 않아요. 함수에 필요한 것은 모두 `p` 와 `h` 로 들어와요(서버도 같은 파일을 불러오는데 앱의 다른 파일에는 닿지 못해요).

함수는 그 언어에 맞게 문장 모양을 바꿔도 돼요. 다만 늘 비지 않은 문자열을 돌려주고 `undefined` 나 `{` 가 없어야 해요(시험이 모든 함수를 견본 값으로 불러 봐요).

영어가 함수여도 번역은 평범한 문자열일 수 있어요. 영어 함수가 읽는 값을 자리표시자로 쓰면 돼요(`p.name` → `{name}`).

### 말씨와 용어

- 친근한 상용 메신저(Slack, Discord)처럼 짧고 쉽고 공손하게 써요. 단추·제목의 대소문자는 그 언어의 관례를 따라요.
- 뜻을 쉬운 말로 옮겨요. Oh! About 은 보안·암호 용어를 사용자에게 보이지 않아요. 그런 말이 필요해 보이면 사람이 할 일을 옮겨요.
- 같은 뜻은 어디서나 한 낱말로 써요. 고른 말은 언어별 용어집 파일에 남겨요: [glossary/README.md](glossary/README.md). 제품 용어와 영어 이름은 [docs/glossary.md](../glossary.md) 에 있어요.
- 설치된 앱 이름과 운영체제 메뉴에서 찾아야 하는 이름은 **OhAbout**으로 써요. 앱 안의 문구, 알림 본문, 계정 이메일, 공식 사이트와 GitHub에 표시하는 제품명은 **Oh! About**을 써요. 기술 식별자는 그대로 둬요. 식별자는 소문자 그대로 둬요: `com.ohabout`, `ohabout://`, `ohabout.com`, 내부 앱 이름 `ohabout`(키체인·데이터 폴더), 파일 이름과 명령. 다른 제품 이름(Claude, Codex, Cursor, GitHub, Slack …)은 그대로 둬요.

### 옮기지 않는 것

- 식별자: 키, 코드, 단계 id, 파일 이름, 명령, 앱이 저장하거나 비교하는 값.
- 사람과 봇이 쓴 글: 메시지 본문, 이름, 채널 이름.
- 아직 사전으로 옮기는 중이라 당분간 한국어나 영어로 보이는 글: 봇·AI 에이전트·서버가 채널에 넣는 메시지, 기본 작업 단계 이름, 공식 사이트. 옮기고 나면 팩에서 읽어요.
- 고르기 목록의 언어 이름은 늘 각 언어 글자(`meta.name`)라서 번역하지 않아요.

### 폰 네이티브 글

폰 앱에는 운영체제나 네이티브 코드가 직접 보여 주는 글이 사전 밖에 조금 있어요. 지금은 영어와 한국어만 있고, 다른 언어는 영어를 보여 줘요.

- iOS: `mobile/ios/App/App/<코드>.lproj/InfoPlist.strings`(권한 안내, 기기 언어를 따라요)와 `mobile/ios/App/NotificationService/<코드>.lproj/`(알림 글과 개수를 담은 `InfoPlist.strings`·`Localizable.strings`·`Localizable.stringsdict`).
- Android: `mobile/android/app/src/main/res/values/strings.xml`(영어)과 `values-<코드>/strings.xml`, 개수는 `<plurals>`.
- 알림 글은 앱 안에서 고른 언어를 따르고(앱이 네이티브 코드에 저장해 둬요), 운영체제 권한 안내는 기기 언어만 따를 수 있어요.
- 언어를 더하려면 같은 파일을 코드별로 만들고, `App.xcodeproj` 의 `knownRegions`, 두 `Info.plist` 의 `CFBundleLocalizations`, iOS `PreviewText.supported`(`PreviewShared/PreviewMessage.swift`)와 Android `PreviewText.SUPPORTED` 에 코드를 더해요. `mobile/test/native-strings.test.mjs` 가 두 언어에 같은 이름이 있는지 확인해요.
- iOS 에서는 `CFBundleLocalizations` 에 코드를 더해야 앱이 기기 언어에서 그 언어를 자동으로 알아봐요.

### 오른쪽에서 왼쪽으로 쓰는 언어

`--rtl` 을 주거나 `dir: 'rtl'` 로 둬요. 앱은 `<html dir="rtl">` 을 넣지만 화면 배치는 아직 뒤집지 않아요(화면은 왼쪽→오른쪽 기준으로 만들었어요). 어색한 화면이 있으면 pull request 에 적어 주세요.

## Pull request 확인 목록

- [ ] 팩 폴더와 `meta` 가 `app/core/i18n/<코드>/` 에 있고 `app/core/i18n/packs.mjs` 에 등록돼 있어요.
- [ ] `server/src/i18n/` 이 같은 사본이에요(`cp -R app/core/i18n/<코드> server/src/i18n/`).
- [ ] `node ci/i18n-status.mjs <코드>` 에 오류가 없어요.
- [ ] `cd app && node --test test/i18nDict.test.mjs test/i18nPacks.test.mjs test/i18nShare.test.mjs` 가 통과해요.
- [ ] 자리표시자와 함수 값이 영어와 맞고, 팩에 한글이 없어요.
- [ ] 용어가 언어별 용어집(`docs/i18n/glossary/<코드>.md`)과 맞고, 용어집도 같은 pull request 에서 더하거나 고쳤어요.
- [ ] 모든 키를 옮기기 전에는 `status` 가 `beta` 예요.
- [ ] pull request 제목이 [커밋 규칙](../../CONTRIBUTING.ko.md#커밋과-pr-제목)을 따라요. 예: `feat(i18n): add Japanese language pack`.
