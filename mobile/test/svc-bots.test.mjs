// 폰의 서비스 봇 화면(D-38·D-41): 계산(ui/svcBots.js), 승인 묶기(aiState.js), 화면에 이어진 자리. 폰에 없는 것은 test/svc-phone-none.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setLocale } from '@core/i18n/index.mjs';
import { afterFail, autoRows, botGone, botRow, botSuggestions, botWaitCount, botsRunning, keepSends, lastRunId, mergeRuns, needsAi, nowAgain, nowSeen, pendingSends, runItem, sendFail, settle, statusText, todoRows, triggerRows } from '../src/ui/svcBots.js';
import { talkOrder } from '@app/lib/serviceBots.js';
import { ApprovalQueue } from '../src/ui/aiFeed.js';
import { approvalQuestion, approvalWhere, approveLabel, asksOf, directAllow, macOnlyText, svcAsks, taskAsks, waitingTotal } from '../src/ui/aiState.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const NOW = Date.parse('2026-12-24T03:00:00Z');
const ago = (min) => new Date(NOW - min * 60e3).toISOString();
const run = (id, o = {}) => ({ id, kind: 'chat', state: 'done', roomId: null, triggerId: null, error: '', createdAt: ago(10), startedAt: ago(9), endedAt: ago(7), summary: { text: `답 ${id}`, ask: `글 ${id}` }, ...o });
const bot = (o = {}) => ({ id: 1, name: '말벗', state: 'on', thisMac: true, host: 'MacBook', hasHost: true, places: 0, active: [], live: [], last: null, next: null, ...o });

test('목록 줄: 승인 기다림 > 하는 중 > 차례 기다림 > 마지막 일. Mac 이 꺼져 있으면 지금 상태를 말하지 않아요', () => {
  const ask = { kind: 'tool', tool: 'Bash', act: 'command', detail: 'npm test', svcBot: { botId: 1, runId: 9 } };
  const busy = bot({ active: [{ runId: 9, state: 'running', step: '', startedAt: ago(1) }], live: [{ id: 9, state: 'running' }], last: run(8) });
  const waits = botRow(busy, { asks: [ask], now: NOW });
  assert.deepEqual([waits.line, waits.tail.kind], ['이 명령을 실행할까요?', 'wait']);
  // 무엇을 묻는지 모를 때: 줄 끝의 "승인 기다림"과 같은 말을 두 번 하지 않아요(S2M-15)
  const held = { live: [{ id: 9, state: 'needs_owner' }] };
  const rowOf = (o) => { const r = botRow(bot({ ...held, ...o }), { now: NOW }); return [r.line, r.tail.text]; };
  assert.deepEqual(rowOf({ thisMac: false, host: 'iMac' }), ['iMac', '승인 기다림']);
  assert.deepEqual(rowOf({ active: [{ runId: 9, state: 'needs_owner', ask: '배포해 줘\n조심해서', startedAt: ago(1) }] }), ['배포해 줘', '승인 기다림']);
  assert.deepEqual(rowOf({}), ['', '승인 기다림']);
  assert.equal(waits.tail.text, '승인 기다림');
  assert.equal(botRow(busy, { asks: [{ ...ask, kind: 'choice', questions: [{ id: 'q', question: '어디로 보낼까요?', options: [] }] }], now: NOW }).tail.text, '답 기다림', '질문이면 답(S2I-06)');
  assert.equal(botRow(busy, { now: NOW }).tail.kind, 'busy');
  assert.equal(botRow(bot({ live: [{ id: 9, state: 'waiting_mac' }], last: run(8) }), { now: NOW }).at, null);
  const last = botRow(bot({ last: run(8) }), { now: NOW });
  assert.deepEqual([last.line, last.at], ['답 8', ago(7)]);
  assert.deepEqual(botRow(busy, { asks: [ask], still: true, now: NOW }), { line: '답 8', at: ago(7), tail: null });
});

test('목록 줄: 마지막 일이 실패한 봇은 줄 끝에 표시하고, 멈춘 봇은 멈춤으로', () => {
  const failed = (min) => bot({ last: run(8, { state: 'failed', error: 'run_error', summary: null, endedAt: ago(min) }) });
  assert.equal(botRow(failed(5), { now: NOW }).tail.kind, 'failed');
  assert.equal(botRow(failed(25 * 60), { now: NOW }).tail.kind, 'failed', '하루가 지나도 다시 해낼 때까지(S5P-46: 줄에는 실패한 까닭이 있는데 [실패]만 빠졌어요)');
  assert.equal(botRow({ ...failed(25 * 60), state: 'paused' }, { now: NOW }).tail.kind, 'paused', '멈춰 둔 봇은 하루가 지나면 멈춤');
  assert.equal(botRow({ ...failed(5), state: 'paused' }, { now: NOW }).tail.kind, 'failed');
  assert.equal(botRow(bot({ state: 'paused', last: run(8) }), { now: NOW }).tail.kind, 'paused');
  assert.equal(statusText(null), '', '아직 모르는 봇(알림으로 연 화면)');
});

test('대화 한 칸: 내가 시킨 글은 답이 오기 전에도 보이고, 승인 카드가 있으면 기다린다는 줄을 또 두지 않아요', () => {
  const live = run(9, { state: 'running', summary: null, endedAt: null });
  assert.equal(runItem(live, { asked: { 9: '이 폰에서 보낸 글' } }).mine, '이 폰에서 보낸 글');
  assert.equal(runItem(live, { active: [{ runId: 9, ask: '도는 일의 글' }] }).mine, '도는 일의 글');
  assert.equal(runItem({ ...live, ask: '기다리는 요청의 글' }).mine, '기다리는 요청의 글');
  const held = { ...live, state: 'needs_owner' };
  assert.equal(runItem(held, { bot: bot() }).live.kind, 'wait');
  assert.equal(runItem(held, { bot: bot(), carded: true }).live, null);
  assert.match(runItem(held, { bot: bot({ thisMac: false }) }).live.text, /MacBook/, '다른 Mac 의 일이면 어느 Mac 인지');
});

test('대화 한 칸: 스스로 한 일은 까닭과 함께, 긴 결과도 접지 않아요(Mac 과 같음). 끝나지 못한 일은 까닭을', () => {
  const long = run(5, { kind: 'schedule', triggerId: 3, summary: { text: Array.from({ length: 30 }, (_, i) => `줄 ${i}`).join('\n') } });
  const x = runItem(long, { bot: bot() });
  assert.deepEqual([x.mine, x.icon, 'fold' in x, x.text.split('\n').length], ['', 'Clock', false, 30]);
  assert.ok(x.cause);
  const s = read('../src/ui/SvcBots.jsx');
  assert.doesNotMatch(s, /svcb-fold|mobile\.svcBots\.more/, '답 글을 접는 칸이 없어요');
  assert.doesNotMatch(read('../src/ui/svcBots.css'), /\.svcb-fold/);
  assert.ok(runItem(run(6, { state: 'failed', error: 'run_error', summary: null })).bad.text);
  assert.ok(runItem(run(6, { state: 'cancelled', summary: null })).gone);
  assert.equal(runItem(run(7, { summary: { text: 'x', pr: { url: 'javascript:alert(1)', number: 1 } } })).out.chips[0].url, '', 'http 주소만 링크로');
  assert.equal(runItem(run(7, { summary: { text: 'x', look: { n: 2 }, setups: 1 } })).notes.length, 2, '제안 목록을 주지 않는 옛 Mac·설정 바꾸기는 Mac 에서 본다고 알려요');
});

test('끝낸 일이 어디 있는지: PR·바뀐 파일은 칩으로, 올리지 못한 까닭은 한 줄로(Mac 봇 화면과 같음, S2B-19)', () => {
  const pr = runItem(run(7, { summary: { text: 'x', pr: { url: 'https://github.com/o/r/pull/3', number: 3 }, branch: 'ohabout/sb1-r7', files: 2 } }));
  assert.deepEqual([pr.out.note, pr.out.chips.map((c) => c.label)], ['', ['PR #3', '파일 2개 바뀜']]);
  const kept = runItem(run(7, { summary: { text: 'x', note: '옛 글', branch: 'ohabout/sb1-r7', files: 2, l10n: { note: '옛 글', noteCode: 'noRemote', nBranch: 'ohabout/sb1-r7' } } }));
  assert.equal(kept.out.note, '원격 저장소(origin)가 없어 브랜치 ohabout/sb1-r7에만 커밋했어요.');
  assert.deepEqual(kept.out.chips.map((c) => c.label), ['파일 2개 바뀜'], '줄이 말한 브랜치는 되풀이하지 않아요');
});

test('긴 답: Mac 이 준 답을 그대로, 앞부분만 담긴 것이면 어디까지인지 알려요(S2B-27)', () => {
  assert.deepEqual([runItem(run(7, { summary: { text: '가'.repeat(9000) } })).cut, runItem(run(7, { summary: null })).cut], [0, 0]);
  assert.equal(runItem(run(7, { summary: { text: '가'.repeat(30000), cut: true } })).cut, 30000);
});

test('자동 실행: 꺼진 것·때를 읽지 못한 것도 그대로 알리고, 봇이 스스로 하는 정리는 빼요', () => {
  const base = { kind: 'schedule', state: 'on', action: 'ai', schedule: { kind: 'daily', time: '09:00', tz: 'Asia/Seoul' }, nextAt: new Date(NOW + 3600e3).toISOString(), text: '빌드를 살펴봐요\n둘째 줄' };
  const rows = triggerRows([{ id: 1, ...base }, { id: 2, ...base, state: 'paused' }, { id: 3, ...base, broken: true }, { id: 4, ...base, kind: 'upkeep' }, { id: 5, ...base, kind: 'lookaround' }], '말벗', NOW);
  assert.deepEqual(rows.map((r) => [r.id, r.off]), [[1, false], [2, true], [3, false]]);
  assert.equal(rows[0].job, '빌드를 살펴봐요');
  assert.equal(new Set(rows.map((r) => r.when)).size, 3);
});

test('쪽 합치기: 번호로 한 번만, 나중에 받은 것으로, 오래된 것부터', () => {
  assert.deepEqual(mergeRuns([run(3), run(2, { state: 'running' })], null, [run(2), run(1)]).map((r) => [r.id, r.state]), [[1, 'done'], [2, 'done'], [3, 'done']]);
});

// ---------- 보낸 글과 요청 번호

const LOST = { failed: '끊겼어요', code: 'timeout' };

test('대화 차례: 먼저 시작한 일이 아직 돌면 끝난 대화 아래에 두고, 끝나면 그 자리에 그대로 있어요(Mac 과 같은 함수)', () => {
  const early = run(1, { kind: 'mention', state: 'running', endedAt: null });
  const list = [early, run(2, { endedAt: ago(6) }), run(3, { endedAt: ago(4) }), run(4, { state: 'waiting_mac', endedAt: null })];
  const ids = (x) => talkOrder(x).map((r) => r.id);
  assert.deepEqual(ids(list), [2, 3, 1, 4]);
  assert.deepEqual(ids([{ ...early, state: 'needs_owner' }, ...list.slice(1)]), [2, 3, 1, 4], '허용을 기다리는 일도 아래에');
  assert.deepEqual(ids([{ ...early, state: 'done', endedAt: ago(1) }, ...list.slice(1)]), [2, 3, 1, 4], '끝난 뒤 위로 튀지 않음');
  assert.deepEqual(ids([run(3), run(2), run(1)]), [1, 2, 3], '같은 때 끝났으면 번호대로');
  assert.deepEqual(list.map((r) => r.id), [1, 2, 3, 4], '받은 목록은 그대로(이전 것 받기는 번호로 해요)');
  assert.match(read('../src/ui/SvcBots.jsx'), /const talk = useMemo\(\(\) => talkOrder\(runs\), \[runs\]\);\n  const recent = useMemo\(\(\) => \[\.\.\.runs\]\.reverse\(\), \[runs\]\);\n  const items = useMemo\(\(\) => talk\.map\(/);
  assert.match(read('../../app/src/components/ServiceBotChat.jsx'), /talkOrder\(runs\.filter\(/);
});

test('답을 받지 못한 글: 실행에 실린 요청 번호로 맞춰 "보내지 못함"을 스스로 거둬요', () => {
  const x = { askId: 'a1', text: '고쳐 줘', at: ago(3), after: 5, ...LOST };
  assert.equal(pendingSends([x], [run(5)], new Set())[0].state, 'failed');
  assert.deepEqual(pendingSends([x], [run(6, { askId: 'a1' })], new Set()), [], '목록에 있으면 바로');
  assert.deepEqual(keepSends([x], [run(6, { askId: 'a1' })], []), []);
  // 같은 글을 다른 기기에서 보낸 실행은 이 글이 아니에요
  assert.deepEqual(keepSends([x], [run(6, { askId: 'b2', summary: { ask: '고쳐 줘' } })], []), [x]);
  // 아직 일하는 중이라 실행에 글이 없으면, 보낸 글로 들고 있어 대화에 그 글이 보여요
  const going = keepSends([x], [run(6, { askId: 'a1', state: 'running', summary: null })], []);
  assert.deepEqual(going, [{ askId: 'a1', text: '고쳐 줘', at: ago(3), runId: 6 }]);
});

test('답을 받지 못한 글: 번호를 주지 않는 옛 서버에서는 그 뒤에 생긴 같은 글의 실행 하나와 짝지어요', () => {
  const mk = (askId, o) => ({ askId, text: '고쳐 줘', at: ago(3), after: 5, ...LOST, ...o });
  const same = (id, o) => run(id, { summary: { ask: '고쳐 줘' }, ...o });
  assert.deepEqual(keepSends([mk('a1')], [same(6)], []), []);
  assert.equal(keepSends([mk('a1')], [same(5)], []).length, 1, '보내기 전의 실행은 아니에요');
  assert.equal(keepSends([mk('a1')], [same(6, { kind: 'mention' })], []).length, 1);
  assert.deepEqual(keepSends([mk('a1'), mk('a2')], [same(6)], []).map((x) => x.askId), ['a2'], '실행 하나로 글 둘을 거두지 않아요');
  assert.equal(keepSends([mk('a1'), { askId: 'a0', text: '고쳐 줘', at: ago(4), runId: 6 }], [same(6)], []).length, 1, '이미 짝이 있는 실행');
  assert.equal(keepSends([mk('a1', { code: 'consent_required' })], [same(6)], []).length, 1, 'Mac 이 거절한 글은 가지 않았어요');
});

test('받은 글: 글이 함께 오면 놓고, Mac 이 이미 받았다고 한 번호도 놓아요', () => {
  const x = { askId: 'a1', text: '글', at: ago(3), runId: 9 };
  assert.equal(keepSends([x], [run(9, { state: 'running', summary: null })], []).length, 1);
  assert.deepEqual(keepSends([x], [run(9, { state: 'running', summary: null })], [{ runId: 9, ask: '글' }]), []);
  assert.deepEqual(keepSends([x], [run(9)], []), []);
  assert.deepEqual(keepSends([x], [run(9, { state: 'cancelled', summary: null })], []), [x], '막 멈춘 실행에는 아직 글이 없어요: 말풍선이 사라졌다 나타나지 않게(S2M q3)');
  assert.equal(runItem(run(9, { state: 'cancelled', summary: null }), { asked: { 9: '글' } }).mine, '글');
  assert.deepEqual(keepSends([x], [run(30), run(29)], []), [], '목록에서 밀려난 옛 실행');
  assert.equal(keepSends([x], [run(8)], []).length, 1, '아직 목록에 오지 않은 새 실행');
  assert.deepEqual(keepSends([{ askId: 'a1', text: '글', known: true }], [run(30)], []), []);
  assert.equal(lastRunId([run(3), run(7)], [{ runId: 9 }, {}]), 9);
});

test('일할 AI 가 없는 봇: Mac 과 같은 말에 [일할 AI 정하기](폰에서 고름, WP10), 고르기 전에는 ↻ 를 두지 않아요(S2M-08)', () => {
  assert.equal(sendFail({ code: 'no_platform' }, '다른 글'), '일할 AI를 정하지 않았어요.');
  assert.equal(sendFail({ code: 'timeout' }, '응답이 없어요.'), '응답이 없어요.');
  const r = run(9, { state: 'failed', error: 'no_platform', summary: null });
  assert.deepEqual([runItem(r, {}).bad.text, runItem(r, {}).bad.pickAi], ['일할 AI를 정하지 않았어요.', true]);
  // 그 뒤에 AI 를 정한 봇: 고르라고 하지 않고 그때 왜 못 했는지만 말해요(대화와 목록 줄)
  assert.deepEqual([runItem(r, { bot: bot({ platform: 'claude' }) }).bad.text, runItem(r, { bot: bot({ platform: 'claude' }) }).bad.pickAi], ['일할 AI를 정하지 않았어요.', false]);
  assert.equal(botRow(bot({ platform: 'claude', last: r }), { now: NOW }).line, '일할 AI를 정하지 않았어요.');
  assert.equal(botRow(bot({ last: r }), { now: NOW }).line, '일할 AI를 정하지 않았어요.');
  assert.deepEqual([needsAi('no_platform', bot()), needsAi('no_platform', bot({ platform: 'codex' })), needsAi('timeout', bot())], [true, false, false]);
  assert.doesNotMatch(read('../src/ui/svcBots.js'), /mobile\.svcBots\.pickAi/, '"Mac에서 선택해 주세요" 글은 없어요');
  assert.match(read('../src/ui/SvcBots.jsx'), /onRetry=\{x\.code === 'no_platform' && !bot\?\.platform \? null : \(\) => \{ void deliver\(x\); \}\}/);
});

test('[지금 하기] 번호: 답만 끊겼으면 같은 번호로 다시, 간 것이 보이거나 오래 지났으면 새 번호로', () => {
  const now = { askId: 'n1', at: NOW, after: 5 };
  assert.equal(nowAgain(now, NOW + 60e3), now);
  assert.equal(nowAgain(now, NOW + 11 * 60e3), null, '오래된 번호로 조용히 끝나지 않게');
  assert.equal(nowAgain(undefined, NOW), null);
  assert.equal(nowSeen(now, [run(6, { kind: 'manual', askId: 'n1' })]), true);
  assert.equal(nowSeen(now, [run(6, { kind: 'manual', askId: 'n2' })]), false, '다른 기기에서 누른 것');
  assert.deepEqual([nowSeen(now, [run(6, { kind: 'manual' })]), nowSeen(now, [run(5, { kind: 'manual' })])], [true, false], '번호를 주지 않는 옛 서버');
});

test('다시 받은 뒤의 초안: 간 것만 비우고, 바뀐 것이 없으면 같은 값이라 다시 저장하지 않아요', () => {
  const sent = { askId: 'a1', text: '글', at: ago(3), after: 5, ...LOST };
  const now = { askId: 'n1', at: NOW, after: 5 };
  const note = { svc: [sent], now };
  assert.equal(settle(note, [run(5)], [], NOW), note);
  assert.equal(settle(null, [run(5)]), null);
  assert.deepEqual(settle(note, [run(6, { kind: 'manual', askId: 'n1' })], [], NOW), { svc: [sent], now: undefined }, '글은 남기고 [지금 하기]만');
  assert.deepEqual(settle(note, [run(6, { askId: 'a1' })], [], NOW), { svc: [], now });
  assert.deepEqual(settle(note, [run(5)], [], NOW + 11 * 60e3), { svc: [sent], now: undefined }, '다시 쓰지 않을 지난 번호');
  assert.equal(settle({ now }, [run(5)], [], NOW + 11 * 60e3), null);
  assert.equal(settle(note, [run(6, { askId: 'a1' }), run(7, { kind: 'manual', askId: 'n1' })]), null);
});

test('보내지 못한 뒤: 동의 창에서 취소한 글은 입력칸으로, 그 밖은 말풍선에. 지운 봇과 서비스 봇을 끈 서버는 다시 읽지 않아요', () => {
  assert.deepEqual([afterFail({ code: 'consent_declined' }), afterFail({ code: 'timeout' }), afterFail({ code: 'svc_bot_off' })], ['back', 'row', 'row']);
  assert.deepEqual([botGone({ code: 'no_svc_bot' }), botGone({ code: 'not_found' }), botGone({ code: 'offline' }), botGone(null)], [true, true, false, false]);
});

test('봇 화면: 지운 봇이면 받아 둔 대화를 비우고 입력칸·↻ 를 꺼요(쓰던 글은 지우지 않음). [지금 하기] 번호는 초안에 두어요', () => {
  const s = read('../src/ui/SvcBots.jsx');
  assert.match(s, /if \(botGone\(e\)\) \{ for \(const k of \[\.\.\.opened\.keys\(\)\]\)[^\n]*opened\.delete\(k\); setGot\(null\); \}/);
  assert.match(s, /const typeOff = offline \|\| old \|\| gone \|\| !data;/);
  assert.match(s, /<BotComposer draft=\{draft\} name=\{title\} disabled=\{typeOff\}/);
  assert.match(s, /<SendState failed=\{x\.state === 'failed'\} blocked=\{offline \|\| gone\}/);
  assert.match(s, /problem && \(!bots \|\| botGone\(problem\)\)/);
  assert.match(s, /const now = nowAgain\(draft\.state\.note\?\.now\) \|\| \{ askId: remote\.svcBots\.newId\(\)/);
  assert.match(s, /setNote\(\(\) => \(\{ now \}\)\);\n[^\n]*\n[^\n]*\n\s*try \{ await remote\.svcBots\.runNow\(botId, now\.askId\); done\(\);/, '보내기 전에 적어 두고, 받았으면 비워요(test/svc-run-now.test.mjs)');
});

test('로그아웃하면 봇 목록·대화·사진을 메모리에서 지워요. 늦게 온 사진도 다시 담지 않아요', () => {
  assert.match(read('../src/ui/SvcBots.jsx'), /export function forgetSvcBots\(\) \{ lists\.clear\(\); opened\.clear\(\); going\.clear\(\); logs\.clear\(\); targets\.clear\(\); forgetSvcPhotos\(\); \}/);
  assert.match(read('../src/ui/SvcMessage.jsx'), /forgetSvcPhotos = \(\) => photos\.clear\(\)/);
  assert.match(read('../src/ui/SvcMessage.jsx'), /if \(photos\.has\(key\)\) photos\.set\(key, s\)/);
  assert.match(read('../src/ui/MobileApp.jsx'), /if \(u\) \{[\s\S]*?\n\s*return;\n\s*\}[\s\S]*?forgetSvcBots\(\);\n\s*forgetRoomDrafts\(room\);/);
});

// ---------- 승인

const svcAsk = (id, botId, o = {}, more = {}) => ({ id, kind: 'tool', canRespond: true, ai: 'claude', scope: { kind: 'room', roomId: 5 }, roomTitle: '배포 준비', svcBot: { botId, botName: '말벗', runId: 9, ...o }, ...more });
const TASK = { id: 1, kind: 'tool', canRespond: true, ai: 'claude', scope: { kind: 'solo', key: 's1' } };
const ROOM = { id: 2, kind: 'tool', canRespond: true, ai: 'claude', scope: { kind: 'room', roomId: 5 } };

test('승인 묶기: 봇의 요청은 그 봇 화면에만, 채널의 내 AI 칸·작업 수에는 섞이지 않아요', () => {
  const list = [TASK, ROOM, svcAsk(3, 1), svcAsk(4, 2)];
  const ids = (x) => x.map((a) => a.id);
  assert.deepEqual([ids(taskAsks(list)), ids(svcAsks(list)), ids(svcAsks(list, 2))], [[1, 2], [3, 4], [4]]);
  assert.deepEqual(ids(asksOf(list, { kind: 'svc', botId: 1 })), [3]);
  assert.deepEqual(ids(asksOf(list, { kind: 'room', roomId: 5 })), [2], '봇이 그 채널에서 하는 일이라도');
  assert.deepEqual(ids(asksOf(list, { kind: 'solo', key: 's1' })), [1]);
});

test('에이전트 탭의 수: 봇의 요청도 답을 기다리는 작업으로 함께 세요', () => {
  const task = { id: 1, kind: 'tool', scope: { kind: 'solo', key: 'k' } };
  assert.equal(waitingTotal([task, svcAsk(3, 1), svcAsk(3, 2)]), 3);
});

test('서비스 봇 탭의 숫자: 목록에 "승인 기다림"으로 보이는 것과 같게 세요', () => {
  const idle = bot({ id: 1 });
  const held = bot({ id: 2, live: [{ id: 9, state: 'needs_owner' }] }); // 다른 Mac 이 묻는 중이라 이 폰에 요청이 없어요
  const own = bot({ id: 3, asks: 2 }); // 봇이 따로 모아 둔 확인할 것
  const asked = bot({ id: 4 });
  assert.equal(botWaitCount([idle], []), 0, '쉬는 봇');
  assert.equal(botWaitCount([asked], [svcAsk(1, 4), svcAsk(2, 4)]), 2, '요청이 있는 봇은 요청 수');
  assert.equal(botWaitCount([held], []), 1, 'needs_owner 는 하나');
  assert.equal(botWaitCount([own], []), 2, 'bot.asks 만 있어도 그 수');
  assert.equal(botWaitCount([own], [svcAsk(3, 3)]), 3, '요청과 bot.asks 는 더해요');
  assert.equal(botWaitCount(null, [svcAsk(1, 4), svcAsk(2, 5)]), 2, '목록을 받기 전에는 아는 요청 수');
  assert.equal(botWaitCount([idle], [svcAsk(1, 99)]), 1, '목록에 없는 봇의 요청도 세요');
  const all = [idle, held, own, asked];
  const asks = [svcAsk(1, 4), svcAsk(2, 99)];
  assert.equal(botWaitCount(all, asks), 0 + 1 + 2 + 1 + 1);
  for (const b of all) assert.equal(botRow(b, { asks: asks.filter((a) => a.svcBot.botId === b.id), now: NOW }).tail?.kind === 'wait', b !== idle, `목록 줄과 같은 판단: ${b.id}`);
});

test('서비스 봇 탭은 Mac 막대 배지와 같게: 승인 요청 + 기다리는 외부 요청(ext), 일하는 중이면 점', () => {
  // Mac useServiceBots counts.asks: asks.length + 기다리는 외부 요청. 실행이 주인을 기다려도(needs_owner) 요청이 없으면 세지 않고, 기억 정리(bot.asks 에만 든 것)도 세지 않아요
  const held = bot({ id: 2, live: [{ id: 9, state: 'needs_owner' }], ext: 0 });
  const withExt = bot({ id: 3, asks: 3, ext: 2 });
  assert.equal(botWaitCount([held, withExt], []), 2);
  assert.equal(botWaitCount([held, withExt], [svcAsk(1, 2), svcAsk(2, 2), svcAsk(3, 99)]), 5);
  assert.equal(botWaitCount([bot({ id: 1, ext: 0 })], []), 0);
  assert.equal(botWaitCount([held, bot({ id: 3, asks: 2 })], []), 1 + 2, 'ext 를 모르는 옛 Mac 은 목록 줄로 세요');
  // 점: 일하는 중이거나 주인을 기다리는 실행(Mac counts.running)
  assert.equal(botsRunning([bot()]), false);
  assert.equal(botsRunning([bot(), held]), true);
  assert.equal(botsRunning([bot({ live: [{ id: 1, state: 'waiting_mac' }] })]), false);
  assert.equal(botsRunning([bot({ active: [{ runId: 1, state: 'running' }] })]), true);
  assert.equal(botsRunning(null), false);
});

test('승인 카드: 어느 봇이 어디서인지(채널 이름까지), 봇 이름은 한 번만', () => {
  assert.equal(approvalWhere(svcAsk(3, 1)), '말벗 · 배포 준비');
  assert.equal(approvalWhere(svcAsk(3, 1, { where: 'GitHub 이벤트 · owner/api#12' })), '말벗 · GitHub 이벤트 · owner/api#12');
  assert.equal(approvalWhere(svcAsk(3, 1, {}, { scope: null, roomTitle: '말벗 대화' })), '말벗', '봇 대화면 봇 이름만');
});

test('저장소의 Codex 설정을 묻는 확인: 도구가 아니라 설정을 묻는 제목(Mac 과 같은 글)', () => {
  const ask = svcAsk(3, 1, { codexConfig: true }, { tool: 'Codex 저장소 설정으로 실행' });
  try {
    for (const [lang, title] of [['ko', '저장소의 Codex 설정을 사용할까요?'], ['en', "Use the repository's Codex settings?"]]) { setLocale(lang); assert.equal(approvalQuestion(ask), title); }
  } finally { setLocale('ko'); }
});

test('승인 방식을 넓히는 확인: 사실대로의 제목과 "Mac에서 확인", 허용 단추의 글도 "이번만"이 아니에요', () => {
  const wide = svcAsk(3, 1, { permission: true }, { tool: '승인 방식 확인', canRespond: false, macOnly: 'settings' });
  try {
    for (const [lang, title, button] of [['ko', '봇의 승인 방식을 바꿀까요?', '승인'], ['en', "Change the bot's approval mode?", 'Approve']]) {
      setLocale(lang);
      assert.deepEqual([approvalQuestion(wide), approveLabel(wide)], [title, button]);
    }
  } finally { setLocale('ko'); }
  assert.equal(macOnlyText(wide.macOnly), '', '덧붙일 까닭이 없으면 "Mac에서 답해 주세요" 하나만');
  assert.equal(botRow(bot({ live: [{ id: 9, state: 'needs_owner' }] }), { asks: [wide], now: NOW }).line, '봇의 승인 방식을 바꿀까요?', '목록 줄도 같은 제목');
});

test('옛 Mac 의 승인 방식 확인: PC 작업으로 오지만 Mac 에서만 답하게 보이고, 진짜 PC 작업 확인은 그대로 답해요', async () => {
  const old = svcAsk(3, 1, { pcWork: true }, { tool: '승인 방식 확인', reason: '승인 방식이 ‘전체’로 넓어졌어요.', detail: '{}' }); // 1.0.97
  const dev = { ...old, id: 4, detail: '승인 방식 확인\n\n{}', parts: {} }; // 그 뒤 개발판
  const real = svcAsk(5, 1, { pcWork: true }, { tool: 'PC 작업', detail: '빌드를 고쳐요\n\n**봇이 지금까지 쓴 답**\n\n{}' });
  const off = svcAsk(6, 1, { pcWork: true }, { canRespond: false, macOnly: 'off' }); // 폰 승인을 끈 Mac: 내용이 없어 무엇인지 몰라요
  const on = {};
  const remote = { mac: { sid: 'm1' }, on: (type, fn) => { on[type] = fn; }, off() {}, approvals: { list: async () => [old, real, off] } };
  const queue = new ApprovalQueue({ remote });
  queue.start();
  await new Promise((r) => setTimeout(r, 0));
  on.approval({ approval: dev });
  const got = Object.fromEntries(queue.state.list.map((a) => [a.id, a]));
  queue.stop();
  for (const id of [3, 4]) {
    assert.deepEqual([got[id].canRespond, got[id].macOnly, approvalQuestion(got[id])], [false, 'settings', '봇의 승인 방식을 바꿀까요?']);
    assert.equal(directAllow(got[id]), false);
  }
  assert.equal(got[5], real);
  assert.equal(got[6], off);
});

test('낮은 화면(키 700 이하)의 승인 칸: 여백을 줄이고 명령을 까닭보다 먼저. 자리가 모자라면 입력칸이 아니라 이 칸이 줄어요', () => {
  const low = read('../src/ui/permit.css').match(/@media \(max-height: 700px\) \{\n([\s\S]*?)\n\}/)[1];
  assert.match(low, /html\.kb-fit \.ai-dock \{ max-height: calc\(\(100dvh - var\(--kb-fit, 0px\)\) \* \.46\); \}/);
  assert.doesNotMatch(low, /\.pm-(?:agent-)?why[^{]*\{ order:/, '까닭 → 명령의 차례는 큰 폰과 같아요');
  assert.doesNotMatch(low, /overflow|display: none|line-clamp/, '글을 가려서 줄이지 않아요');
});

test('키보드가 떠 있을 때의 승인 칸: 짧은 명령과 까닭이 다 보이는 높이까지 커지고, 모자라면 입력칸이 아니라 이 칸이 줄어요', () => {
  const left = String.raw`\(100dvh - var\(--kb-fit, 0px\)\)`;
  assert.match(read('../src/mobile.css'), new RegExp(String.raw`html\.kb-fit \.ai-dock \{ max-height: max\(${left} \* \.35, min\(${left} \* \.52, 16rem\)\); \}`));
  const css = read('../src/ui/permit.css');
  assert.match(css, /\n\.ai-dock:has\(> \.pm-card\) \{ flex: 0 1 auto; min-height: min\(6rem, calc\(\(100dvh - var\(--kb-fit, 0px\)\) \* \.35\)\);/, '키가 큰 폰에서 키보드가 없을 때도(큰 글씨)');
  const mid = css.match(/@media \(min-height: 701px\) and \(max-height: 820px\) \{\n([\s\S]*?)\n\}/)[1];
  assert.ok(mid.split('\n').every((x) => x.startsWith('  html.kb-fit ')), '키보드가 없을 때의 모양은 그대로');
});

test('큰 글씨: 입력칸 위 승인 칸은 글자에 맞춰 커지고, 넘치면 카드 안에서 굴러 단추가 늘 보여요', () => {
  assert.match(read('../src/ui/tasks.css'), /@media \(max-height: 640px\)[^{]*\{[^}]*\.ai-dock \{ max-height: max\(42vh, 12rem - 44px\); \}/);
  const css = read('../src/ui/permit.css');
  assert.match(css, /\.ai-dock > \.pm-card \{[^}]*overflow-y: auto;/);
  assert.match(css, /\.ai-dock > \.pm-card > \.ap-btns \{ position: sticky; bottom: 0; background: var\(--surface\); \}/);
  assert.match(css, /\.ai-dock > \.pm-card > \.pm-card-body > \* \{ flex: none; \}/, '내용 상자가 줄어 뒷줄이 숨으면 끝까지 보지 않고 승인할 수 있어요');
});

// ---------- 확인할 것(S5P-22·S2B-32) · 다른 사람이 쓴 글(S2B-30)

const todoAsk = (o = {}) => ({ id: 'x1', provider: 'github', providerLabel: 'GitHub', reason: 'unknown', state: 'pending', createdAt: ago(5), extUser: { login: 'kim' }, ref: { label: 'o/r#1', url: 'https://github.com/o/r/issues/1' }, preview: '고쳐 줘', text: '고쳐 줘\n둘째 줄', context: [{ author: '@lee', text: '앞 글' }], files: [], moreFiles: 0, mark: 'm1', ...o });
const actsOf = (row) => row.acts.map((a) => a.id);

test('확인할 것: 바깥에서 온 부탁은 누가 어디서 쓴 글인지와 [무시]·[이번만 승인]. [항상 승인]은 Mac 에만 있어요', () => {
  const [row] = todoRows({ asks: [todoAsk()] }, { botName: '말벗', now: NOW });
  assert.deepEqual([row.title, row.said, row.at, actsOf(row)], ['@kim · GitHub o/r#1', '고쳐 줘', '5분 전', ['ignore', 'once']]);
  assert.deepEqual(row.acts.map((a) => a.label), ['무시', '이번만 승인']);
  assert.deepEqual(row.more, ['@lee: 앞 글', '고쳐 줘\n둘째 줄'], '펼치면 봇이 받는 글 모두');
  assert.equal(row.url, 'https://github.com/o/r/issues/1');
  // 다 오지 않은 글·읽지 못한 글·폰 승인을 끈 Mac: 보지 못한 것을 승인하지 않아요
  for (const [o, opt] of [[{ cut: true, mark: undefined, text: undefined, context: undefined }], [{ preview: '', mark: undefined }], [{}, { answers: false }]]) {
    const [r] = todoRows({ asks: [todoAsk(o)] }, { now: NOW, ...opt });
    assert.deepEqual(actsOf(r), ['ignore'], JSON.stringify(o));
  }
  assert.match(todoRows({ asks: [todoAsk({ cut: true })] }, { now: NOW })[0].notes.join(), /Mac에서 답해 주세요/);
  assert.deepEqual(todoRows({ asks: [todoAsk({ state: 'expired' })] }, { now: NOW })[0].acts[1], { id: 'once', again: true }, '다시 보내기(RetryButton)');
  assert.match(todoRows({ asks: [todoAsk({ reason: 'loop' })] }, { botName: '말벗', now: NOW })[0].title, /^‘말벗’이 .*너무 자주 불려 멈췄어요$/);
  assert.equal(todoRows({ asks: [todoAsk({ ref: { url: 'javascript:alert(1)' } })] }, { now: NOW })[0].url, '');
});

test('확인할 것: 하지 못한 일은 무슨 일이었는지와 [다시 보내기], 바뀐 기억은 바뀐 줄과 [괜찮아요]', () => {
  const rows = todoRows({
    asks: [], missed: [{ id: 'i1', kind: 'mention', state: 'expired', roomId: 5, createdAt: ago(60), said: { who: '이도윤', text: '@말벗 배포해 줘' } }],
    memory: { lines: [{ t: '+', s: '- 금요일' }], added: 1, removed: 0, mark: 'mm' },
  }, { botName: '말벗', roomTitle: () => '배포 준비', now: NOW });
  assert.deepEqual(rows.map((r) => [r.title, r.notes, actsOf(r)]), [
    ['Mac이 꺼져 있어 하지 못했어요', ['배포해 줘 · 배포 준비'], ['retry']], ['밖에서 온 글을 읽고 기억이 바뀌었어요', [], ['memory', 'memoryOk']],
  ]);
  assert.equal(rows[1].mark, 'mm');
  assert.deepEqual(actsOf(todoRows({ memory: { lines: [], added: 0, removed: 0, mark: 'mm' } }, { answers: false })[0]), ['memory'], '[기억 보기]는 읽기만이라 남아요');
  assert.deepEqual(todoRows({ memory: { lines: [], added: 0, removed: 0, mark: 'mm' } }, { answers: false, memoryRead: false })[0].acts, [], '기억 보기를 모르는 옛 Mac');
  const [cut] = todoRows({ memory: { lines: [{ t: '+', s: '- 앞' }], added: 900, removed: 0, mark: 'mm', cut: true } }, { now: NOW });
  assert.deepEqual([actsOf(cut), /Mac에서 답해 주세요/.test(cut.notes.join())], [['memory'], true], '바뀐 줄을 다 보지 못한 기억');
  const [unread] = todoRows({ memory: { lines: [], added: 0, removed: 0, mark: '' } }, { now: NOW });
  assert.deepEqual([actsOf(unread), /Mac에서 답해 주세요/.test(unread.notes.join())], [['memory'], true], '무엇이 바뀌었는지 오지 않은 기억');
  assert.deepEqual(todoRows(undefined), [], '이 묶음을 모르는 옛 Mac');
});

test('목록·상태 글: 확인할 것만 있어도 무엇이 기다리는지 말해요', () => {
  const row = botRow(bot({ asks: 3, last: run(8) }), { now: NOW });
  assert.deepEqual([row.line, row.tail.kind], ['확인할 것 3개', 'wait']);
  assert.equal(statusText(bot({ asks: 1 }), [], NOW), '승인을 기다려요');
  assert.equal(botRow(bot({ asks: 3, last: run(8) }), { still: true, now: NOW }).line, '답 8');
});

test('남이 부른 일의 까닭: "멘션" 대신 그 사람이 쓴 글(도는 동안에도, 봇 이름은 빼고)', () => {
  const mention = (o) => runItem(run(8, { kind: 'mention', roomId: 5, ...o }), { bot: bot(), roomTitle: () => '배포 준비', active: [{ runId: 9, state: 'running', said: { who: 'a', text: '@말벗 로그 봐 줘' } }] }).cause;
  assert.equal(mention({ summary: { text: '끝', said: { who: '이도윤', text: '@말벗 문서를 고쳐 줘' } } }), '문서를 고쳐 줘 · 배포 준비');
  assert.equal(mention({ id: 9, state: 'running', summary: null }), '로그 봐 줘 · 배포 준비');
  assert.equal(mention({ state: 'waiting_mac', summary: null, said: { who: 'a', text: '@말벗 표' } }), '표 · 배포 준비');
  assert.equal(mention({}), '멘션 · 배포 준비');
});

test('둘러보기: 살펴본 곳과 제안을 Mac 봇 화면처럼 대화 칸에 그대로, 답한 제안에는 시킴·넘김 표시', () => {
  const look = run(11, { kind: 'lookaround', summary: { text: '', look: { n: 2, checked: ['@repo', 'Gmail'], suggestions: [{ title: '테스트 늘리기', body: '실패한 곳부터' }, { title: '문서 고치기', body: '' }] } }, marks: { s1: 'skipped' } });
  const x = runItem(look, { bot: bot() });
  assert.deepEqual(x.look, { checked: ['코드 저장소', 'Gmail'], items: [{ title: '테스트 늘리기', body: '실패한 곳부터', mark: '' }, { title: '문서 고치기', body: '', mark: '넘김' }] });
  assert.deepEqual(x.notes, [], '목록이 있으면 "Mac에서 볼 수 있어요"를 두지 않아요');
  assert.equal(x.did, true, '스스로 한 일은 한 일을 실행 Mac 기록에서');
  assert.equal(runItem(look, { bot: bot({ thisMac: false }) }).did, false, '다른 Mac 이 도는 봇은 읽지 않아요(Mac 과 같음)');
  assert.equal(runItem(run(12)).did, true, '내가 시킨 일도 Mac 봇 홈처럼 한 일을(WP10)');
  assert.equal(runItem(run(12, { state: 'running', summary: null })).did, false, '도는 일은 끝난 뒤에');
});

test('기억 정리: 바뀐 줄과 [되돌리기]는 가장 최근에 바꾼 정리 하나에만, 되돌린 뒤에는 되돌렸다고', () => {
  const up = (id, o = {}) => run(id, { kind: 'upkeep', summary: { text: '', upkeep: { changed: true, summary: '겹친 줄을 합쳤어요', added: 1, removed: 2, lines: [{ t: '+', s: '새 줄' }, { t: '-', s: '옛 줄' }] } }, ...o });
  const runs = [up(20), up(10)]; // 최근 것부터
  const last = runItem(up(20), { bot: bot(), recent: runs });
  assert.deepEqual([last.upkeep.revert, last.upkeep.added, last.upkeep.lines.length, last.upkeep.reverted], [true, 1, 2, false]);
  assert.equal(runItem(up(10), { bot: bot(), recent: runs }).upkeep.revert, false, '앞의 정리는 되돌리지 않아요');
  assert.equal(runItem(up(20), { bot: bot({ thisMac: false }), recent: runs }).upkeep.revert, false, '실행 Mac 에서만');
  const back = runItem(up(20, { marks: { reverted: true } }), { bot: bot(), recent: [up(20, { marks: { reverted: true } })] });
  assert.deepEqual([back.upkeep.revert, back.upkeep.reverted], [false, true]);
});

test('[다시 하기]: 실패·멈춘 마지막 일에만(Mac 봇 대화와 같은 canRetryRun), 서버가 again 으로 알려 주면 그대로', () => {
  const failed = run(30, { state: 'failed', error: 'run_error', summary: null });
  assert.equal(runItem(failed, { latest: true }).again, true);
  assert.equal(runItem(failed).again, false, '마지막 일이 아니면 두지 않아요');
  assert.equal(runItem({ ...failed, kind: 'schedule', again: false }, { latest: true }).again, false);
  assert.equal(runItem({ ...failed, kind: 'schedule', again: true }, { latest: true }).again, true);
  assert.equal(runItem(run(31), { latest: true }).again, false, '끝낸 일은 없어요');
  const s = read('../src/ui/SvcBots.jsx');
  assert.match(s, /await remote\.svcBots\.retryRun\(botId, runId\)/);
  assert.match(s, /<RetryButton className="btn sm" off=\{!!blocked\} title=\{blocked \|\| undefined\} onClick=\{onRetry\}>\{t\('ai\.chat\.retry'\)\}<\/RetryButton>/, 'Mac 처럼 실행 Mac 이 없으면 누를 수 없고 까닭은 말풍선');
});

test('긴 답의 [전체 보기]: "Mac에서 보세요" 대신 실행 Mac 의 기록에서 쪽마다 받아 이어요(Mac RunText 와 같음)', () => {
  const s = read('../src/ui/SvcBots.jsx');
  assert.match(s, /\{t\('bots\.runs\.cut', \{ n \}\)\} <button type="button" className="link-btn"[^>]*onClick=\{open\}>/);
  assert.match(s, /full === '' \|\| !log \? <p className="ai-tag-line">\{t\('bots\.runs\.cutElsewhere', \{ n \}\)\}<\/p>/, '기록이 없거나 다른 Mac 이 도는 봇이면 Mac 과 같은 말');
  assert.match(s, /const readsLog = !offline && !!data && bot\?\.thisMac !== false;/);
  assert.match(s, /logs\.clear\(\); targets\.clear\(\); forgetSvcPhotos\(\); \}/, '로그아웃하면 받은 기록·결과 올릴 곳도 비워요');
});

test('실행 기록 받기: 첫 쪽은 걸음만, 전문은 같은 Mac 에서 쪽마다 받아 이어요', async () => {
  const src = read('../src/bridge/remote.js');
  assert.match(src, /runLog: async \(botId, runId, \{ text = false \} = \{\}\) => \{/);
  assert.match(src, /for \(let part = 1; part < first\.parts; part\+\+\) all \+= \(await this\.request\('svcBots\.runLog', \{ botId, runId, part \}, mac\)\)\.text \|\| '';/);
  assert.match(src, /revertUpkeep: \(botId, runId, force = false\) => this\.request\('svcBots\.revertUpkeep', \{ botId, runId, \.\.\.\(force \? \{ force: true \} : \{\}\) \}\)/);
});

test('승인 카드: 입력칸 위가 아니라 그 실행의 칸 안에(Mac 봇 대화의 확인 카드 자리). 그 실행이 목록에 없으면 대화 끝에', () => {
  const s = read('../src/ui/SvcBots.jsx');
  assert.match(s, /ask=\{x\.id === askRun \? dockCard : null\}/);
  assert.match(s, /\{dock\.current && !items\.some\(\(x\) => x\.id === askRun\) \? <div className="ai-row ai"><div className="ai-card svcb-ask">\{dockCard\}<\/div><\/div> : null\}/);
  assert.doesNotMatch(s, /<AiDock dock=\{dock\} approvals=\{approvals\} \/>\n\s*<BotComposer/, '입력칸 위에는 두지 않아요');
  const css = read('../src/ui/svcBots.css');
  assert.match(css, /\.svcb-ask \.ai-dock > \.pm-card > \.ap-btns, \.svcb-ask \.ai-dock > \.pm-card\.ask > \.ap-ask > \.ap-btns \{ position: static; \}/, '단추는 카드 끝: 글을 지나야 닿아요');
});

// ---------- WP10: Mac 봇 홈과 같은 것(원본에 보낸 답·올린 글·기다리는 Mac 의 언제까지·둘러보기 제안·자동 실행 스위치)

test('원본에 보낸 답은 그 줄로(보내지 못했으면 [다시 보내기] 자리), 결과를 올린 채널 글은 누르는 줄로', () => {
  const x = runItem(run(8, { kind: 'webhook', roomId: 5, extReply: 'failed', ext: { provider: 'github', label: 'o/r#1', url: 'https://github.com/o/r/issues/1' }, summary: { text: '고쳤어요', resultMessageId: 77 } }), { bot: bot(), roomTitle: () => '배포 준비', now: NOW });
  assert.equal(x.reply.state, 'failed');
  assert.equal(x.reply.url, 'https://github.com/o/r/issues/1');
  assert.ok(x.reply.text);
  assert.deepEqual(x.posted, { roomId: 5, id: 77 });
  assert.deepEqual(runItem(run(9, { state: 'running', roomId: 5, cardMessageId: 70, summary: null }), { bot: bot(), now: NOW }).posted, { roomId: 5, id: 70, live: true }, '도는 일의 카드는 [열기]');
  const chat = runItem(run(10, { roomId: 5, summary: { text: '끝', ask: '글', resultMessageId: 80 } }), { bot: bot(), roomTitle: () => '배포 준비', now: NOW });
  assert.deepEqual([chat.posted, chat.postedText, chat.notes], [{ roomId: 5, id: 80 }, '배포 준비에도 올렸어요', []], '같은 말을 누르는 줄로(두 번 쓰지 않아요)');
  assert.equal(runItem(run(11, { ext: { url: 'javascript:x' }, extReply: 'sent' }), { now: NOW }).reply.url, '');
});

test('Mac 이 꺼져 기다리는 일은 언제까지 기다리는지(Mac 카드의 macOffUntil 과 같은 때)', () => {
  const other = bot({ thisMac: false });
  const x = runItem(run(8, { state: 'waiting_mac', until: new Date(NOW + 3 * 3600e3).toISOString(), summary: null }), { bot: other, now: NOW });
  assert.equal(x.live.kind, 'queue');
  assert.notEqual(x.live.text, runItem(run(8, { state: 'waiting_mac', summary: null }), { bot: other, now: NOW }).live.text, '언제까지가 붙어요');
});

test('둘러보기 제안: 답하지 않은 것만(Mac openSuggestions), 확인할 것에 [넘기기]·[시키기], 상태 글의 수에는 넣지 않아요', () => {
  const look = (id, o = {}) => run(id, { kind: 'lookaround', endedAt: ago(5), summary: { text: '', look: { n: 2, suggestions: [{ title: '테스트 늘리기', body: '실패한 곳부터\n둘째 줄' }, { title: '문서 고치기' }] } }, ...o });
  const open = botSuggestions([look(3, { marks: { s1: 'dismissed' } })], NOW);
  assert.deepEqual(open.map((s) => [s.runId, s.index, s.title]), [[3, 0, '테스트 늘리기']]);
  assert.deepEqual(botSuggestions([look(3, { endedAt: new Date(NOW - 8 * 864e5).toISOString() })], NOW), [], '일주일 지난 제안');
  const [row] = todoRows(undefined, { suggestions: open, now: NOW });
  assert.deepEqual([row.kind, row.title, row.said, actsOf(row)], ['sug', '테스트 늘리기', '실패한 곳부터', ['dismissed', 'asked']]);
  assert.deepEqual(row.acts.map((a) => a.label), ['넘기기', '시키기']);
});

test('기억을 읽지 못함: 확인할 것에 그 말과 [기억 보기](괜찮아요 없음)', () => {
  const [row] = todoRows({ memory: { lines: [], added: 0, removed: 0, mark: '', lost: true, review: false } }, { now: NOW });
  assert.deepEqual([row.title, actsOf(row), row.notes], ['전에 적어 둔 기억을 열 수 없어 새로 시작했어요.', ['memory'], []]);
});

test('자동 실행 스위치: 둘러보기·기억 정리는 있으면 그 번호로, 없으면 종류로(Mac 이 처음 켤 때 만들어요). 자동 실행 시트의 줄은 시각이 망가졌는지도', () => {
  assert.deepEqual(autoRows([{ id: 4, kind: 'lookaround', state: 'on' }]).map((x) => [x.id, x.which, x.on]), [['lookaround', { triggerId: 4 }, true], ['upkeep', { kind: 'upkeep' }, false]]);
  assert.equal(triggerRows([{ id: 9, kind: 'schedule', state: 'paused', broken: true, action: 'ai', text: '요약' }], '말벗', NOW)[0].broken, true);
});
