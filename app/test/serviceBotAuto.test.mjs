// 서비스 봇 v2 13단계(설계안 9절 PR 13): 둘러보기·기억 정리의 Mac 쪽.
//   · 예약 창 계산: 평일 8~20시 4시간마다(주인 시간대), 여름시간 없는 KST 와 여름시간이 있는 시간대, 폼 ↔ 예약 값, 화면 글
//   · 둘러보기 읽기 전용: 읽기 명령 목록 밖은 부르지 않음, 자료 모으기는 목록 안 명령만, 실행은 안전 모드(도구 없음)·PC 작업 블록은 제안으로, 글·카드·worktree 없음
//   · 기억 정리: 빈 기억은 에이전트를 부르지 않음, 정리 → MEMORY.md 만 바뀜(SOUL.md 그대로), 바뀐 곳 요약, [되돌리기](정리 뒤 바뀌었으면 한 번 더), 틀린 답은 쓰지 않음
//   · 화면 계산: 남은 제안(표시 단 것 빼기), 가장 최근 정리만 되돌리기, 기록 한 줄
import { stopText } from '../src/lib/svcText.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPair, generateSignKeyPair } from '../core/e2ee.mjs';
import { openAtRest, sealAtRest, sealOwned } from '../core/sealed.mjs';
import { sealInbox } from '../core/serviceBotInbox.mjs';
import { cleanSchedule, localParts, nextRun } from '../core/serviceBotSchedule.mjs';
import {
  LOOK_DEFAULT, autoScheduleText, lookAroundForm, lookCheckedText, lookAroundSchedule, openSuggestions, plainTriggers, upkeepForm, upkeepLine, upkeepRevertible, upkeepSchedule,
} from '../core/serviceBotAuto.mjs';
import { SvcRunner } from '../electron/serviceBots/runner.mjs';
import { SvcHome } from '../electron/serviceBots/home.mjs';
import { createExecute } from '../electron/serviceBots/execute.mjs';
import { createSvcIpc } from '../electron/serviceBots/ipc.mjs';
import { LOOK_COMMANDS, gather, parseLook, readCommand, readOnly } from '../electron/serviceBots/lookAround.mjs';
import { blankMemory, briefDiff, memoryDiff, parseUpkeep, upkeepProblem } from '../electron/serviceBots/memoryUpkeep.mjs';
import { until as wait } from './support/until.mjs';
// 이 Mac 이 이미 받아들인 권한 방식(권한이 넓어질 때의 확인은 serviceBotRunner.test.mjs 에서 따로 봐요)
const ACCEPTED = { get: () => 'bypass', set() {} };

const OWNER = 7;
const me = (() => { const k = generateKeyPair(); return { userId: OWNER, publicKey: k.publicKey, privateKey: k.privateKey, ...generateSignKeyPair() }; })();
const iid = (n) => `${'B'.repeat(20)}${String(n).padStart(2, '0')}`;
const hours = (s, from, n) => {
  const out = [];
  let t = from;
  for (let i = 0; i < n; i++) { t = nextRun(s, t); out.push(t); }
  return out;
};

// ---------- 예약 창

test('둘러보기 기본 예약: KST 평일 8·12·16·20시, 금요일 20시 다음은 월요일 8시, 여름시간이 없어 3월·11월 모두 UTC+9', () => {
  const s = cleanSchedule(lookAroundSchedule(LOOK_DEFAULT, 'Asia/Seoul'), Date.parse('2026-12-01T00:00:00Z'));
  assert.deepEqual(s, { cron: '0 8-20/4 * * 1-5', tz: 'Asia/Seoul' });
  // 2026-12-04(금) 07:00 KST 부터
  const runs = hours(s, Date.parse('2026-12-03T22:00:00Z'), 6).map((t) => new Date(t).toISOString());
  assert.deepEqual(runs, [
    '2026-12-03T23:00:00.000Z', '2026-12-04T03:00:00.000Z', '2026-12-04T07:00:00.000Z', '2026-12-04T11:00:00.000Z', // 금 8·12·16·20시 KST
    '2026-12-06T23:00:00.000Z', '2026-12-07T03:00:00.000Z', // 토·일은 없고 월 8·12시
  ]);
  for (const day of ['2026-03-09T00:00:00+09:00', '2026-11-02T00:00:00+09:00']) { // 미국 여름시간이 바뀌는 무렵에도 KST 는 그대로
    const t = nextRun(s, Date.parse(day));
    assert.equal(localParts(t, 'Asia/Seoul').h, 8);
    assert.equal(new Date(t).getUTCHours(), 23);
  }
  // 하루에 4번, 이어지는 회차 사이는 4시간(한 시간 하한보다 넉넉)
  const day = hours(s, Date.parse('2026-12-07T22:00:00Z'), 4);
  assert.deepEqual(day.slice(1).map((t, i) => (t - day[i]) / 3600e3), [4, 4, 4]);
});

test('주인 시간대: 뉴욕(여름시간 있음)은 3월 8일 전후로 같은 현지 8시가 UTC 13시 → 12시, 매일·좁힌 창도 계산', () => {
  const ny = cleanSchedule(lookAroundSchedule({ ...LOOK_DEFAULT }, 'America/New_York'), Date.parse('2026-03-01T00:00:00Z'));
  const fri = nextRun(ny, Date.parse('2026-03-06T10:00:00Z')); // 금 05:00 EST
  assert.equal(new Date(fri).toISOString(), '2026-03-06T13:00:00.000Z', '08:00 EST');
  const mon = nextRun(ny, Date.parse('2026-03-07T03:00:00Z')); // 금 20시 뒤 → 월
  assert.equal(new Date(mon).toISOString(), '2026-03-09T12:00:00.000Z', '08:00 EDT(여름시간 시작 뒤)');
  assert.equal(localParts(mon, 'America/New_York').h, 8);
  // 매일 9~18시 3시간마다 → 9·12·15·18시, 토요일에도
  const daily = cleanSchedule(lookAroundSchedule({ every: 3, from: 9, to: 18, days: 'daily' }, 'Asia/Seoul'));
  assert.equal(daily.cron, '0 9-18/3 * * *');
  const sat = hours(daily, Date.parse('2026-12-05T00:00:00+09:00'), 4).map((t) => localParts(t, 'Asia/Seoul').h);
  assert.deepEqual(sat, [9, 12, 15, 18]);
  // 시작과 끝이 같으면 하루 한 번
  assert.equal(lookAroundSchedule({ every: 4, from: 10, to: 10 }, 'UTC').cron, '0 10 * * 1-5');
  // 모르는 값은 기본으로
  assert.deepEqual(lookAroundSchedule({ every: 5, from: 30, to: -1, days: 'x' }, 'UTC'), { cron: '0 8-20/4 * * 1-5', tz: 'UTC' });
});

test('폼 ↔ 예약 값과 화면 글: 둘러보기·기억 정리(매일 03:00 = 전날 18:00 UTC)', () => {
  const f = { every: 2, from: 7, to: 21, days: 'daily' };
  assert.deepEqual(lookAroundForm(lookAroundSchedule(f, 'Asia/Seoul')), { ...f, custom: false });
  assert.deepEqual(lookAroundForm({ cron: '15 9 * * *', tz: 'UTC' }), { ...LOOK_DEFAULT, custom: true });
  assert.equal(autoScheduleText('lookaround', lookAroundSchedule(LOOK_DEFAULT, 'Asia/Seoul')), '평일 8~20시 · 4시간마다');
  const up = cleanSchedule(upkeepSchedule({ time: '03:00' }, 'Asia/Seoul'), Date.parse('2026-12-03T00:00:00Z'));
  assert.deepEqual(up, { cron: '0 3 * * *', tz: 'Asia/Seoul' });
  assert.equal(new Date(nextRun(up, Date.parse('2026-12-03T00:00:00Z'))).toISOString(), '2026-12-03T18:00:00.000Z');
  assert.deepEqual(upkeepForm(up), { time: '03:00', custom: false });
  assert.deepEqual(upkeepForm(cleanSchedule(upkeepSchedule({ time: '23:30' }, 'UTC'))), { time: '23:30', custom: false });
  assert.equal(autoScheduleText('upkeep', up), '새 실행이 있던 날 밤 오전 3:00');
  assert.deepEqual(plainTriggers([{ kind: 'schedule' }, { kind: 'lookaround' }, { kind: 'upkeep' }, { kind: 'mention' }]).map((t) => t.kind), ['schedule', 'mention']);
});

// ---------- 화면 계산

test('남은 제안: 끝난 둘러보기 실행의 제안 가운데 [시키기]·[넘기기]를 하지 않은 것만, 7일 안, 최근 실행부터', () => {
  const now = Date.parse('2026-12-03T12:00:00Z');
  const runs = [
    { id: 9, kind: 'lookaround', state: 'done', endedAt: '2026-12-03T11:00:00Z', marks: { s1: 'dismissed' }, summary: { look: { suggestions: [{ title: 'PR #3 리뷰', body: '오래 기다려요' }, { title: '넘긴 것' }] } } },
    { id: 8, kind: 'chat', state: 'done', summary: { text: 'x' } },
    { id: 7, kind: 'lookaround', state: 'failed', endedAt: '2026-12-03T07:00:00Z', summary: null },
    { id: 6, kind: 'lookaround', state: 'done', endedAt: '2026-12-02T07:00:00Z', marks: {}, summary: { look: { suggestions: [{ title: 'CI 고치기', body: 'main 이 빨개요' }] } } },
    { id: 2, kind: 'lookaround', state: 'done', endedAt: '2026-11-20T07:00:00Z', summary: { look: { suggestions: [{ title: '옛 제안' }] } } },
  ];
  assert.deepEqual(openSuggestions(runs, { now }).map((s) => [s.runId, s.index, s.title]), [[9, 0, 'PR #3 리뷰'], [6, 0, 'CI 고치기']]);
});

test('기억 정리 기록: 한 줄 글, 되돌리기는 가장 최근에 바꾼 정리 하나만(되돌린 것·바꾸지 않은 것 빼고)', () => {
  const a = { id: 30, kind: 'upkeep', state: 'done', summary: { upkeep: { changed: true, summary: '겹친 줄 2개를 합쳤어요', added: 1, removed: 3 } }, marks: {} };
  const same = { id: 31, kind: 'upkeep', state: 'done', summary: { upkeep: { skipped: 'same' } } };
  const old = { id: 20, kind: 'upkeep', state: 'done', summary: { upkeep: { changed: true, summary: '앞 정리' } }, marks: {} };
  const runs = [same, a, old];
  assert.equal(upkeepLine(a), '겹친 줄 2개를 합쳤어요 · +1 −3');
  assert.equal(upkeepLine(same), '바꿀 것이 없었어요');
  assert.equal(upkeepLine({ kind: 'upkeep', state: 'failed' }), '정리하지 못했어요');
  assert.equal(upkeepRevertible(a, runs), true);
  assert.equal(upkeepRevertible(old, runs), false, '앞 정리는 되돌릴 판이 없어요');
  assert.equal(upkeepRevertible(same, runs), false);
  assert.equal(upkeepRevertible({ ...a, marks: { reverted: true } }, [{ ...a, marks: { reverted: true } }]), false);
});

// ---------- 기억 정리 글 다루기

test('기억 정리 답 읽기·확인·바뀐 곳', () => {
  assert.equal(blankMemory('# 기억\n\n'), true);
  assert.equal(blankMemory('# 기억\n- a\n'), false);
  assert.deepEqual(parseUpkeep('<ohabout-memory-same/>'), { same: true });
  assert.deepEqual(parseUpkeep('앞말\n<ohabout-memory>\n# 기억\n- a\n</ohabout-memory>\n<ohabout-memory-summary> 줄  합침 </ohabout-memory-summary>'), { memory: '# 기억\n- a\n', summary: '줄 합침' });
  assert.equal(parseUpkeep('그냥 글'), null);
  assert.equal(upkeepProblem('# 기억\n- a\n', '# 기억\n'), '정리한 기억이 비어 있어요.');
  assert.match(upkeepProblem('# 기억\n- a\n', `# 기억\n${'- 새 줄\n'.repeat(200)}`), /크게 늘었어요/);
  assert.match(upkeepProblem(`# 기억\n${'- 긴 기억 한 줄이에요\n'.repeat(200)}`, '# 기억\n- 하나\n'), /15%/);
  assert.equal(upkeepProblem('# 기억\n- a\n- a\n- b\n', '# 기억\n- a\n- b\n'), '');
  const d = memoryDiff('# 기억\n- a\n- a\n- 옛 장애\n- b\n', '# 기억\n- a\n- b\n- 합친 줄\n');
  assert.deepEqual([d.added, d.removed], [1, 2]);
  assert.deepEqual(d.lines, [{ t: '+', s: '- 합친 줄' }, { t: '-', s: '- a' }, { t: '-', s: '- 옛 장애' }], '새로 적힌 줄이 먼저');
  assert.equal(d.cut, undefined, '다 보였어요');
  assert.deepEqual([memoryDiff('- a\n- b\n', '- b\n- a\n').cut, memoryDiff('- a', '- a\n- b\n- c', { max: 1 }).cut, memoryDiff('', 'ㄱ'.repeat(401)).cut, memoryDiff('- a\n', '- a  \n').cut], [true, true, true, true], '차례만 바뀜·줄을 뺌·줄을 자름·빈칸만 바뀜은 다 보인 것이 아니에요');
  const long = memoryDiff('', ['ㄱ'.repeat(5000), 'ㄴ'.repeat(5000), '끝'].join('\n'), { max: Infinity, line: Infinity });
  assert.deepEqual([long.cut, briefDiff(long).lines.length, briefDiff(long).cut], [undefined, 3, undefined]);
  const brief = briefDiff(long, { room: 6000 });
  assert.deepEqual([brief.lines.map((l) => l.s.length), brief.cut, brief.added], [[5000], true, 3], '줄은 자르지 않고 넘치는 줄부터 빼요');
});

// ---------- 둘러보기 읽기 전용

test('읽기 전용 명령: 목록 안 읽기만 통과하고, 쓰기·API·웹 열기는 부르기 전에 거절', async () => {
  assert.ok(readOnly('gh', ['pr', 'list', '-R', 'o/r', '--json', 'number']));
  assert.ok(readOnly('gh', ['run', 'list', '-R', 'o/r']));
  assert.ok(readOnly('git', ['-C', '/tmp/repo', 'status', '--short']));
  assert.ok(readOnly('glab', ['mr', 'list', '-R', 'g/p']));
  for (const [c, a] of [['gh', ['pr', 'merge', '1']], ['gh', ['api', 'repos/o/r', '-X', 'DELETE']], ['gh', ['pr', 'list', '--web']], ['gh', ['issue', 'close', '3']],
    ['git', ['push']], ['git', ['-C', '/r', 'commit', '-m', 'x']], ['git', ['-C', '/r', 'reset', '--hard']], ['rm', ['-rf', '/']], ['glab', ['mr', 'merge', '1']], ['bash', ['-c', 'gh pr list']]]) {
    assert.equal(readOnly(c, a), false, `${c} ${a.join(' ')}`);
  }
  assert.deepEqual(Object.keys(LOOK_COMMANDS).sort(), ['gh', 'git', 'glab']);
  let called = 0;
  await assert.rejects(readCommand(async () => { called++; return ''; }, 'gh', ['pr', 'merge', '1']), (e) => e.code === 'not_read_only');
  assert.equal(called, 0, '목록 밖 명령은 부르지 않아요');
});

test('자료 모으기: 연결한 저장소·코드 저장소·Google 을 읽기 명령으로만 모으고, 없는 도구는 한 줄로 남겨요', async () => {
  const calls = [];
  const run = async (cmd, args) => {
    calls.push([cmd, ...args]);
    assert.ok(readOnly(cmd, args), `읽기 명령만: ${cmd} ${args.join(' ')}`);
    if (cmd === 'glab') throw Object.assign(new Error('spawn glab ENOENT'), { code: 'ENOENT' });
    if (cmd === 'gh' && args[0] === 'pr') return JSON.stringify([{ number: 12, title: '결제 고치기', author: { login: 'kim' }, reviewDecision: 'REVIEW_REQUIRED', updatedAt: '2026-12-01' }]);
    if (cmd === 'gh' && args[0] === 'run') return JSON.stringify([{ name: 'ci', status: 'completed', conclusion: 'failure', headBranch: 'main' }]);
    if (cmd === 'gh') return '[]';
    return args.includes('status') ? '## main...origin/main [ahead 2]' : 'abc123 고침';
  };
  const api = async (m, p) => {
    assert.equal(m, 'GET', '서버에는 읽기만');
    if (p.endsWith('/connectors')) return { connectors: [{ provider: 'github', providerLabel: 'GitHub', state: 'on', status: 'ok', scopes: ['acme/api', 'bad repo name'] }, { provider: 'gitlab', state: 'on', status: 'ok', scopes: ['g/p'] }, { provider: 'gmail', state: 'on', status: 'ok' }] };
    if (p.includes('/runs')) return { runs: [{ kind: 'webhook', state: 'failed', error: 'run_error', endedAt: new Date().toISOString() }] };
    return { items: [] };
  };
  const google = { lookAround: async (o) => { assert.deepEqual([o.mail, o.calendar], [true, false]); return { mail: [{ from: 'ci@x', subject: '배포 실패' }], events: [] }; } };
  const g = await gather({ api, botId: 3, settings: { repo: '/tmp/repo' }, google, run });
  assert.deepEqual(g.checked, ['GitHub acme/api', '@repo', 'Gmail']); // 코드 저장소는 언어와 상관없는 코드로 저장
  // 화면은 코드도, 옛 요약의 한국어 낱말도 보는 사람 언어로(영어 Mac 이 쓴 요약도 같은 코드라 알아봐요)
  const { createI18n } = await import('../core/i18n/index.mjs');
  assert.deepEqual(g.checked.map((x) => lookCheckedText(x, createI18n('en').t)), ['GitHub acme/api', 'Code repository', 'Gmail']);
  assert.equal(lookCheckedText('@repo', createI18n('ko').t), '코드 저장소');
  assert.equal(lookCheckedText('코드 저장소', createI18n('en').t), 'Code repository');
  assert.match(g.sections.find((s) => s.label === 'GitHub acme/api').text, /#12 결제 고치기 · @kim · 리뷰 REVIEW_REQUIRED[\s\S]*ci · main · completed\/failure/);
  assert.ok(g.sections.some((s) => /실패한 실행 1개/.test(s.text)));
  assert.deepEqual(g.notes, ['GitLab g/p: 이 Mac에 glab 이(가) 없어요']);
  assert.ok(calls.every(([c]) => ['gh', 'git', 'glab'].includes(c)));
  assert.ok(!calls.some((c) => c.includes('bad repo name')), '저장소 이름 모양이 아니면 부르지 않아요');
});

test('둘러보기 답 읽기: 제안 블록 5개까지, PC 작업 블록은 이어 가지 않고 제안으로, 남은 블록 꼴은 지움', () => {
  const p = parseLook('둘러봤어요.\n<ohabout-suggest title="PR #12 리뷰">사흘째 리뷰를 기다려요.</ohabout-suggest>\n<ohabout-pc-work why="CI 고치기">테스트 고치기</ohabout-pc-work>\n<ohabout-more/>');
  assert.equal(p.text, '둘러봤어요.');
  assert.deepEqual(p.suggestions, [{ title: 'PR #12 리뷰', body: '사흘째 리뷰를 기다려요.' }, { title: 'CI 고치기', body: '테스트 고치기' }]);
  assert.equal(parseLook('<ohabout-suggest title="a">x</ohabout-suggest>'.repeat(8)).suggestions.length, 5);
});

// ---------- 실행기

function fakeServer(bot) {
  const s = { queue: [], acks: [], posts: [], edits: [], runPatches: [], marks: [], bot, triggers: [], connectors: [] };
  s.api = async (m, p, b) => {
    let x;
    if (m === 'POST' && p === '/api/svc-bots/inbox/claim') return { items: s.queue.splice(0, b.max).map((it) => ({ ...it, leaseToken: 'tok-auto' })), leaseMs: 600000 }; // 임대 토큰(M1)
    if (/\/lease$/.test(p)) return { leaseUntil: new Date(Date.now() + 600000).toISOString() };
    if ((x = /^\/api\/svc-bots\/inbox\/([^/]+)\/ack$/.exec(p))) { if (b.leaseToken !== 'tok-auto') throw Object.assign(new Error('lease_lost'), { status: 409, code: 'lease_lost' }); s.acks.push({ id: x[1], ...b }); return { ok: true }; }
    if (m === 'GET' && p === '/api/svc-bots/3') return { bot: s.bot };
    if (m === 'GET' && p === '/api/svc-bots/3/triggers') return { triggers: s.triggers };
    if (m === 'GET' && p === '/api/svc-bots/3/connectors') return { connectors: s.connectors };
    if (m === 'GET' && p.startsWith('/api/svc-bots/3/runs')) return { runs: [] };
    if (m === 'GET' && p === '/api/svc-bots/3/inbox') return { items: [] };
    if (m === 'PATCH' && (x = /^\/api\/svc-bots\/runs\/(\d+)$/.exec(p))) { s.runPatches.push({ run: Number(x[1]), ...b }); return { run: {} }; }
    if (m === 'POST' && (x = /^\/api\/svc-bots\/runs\/(\d+)\/marks$/.exec(p))) { s.marks.push({ run: Number(x[1]), ...b }); return { marks: { [b.key]: b.value } }; }
    if (m === 'POST' && /^\/api\/rooms\//.test(p)) { s.posts.push(b); return { messages: [{ id: 1 }] }; }
    throw new Error(`가짜 서버가 모르는 요청: ${m} ${p}`);
  };
  return s;
}
function setup(answers, { lookRun = async () => '[]' } = {}) {
  const bot = { id: 3, name: 'CI 지킴이', handle: 'ci-guard', ownerId: OWNER, hostDevice: 'mac-a', state: 'on', rev: 1, places: [], sealed: sealOwned({ platform: 'claude', permission: 'bypass', purpose: 'CI 를 지켜요', repo: '/tmp/no-such-repo' }, me, { key: 'svcbot:3', rev: 1 }) };
  const srv = fakeServer(bot);
  const calls = [];
  const run = async (o) => { calls.push(o); const a = answers.length > 1 ? answers.shift() : answers[0]; return { text: typeof a === 'function' ? await a(o) : a, usage: { input: 3, output: 2 } }; };
  const root = mkdtempSync(join(tmpdir(), 'svc-auto-'));
  const home = new SvcHome({ root: () => root, server: () => 'https://h', userId: () => OWNER });
  const notices = [];
  const opened = [];
  const runner = new SvcRunner({ permissionSeen: ACCEPTED,
    api: srv.api, me: () => me, device: () => 'mac-a', home, execute: createExecute({ runners: { claude: run, codex: run, acp: run } }),
    askApproval: async () => { throw new Error('둘러보기·기억 정리는 승인을 묻지 않아요'); }, lookRun,
    git: { open: async () => { opened.push(1); throw new Error('worktree 를 열지 않아요'); } },
    leaseEveryMs: 50, wakeEveryMs: 60000, cardEveryMs: 0, ackBackoffMs: [1],
  });
  runner.on('notice', (n) => notices.push(n));
  return { srv, calls, home, runner, notices, opened };
}
const autoItem = (n, kind, payload = {}) => {
  const id = iid(n);
  return { id, botId: 3, runId: 300 + n, triggerId: 40, kind, source: kind, roomId: null, state: 'claimed', tries: 1, sealedPayload: sealInbox({ source: kind, triggerId: 40, slot: '2026-12-04T03:00:00.000Z', missed: false, ...payload }, me, { botId: 3, inboxId: id }) };
};

test('둘러보기 실행: 읽기 명령으로 모은 자료를 바깥 글 펜스로, 안전 모드(도구 없음·격리)로 한 번, PC 작업은 제안으로 — 글·카드·worktree·승인 없음', async () => {
  const cmds = [];
  const { srv, calls, runner, notices, opened } = setup(['main CI 가 깨졌어요.\n<ohabout-suggest title="CI 고치기">ci 실패: 테스트 하나</ohabout-suggest>\n<ohabout-pc-work why="바로 고치기">파일 고치기</ohabout-pc-work>'],
    { lookRun: async (cmd, args) => { cmds.push([cmd, ...args]); return cmd === 'gh' && args[0] === 'run' ? JSON.stringify([{ name: 'ci', status: 'completed', conclusion: 'failure', headBranch: 'main' }]) : '[]'; } });
  srv.connectors = [{ provider: 'github', providerLabel: 'GitHub', state: 'on', status: 'ok', scopes: ['acme/api'] }];
  srv.queue.push(autoItem(1, 'lookaround'));
  runner.setUser({ id: OWNER, features: { serviceBots: true } });
  await wait(() => srv.acks.length === 1, 'ack');
  assert.equal(calls.length, 1, '에이전트는 한 번만');
  assert.equal(calls[0].mode, 'summary', '안전 모드: 도구 없는 실행');
  assert.ok(calls[0].isolation, '안전 실행');
  assert.match(calls[0].prompt, /<flow_input_[0-9a-f]+>[\s\S]*ci · main · completed\/failure/);
  assert.match(calls[0].system, /둘러보기예요[\s\S]*제안만[\s\S]*읽기 전용/);
  assert.ok(cmds.length > 0 && cmds.every(([c, ...a]) => readOnly(c, a)), '읽기 명령만');
  assert.deepEqual([srv.posts.length, opened.length], [0, 0], '채널 글·worktree 없음');
  const ack = srv.acks[0];
  assert.equal(ack.result, 'done');
  const sum = openAtRest(ack.summary, me, { key: 'svcrun:301', rev: 1 });
  assert.equal(sum.text, 'main CI 가 깨졌어요.');
  assert.deepEqual(sum.look.suggestions, [{ title: 'CI 고치기', body: 'ci 실패: 테스트 하나' }, { title: '바로 고치기', body: '파일 고치기' }]);
  assert.deepEqual(sum.look.checked, ['GitHub acme/api', '@repo']);
  assert.match(notices[0].text, /할 일을 찾아 제안 2개를 남겼어요/);
  // 둘러볼 것이 없으면 에이전트를 부르지 않아요
  srv.connectors = [];
  srv.bot = { ...srv.bot, sealed: sealOwned({ platform: 'claude', permission: 'ask' }, me, { key: 'svcbot:3', rev: 1 }) };
  srv.queue.push(autoItem(2, 'lookaround'));
  runner.wake();
  await wait(() => srv.acks.length === 2, 'ack 2');
  assert.equal(calls.length, 1);
  assert.equal(openAtRest(srv.acks[1].summary, me, { key: 'svcrun:302', rev: 1 }).look.skipped, 'nothing');
  await runner.stop();
});

test('기억 정리 실행: 도구 없이 정리 → MEMORY.md 만 바뀌고 SOUL.md 그대로, 바뀐 곳 요약, [되돌리기]·정리 뒤 바뀜 확인·틀린 답은 쓰지 않음', async () => {
  const tidy = '<ohabout-memory>\n# 기억\n- owner/api: 시험은 npm test\n- 결제 e2e 가 실패하면 카드 만료일부터\n</ohabout-memory>\n<ohabout-memory-summary>겹친 줄 2개를 합치고 끝난 장애 메모를 뺐어요</ohabout-memory-summary>';
  const { srv, calls, home, runner } = setup([tidy, '형식이 틀린 답', '<ohabout-memory-same/>']);
  const dir = home.ensure({ id: 3, name: 'CI 지킴이' }, { platform: 'claude', purpose: 'CI 를 지켜요' });
  const before = '# 기억\n- owner/api: 시험은 npm test\n- owner/api: 시험은 npm test 로 돌려요\n- 12/1 장애: 끝남\n- 결제 e2e 가 실패하면 카드 만료일부터\n';
  home.writeMemory(3, before);
  const soul = readFileSync(join(dir, 'SOUL.md'), 'utf8');
  srv.queue.push(autoItem(5, 'upkeep'));
  runner.setUser({ id: OWNER, features: { serviceBots: true } });
  await wait(() => srv.acks.length === 1, 'ack');
  assert.equal(calls[0].mode, 'summary', '도구 없는 안전 실행');
  assert.match(calls[0].prompt, /<bot_memory_[0-9a-f]+>[\s\S]*12\/1 장애/);
  assert.match(calls[0].system, /SOUL\.md 를 고치지도 않아요/);
  assert.equal(readFileSync(join(dir, 'MEMORY.md'), 'utf8'), '# 기억\n- owner/api: 시험은 npm test\n- 결제 e2e 가 실패하면 카드 만료일부터\n');
  assert.equal(readFileSync(join(dir, 'SOUL.md'), 'utf8'), soul, 'SOUL.md 그대로');
  const sum = openAtRest(srv.acks[0].summary, me, { key: 'svcrun:305', rev: 1 });
  assert.equal(sum.text, '겹친 줄 2개를 합치고 끝난 장애 메모를 뺐어요');
  assert.deepEqual([sum.upkeep.changed, sum.upkeep.added, sum.upkeep.removed], [true, 0, 2]);
  assert.deepEqual(sum.upkeep.lines.map((l) => l.t + l.s), ['-- owner/api: 시험은 npm test 로 돌려요', '-- 12/1 장애: 끝남']);
  assert.equal(home.files(3).upkeep.canRevert, true);
  // [되돌리기]: IPC 로 되돌리면 정리 전 판이 돌아오고 서버 실행에 reverted 표시
  const ipc = createSvcIpc({ api: srv.api, me: () => me, device: () => 'mac-a', runner, home, respond: () => false });
  await assert.rejects(ipc.revertUpkeep(3, 999), (e) => e.code === 'not_latest');
  assert.deepEqual(await ipc.revertUpkeep(3, 305), { reverted: true, marked: true });
  assert.equal(readFileSync(join(dir, 'MEMORY.md'), 'utf8'), before);
  assert.deepEqual(srv.marks, [{ run: 305, key: 'reverted', value: true }]);
  assert.equal(home.files(3).upkeep.reverted, true);
  await assert.rejects(ipc.revertUpkeep(3, 305), (e) => e.code === 'reverted');
  // 정리 뒤에 기억이 더 바뀌었으면 force 없이는 거절
  home.applyUpkeep(3, 306, '# 기억\n- 정리한 판\n');
  home.writeMemory(3, '# 기억\n- 정리한 판\n- 그 뒤에 더한 줄\n');
  assert.equal(home.files(3).upkeep.changedSince, true);
  assert.throws(() => home.revertUpkeep(3, 306), (e) => e.code === 'changed_since');
  home.revertUpkeep(3, 306, { force: true });
  assert.equal(readFileSync(join(dir, 'MEMORY.md'), 'utf8'), before);
  // 틀린 답은 쓰지 않고 기억을 그대로 둬요(주인이 할 일이 없으니 실패로 보이지 않고, 까닭은 이 Mac 의 기록에만)
  srv.queue.push(autoItem(7, 'upkeep'));
  runner.wake();
  await wait(() => srv.acks.length === 2, 'ack 2');
  assert.deepEqual([srv.acks[1].result, srv.acks[1].error], ['done', undefined]);
  const kept = openAtRest(srv.acks[1].summary, me, { key: 'svcrun:307', rev: 1 });
  assert.deepEqual([kept.upkeep.skipped, upkeepLine({ state: 'done', summary: kept })], ['kept', '기억을 그대로 뒀어요']);
  assert.equal(readFileSync(join(dir, 'MEMORY.md'), 'utf8'), before);
  // 바꿀 것이 없다는 답
  srv.queue.push(autoItem(8, 'upkeep'));
  runner.wake();
  await wait(() => srv.acks.length === 3, 'ack 3');
  assert.equal(openAtRest(srv.acks[2].summary, me, { key: 'svcrun:308', rev: 1 }).upkeep.skipped, 'same');
  // 빈 기억은 에이전트를 부르지 않아요
  home.writeMemory(3, '# 기억\n\n');
  const n = calls.length;
  srv.queue.push(autoItem(9, 'upkeep'));
  runner.wake();
  await wait(() => srv.acks.length === 4, 'ack 4');
  assert.equal(calls.length, n);
  assert.equal(openAtRest(srv.acks[3].summary, me, { key: 'svcrun:309', rev: 1 }).upkeep.skipped, 'empty');
  assert.deepEqual(srv.posts, []);
  await runner.stop();
});

test('서비스 봇의 허용을 거두면 둘러보기·기억 정리는 실패나 알림 없이 건너뛰고, 다시 허용하면 다음 차례부터 해요', async () => {
  for (const kind of ['lookaround', 'upkeep']) {
    const answers = kind === 'lookaround' ? '살펴볼 것이 없어요' : '바꿀 것이 없어요';
    let hang = true;
    let abort = null;
    const { srv, calls, home, runner, notices } = setup([(o) => (hang ? new Promise((_, no) => { abort = true; o.signal.addEventListener('abort', () => no(new Error('aborted'))); }) : answers)],
      { lookRun: async () => JSON.stringify([{ name: 'ci', status: 'completed', conclusion: 'failure', headBranch: 'main' }]) });
    srv.connectors = [{ provider: 'github', providerLabel: 'GitHub', state: 'on', status: 'ok', scopes: ['acme/api'] }];
    home.ensure({ id: 3, name: 'CI 지킴이' }, { platform: 'claude', purpose: 'CI 를 지켜요' });
    home.writeMemory(3, '# 기억\n- 시험은 npm test\n- 시험은 npm test 로 돌려요\n');
    const memory = home.files(3).memory;
    let off = true;
    runner.consentOff = async (grants) => (off ? grants : []);
    srv.queue.push(autoItem(11, kind));
    runner.setUser({ id: OWNER, features: { serviceBots: true } });
    await wait(() => srv.acks.length === 1, `${kind} 시작 전`);
    assert.equal(calls.length, 0);
    off = false;
    srv.queue.push(autoItem(12, kind));
    runner.wake();
    await wait(() => abort, `${kind} 도는 중`);
    runner.withdraw([], [{ provider: 'claude', scope: 'service', roomId: null, version: 1 }]);
    await wait(() => srv.acks.length === 2, `${kind} 멈춤`);
    assert.deepEqual(srv.acks.map((a) => [a.result, a.error]), [['cancelled', 'ai_consent'], ['cancelled', 'ai_consent']], kind);
    assert.deepEqual([notices, home.files(3).memory], [[], memory]);
    hang = false;
    srv.queue.push(autoItem(13, kind));
    runner.wake();
    await wait(() => srv.acks.length === 3, `${kind} 다음 차례`);
    assert.equal(srv.acks[2].result, 'done', kind);
    await runner.stop();
  }
  assert.match(stopText('ai_consent'), /동의/, '기록에는 까닭이 보여요');
});
