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
import { GOOGLE_STEPS as C_STEPS, GOOGLE_MODES as C_MODES } from '../core/googleSteps.mjs';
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
  assert.deepEqual(T.GOOGLE_STEPS.map((s) => [s.id, s.title, s.short, s.body]), C_STEPS.map((s) => [s.id, s.title, s.short, s.body]));
  assert.deepEqual(T.GOOGLE_MODES.map((x) => [x.id, x.label, x.desc]), C_MODES.map((x) => [x.id, x.label, x.desc]));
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
  for (const s of T.GOOGLE_STEPS) noHangul([s.title, s.short, s.body, ...s.links('proj-1').map((l) => l.label)].join('|'), `step ${s.id}`);
  for (const x of T.GOOGLE_MODES) noHangul(`${x.label}${x.desc}`, `mode ${x.id}`);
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

test('ko 조사: 봇 이름이 라틴 글자여도 을/를·이/가 짝을 겹치지 않고 붙인다', async () => {
  const { createI18n } = await import('../core/i18n/index.mjs');
  const { t } = createI18n('ko');
  for (const name of ['CI', 'Bot', 'Kim', '배포', '릴리스 봇']) {
    for (const key of ['bots.toast.running', 'bots.svcSl.made']) {
      const s = t(key, { name });
      assert.doesNotMatch(s, /\(를\)|\(을\)|\(가\)|\(이\)/, `${key} ${name}`);
      assert.match(s, new RegExp(`${name}’[을를]`), `${key} ${name}`);
    }
  }
  assert.doesNotMatch(t('bots.svcGl.copied', { label: 'URL' }), /\(를\)/);
});
