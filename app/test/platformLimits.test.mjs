// Claude·Codex 밖 플랫폼의 사용 한도(Antigravity `agy usage --json`): 출력 읽기, CLI 부르는 모양, 못 읽을 때, Mac 화면 연결.
// 실제 CLI·실제 계정 파일은 쓰지 않아요(견본 출력만).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { agyLimits, platformLimitReaders, runJson } from '../electron/ai/platformLimits.mjs';
import { setLocale } from '../core/i18n/index.mjs';

// `agy usage --json` 견본(1.5.x 의 모양, 계정 정보는 없음)
const AGY = {
  conversation_id: '', status: 'SUCCESS', response: 'Gemini Models\tWeekly Limit Remaining\t87%\t2026-12-13T22:07:51Z\n',
  usage: { input_tokens: 0, output_tokens: 0 },
  command: { name: 'usage', data: { description: 'Within each group, models share a weekly limit.', groups: [
    { name: 'Gemini Models', description: 'Models within this group: Gemini', buckets: [
      { id: 'gemini-weekly', name: 'Weekly Limit Remaining', window: 'weekly', remaining_fraction: 0.8743047714233398, reset_time: '2026-12-13T22:07:51Z' },
    ] },
  ] } },
};

test('Antigravity 출력 읽기: 남은 비율을 쓴 % 로, 주간 구간은 사전 글, 다시 채워지는 시각은 그대로', () => {
  setLocale('ko');
  assert.deepEqual(agyLimits(AGY), [{ label: '주간', used: 13, resetsAt: '2026-12-13T22:07:51Z' }]);
  setLocale('en');
  assert.equal(agyLimits(AGY)[0].label, 'Weekly');
  setLocale('ko');
});

test('Antigravity 출력 읽기: 묶음이 여럿이면 묶음 이름을 붙이고, 모르는 구간은 CLI 가 붙인 이름, 이상한 값은 버림', () => {
  const out = { command: { data: { groups: [
    { name: 'Gemini Models', buckets: [{ window: 'weekly', remaining_fraction: 0, reset_time: null }] },
    { name: 'Claude Models', buckets: [{ window: 'daily', remaining_fraction: 1 }, { window: 'monthly', name: 'Monthly', remaining_fraction: 0.5 }, { window: 'weekly', remaining_fraction: 'x' }, { window: '', remaining_fraction: 0.2 }] },
  ] } } };
  assert.deepEqual(agyLimits(out), [
    { label: 'Gemini 주간', used: 100, resetsAt: null },
    { label: 'Claude 1일', used: 0, resetsAt: null },
    { label: 'Claude Monthly', used: 50, resetsAt: null },
  ]);
  for (const bad of [null, {}, { command: {} }, { command: { data: { groups: 'x' } } }, { command: { data: { groups: [{ buckets: null }] } } }]) assert.deepEqual(agyLimits(bad), []);
});

test('Antigravity 조회: 찾은 실행 파일로 `usage --json` 만 부르고(자동 업데이트 끔·시간 제한), 실패·JSON 아님·설치 안 됨이면 null', async () => {
  const calls = [];
  const exec = (bin, args, opts, cb) => { calls.push({ bin, args, opts }); cb(null, JSON.stringify(AGY)); };
  const r = platformLimitReaders({ locate: async (id) => (id === 'antigravity' ? '/opt/bin/agy' : null), env: () => ({ PATH: '/bin' }), exec, timeout: 1234 });
  assert.deepEqual(Object.keys(r), ['antigravity']);
  assert.deepEqual((await r.antigravity()).limits.map((l) => l.used), [13]);
  assert.equal(calls[0].bin, '/opt/bin/agy');
  assert.deepEqual(calls[0].args, ['usage', '--json']);
  assert.equal(calls[0].opts.env.AGY_CLI_DISABLE_AUTO_UPDATE, 'true');
  assert.equal(calls[0].opts.env.PATH, '/bin');
  assert.equal(calls[0].opts.timeout, 1234);
  const fail = platformLimitReaders({ locate: async () => '/opt/bin/agy', env: () => ({}), exec: (b, a, o, cb) => cb(Object.assign(new Error('timed out'), { killed: true }), '') });
  assert.equal(await fail.antigravity(), null);
  const junk = platformLimitReaders({ locate: async () => '/opt/bin/agy', env: () => ({}), exec: (b, a, o, cb) => cb(null, 'not json') });
  assert.equal(await junk.antigravity(), null);
  const missing = platformLimitReaders({ locate: async () => null, env: () => ({}), exec: () => { throw new Error('부르면 안 됨'); } });
  assert.equal(await missing.antigravity(), null);
  assert.equal(await runJson('/x', [], { exec: () => { throw new Error('spawn'); } }), null, '실행하지 못해도 던지지 않음');
});

test('연결: 모든 연결 플랫폼(봇 고르기와 같은 규칙)을 보내고, Mac 대화 화면은 ACP 한도를 따로(ai:limits) 받아 "볼 수 없어요"를 보여 줌', () => {
  const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const main = src('electron/main.mjs');
  assert.match(main, /ids: \(\) => CHAT_PLATFORM_IDS\.filter\(\(id\) => localAgentAllowed\(id\)\)/);
  assert.match(main, /fetchers: \{ \.\.\.otherLimits, claude: \(\) => claudeInfo\(false\), codex: \(\) => codexInfo\(\) \}/);
  assert.match(main, /\(fakeAi \|\| fakeAcp\) \? \(fakeAi\?\.limits \|\| \{\}\) : platformLimitReaders\(/, '시험 실행에서는 설치된 CLI 를 부르지 않음');
  assert.match(main, /handle\('ai:limits', async \(rawAi, force\) => \{\s*const ai = optionAi\(rawAi\);\s*if \(!localAgentAllowed\(ai\)\) return \{ limits: \[\] \};/);
  assert.match(src('electron/preload.cjs'), /aiLimits: \(ai, force\) => call\('ai:limits', ai, force\)/);
  const chat = src('src/components/AiChat.jsx');
  assert.match(chat, /if \(acp\) Promise\.resolve\(window\.room\.aiLimits\?\.\(ai, force\)\)/, 'ACP 한도는 ai:info 를 기다리지 않고 따로');
  assert.match(chat, /known=\{limitsNow !== null\}/);
  assert.match(chat, /\{known && !limits\.length && <p className="ctx-menu-line hint">\{t\('ai\.chat\.limitNone'\)\}<\/p>\}/);
  assert.match(chat, /statusLimits && !statusLimits\.length && <><dt>\{t\('ai\.chat\.limits'\)\}<\/dt><dd>\{t\('ai\.chat\.limitNoneShort'\)\}<\/dd><\/>/);
  assert.match(chat, /const notice = usageNotice\(limits, warnAt\)/, 'ACP 한도도 경고 구간 안내');
});
