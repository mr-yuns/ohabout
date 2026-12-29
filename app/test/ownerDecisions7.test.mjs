// 7차 소유자 결정 지킴(Mac): 로그인·가입·시작 화면은 앱 안과 같은 흰 단색 바탕(오로라 없음).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');

test('로그인·가입·시작 화면 바탕은 앱 안과 같은 단색(--tray), 오로라 부품·빛 덩어리 없음', () => {
  const auth = src('src/components/Auth.jsx');
  assert.doesNotMatch(auth, /<Aurora\b|\bAurora\b/);
  const css = strip(src('src/auth.css'));
  assert.doesNotMatch(css, /aurora/);
  assert.match(css, /\.auth\.au-shell \{ height: 100%; box-sizing: border-box; background: var\(--tray\); overflow: hidden; \}/);
  assert.match(css, /\.auth\.au-boot \{ height: 100%; background: var\(--tray\); box-sizing: border-box; \}/);
  // 흰 바탕 위에서도 묻히지 않게: 소개 판·폼 판은 가는 테두리와 그림자가 있는 유리 판 그대로
  assert.match(auth, /<GlassPanel as="main" tier="strong" className="au-main no-drag rise"/);
  assert.match(strip(src('src/ui/glass.css')), /\.glass-panel \{\n\s+border: 1px solid var\(--rim\);[^}]*box-shadow: var\(--hi\), var\(--shadow-glass\);/);
});

test('목록·검색 창 아래 키보드 안내 글 없음(@·/ 목록, 에이전트 명령·이전 요청·파일 목록, ⌘K 검색, ⌘P 작업 이동, 구슬 경주 창)', () => {
  const files = ['src/components/MentionList.jsx', 'src/components/Composer.jsx', 'src/components/AiChat.jsx', 'src/dialogs/SearchPalette.jsx', 'src/dialogs/SessionSwitcher.jsx', 'src/components/MarbleWindow.jsx'];
  for (const f of files) assert.doesNotMatch(src(f), /mention-foot|palette-act|footSelect|footMention|commandsFoot|histFoot|filesFoot|search\.move|switcher\.move|switcher\.open'|keysFast|keysClose/, f);
  assert.doesNotMatch(src('src/styles.css'), /\.mention-foot/);
  // ⌘P 창 아래는 ⌘↵ 칩이 붙은 단추 둘만(단추 위 칩은 그대로)
  const sw = src('src/dialogs/SessionSwitcher.jsx');
  assert.match(sw, /<div className="palette-foot switch-foot">\n\s+<button type="button" disabled=\{!canSplit\}[^\n]*<kbd>⌘↵<\/kbd>[^\n]*\n\s+<button type="button" disabled=\{!canSplit\}[^\n]*<kbd>⌘⇧↵<\/kbd>[^\n]*\n\s+<\/div>/);
  // 키보드 동작은 그대로
  assert.match(src('src/components/Composer.jsx'), /if \(e\.key === 'Enter' && e\.shiftKey && !threadMode\)/);
  assert.match(src('src/components/AiChat.jsx'), /e\.ctrlKey && e\.code === 'KeyR'/);
});

test('숨은 기능의 키 안내는 가장 가까운 단추·입력칸의 말풍선으로 옮김', async () => {
  const { default: ko } = await import('../core/i18n/ko/index.mjs');
  const { default: en } = await import('../core/i18n/en/index.mjs');
  // Shift+Enter 질문하기 → [사람에게 질문] 단추 말풍선
  assert.match(src('src/components/Composer.jsx'), /<ToolIcon fold label=\{t\('composer\.askPerson'\)\} tip=\{t\('composer\.askPersonTip'\)\}/);
  assert.match(ko.composer.askPersonTip, /Shift\+Enter/);
  assert.match(en.composer.askPersonTip, /Shift\+Enter/);
  // ⌃R 다음 → 이전 요청 검색칸 말풍선
  assert.match(src('src/components/AiChat.jsx'), /aria-label=\{t\('ai\.chat\.histSearch'\)\} title=\{t\('ai\.chat\.histNextTip'\)\}/);
  assert.match(ko.ai.chat.histNextTip, /⌃R/);
  assert.match(en.ai.chat.histNextTip, /⌃R/);
  // 구슬 경주 1·2·4·Space → 빠르기 고르기 말풍선
  assert.match(src('src/components/MarbleWindow.jsx'), /<SpeedPicker value=\{play\.speed\} onChange=\{\(n\) => play\.setSpeed\(n\)\} title=\{t\('games\.winUi\.speedKeysTip'\)\} \/>/);
  assert.match(src('src/components/GameSpeed.jsx'), /aria-label=\{t\('games\.speed\.label'\)\} title=\{title\}>/);
  for (const d of [ko, en]) assert.match(d.games.winUi.speedKeysTip, /1.*2.*4.*Space/);
});

test('서버가 http:// 일 때 경고는 보안 말 없이 주소 모양으로 알려요(ko·en, 서버 사전 사본도 같음)', async () => {
  const { default: ko } = await import('../core/i18n/ko/index.mjs');
  const { default: en } = await import('../core/i18n/en/index.mjs');
  for (const text of [ko.server.health.no_tls, ko.settings.server.noTls]) {
    assert.match(text, /https:\/\/가 아닌 http:\/\/로 시작해요/);
    assert.doesNotMatch(text, /보안|암호/);
  }
  for (const text of [en.server.health.no_tls, en.settings.server.noTls]) {
    assert.match(text, /starts with http:\/\/, not https:\/\//);
    assert.doesNotMatch(text, /secur|encrypt/i);
  }
  assert.equal(src('core/i18n/ko/server.mjs'), fs.readFileSync(new URL('../../server/src/i18n/ko/server.mjs', import.meta.url), 'utf8'));
});

test('알림 시간 이름은 처음 설정과 설정 › 알림에서 같은 이름(같은 값 notifyHours.mode = daily)', async () => {
  const { default: ko } = await import('../core/i18n/ko/index.mjs');
  const { default: en } = await import('../core/i18n/en/index.mjs');
  for (const d of [ko, en]) {
    assert.equal(d.onboarding.notify.hours.daily, d.settings.notify.daily);
    assert.equal(d.onboarding.notify.hoursText.daily, d.settings.notify.daily);
  }
  assert.equal(ko.onboarding.notify.hours.daily, '매일 정한 시간에만'); // '항상'과 '매일'이 같은 말로 읽히던 것(DP-102)
  for (const d of [ko, en]) assert.deepEqual([d.onboarding.notify.hours.off, d.onboarding.notify.hours.weekdays], [d.settings.notify.always, d.settings.notify.weekdays]);
  // 같은 선택지: 처음 설정도 설정 › 알림과 같은 notifyHours.mode 'daily' 를 저장
  assert.match(src('src/components/Onboarding.jsx'), /const HOURS = \['off', 'weekdays', 'daily'\];/);
  assert.match(src('src/components/Onboarding.jsx'), /onPrefs\?\.\(\{ notifyHours: \{ mode, start:/);
  assert.match(src('src/dialogs/Settings.jsx'), /\{ value: 'daily', label: t\('settings\.notify\.daily'\) \}/);
});

test('처음 설정 마지막 "이것만 알면 돼요": ⌘K·⌘N 단축키 글 없이 그림과 하는 일만, 누르는 타일처럼 보이지 않게 테두리 없는 글 줄(DM-40)', () => {
  const ob = src('src/components/Onboarding.jsx');
  const keys = ob.slice(ob.indexOf('<ul className="ob-keys">'), ob.indexOf('</ul>', ob.indexOf('<ul className="ob-keys">')));
  assert.doesNotMatch(keys, /⌘/);
  for (const k of ['keyK', 'keyN', 'keyAt']) assert.match(keys, new RegExp(`'${k}'`));
  const css = strip(src('src/onboarding.css'));
  assert.match(css, /\.ob \.ob-keys \{ list-style: none;[^}]*display: flex; flex-wrap: wrap;/);
  assert.doesNotMatch(css.match(/\.ob \.ob-keys \{[^}]*\}/)[0], /border|background/);
});

test('설정 › 화면 › 밝기 타일 세 칸은 같은 너비, 좁은 창(1100px 이하)에서는 미리보기가 아래로 가서 타일 줄이 왼쪽 칸 전체를 씀', () => {
  const css = strip(src('src/settingsPage.css'));
  assert.match(css, /\.set-ttiles\.set-modes \{ grid-template-columns: repeat\(3, minmax\(0, 1fr\)\); \}/);
  assert.match(css, /\.set-ttiles\.set-modes \.set-ttile \{ white-space: nowrap; \}/);
  assert.doesNotMatch(css, /minmax\(max-content, 1fr\)/);
  assert.match(css, /@container settings \(max-width: 1076px\) \{ \.set-look \{ grid-template-columns: minmax\(0, 1fr\); \} \.set-look-pv \{ position: static; \} \}/);
  // 글자 크기·안쪽 여백은 그대로(본문 작은 글자 이상)
  assert.match(css, /\.set-ttile \{ border: 1px solid var\(--line\); border-radius: var\(--r-ctl\); padding: 8px 8px 8px;[^}]*font-size: var\(--fs-ui\);/);
});

test('처음 설정 창 오른쪽 미리보기 칸도 강조색 번짐 없이 앱 바탕과 같은 단색', () => {
  const css = strip(src('src/onboarding.css'));
  assert.match(css, /\.ob-right \{ background: var\(--tray\); border-left: 1px solid var\(--line\);/);
});
