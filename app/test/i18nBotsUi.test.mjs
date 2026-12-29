// 서비스 봇 화면(Mac): svcText 가 core 의 한국어 글과 같은 한국어를 내고(ko 동일성), 영어로는 한글 없이 읽히는지,
// 규칙 칸·기다리는 PR 같은 화면 조각이 두 언어로 그려지는지 확인한다. i18nSettingsUi.test.mjs 와 같은 방식(esbuild + renderToStaticMarkup).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { FAIL_TEXT, CONN_STATUS } from '../core/serviceBotText.mjs';
import { GH_GROUPS as C_GH, GH_PERMISSION_CHIPS, ghRuleSentence as cGh } from '../core/hookPresets/github.mjs';
import { GL_GROUPS as C_GL } from '../core/hookPresets/gitlab.mjs';
import { JIRA_GROUPS as C_JIRA } from '../core/hookPresets/jira.mjs';
import { hourText as cHour, autoScheduleText as cAuto } from '../core/serviceBotAuto.mjs';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-i18n-bots-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, [
  `export { I18nProvider } from ${JSON.stringify(src('lib/i18n.jsx'))};`,
  `export * as svcText from ${JSON.stringify(src('lib/svcText.js'))};`,
  `export * as sb from ${JSON.stringify(src('lib/serviceBots.js'))};`,
  `export { GithubRuleFields, GithubWaiting } from ${JSON.stringify(src('components/ServiceBotGithub.jsx'))};`,
  `export { JiraRuleFields } from ${JSON.stringify(src('components/ServiceBotJira.jsx'))};`,
  `export { SlackRuleFields } from ${JSON.stringify(src('components/ServiceBotSlack.jsx'))};`,
  `export { GmailRuleFields, CalendarRuleFields } from ${JSON.stringify(src('components/ServiceBotGoogle.jsx'))};`,
  `export { default as ServiceBots, BotList } from ${JSON.stringify(src('components/ServiceBots.jsx'))};`,
  `export { default as ServiceBotHome } from ${JSON.stringify(src('components/ServiceBotHome.jsx'))};`,
  `export { default as ServiceBotTriggers } from ${JSON.stringify(src('components/ServiceBotTriggers.jsx'))};`,
  `export { default as ServiceBotSettings } from ${JSON.stringify(src('components/ServiceBotSettings.jsx'))};`,
  `export { default as SvcConnList } from ${JSON.stringify(src('components/SvcConnList.jsx'))};`,
  `export { UpkeepDiff } from ${JSON.stringify(src('components/ServiceBotAuto.jsx'))};`,
  `export { setLocale } from ${JSON.stringify(new URL('../core/i18n/index.mjs', import.meta.url).pathname)};`,
].join('\n'));
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
const m = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');

const noHangul = (text, what) => assert.deepEqual(String(text).match(/.{0,30}[가-힣]+.{0,20}/g), null, what);
const withLocale = (locale, fn) => { m.setLocale(locale); try { return fn(); } finally { m.setLocale('ko'); } };
const draw = (locale, Comp, props = {}) => withLocale(locale, () => renderToStaticMarkup(React.createElement(m.I18nProvider, { locale }, React.createElement(Comp, props))));

test('ko: svcText 는 core 의 한국어 글과 같다', () => {
  const T = m.svcText;
  for (const code of Object.keys(FAIL_TEXT)) assert.equal(T.failText(code), FAIL_TEXT[code], `fail ${code}`);
  for (const id of Object.keys(CONN_STATUS)) assert.equal(T.connStatusOf(id).label, CONN_STATUS[id].label, `conn ${id}`);
  for (const [mine, core] of [[T.GH_GROUPS, C_GH], [T.GL_GROUPS, C_GL], [T.JIRA_GROUPS, C_JIRA]]) {
    assert.deepEqual(mine.map((g) => [g.id, g.label]), core.map((g) => [g.id, g.label]));
  }
  assert.deepEqual(T.ghPermissionChips(), GH_PERMISSION_CHIPS);
  for (const [h, mi] of [[0, 0], [3, 0], [12, 5], [15, 30], [23, 59]]) assert.equal(T.hourText(h, mi), cHour(h, mi), `hour ${h}:${mi}`);
  const rule = { groups: ['new', 'comment'], repos: ['a/b'], branches: [], labels: [], excludeDrafts: true, skipOwn: true, anyone: false, reviewMine: false, mine: false };
  assert.equal(T.ghRuleSentence(rule, { room: '개발', action: 'ai' }), cGh(rule, { room: '개발', action: 'ai' }));
});

test('en: svcText 는 한글 없이 읽힌다', () => withLocale('en', () => {
  const T = m.svcText;
  for (const code of Object.keys(FAIL_TEXT)) noHangul(T.failText(code), `fail ${code}`);
  for (const id of Object.keys(CONN_STATUS)) noHangul(T.connStatusOf(id).label, `conn ${id}`);
  for (const g of [...T.GH_GROUPS, ...T.GL_GROUPS, ...T.JIRA_GROUPS]) noHangul(g.label, `group ${g.id}`);
  noHangul(T.ghPermissionChips().join('|'), 'perm chips');
  assert.equal(T.hourText(15, 30), '3:30 PM');
  assert.equal(T.hourText(0, 0), '12:00 AM');
  noHangul(T.ghRuleSentence({ groups: ['new'], repos: [], branches: [], labels: [], excludeDrafts: true, skipOwn: true, anyone: false, reviewMine: false, mine: false }, { room: 'dev', action: 'ai' }), 'gh sentence');
  noHangul(T.autoScheduleText('lookaround', { every: 4, from: 8, to: 20, days: 'weekdays', tz: 'Asia/Seoul' }), 'look schedule');
}));

test('en: 규칙 칸·기다리는 PR·바뀐 곳은 영어로 그려지고 ko 는 한글이다', () => {
  const gh = { groups: [], repos: [], branches: [], labels: [], excludeDrafts: true, skipOwn: true, anyone: false, reviewMine: false, mine: false };
  const cases = [
    [m.GithubRuleFields, { rule: gh, setRule() {}, scopes: ['a/b'], slug: 'ohabout-bot', handle: 'ci-guard' }],
    [m.GithubRuleFields, { rule: gh, setRule() {}, scopes: [], handle: 'ci-guard', provider: 'gitlab' }],
    [m.JiraRuleFields, { rule: { groups: ['status', 'label'], projects: [], statuses: [], issueTypes: [], labels: [], skipOwn: true }, setRule() {}, scopes: ['ABC'], prefix: '/ohabout', handle: 'ci-guard' }],
    [m.SlackRuleFields, { rule: { channels: [], words: [], people: [], threads: false, skipOwn: true }, setRule() {}, channels: [{ id: 'C1', name: 'dev' }], handle: 'ci-guard' }],
    [m.GmailRuleFields, { rule: { query: '', labels: ['INBOX'], skipOwn: true }, setRule() {}, labels: [{ id: 'INBOX', name: 'INBOX' }] }],
    [m.CalendarRuleFields, { rule: { calendars: ['primary'], soon: true, minutes: 10, invites: false, attendeesOnly: false, acceptedOnly: false, onlineOnly: false, skipOwn: true }, setRule() {}, calendars: [] }],
    [m.GithubWaiting, { waiting: [{ provider: 'gitlab', repo: 'g/p', number: 3, title: 'Fix', url: 'https://x.test', reason: 'ci_failed', since: '2026-12-01T00:00:00Z' }, { repo: 'a/b', number: 4, title: 'Add', url: 'https://x.test', reason: 'review' }], now: Date.parse('2026-12-02T00:00:00Z') }],
    [m.UpkeepDiff, { u: { lines: [{ t: '+', s: 'a' }], added: 3, removed: 1 } }],
  ];
  for (const [Comp, props] of cases) {
    const en = draw('en', Comp, props);
    assert.ok(en.length > 20, `${Comp.name} rendered`);
    noHangul(en, `${Comp.name} en`);
    assert.match(draw('ko', Comp, props), /[가-힣]/, `${Comp.name} ko`);
  }
});

test('ko 조사: 라틴 이름이 붙은 글도 받침을 맞춘다', () => {
  withLocale('ko', () => {
    const T = m.svcText;
    for (const room of ['CI', 'Bot', 'dev', 'Kim']) {
      const s = T.ghRuleSentence({ groups: ['new'], repos: [], branches: [], labels: [], excludeDrafts: true, skipOwn: true, anyone: false, reviewMine: false, mine: false }, { room, action: 'ai' });
      assert.equal(s, cGh({ groups: ['new'], repos: [], branches: [], labels: [], excludeDrafts: true, skipOwn: true, anyone: false, reviewMine: false, mine: false }, { room, action: 'ai' }), room);
    }
  });
});

// ---- 주 화면(자료가 있는 줄): ko 는 원문 그대로, en 은 한글 없이 ----
const NOW = Date.parse('2026-12-02T09:00:00Z');
const bot = { id: 7, name: 'CI Guard', handle: 'ci-guard', state: 'on', thisMac: true, mine: true, ownerName: 'Mina', places: [{ roomId: 1, roomName: 'dev' }], permission: 'ask', whoCanAsk: 'owner', whoList: [], purpose: 'Watch CI', ai: 'claude', platform: 'claude', maxRuns: 2, canAsk: true, version: 1 };
const trigs = [
  { id: 1, kind: 'schedule', state: 'on', schedule: { every: 'weekdays', time: '09:00', tz: 'Asia/Seoul' }, instructions: 'Daily', nextAt: '2026-12-03T00:00:00Z' },
  { id: 2, kind: 'webhook', preset: 'github', state: 'on', filter: { events: ['workflow_run.failed'] }, instructions: 'Fix', hook: { url: 'https://x.test/h/1', secret: '' } },
  { id: 3, kind: 'webhook', preset: 'slack', state: 'on', events: { channels: ['C1'], words: ['배포'], threads: false, skipOwn: true }, instructions: 'x' },
];
const svc = {
  bots: [bot], triggers: { 7: trigs }, runs: { 7: [{ id: 1, kind: 'schedule', state: 'done', at: '2026-12-01T09:00:00Z', summary: { text: 'ok' } }] }, active: [], asks: [], extAsks: [], connections: [], error: '',
  askCount: () => 0, loadBot: async () => {}, reloadBot: async () => {}, reload: async () => {}, needMe: () => 0, changed: 0, setBot() {}, resend() {}, resent: {},
};
const common = { svc, bot, roomTitle: () => 'dev', onTab() {}, onToast() {}, now: NOW, user: { id: 1, name: 'Mina' } };
const pair = (Comp, props, check) => {
  const ko = draw('ko', Comp, props);
  const en = draw('en', Comp, props);
  noHangul(en, `${Comp.name} en`);
  check?.({ ko, en });
  return { ko, en };
};

test('서비스 봇 목록·홈·트리거·설정·연결 카드: ko 원문, en 한글 없음', () => {
  const list = pair(m.BotList, { svc, sel: 7, onSel() {}, onCreate() {}, roomTitle: () => 'dev', hidden: false, resize: null, now: NOW, toast() {} });
  assert.match(list.ko, /CI Guard/);
  for (const x of ['서비스 봇', '새 서비스 봇', '다음 실행 ']) assert.ok(list.ko.includes(x), x);
  assert.ok(!list.ko.includes('내 봇'), '목록은 묶음 이름 없이 하나(r3 D6)');
  assert.ok(!list.ko.includes('템플릿에서 만들기'), '새 서비스 봇 입구는 목록 머리 + 하나(템플릿은 만들기 창 안, U-052)');
  for (const x of ['New service bot', 'Next: ']) assert.ok(list.en.includes(x), x);
  pair(m.ServiceBotHome, common, ({ ko, en }) => {
    for (const x of ['최근 결과', '스스로 하는 일', '자동 실행 수정', '여기에만 남겨요']) assert.ok(ko.includes(x), x);
    for (const x of ['Recent results', 'What it does on its own', 'Edit automations', 'Stays here only']) assert.ok(en.includes(x), x);
  });
  // 불러오는 중(LoadingText)도 언어를 따라간다
  pair(m.ServiceBotHome, { ...common, svc: { ...svc, runs: {} } }, ({ ko, en }) => { assert.ok(ko.includes('불러오는 중')); assert.ok(en.includes('Loading')); });
  pair(m.BotList, { svc: { ...svc, bots: null }, sel: null, onSel() {}, onCreate() {}, roomTitle: () => 'dev', hidden: false, resize: null, now: NOW, toast() {} }, ({ ko, en }) => { assert.ok(ko.includes('불러오는 중')); assert.ok(en.includes('Loading')); });
  pair(m.ServiceBotTriggers, { ...common, view: null }, ({ ko, en }) => {
    // 몇 개 안 되면 거르기·검색·정렬 없이 [자동 실행 더하기] 하나(r3 D6). 봇이 알아서 하는 일도 같은 화면에(시안 17)
    assert.doesNotMatch(ko, /svc-filters|자동 실행 검색/);
    for (const x of ['자동 실행 더하기', '봇이 알아서 하는 일', '할 일을 스스로 찾아 제안하기', '밤마다 기억 정리하기']) assert.ok(ko.includes(x), x);
    assert.match(en, /Add automation/);
    assert.doesNotMatch(ko, /트리거/, '화면에서는 자동 실행이라고 불러요(결정 23)');
  });
  pair(m.ServiceBotSettings, common, ({ ko, en }) => {
    // 일할 AI·승인 방식도 설정에서 볼 수 있어요(결정 66). [저장] 단추는 없어요(결정 35)
    for (const x of ['일할 AI', '승인 방식', '부를 수 있는 사람', '밖으로 답하기 전에 나에게 먼저 보여 주기']) assert.ok(ko.includes(x), x);
    for (const x of ['Runs with', 'Approval mode', 'Who can call it', 'Show me replies before']) assert.ok(en.includes(x), x);
    assert.doesNotMatch(ko, />저장</);
  });
  pair(m.SvcConnList, common, ({ ko, en }) => { assert.match(ko, /연결한 것.*웹훅.*주소 2개/); assert.match(en, /Webhooks.*2 addresses/); });
});

test('en 설정 탭: 권한 설명(PERMISSIONS sub)이 영어로 바뀐다(언어를 바꿔도 값이 얼어붙지 않음)', () => {
  withLocale('ko', () => assert.match(m.sb.PERMISSIONS[0].sub, /[가-힣]/));
  withLocale('en', () => { for (const p of m.sb.PERMISSIONS) noHangul(`${p.label} ${p.sub}`, p.id); });
  withLocale('en', () => { for (const w of m.sb.WHO) noHangul(`${w.label} ${w.sub || ''}`, w.id); });
});

test('ko 원문: Slack 규칙 문장과 단어 따옴표는 core 와 같다', () => {
  withLocale('ko', () => {
    const rule = { channels: [], words: ['배포', '장애'], people: [], threads: false, skipOwn: true };
    assert.match(m.svcText.slackRuleSentence(rule, { room: 'dev', action: 'ai' }), /선택한 채널에 ‘배포’·‘장애’ 낱말이 든 새 메시지가 오면/);
    assert.equal(m.svcText.connStatusOf('ok').label, CONN_STATUS.ok.label);
  });
  withLocale('en', () => noHangul(m.svcText.slackRuleSentence({ channels: [], words: ['x', 'y'], people: [], threads: false, skipOwn: true }, { room: 'dev', action: 'ai' }), 'slack en'));
});

test('ko 원문: 설정 카드 Slack 낱말은 따옴표로 감싸고 복사 알림은 받침에 맞춘 조사', async () => {
  const { createI18n } = await import('../core/i18n/index.mjs');
  const ko = createI18n('ko').t;
  const en = createI18n('en').t;
  assert.equal(ko('bots.setup.slack.words', { words: '배포' }), '채널 새 메시지 · ‘배포’ 낱말이 든 메시지');
  assert.equal(ko('bots.setup.slack.words', { words: ['a', 'b'].join('’·‘') }), '채널 새 메시지 · ‘a’·‘b’ 낱말이 든 메시지');
  assert.equal(ko('bots.svcAcc.nameAsk', { who: '배포' }), '배포를 삭제할까요?');
  assert.equal(ko('bots.svcAcc.nameAsk', { who: '서준' }), '서준을 삭제할까요?');
  assert.equal(ko('bots.rule.scope.channels'), '선택한 채널');
  noHangul(en('bots.setup.slack.words', { words: 'deploy' }), 'en words');
  assert.match(en('bots.setup.slack.words', { words: 'deploy' }), /'deploy'/);
});
