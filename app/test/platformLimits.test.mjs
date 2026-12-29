// Claude·Codex 밖 플랫폼의 사용 한도(Antigravity `agy usage --json`): 출력 읽기, CLI 부르는 모양, 못 읽을 때, Mac 화면 연결.
// 실제 CLI·실제 계정 파일은 쓰지 않아요(견본 출력만).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { agyLimits, platformLimitReaders, runJson } from '../electron/ai/platformLimits.mjs';
import { setLocale } from '../core/i18n/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { onFakeTime } from './support/fakeTime.mjs';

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
  assert.deepEqual(agyLimits(AGY), [{ label: '주간', win: { key: 'weekly' }, used: 13, resetsAt: '2026-12-13T22:07:51Z' }]);
  setLocale('en');
  assert.equal(agyLimits(AGY)[0].label, 'Weekly');
  setLocale('ko');
});

test('Antigravity 출력 읽기: 구간 이름은 늘 사전 글(모르는 구간은 "기타", "기타 한도"로 감싸도 낱말이 겹치지 않음), 묶음이 여럿이면 묶음 첫 낱말·순번, 이상한 값은 버림', () => {
  setLocale('ko');
  const out = { command: { data: { groups: [
    { name: 'Gemini Models', buckets: [{ window: 'weekly', remaining_fraction: 0, reset_time: null, name: 'Weekly Limit Remaining' }] },
    { name: 'Claude and GPT Models', buckets: [{ window: 'daily', remaining_fraction: 1 }, { window: 'monthly', name: 'Monthly Limit Remaining', remaining_fraction: 0.5 }, { window: 'quarterly', name: 'Quarterly Limit Remaining', remaining_fraction: 0.25 }, { window: 'weekly', remaining_fraction: 'x' }] },
    { buckets: [{ window: 'five_hour', remaining_fraction: 0.9 }] },
    { name: 'Averyveryverylongmodelfamilyname', buckets: [{ window: 'weekly', remaining_fraction: 0.5 }] },
  ] } } };
  assert.deepEqual(agyLimits(out).map((l) => [l.label, l.used]), [
    ['Gemini 주간', 100], ['Claude 1일', 0], ['Claude 월간', 50], ['Claude 기타', 75], ['#3 5시간', 10], ['Averyveryverylon… 주간', 50],
  ]);
  for (const l of agyLimits(out)) assert.ok(l.label.length <= 20 && !/Limit Remaining|Remaini/.test(l.label), '영어 이름표를 쓰지 않고, 구간 이름을 자르지 않음');
  setLocale('en');
  assert.deepEqual(agyLimits(out).map((l) => l.label), ['Gemini Weekly', 'Claude 1 day', 'Claude Monthly', 'Claude Other', '#3 5-hour', 'Averyveryver… Weekly']);
  assert.deepEqual(agyLimits(out).map((l) => l.win), [{ key: 'weekly', head: 'Gemini' }, { key: 'days', n: 1, head: 'Claude' }, { key: 'monthly', head: 'Claude' }, { key: 'other', head: 'Claude' }, { key: 'fiveHour', head: '#3' }, { key: 'weekly', head: 'Averyveryverylongmod' }], '구간 코드(폰이 자기 언어로 이름표를 만듦)');
  setLocale('ko');
  for (const bad of [null, {}, { command: {} }, { command: { data: { groups: 'x' } } }, { command: { data: { groups: [{ buckets: null }] } } }]) assert.deepEqual(agyLimits(bad), []);
});

// 가짜 spawn: 표준 출력·끝남을 흉내 내고, 받은 인자를 남겨요
function fakeSpawn(script, pid = undefined) {
  const calls = [];
  const spawn = (bin, args, opts) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.pid = pid; // undefined 이면 track 이 ps 를 부르지 않음
    child.kill = (sig) => { child.killed = sig; setImmediate(() => child.emit('close', null)); };
    calls.push({ bin, args, opts, child });
    setImmediate(() => script(child));
    return child;
  };
  return { spawn, calls };
}

test('Antigravity 조회: 빈 임시 폴더에서 프로세스 묶음으로 `usage --json` 만 부르고(자동 업데이트 끔), 실패·JSON 아님·설치 안 됨이면 null', async () => {
  const ok = fakeSpawn((c) => { c.stdout.emit('data', JSON.stringify(AGY)); c.emit('close', 0); });
  const r = platformLimitReaders({ locate: async (id) => (id === 'antigravity' ? '/opt/bin/agy' : null), env: () => ({ PATH: '/bin' }), spawn: ok.spawn, timeout: 1234 });
  assert.deepEqual(Object.keys(r), ['antigravity']);
  assert.deepEqual((await r.antigravity()).limits.map((l) => l.used), [13]);
  const call = ok.calls[0];
  assert.equal(call.bin, '/opt/bin/agy');
  assert.deepEqual(call.args, ['usage', '--json']);
  assert.equal(call.opts.env.AGY_CLI_DISABLE_AUTO_UPDATE, 'true');
  assert.equal(call.opts.env.PATH, '/bin');
  assert.equal(call.opts.detached, true, '시간 초과·앱 종료 때 손자 프로세스까지 끝내게');
  assert.ok(call.opts.cwd.startsWith(join(tmpdir(), 'ohabout-limits-')), '새로 만든 빈 임시 폴더');
  assert.deepEqual(readdirSync(call.opts.cwd), []);
  await new Promise((res) => setTimeout(res, 1100));
  assert.equal(existsSync(call.opts.cwd), false, '끝나면 지움');
  const bad = fakeSpawn((c) => c.emit('close', 1));
  assert.equal(await platformLimitReaders({ locate: async () => '/opt/bin/agy', env: () => ({}), spawn: bad.spawn }).antigravity(), null);
  const junk = fakeSpawn((c) => { c.stdout.emit('data', 'not json'); c.emit('close', 0); });
  assert.equal(await platformLimitReaders({ locate: async () => '/opt/bin/agy', env: () => ({}), spawn: junk.spawn }).antigravity(), null);
  const missing = platformLimitReaders({ locate: async () => null, env: () => ({}), spawn: () => { throw new Error('부르면 안 됨'); } });
  assert.equal(await missing.antigravity(), null);
  assert.equal(await runJson('/x', [], { spawn: () => { throw new Error('spawn'); } }), null, '실행하지 못해도 던지지 않음');
});

test('Antigravity 조회: 시간을 넘기면 끝내고 null', () => onFakeTime(async () => {
  const hang = fakeSpawn(() => {});
  const started = Date.now();
  assert.equal(await runJson('/opt/bin/agy', ['usage', '--json'], { spawn: hang.spawn, timeout: 30 }), null);
  assert.ok(Date.now() - started <= 40, `${Date.now() - started}ms`);
  assert.equal(hang.calls[0].child.killed, 'SIGKILL');
}));

test('연결: 모든 연결 플랫폼(봇 고르기와 같은 규칙)을 보내고, Mac 대화 화면은 ACP 한도를 따로(ai:limits) 받아 "볼 수 없어요"를 보여 줌', () => {
  const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const main = src('electron/main.mjs');
  assert.match(main, /ids: \(\) => pickablePlatformIds\(CHAT_PLATFORM_IDS, localAgentAllowed, ''\)/);
  assert.match(main, /fetchers: fakeAi\?\.limits\s*\? \{ claude: \(force\) => claudeInfo\(force === true\), codex: \(\) => codexInfo\(\), \.\.\.otherLimits \}[^\n]*\n\s*: \{ \.\.\.otherLimits, claude: \(force\) => claudeInfo\(force === true\), codex: \(\) => codexInfo\(\) \}/, '가짜 조회만 Claude·Codex 를 덮고, 실제 조회기는 덮지 못함');
  assert.match(main, /handle\('ai:limitsAll', \(force\) => remoteLimitsNow\(force === true\)\)/, 'Mac 에이전트 탭은 폰과 같은 값([새로고침]은 force)');
  assert.match(src('electron/preload.cjs'), /aiLimitsAll: \(force\) => call\('ai:limitsAll', force === true\)/);
  assert.match(main, /\(fakeAi \|\| fakeAcp\) \? \(fakeAi\?\.limits \|\| \{\}\) : platformLimitReaders\(/, '시험 실행에서는 설치된 CLI 를 부르지 않음');
  assert.match(main, /handle\('ai:limits', async \(rawAi, force\) => \{\s*const ai = optionAi\(rawAi\);\s*if \(!localAgentAllowed\(ai\)\) return \{ limits: \[\], source: false \};\s*return \{ limits: await remoteLimitsRead\.of\(ai, force === true\), source: remoteLimitsRead\.has\(ai\), \.\.\.remoteLimitsRead\.stale\(ai\) \};/);
  assert.match(src('electron/preload.cjs'), /aiLimits: \(ai, force\) => call\('ai:limits', ai, force\)/);
  const chat = src('src/components/AiChat.jsx');
  assert.match(chat, /limitsDone = Promise\.resolve\(window\.room\.aiLimits\?\.\(ai, force\)\)/, 'ACP 한도는 ai:info 를 기다리지 않고 따로 요청하되');
  assert.match(chat, /Promise\.all\(\[infoDone, limitsDone\]\)\.finally\(\(\) => setLoading\(false\)\)/, '둘 다 끝나야 "다시 확인" 표시가 멎음');
  assert.match(chat, /if \(n === limitsReq\.current\) setAcpLimits\(/, '느린 옛 응답이 새 값을 덮지 않음');
  assert.match(chat, /empty=\{emptyKey\}/);
  // 한도 줄 그리기는 AgentLimits.jsx 의 LimitList 하나(링 메뉴·위 막대 알약 창이 같이 씀, U-041)
  assert.match(chat, /<LimitList limits=\{limits\} warnAt=\{warnAt\} empty=\{empty\} stale=\{stale\} readAt=\{readAt\} \/>/);
  assert.match(src('src/components/AgentLimits.jsx'), /\{empty && <p className="usage-none">\{t\(empty\)\}<\/p>\}/);
  assert.match(chat, /info \? \{ limits: info\.limits \|\| \[\], source: true, stale: info\.limitsStale, readAt: info\.limitsAt \}/, 'Claude·Codex 가 비면 "읽지 못했어요"(플랫폼 탓 아님)');
  assert.match(chat, /\{limitsLine && limits\.length > 0 && \(/, '작업 시작 창의 한도 줄은 읽은 한도가 있을 때만(D-24)');
  assert.match(chat, /statusLimits && !statusLimits\.limits\.length && <><dt>\{t\('ai\.chat\.limits'\)\}<\/dt><dd>\{t\(limitStateKey\(statusLimits\)\)\}<\/dd><\/>/);
  assert.doesNotMatch(chat, /key=\{l\.label\}/, '이름표가 같아도 key 가 겹치지 않게');
  const home = src('src/components/Home.jsx');
  assert.doesNotMatch(home, /<AgentLimits \/>/, '에이전트 목록 바닥 줄 대신 위 막대 알약(어느 화면에서든 보임)');
  assert.match(src('src/components/TopBar.jsx'), /<UsagePill platform=\{defaultAi\} \/>/);
  const strip = src('src/components/AgentLimits.jsx');
  assert.match(strip, /window\.room\.aiLimitsAll\?\.\(force\)/);
  assert.match(strip, /cleanLimits\(v\)/);
  assert.match(strip, /empty=\{p\.limits\.length \? '' : limitStateKey\(p, true\)\}/, '창에서는 폰 시트와 같은 문장, 플랫폼마다 따로');
  assert.match(chat, /const notice = usageNotice\(limits, warnAt\)/, 'ACP 한도도 경고 구간 안내');
});

test('시간 초과: 프로세스 묶음(-pid)에 SIGKILL, 끝난 뒤에는 SIGTERM 으로 남은 손자 프로세스 정리', async () => {
  const sent = [];
  const kill = (pid, sig) => { sent.push([pid, sig]); };
  const hang = fakeSpawn(() => {}, 4321);
  assert.equal(await runJson('/x', [], { spawn: hang.spawn, timeout: 20, kill }), null);
  assert.deepEqual(sent[0], [-4321, 'SIGKILL']);
  assert.equal(hang.calls[0].child.killed, undefined, '묶음에 보냈으면 자식 하나만 따로 끄지 않음');
  const done = [];
  const ok = fakeSpawn((c) => { c.stdout.emit('data', '{"a":1}'); c.emit('close', 0); }, 99);
  assert.deepEqual(await runJson('/x', [], { spawn: ok.spawn, kill: (pid, sig) => { done.push([pid, sig]); } }), { a: 1 });
  assert.deepEqual(done, [[-99, 'SIGTERM']]);
});

test('ContextRing 을 실제로 그림: 읽는 동안 aria-busy, 퍼센트·이름표가 보임', async () => {
  const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-ring-'));
  try {
    const out = path.join(dir, 'chat.mjs');
    await build({ entryPoints: [new URL('../src/components/AiChat.jsx', import.meta.url).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', loader: { '.css': 'empty', '.png': 'empty' }, logLevel: 'silent' });
    const { ContextRing } = await import(pathToFileURL(out).href);
    const React = (await import('react')).default;
    const { renderToStaticMarkup } = await import('react-dom/server');
    const ring = (props) => renderToStaticMarkup(React.createElement(ContextRing, { ctx: { pct: 42, tip: 'tip', tone: '' }, ...props }));
    const busy = ring({ loading: true });
    assert.match(busy, /aria-busy="true"/);
    assert.match(busy, /42%/);
    assert.doesNotMatch(ring({ loading: false }), /aria-busy/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
