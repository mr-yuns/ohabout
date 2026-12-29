// 화면 다듬기: 서비스 봇 템플릿 카드 줄바꿈, 로그인 화면·저장된 계정의 서버 주소, 큰 창 로그인 배치
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');

test('새 서비스 봇 템플릿 카드: 아이콘·이름 한 줄, 칩은 늘 다음 줄이라 이름이 칩에 밀려 세로로 쌓이지 않아요', () => {
  const css = strip(read('src/components/serviceBots.css'));
  const rule = (sel) => (css.match(new RegExp(`${sel.replace(/[.]/g, '\\.')}\\s*\\{([^}]*)\\}`, 'g')) || []).join('\n');
  assert.match(rule('.svc-tmpl.sm'), /display:\s*grid/);
  assert.match(rule('.svc-tmpl.sm'), /grid-template-columns:\s*auto minmax\(0,\s*1fr\)/);
  assert.match(rule('.svc-tmpl.sm .svc-chip'), /grid-column:\s*1 \/ -1/);
  assert.doesNotMatch(rule('.svc-tmpl.sm b'), /flex:\s*1/, '이름이 남는 폭만 받아 0까지 줄어들지 않게');
});

test('로그인 화면 왼쪽 아래에 서버 주소 줄이 없어요', () => {
  const auth = read('src/components/Auth.jsx');
  assert.doesNotMatch(auth, /au-bfoot/);
  assert.doesNotMatch(strip(read('src/auth.css')), /\.au-bfoot\b/);
});

test('저장된 계정 목록(계정 바꾸기)은 모든 계정이 같은 서버면 서버 주소를 보이지 않아요. 설정에는 저장된 계정·계정 추가·의견 보내기 줄이 없어요', () => {
  const settings = read('src/dialogs/Settings.jsx');
  assert.doesNotMatch(settings, /SavedAccountsRow|manyServers|onSwitchAccount|onAccounts|nav\.rail\.(addAccount|manageAccounts)/);
  // 의견 보내기도 내 메뉴 한 곳에만(설정에는 받은 의견 관리 탭만, 점검 Mac 설정 020)
  assert.doesNotMatch(settings, /onFeedback|FeedbackDialog|nav\.rail\.feedback/);
  const auth = read('src/components/Auth.jsx');
  assert.match(auth, /const serversOf = \(list\) => new Set\(list\.map\(\(a\) => hostOf\(a\.serverUrl\)\)\)\.size;/);
  assert.equal(auth.split(/const manyServers = serversOf\((?:list|all)\) > 1;/).length, 3, '계정 바꾸기와 로그인 화면이 같은 규칙');
  assert.equal(auth.split('{manyServers && <ServerLine url={a.serverUrl} />}').length, 3);
});

test('큰 창 로그인: 카드는 세로 가운데, 소개 면은 창에 맞춰 넓어지고 기본 창 크기 규칙은 그대로예요', () => {
  const css = strip(read('src/auth.css'));
  assert.match(css, /@container auth \(min-height: 792px\) \{[^@]*\.au-main > \.au-card \{ margin-top: auto; \}[^@]*\.au-main > \.au-links \{ margin-top: auto; \}/);
  assert.match(css, /@container auth \(min-width: 1408px\) \{ \.au-brand\.glass-panel \{ padding-inline: 44px; \} \}/);
  assert.match(css, /\.auth\.au-shell \{ display: grid; grid-template-columns: minmax\(0, 432px\) minmax\(0, 1fr\);/, '기본 틀은 그대로');
});

test('왼쪽 막대 배지는 유리 막대 가장자리에 닿거나 넘지 않게 단추 안쪽에 둬요', () => {
  const css = strip(read('src/shell.css'));
  assert.match(css, /\.rail \.rail-badge \{ right: 0; \}/);
});

test('큰 창에서 찾기 창·AI에게 묻기 창은 창 높이에 맞춰 길어져요', () => {
  assert.match(strip(read('src/shell.css')), /\.overlay\.top\.pinned > \.palette \{ max-height: min\(max\(504px, 60vh\), calc\(100% - 16px\)\); \}/);
  assert.match(strip(read('src/ask.css')), /\.overlay\.top\.pinned > \.palette\.ask-panel \{ max-height: min\(max\(640px, 72vh\), calc\(100% - 16px\)\); \}/);
});
