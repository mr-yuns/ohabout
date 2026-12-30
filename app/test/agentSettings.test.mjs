// 설정 › 에이전트(2026-12-16 소유자): "에이전트 연결" → "에이전트", 안에 보기 방식과 연결. 보기 방식은 화면 설정이 아니라 여기(Mac·폰 같음).
// 폰 에이전트 목록의 둘째 줄은 고른 모델이 아니라 플랫폼 이름(다른 줄과 같은 말).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('메뉴 이름은 에이전트(en Agents), 옛 경로 이름 "설정 › 에이전트 연결"이 남지 않음', async () => {
  const ko = (await import('../core/i18n/ko/settings.mjs')).default;
  const en = (await import('../core/i18n/en/settings.mjs')).default;
  assert.equal((ko.settings || ko).nav.ai, '에이전트');
  assert.equal((en.settings || en).nav.ai, 'Agents');
  for (const l of ['ko', 'en']) {
    for (const f of readdirSync(new URL(`../core/i18n/${l}/`, import.meta.url))) {
      const s = read(`../core/i18n/${l}/${f}`);
      assert.doesNotMatch(s, /설정 › 에이전트 연결|Settings › Agent connections/, `${l}/${f}`);
    }
  }
});

test('Mac 설정 › 에이전트: 기본값 묶음에 보기 방식(간단히·자세히, 대화의 ⌃O 와 같은 값)', () => {
  const s = read('../src/dialogs/Settings.jsx');
  assert.match(s, /<SetTitle title=\{t\('ai\.view\.title'\)\} \/>\s*<Seg cols=\{VIEW_MODES\.length\} aria-label=\{t\('ai\.view\.title'\)\} value=\{aiView\} onChange=\{\(m\) => setAiView\(m\)\}/);
  assert.match(s, /import \{ setAiView, useAiView \} from '\.\.\/lib\/aiView\.js';/);
});

test('폰: 보기 방식·전송 동의는 설정 › 에이전트 안에, 작업 줄은 플랫폼 이름', () => {
  const me = read('../../mobile/src/ui/Me.jsx');
  const display = me.slice(me.indexOf('export function DisplayPage('), me.indexOf('export function LanguagePage('));
  assert.doesNotMatch(display, /useAiView|mobile\.me\.aiView/);
  const conn = read('../../mobile/src/ui/AgentConnections.jsx');
  assert.match(conn, /export function AiViewSection\(\)/);
  // 에이전트 전송 동의도 설정 › 에이전트 안으로(Mac 은 이미 같은 화면의 묶음): 설정 목록에는 줄이 없고, 에이전트 화면에서 자세한 화면으로
  assert.doesNotMatch(me, /title=\{t\('composer\.consent\.heading'\)\} onClick=\{\(\) => onGo\('settings\.aiPermissions'\)\}/);
  assert.match(conn, /<NavRow icon="Shield" tone="mono" title=\{t\('composer\.consent\.heading'\)\} onClick=\{onConsent\} \/>/);
  assert.match(read('../../mobile/src/ui/routes.jsx'), /'settings\.agents': \(p, c\) => <AgentConnectionsPage room=\{c\.room\} user=\{c\.user\} shared=\{c\.shared\} toast=\{c\.toast\} onBack=\{c\.back\} onConsent=\{\(\) => c\.go\('settings\.aiPermissions'\)\} \/>/);
  // 기본 플랫폼도 설정 › 에이전트 맨 위(PH-028, Mac 과 같은 차례): 예전 설정 › 봇 자리에는 없음
  assert.match(conn, /\{room \? <DefaultPlatformSection room=\{room\} user=\{user\} shared=\{shared\} toast=\{toast\} pullRef=\{platform\} \/> : null\}\s*<AiViewSection \/>/);
  const bot = me.slice(me.indexOf('export function BotPage('));
  assert.doesNotMatch(bot.slice(0, bot.indexOf('\nexport function ', 1)), /<DefaultPlatformSection/);
  // Mac 은 에이전트 연결 목록 끝에 묻혀 있던 것을 '개인정보와 안전'의 제 탭으로(2026-12-23 확정 시안 07·15)
  assert.match(read('../src/dialogs/Settings.jsx'), /\{ id: 'consent', group: 'privacy', label: t\('settings\.nav\.consent'\)/);
  assert.match(read('../src/dialogs/Settings.jsx'), /\{tab === 'consent' && <>[^\n]*<BotConsentSettings rooms=\{rooms\} heading=\{false\} \/>/);
  const home = read('../../mobile/src/ui/HomeAi.jsx');
  assert.match(home, /const platformLabel = String\(aiName\(r\.ai\)\)/);
  assert.doesNotMatch(home, /r\.model \|\| aiName/);
});
