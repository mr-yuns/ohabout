# Oh! About 모바일 앱

[← README](../README.md) · 설계: [모바일 설계안](../docs/mobile-design.md) · 서버 설정: [server/deploy.md "폰 앱 출처와 폰 알림"](../server/deploy.md)

iOS·Android 폰 앱입니다. Capacitor 8 껍데기 안에서 React(Vite) 화면이 돌고, 방에 관한 처리(연결·열쇠·내용 잠그기와 풀기)는 Mac 앱과 같은 `app/core` 를 그대로 씁니다(복사하지 않고 vite alias `@core` 로 불러옴). 폰 안에는 AI 실행·터미널·폴더 기능이 없습니다. 에이전트 작업과 채널의 작업 공간은 같은 사용자의 Mac 이 실행하고, 폰은 보내고·실시간으로 보고·승인합니다([원격 내 AI](../docs/remote-ai.md)). 나에게 온 질문의 조사는 Mac 이 하고, 폰에서는 직접 답하거나 답하지 않기로 닫습니다.

- 홈 화면과 운영체제 설정에 표시되는 설치 앱 이름은 **OhAbout**이고, 앱 화면·계정 이메일·공식 사이트·GitHub에는 **Oh! About**으로 표시해요. 공식 사이트는 [Oh! About](https://www.ohabout.com/)입니다. 앱 식별자는 iOS·Android 모두 `com.ohabout.mobile`, 초대 링크 스킴은 `ohabout://` 하나입니다. 폰 앱은 `app/core/brand.mjs` 의 `PUBLIC_SITE_ORIGIN` 서버 하나에만 연결합니다(서버 주소를 고르는 화면은 없음). 자기 서버에 붙이려면 이 값을 바꿔 빌드합니다.
- iPhone 앱은 아직 App Store에 없습니다. 이 저장소에서 빌드해 볼 수 있습니다.
- 현재 화면 범위는 로그인·가입(인증번호)·로그아웃, 채널·다이렉트 메시지 목록 → 대화 → 스레드, 반응·멘션·인용, 판정(확정·조건부·반려), 나에게 온 질문, 첨부 보기·올리기, 투표·사다리·게임, 에이전트 작업·작업 공간·서비스 봇(실행은 내 Mac), 승인, 열쇠 확인 요청 보기·거절, 설정(계정·기기·알림·봇·관리), 폰 알림입니다. 로그인 뒤 첫 화면은 채널 목록입니다.
- 왼쪽 목록의 검색은 켜진 내 Mac 에 물어 메시지를 찾고, Mac 이 꺼져 있으면 채널과 사람 이름만 찾습니다. 채널·다이렉트 메시지·스레드의 머리 ⋯ 안 검색은 그 대화의 메시지를 최근 것부터 폰에서 풀어 찾습니다. 검색어는 서버에 보내지 않습니다.
- 대화 제목을 누르면 설명과 구성원을 확인하고, 대화별 즐겨찾기와 알림을 설정합니다. 본인이 쓴 일반 메시지는 길게 눌러 수정하거나 삭제할 수 있습니다. 새 앱과 서버는 수정·삭제에서 메시지의 판 번호를 대조합니다.

## 구조

### 잠금 화면·백그라운드 알림 미리 보기

- iOS는 `OhaboutNotificationService` 확장을 앱에 함께 넣습니다. 두 타깃의 서명 팀을 맞추고, 공유 키체인 그룹 `$(AppIdentifierPrefix)com.ohabout.mobile.preview`가 프로비저닝에 포함되어야 합니다.
- 알림용 세션·참여 중인 방 열쇠만 별도 키체인 항목에 `AfterFirstUnlockThisDeviceOnly`로 둡니다. 개인·서명 열쇠와 원래 로그인 저장소의 `WhenUnlockedThisDeviceOnly` 등급은 바꾸지 않습니다. Android는 기기 키스토어의 AES 키로 잠가 백업 제외 폴더에 저장합니다.
- 새 앱이 보호 저장소를 준비한 뒤 `previewVersion: 1`로 기기를 등록합니다. 서버는 그 기기에만 iOS `mutable-content` 또는 Android 데이터 푸시를 보냅니다. 알림에는 메시지 위치·받는 사람 번호·기존 일반 문구만 들어가며, 네이티브 코드가 현재 세션으로 메시지를 조회해 복호화합니다. 로그인 토큰을 포함한 요청은 고정 HTTPS 서버에만 보내고 리다이렉트는 따르지 않습니다.
- iOS 알림 확장은 수신 계정과 로그인 세션 번호가 현재 보호 저장소와 맞는지 확인합니다. 세션이 다르거나 확인할 수 없으면 제목과 본문을 일반 안내로 바꿉니다. 세션이 맞고 방 열쇠가 없거나 메시지 조회·복호화가 실패하면 서버의 일반 알림 문구를 유지합니다. OS의 알림 내용 숨기기 설정을 따릅니다.
- 앱에서 알림을 눌러 대화로 이동할 때도 수신 계정과 로그인 세션을 확인합니다. 이 동작을 쓰려면 서버가 알림에 세션 번호를 제공해야 합니다. 로그아웃·계정 전환은 보호 저장소 정리를 기다리고, 이전 세션의 늦은 응답을 화면에 표시하지 않습니다.
- 서버 배포만으로 설치된 폰 앱이 바뀌지 않습니다. `npm run ios:sync` / `npm run android:sync` 뒤 새 네이티브 앱을 빌드·서명·설치해야 합니다. Android에는 `com.ohabout.mobile` 로 등록한 Firebase 설정 파일이 필요합니다.
- 검증: `npm test`의 Swift 암호문 호환성 검사는 macOS에서 실행합니다. Java 검사도 실행하려면 JDK 21의 홈을 `OHABOUT_PREVIEW_JAVA_HOME`, `org.json` JAR 경로를 `OHABOUT_PREVIEW_JSON_JAR`로 지정합니다. 두 검사는 JS가 만든 암호문·첨부·서식·이모지와 변조/다른 방/다른 글쓴이 거부를 확인합니다.
- 실기기 점검 순서: 앱을 한 번 열어 로그인·방 열쇠 수신 → 화면 잠금/앱 백그라운드 → 다른 사람의 일반 메시지·멘션·답장·사진만 있는 글 수신 → 보낸 사람·내용 확인 → 알림을 눌러 원래 대화·스레드 이동. 이어서 알림 내용 숨기기, 네트워크 끊김, 로그아웃·계정 전환, 재부팅 직후 첫 잠금 해제 전 상태도 확인합니다.

```
mobile/
  src/
    main.jsx            시작: 통신을 설정한 서버로만 묶는 CSP 를 먼저 넣고 폰 다리를 만든 뒤 화면을 그림
    bridge/             폰 다리(화면과 app/core 사이. Mac 의 메인 프로세스가 하는 일 가운데 방에 관한 것)
      session.js        MobileRoom: 로그인(client 'mobile'·기기 이름)·다시 열기·로그아웃·세션 끝, 요청 통로, 실시간 메시지, 앞·뒤 view
      remote.js         원격 내 AI(MobileRoom.remote): 같은 사용자의 Mac 의 내 AI 를 쓰는 연결 API·StreamView(계약: ../docs/remote-ai.md)
      secure.js         기기 보관소(키체인·키스토어): 로그인 토큰·개인 열쇠·서명 열쇠·대화 보관소 열쇠
      idb.js            대화 사본을 두는 IndexedDB(app/core 의 MemoryStore 뒤에서 씀)
      draftStore.js     쓰던 글을 앱을 껐다 켜도 남기는 보관(보관소 열쇠로 잠가 IndexedDB 에)
      push.js           폰 알림: 권한 → 토큰 → POST /api/me/push, 로그아웃 때 DELETE, 알림을 누르면 그 대화로
      badge.js          iOS 아이콘 배지: GET /api/me/badge 로 맞춤(모아서 한 번), 로그아웃 때 0, 읽은 대화의 알림 지우기(OhaboutBadgePlugin.swift)
      csp.js            콘텐츠 보안 정책(빌드 때 index.html 에 넣는 기본 정책 + 서버 한 곳만 남기는 정책)
      shim.js           다시 쓰는 데스크톱 부품이 부르는 window.room 의 폰판(링크 열기·복사만)
      platform.js       Capacitor 플러그인과 이어 붙이기
    ui/                 폰 전용 화면. 본문 표시는 데스크톱의 app/src/lib/markdown.jsx, 아이콘은 app/src/lib/icons.jsx 를 그대로 씀
      MobileApp.jsx     로그인 상태·목록·내 차례를 들고, 화면을 한 장씩 쌓음(Nav.jsx: 밀어 넣기·왼쪽 끝에서 끌어 뒤로)
      ListRoot.jsx      탭 넷의 목록 화면: 머리(☰ · 사용 한도 고리)와 큰 제목
      Tabs.jsx          아래 탭 넷(채널·DM·에이전트·서비스 봇). 탭마다 보던 화면을 기억하는 규칙은 tabStacks.js
      SideMenu.jsx      ☰ 로 여는 왼쪽 목록: 달력·메모·채널 둘러보기·종류별 최근·설정·검색·새로 만들기
      Home.jsx          첫 화면이 쓰는 조각: 워크스페이스 고르개, 시작 목록, 오늘 끝난 작업 화면
      Chats.jsx         채널 목록과 DM 목록. 거르기는 첫 묶음 제목 오른쪽
      routes.jsx        화면 이름 → 화면
      HomeAi.jsx        에이전트 탭: 작업 목록 → 작업 · 새 작업(Mac 이 알려 준 에이전트·Mac 에서 쓴 폴더만, 처음 쓰는 폴더는 폰에서 승인)
      SvcBots.jsx       서비스 봇 탭: 목록 → 봇 하나의 대화·실행 기록·승인
      WorkspaceScreen.jsx 채널의 작업 공간(대화 머리의 ⋯ 에서 엶)
      SlashPicks.jsx    입력칸의 "/" 목록(명령·스킬·MCP, 글 가운데서도)
      TabUsage.jsx      머리 오른쪽의 사용 한도 고리
      TurnProgress.jsx  도는 답의 진행 한 줄과 할 일·보조 에이전트 카드
      AiParts.jsx       두 화면이 함께 쓰는 작업 화면(내 말 말풍선·AI 답 카드·실시간 글·도구 한 줄·멈추기·지난 기록·작은 그림), 내 Mac 띠·Mac 고르기
      Approvals.jsx     Mac AI 의 승인 요청을 앱 어디서든 받는 아래 시트와 위쪽 알림 줄(배지)
      aiFeed.js         React 밖의 상태: ScopeFeed(watch·스트림 이어 붙이기·'stale' 이면 다시 watch·다시 구독), ApprovalQueue(승인 대기 목록)
      aiState.js        계산(기록 줄 합치기·도구 한 줄·승인 글·128KB 그림 확인)
      parts.jsx         머리줄·아바타·묶음 목록·켜고 끄기·아래 메뉴·알림 줄·빈 화면·당겨서 새로고침·길게 누르기
  test/                 node --test 시험(다리·보관소·푸시 등록·CSP·HTML 넣기 금지·탭·에이전트 화면과 승인 시트(ai.test.mjs, 가짜 remote))
  ios/ android/         Capacitor 가 만든 네이티브 프로젝트
  scripts/android-services.mjs   Android 빌드 전에 google-services.json 을 복사
  scripts/icons.mjs     앱 아이콘(app/core/appIcon.mjs)으로 iOS·Android 앱 아이콘 여덟 가지와 시작 화면, 상태 표시줄 아이콘을 만듦
```

## 화면

- **첫 화면과 탭:** 아래 탭은 채널·DM·에이전트·서비스 봇이고 글자 없이 그림만 둡니다. 대화 안에서도 남고 키보드가 뜨면 숨습니다. 목록 화면의 ☰ 로 여는 왼쪽 목록에 달력·메모·채널 둘러보기·종류별 최근·설정·검색·새로 만들기가 있습니다. 머리 오른쪽에는 목록은 사용 한도 고리를, 대화는 고리와 ⋯ 를 둡니다.
- **대화 첨부:** 채널·다이렉트 메시지와 스레드에서 사진이나 GIF를 바로 보고, 누르면 크게 열 수 있습니다. 복사한 이미지는 메시지 입력창에 붙여넣거나 `+ → 복사한 이미지 붙여넣기`로 첨부합니다. 전송하기 전에는 미리보기에서 뺄 수 있습니다.
- **에이전트 작업·작업 공간:** 실행은 내 Mac 이 합니다(`room.remote`). 에이전트 탭은 Mac 에 연결한 Claude Code·Codex·ACP 에이전트의 작업을 보여 주고, 새 작업 시트에서 에이전트·모델·폴더를 고릅니다. 연결 가능한 Mac이 없으면 연결 안내를 보여 주며, Mac 이 여러 대면 에이전트 탭의 "연결된 기기"에서 고릅니다. 입력칸에서 `/` 를 치면 글 가운데서도 명령·스킬·MCP 목록이 뜹니다. 일하는 동안에는 할 일과 보조 에이전트의 진행을 카드로 보여 줍니다. 작업 화면은 Mac 이 보내는 진행 조각을 이어 붙여 실시간으로 보여 주고, 놓친 조각이 있으면(`'stale'`) 다시 watch, 앱이 앞에 오거나 Mac 이 다시 켜지면 다시 구독합니다.
- **승인:** Mac AI 의 승인 요청은 어느 화면에서든 아래 시트로 뜹니다(명령·바뀌는 내용 전문, 길면 접기). 폰에서는 [이번만 승인]·[거절]·계획 승인·되묻는 질문 답하기만 하고, 항상 승인과 다시 묻지 않기는 Mac 에서만 고릅니다. Mac 설정에서 폰 승인을 껐거나 폰에서 다 보일 수 없는 요청이면 Mac 에서 승인하라는 안내와 까닭만 보입니다. 시트를 닫으면 에이전트 탭에서 다시 열 수 있습니다.
- **디자인:** 색·둥글기·그림자는 Mac 앱(`app/src/styles.css`)의 값을 그대로 쓰고 어두운 화면도 같은 값입니다. 글꼴은 시스템 글꼴, 크기는 rem 이라 기기의 큰 글씨를 따르고, 누르는 칸은 44pt 이상, 입력칸 글자는 16px 이상입니다. 안전 영역(노치·홈 막대)은 `env(safe-area-inset-*)` 로 비우고, 화면 키보드가 떠 있으면 입력칸이 키보드에 바로 붙습니다. 눌림 반응은 `@capacitor/haptics`(폰에서만).
- **아이콘:** 앱 아이콘(iOS 밝게·어둡게·색 입힘, Android 옛 아이콘·적응형·테마 아이콘)과 시작 화면은 `app/core/appIcon.mjs` 의 그림과 색에서 `node scripts/icons.mjs`로 만듭니다(`brew install librsvg` 필요). 설정 › 화면에서 여덟 가지 색 중 하나를 고르며, 고른 값은 기기마다 따로입니다(`src/bridge/appIcon.js`). 색을 더하거나 빼면 iOS 의 `OhaboutAppIconPlugin`·빌드 설정과 Android 의 `OhaboutAppIconPlugin`·`activity-alias` 도 함께 고칩니다.

## 개발과 시험

```bash
cd mobile
npm ci
npm test          # 다리·보관소·푸시 등록·CSP·HTML 넣기 금지(빌드도 한 번 함)
npm run build     # dist/ (CSP 가 들어간 index.html)
npm run dev       # 브라우저로 화면만 볼 때(http://localhost:5299). 개발 화면에는 CSP 를 넣지 않고, 기기 보관소 대신 메모리를 씀
# 서버 경계까지 시험하려면 server 의 npm ci 뒤에 실행합니다
npm run test:remote-integration
```

서버는 `APP_ORIGINS` 의 출처(`capacitor://localhost`, `https://localhost`)에만 CORS 를 줍니다. 개발 화면도 `app/core/brand.mjs` 의 `PUBLIC_SITE_ORIGIN` 서버에 붙습니다. 내 개발 서버로 시험하려면 이 값을 개발 서버 주소로 바꾸고, 그 서버의 `APP_ORIGINS` 에 `http://localhost:5299` 를 더합니다(운영 서버에는 더하지 않음).

### 로그인 뒤 화면 찍기(개발용)

```bash
# server 의 npm ci 도 필요합니다(임시 방 서버를 띄움). macOS 의 Google Chrome 을 씁니다(다른 경로는 CHROME_BIN).
node scripts/ui-shot.mjs --scenes scenes.json --out ./shots [--only home,room]
```

`vite build --mode debug` 로 임시 묶음을 만들고, 임시 서버(가상 메일 `@example.invalid`)·임시 https 인증서·임시 프로필로 headless Chrome(390×844, 배율 2, 모바일 흉내)을 띄워 가입·로그인·견본 자료까지 자동으로 하고 장면(JSON, 쓰는 법은 파일 머리말)대로 눌러 png 로 저장합니다. 밝게·어둡게는 `prefers-color-scheme` 으로 흉내 냅니다. 운영 서버·운영 계정은 쓰지 않아요.

서버 주소를 바꾸는 길은 `--mode debug` 묶음에서만 열립니다(`src/bridge/debugServer.js`): 네이티브 Debug 앱이거나, 네이티브가 아닌 브라우저가 그 임시 서버와 같은 출처(포트까지)로 화면을 열었을 때만입니다. 일반 빌드(Release·TestFlight)에서는 빌드 상수가 늘 빈 값이라 평소 서버로만 붙고, 견본 자료 통로(`window.ohaboutShotSeed`)도 묶음에 남지 않습니다(`test/debug-server.test.mjs`). 디버그 묶음은 `check-release-bundle.mjs` 가 Release 에 못 들어가게 막습니다.

## iOS

Xcode 와 iOS 시뮬레이터가 필요합니다. 플러그인은 Swift Package Manager 로 들어갑니다(CocoaPods 필요 없음).

```bash
cd mobile
npm run ios:sync                      # vite build && cap sync ios
npx cap open ios                      # Xcode 로 열기(서명 팀은 자기 Apple 개발자 팀으로 바꿈)
```

명령줄로 시뮬레이터용 빌드:

```bash
cd mobile/ios/App
# 서명 없이(빌드만 확인)
xcodebuild -project App.xcodeproj -scheme App -configuration Debug -sdk iphonesimulator \
  -destination 'platform=iOS Simulator,name=iPhone 17 Pro' -derivedDataPath build CODE_SIGNING_ALLOWED=NO build
# 시뮬레이터에서 키체인까지 쓰려면 로컬 서명(-)으로. 서명 없는 앱은 키체인 권한이 없어 로그인을 저장하지 못합니다(-34018).
xcodebuild ... CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM= build
xcrun simctl install booted build/Build/Products/Debug-iphonesimulator/App.app
xcrun simctl launch booted com.ohabout.mobile
```

- 폰 알림: 프로젝트에 Push Notifications 기능(`App/App.entitlements` 의 `aps-environment`)과 AppDelegate 의 토큰 전달이 들어 있습니다. 개발 빌드는 `development`(APNs sandbox) 토큰을 받고, TestFlight·App Store 로 내보낼 때 Xcode 가 `production` 으로 바꿉니다. 서버의 `APNS_ENV` 를 받는 빌드에 맞춥니다.
- 사진 올리기: `NSPhotoLibraryUsageDescription`·`NSCameraUsageDescription` 이 Info.plist 에 있습니다.
- 최소 iOS 16.0.
- 기기에서 보이는 이름은 `Info.plist`의 `CFBundleDisplayName`입니다. 업로드할 때는 앱과 알림 확장의 `CURRENT_PROJECT_VERSION`을 함께 올립니다.

## Android

`bundleRelease`로 만든 AAB는 Google Play 에 등록한 업로드 키로 서명합니다.

JDK 21 과 Android SDK(platform 36, build-tools 36)가 필요합니다.

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home
export ANDROID_HOME=$HOME/Library/Android/sdk
cd mobile
npm run android:debug   # google-services.json 복사 → vite build → cap sync android → ./gradlew assembleDebug
# 결과: android/app/build/outputs/apk/debug/app-debug.apk
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

- **google-services.json 은 저장소에 넣지 않습니다**(`android/.gitignore`). `scripts/android-services.mjs` 가 `OHABOUT_GOOGLE_SERVICES`(파일 경로) 또는 `~/.config/ohabout/google-services.json` 을 `android/app/` 으로 복사합니다. 파일에 `com.ohabout.mobile` 앱이 없으면 멈춥니다(Firebase 콘솔에서 이 패키지 이름으로 Android 앱을 추가한 뒤 받은 파일).
- 이 파일 없이 빌드하면 폰 알림만 꺼진 앱이 됩니다(`vite.config.js` 의 `__ANDROID_PUSH__` 가 false 라 알림 등록을 부르지 않음. Firebase 설정 없이 부르면 앱이 멈춤). 파일을 넣거나 뺀 뒤에는 `vite build` 부터 다시 합니다.
- 기기 백업·옮기기에서 앱 자료를 뺍니다(`allowBackup=false`, `data_extraction_rules.xml`). 새 기기에서는 다시 로그인합니다.
- 에뮬레이터: `system-images;android-36;google_apis;arm64-v8a` 로 AVD 를 만들어 씁니다. 에뮬레이터는 Mac 의 `127.0.0.1` 을 `10.0.2.2` 로 봅니다.

## 보안에서 지키는 것

- **CSP:** 빌드한 `index.html` 에 `script-src 'self'`(외부·인라인 스크립트와 eval 금지), `default-src 'none'`, `object-src blob:`(앱이 풀어 만든 PDF 만), Trusted Types. 앱을 열 때 첫 스크립트가 `connect-src <서버> <wss 서버>` 정책을 하나 더 넣어 통신을 설정한 서버로만 묶습니다. 앱은 고정된 운영 서버에만 연결합니다.
- **HTML 을 넣지 않음:** 본문·인용·첨부 이름은 React 요소로만 그립니다(`innerHTML`·`dangerouslySetInnerHTML` 없음, `test/html.test.mjs` 가 폰 코드와 다시 쓰는 데스크톱 부품을 함께 확인). 링크는 http·https 만 앱 밖(시스템 브라우저 화면)으로 엽니다. 링크 미리보기는 없습니다.
- **기기 보관소:** 키체인 항목은 "이 기기·잠금 해제 때만"(iCloud 로 옮겨 가지 않음), Android 는 키스토어의 AES-GCM 열쇠로 잠근 SharedPreferences. 로그아웃·세션 끝(4401·401)·계정이나 열쇠 쌍이 바뀜을 알면 토큰·열쇠·대화 사본을 함께 지웁니다. 만료로 끝난 것이면 보내지 않은 글·파일과 그것을 여는 열쇠만 주인과 함께 남깁니다(`docs/mobile-design.md` 4.4).
- **대화 사본:** 방마다 최근 글 300개와 열어 본 첨부만, 보관소 열쇠로 잠가 IndexedDB 에 둡니다(첨부는 열 때만 받음, `keepFiles: 'open'`).
- **쓰던 글:** 보내지 않은 글과 붙인 파일을 보관소 열쇠로 잠가 계정마다 따로 둡니다. 멈췄을 때와 앱이 뒤로 갈 때 쓰고, 보내거나 로그아웃하면 지웁니다. 로그인이 만료되면 남겨 두었다가 같은 사람이 다시 로그인하면 돌려주고, 다른 사람이 로그인하면 지웁니다(이 폰의 계정 목록에 있는 계정이면 남김). 계정을 바꾸면 그대로 두었다가 돌아왔을 때 다시 보입니다. 나간 채널·지운 작업의 글과 30일이 지난 글, 50개를 넘는 오래된 글도 지웁니다.
- **끊겨서 보내지 못한 글:** 쓰던 글과 같은 곳에 답이 올 때까지 둡니다. 연결을 기다리던 글은 다시 이어지면 쓴 차례대로 저절로 보냅니다(앱을 다시 켠 뒤에도 이어서 보냄, 봇을 부른 글은 5분, 그 밖은 하루까지). 서버가 거절한 글은 ↻ 줄로 남습니다. 처음 보낸 번호(`clientId`)를 그대로 써서 두 번 가지 않습니다. 에이전트에게 보낸 지시는 줄 대신 입력칸의 쓰던 글로 돌려놓습니다.
- **기록:** Capacitor 기록을 끕니다(`loggingBehavior: none`). 켜면 플러그인 결과(키체인 값)가 기기 기록에 찍힙니다.
- **사람이 판단하는 열쇠 확인은 Mac 에서:** 폰은 열쇠 확인 요청을 보고 거절만 합니다. 다만 구성원 기억이 서버와 맞지 않아 멈춘 때 이어 갈지는 폰에서도 묻습니다(`TrustSheet.jsx`).
