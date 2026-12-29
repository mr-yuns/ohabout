// 서비스 봇 대화 중심 개편(2026-12-13): 탭 셋(홈·대화·설정)과 옛 탭 이름 딥 링크, 입력칸 칩(설정 화면으로 가지 않고 그 자리에서 저장),
// 글 고르기·복사, 대화로 설정(설정 카드 'settings': 플랫폼·모델·추론 강도·목적), 빈 대화의 시작 제안, 모델에 주는 설정 카드 안내.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SETTINGS_SECTIONS, TABS, settingsPatch, setupCard, setupCardsOf, starterAsks, tabTarget } from '../src/lib/serviceBots.js';
import { SETTINGS_FIELDS, cleanSetup, setupDone, setupRules, takeSetups } from '../core/serviceBotSetup.mjs';
import { cleanSettings } from '../electron/serviceBots/policy.mjs';
import { setLocale } from '../core/i18n/index.mjs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('탭은 홈·대화·설정 셋, 설정은 한 화면 안의 칸(봇 정보·연결·자동 실행·성격과 기억·기록)', () => {
  assert.deepEqual(TABS.map((x) => x.id), ['home', 'chat', 'settings']);
  assert.deepEqual(SETTINGS_SECTIONS.map((x) => x.id), ['general', 'connections', 'triggers', 'memory', 'log']);
});

test('딥 링크: 옛 탭 이름(connections·triggers·memory)은 설정 화면의 그 칸으로, 모르는 이름은 설정 › 일반', () => {
  assert.deepEqual(tabTarget('home'), { tab: 'home' });
  assert.deepEqual(tabTarget('chat'), { tab: 'chat' });
  assert.deepEqual(tabTarget('triggers'), { tab: 'settings', section: 'triggers' });
  assert.deepEqual(tabTarget('memory'), { tab: 'settings', section: 'memory' });
  assert.deepEqual(tabTarget('connections'), { tab: 'settings', section: 'connections' });
  assert.deepEqual(tabTarget('settings'), { tab: 'settings', section: 'general' });
  assert.deepEqual(tabTarget('settings', 'memory'), { tab: 'settings', section: 'memory' });
  assert.deepEqual(tabTarget('settings', 'nope'), { tab: 'settings', section: 'general' });
  // 화면이 옛 이름으로 부르는 곳(설정 카드 [설정 › 트리거에서 보기], 알림의 [설정 › 기억 열기])이 모두 이 함수를 거쳐요
  const bots = read('../src/components/ServiceBots.jsx');
  assert.match(bots, /const to = tabTarget\(t, extra\.section\)/);
  assert.match(bots, /tab === 'settings' && <ServiceBotSettingsHub /);
  const hub = read('../src/components/ServiceBotSettingsHub.jsx');
  assert.match(hub, /SETTINGS_SECTIONS\.filter\(\(s\) => opened\.includes\(s\.id\)\)\.map\(\(s\) => \(\s*<section key=\{s\.id\} hidden=\{on !== s\.id\}/, '고른 칸 하나만 보이고, 열어 본 칸은 숨겨만 둠');
  for (const c of ['ServiceBotSettings', 'SvcConnList', 'ServiceBotTriggers', 'ServiceBotMemory', 'ServiceBotLog']) assert.match(hub, new RegExp(`<${c} `), c);
  assert.match(hub, /tabTarget\(view\?\.tab \|\| 'settings', view\?\.section\)\.section/);
});

test('입력칸 칩: 플랫폼·모델·권한·결과 둘 곳은 그 자리 메뉴로 열고 바로 저장(설정 화면으로 가지 않음)', () => {
  const chat = read('../src/components/ServiceBotChat.jsx');
  const chips = read('../src/components/ServiceBotChips.jsx');
  for (const c of ['PlatformModelChip', 'PermissionChip', 'TargetChip']) assert.match(chat, new RegExp(`<${c} `), c);
  assert.doesNotMatch(chat, /<PlatformChip |<ModelChip /, '플랫폼·모델은 칩 하나(2026-12-16)');
  assert.doesNotMatch(chips, /onTab\(|onView\(|setTab\(/, '칩은 화면을 옮기지 않음');
  assert.match(chips, /saveBotPatch\(/, '칩은 봇 설정을 바로 저장');
  assert.match(chips, /<Menu anchor=\{menu\} up /, '칩 메뉴는 입력칸 위로 열림');
  // 플랫폼·모델은 채널 입력칸과 같은 두 칸 창(왼쪽 플랫폼 줄, 오른쪽 모델·추론 강도), 봇이 저장하는 추론 강도만 보여요
  assert.match(chips, /<AiOptionsPanel anchor=\{menu\}[\s\S]*?optionKeys=\{\['effort'\]\} align="left"/);
  assert.match(chips, /items: rows,\s*onPick: pickPlatform,/);
  assert.match(chips, /const rows = platformRows\(check, plat\);/);
  // 플랫폼을 바꾸면 모델·추론 강도는 그 플랫폼의 기본값으로
  assert.match(chips, /save\(\{ platform: id, model: '', effort: '' \}/);
  // [플랫폼 정하기] 알림은 설정 화면이 아니라 대화 탭의 이 칩 창을 열어요(설정 화면의 플랫폼 칸은 없앰)
  const bots = read('../src/components/ServiceBots.jsx');
  assert.match(bots, /const settingsOpener = \(go\) => \(extra\) => \(extra\?\.field === 'platform' \? go\('chat', \{ field: 'platform', jump: Date\.now\(\) \}\)/);
  assert.equal((bots.match(/settingsOpener\(/g) || []).length, 3, '목록 줄 메뉴·머리·봇 화면이 같은 길');
  assert.match(chat, /openKey=\{chipJump \|\| \(view\?\.field === 'platform' \? view\.jump \|\| 1 : 0\)\}/);
  assert.doesNotMatch(read('../src/components/ServiceBotSettings.jsx'), /setField\('platform'|useChatPlatforms/);
  // 입력칸 글 자리는 채널·에이전트와 같아요(composerDetails.test.mjs 의 .svc-in)
  assert.match(chat, /<AutoTextarea ref=\{input\} className="svc-in"/);
});

test('보낸 글·봇 답은 끌어서 고르고 복사할 수 있음(.selectable) + 글마다 [복사]', () => {
  const chat = read('../src/components/ServiceBotChat.jsx');
  assert.match(chat, /className="svc-bub selectable"/);
  assert.match(chat, /className="svc-txt msg-body selectable"/);
  assert.match(chat, /function CopyAct\(/);
  const css = read('../src/components/serviceBots.css');
  assert.match(css, /\.svc-msg-acts \{/);
  assert.match(css, /:hover > \.svc-msg-acts|:hover \.svc-msg-acts/);
});

test('설정 카드 settings: 아는 칸만 받고, 하나도 없으면 버림', () => {
  assert.deepEqual(cleanSetup({ type: 'settings', platform: 'codex', model: 'gpt-5', effort: 'high', purpose: ' CI 지켜보기 ', extra: 1 }),
    { type: 'settings', platform: 'codex', model: 'gpt-5', effort: 'high', purpose: 'CI 지켜보기' });
  assert.deepEqual(cleanSetup({ type: 'settings', effort: '' }), { type: 'settings', effort: '' }, '빈 값은 "기본으로"');
  assert.equal(cleanSetup({ type: 'settings' }), null);
  assert.equal(cleanSetup({ type: 'settings', platform: 'Codex; rm' }), null);
  assert.equal(cleanSetup({ type: 'settings', effort: 'HIGH!' }), null);
  const { text, setups } = takeSetups('알겠어요.\n<ohabout-setup>{"type":"settings","effort":"high"}</ohabout-setup>', { keep: true });
  assert.equal(text.trim(), '알겠어요.');
  assert.deepEqual(setups, [{ type: 'settings', effort: 'high' }]);
  assert.deepEqual(SETTINGS_FIELDS, ['platform', 'model', 'effort', 'purpose']);
});

test('설정 카드 settings: 이미 같은 값이면 "이미 바뀌었어요", 플랫폼을 바꾸면 모델·추론 강도는 기본으로', () => {
  assert.equal(setupDone({ type: 'settings', effort: 'high' }, { settings: { platform: 'codex', effort: 'high' } }), true);
  assert.equal(setupDone({ type: 'settings', effort: 'high' }, { settings: { platform: 'codex', effort: 'low' } }), false);
  assert.deepEqual(settingsPatch({ type: 'settings', platform: 'claude' }, { platform: 'codex', model: 'gpt-5', effort: 'high' }), { platform: 'claude', model: '', effort: '' });
  assert.deepEqual(settingsPatch({ type: 'settings', platform: 'codex', effort: 'low' }, { platform: 'codex', model: 'gpt-5' }), { platform: 'codex', effort: 'low' });
  const card = setupCard({ type: 'settings', platform: 'codex', effort: 'high' }, { settings: {} });
  assert.equal(card.kind, '에이전트 설정 바꾸기');
  assert.equal(card.tab, 'settings');
  assert.ok(card.rows.length >= 2);
  assert.equal(setupCardsOf([{ type: 'settings', effort: 'high' }], { rooms: [], people: [], extOn: false }).length, 1, '연결이 꺼져 있어도 보여요');
  // 대화 칸의 [적용]이 봇 설정을 바로 바꿔요
  assert.match(read('../src/components/ServiceBotSetup.jsx'), /saveBotPatch\(bot, settingsOf\(s, bot\)\)/);
});

test('모델에 주는 안내: 설정 화면으로 보내지 말고 카드로 제안, settings 줄과 지금 값', () => {
  const rules = setupRules({ rooms: [{ id: 5, title: '배포' }], run: { platform: 'codex', model: 'gpt-5', effort: 'high', platforms: ['codex', 'claude'] } });
  assert.match(rules, /"type":"settings"/);
  assert.match(rules, /codex/);
  assert.match(rules, /설정 화면/); // hangul-ok: 모델에 주는 안내(한국어 고정)
  assert.doesNotMatch(setupRules({}), /undefined/);
  assert.doesNotMatch(setupRules({}), /\[적용\]/, '카드에 없는 단추 이름을 알려 주지 않아요(S2B-22)');
});

test('빈 대화의 시작 제안: 연결·둔 곳·플랫폼에 따라 바뀌는 네 줄', () => {
  assert.deepEqual(starterAsks({}).map((x) => x.id), ['daily', 'hook', 'place', 'what']);
  assert.deepEqual(starterAsks({ extOn: true, places: 2, hasPlatform: false }).map((x) => x.id), ['daily', 'github', 'mention', 'platform']);
  assert.ok(starterAsks({}).every((x) => x.text && !x.text.startsWith('bots.')));
  setLocale('en');
  try { assert.ok(starterAsks({}).every((x) => !/[가-힣]/.test(x.text))); } finally { setLocale('ko'); }
});

test('추론 강도: 봇 설정에 저장되고 실행으로 넘어감', () => {
  assert.equal(cleanSettings({ platform: 'codex', effort: 'medium' }).effort, 'medium');
  assert.match(read('../electron/serviceBots/execute.mjs'), /const tuned = effort \? \{ effort \} : \{\}/);
  assert.match(read('../electron/serviceBots/runner.mjs'), /effort: settings\.effort/);
});
