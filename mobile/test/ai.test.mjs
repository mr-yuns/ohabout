// 홈 대화(내 AI)·채널 AI 화면: 가짜 remote(가짜 Mac)로 화면 라우트, 승인 시트(canRespond true/false), Mac 꺼짐 표시, 스트림 이어 붙이기,
// 다시 구독(stale·앱이 앞에 옴·Mac이 다시 켜짐), 승인 대기 목록을 확인합니다. 화면 모듈은 vite 로 불러 서버 쪽에서 한 번 그려 봅니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Emitter } from '@core/index.mjs';
import { ApprovalQueue, ScopeFeed } from '../src/ui/aiFeed.js';
import { approvalLines, approvalStripText, approvalSubject, approvalSummary, approvalTitle, approvalWhere, choiceAnswer, folderName, folderShown, imageProblem, macOnlyText, mergeEntries, settleMine, toolNote, toolSummary } from '../src/ui/aiState.js';
import { tick } from './support/fakes.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const MAC1 = 'a'.repeat(24);
const MAC2 = 'b'.repeat(24);
const err = (code, message = code) => Object.assign(new Error(message), { code });

/**
 * 가짜 remote: room.remote 와 같은 모양. 요청은 calls 에 남기고, replies[op] 이 정한 값(함수면 부른 결과)을 돌려줍니다.
 * Mac의 이벤트는 fire(ev, data) 로 보냅니다.
 */
function fakeRemote({ online = true, macs } = {}) {
  const r = new Emitter();
  r.macs = macs || (online ? [{ sid: MAC1, device: 'MacBook', online: true, lastSeen: '' }] : []);
  r.picked = null;
  Object.defineProperty(r, 'mac', { get() { const on = r.macs.filter((m) => m.online); return r.picked ? on.find((m) => m.sid === r.picked) || null : on[0] || null; } });
  r.pickMac = (sid) => { r.picked = sid; r.emit('macs', r.macs); };
  r.calls = [];
  r.replies = {};
  const call = (op, args = {}) => {
    r.calls.push({ op, args });
    const v = r.replies[op];
    try { return Promise.resolve(typeof v === 'function' ? v(args) : v); } catch (e) { return Promise.reject(e); }
  };
  r.info = () => call('info');
  r.solo = {
    list: () => call('solo.list'), history: (key, cursor) => call('solo.history', { key, cursor }), start: (ai, folder) => call('solo.start', { ai, folder }),
    send: (key, text, o = {}) => call('solo.send', { key, text, ...o }), stop: (key) => call('solo.stop', { key }), watch: (key) => call('solo.watch', { key }), unwatch: (key) => call('unwatch', { key }),
  };
  r.room = {
    ask: (roomId, text, o = {}) => call('room.ask', { roomId, text, ...o }), log: (roomId, cursor) => call('room.log', { roomId, cursor }), stop: (roomId) => call('room.stop', { roomId }),
    watch: (roomId) => call('room.watch', { roomId }), unwatch: (roomId) => call('unwatch', { roomId }),
  };
  r.approvals = { list: () => call('approval.list'), respond: (id, answer) => call('approval.respond', { id, answer }) };
  r.fire = (ev, data) => r.emit(ev, data);
  r.ops = (op) => r.calls.filter((c) => c.op === op);
  return r;
}
const settle = async () => { for (let i = 0; i < 6; i += 1) await tick(); };
const fakeTimers = () => { const t = { fns: [], set: (fn) => { t.fns.push(fn); return t.fns.length; }, clear: (id) => { t.fns[id - 1] = null; } }; return t; };

// ---------- 계산

test('기록 줄 합치기: 같은 id 는 한 줄, 지난 쪽은 앞에, Mac이 남긴 내 말은 보내는 중 줄을 바꿈', () => {
  const a = [{ id: 'h1', type: 'me', text: '안녕' }, { id: 'h2', type: 'ai', text: '네' }];
  const merged = mergeEntries(a, [{ id: 'h2', type: 'ai', text: '네!' }, { id: 'r1', type: 'me', text: '다음' }, { id: 'x', type: 'tool' }, { id: 'r1', type: 'me', text: '다음2' }]);
  assert.deepEqual(merged.map((e) => [e.id, e.text]), [['h1', '안녕'], ['h2', '네!'], ['r1', '다음2']], '모르는 종류는 버리고 같은 id 는 하나로');
  assert.deepEqual(mergeEntries(merged, [{ id: 'o1', type: 'ai', text: '옛' }], { before: true })[0].id, 'o1');
  assert.equal(mergeEntries(a, []), a, '더할 것이 없으면 그대로');
  const local = [{ id: 'local-1', type: 'me', text: '1+1은?', local: true }];
  assert.deepEqual(settleMine(local, { id: 'm1', type: 'me', text: '1+1은?' }), [{ id: 'm1', type: 'me', text: '1+1은?' }]);
  assert.equal(settleMine(local, { id: 'a1', type: 'ai', text: '2' }).length, 2);
});

test('도구 한 줄·그림 확인·승인 글', () => {
  const parts = [{ id: '1', kind: 'tool', label: '파일 읽기', target: 'a.js', status: 'done' }, { id: '2', kind: 'tool', label: '명령 실행', target: 'npm test', status: 'running' }, { id: '3', kind: 'diff', file: 'b.js', added: 2, removed: 1, status: 'done' }, { id: '4', kind: 'text', text: '글' }];
  assert.deepEqual(toolSummary(parts), { count: 3, last: { label: '명령 실행', target: 'npm test', status: 'running' }, running: true, files: 1 });
  // 끝난 답 줄의 요약은 Mac 의 접은 줄과 같은 글(runSummary)입니다(예전 "도구 3번 · 파일 1개 수정"은 무엇을 했는지 알기 어려웠음).
  const done = [{ id: '1', kind: 'tool', label: '파일 읽기', target: 'a.js', status: 'done', group: 'read' }, { id: '2', kind: 'tool', label: '명령 실행', target: 'npm test', status: 'done', group: 'command' }, { id: '3', kind: 'diff', file: 'b.js', added: 2, removed: 1, status: 'done' }, { id: '5', kind: 'tool', label: '명령 실행', target: 'rm', status: 'error', group: 'command' }];
  assert.equal(toolNote(done), '파일 1개 읽음 · 명령 2개 실행함 · 파일 1개 고침 · 1개 실패');
  assert.equal(toolNote([{ id: 't', kind: 'text', text: 'x' }]), '');
  assert.equal(imageProblem({ type: 'image/png', size: 128 * 1024 }), '');
  assert.match(imageProblem({ type: 'image/png', size: 128 * 1024 + 1 }), /128KB/);
  assert.match(imageProblem({ type: 'application/pdf', size: 10 }), /그림만/);
  assert.equal(folderName('/Users/me/work/shop/'), 'shop');
  // 2026-11 최종 검토(B4): 승인 제목은 두 앱 공통 표의 질문형(Mac 공용 approvalQuestion)이라 진술형 "내 AI가 …하려고 해요"에서 바꿨어요.
  // Write 는 '만들기'가 아니라 '쓰기'("파일을 써도 될까요?")로 두 앱이 같아요.
  assert.equal(approvalTitle({ tool: 'Bash', ai: 'claude', kind: 'tool', scope: { kind: 'solo', key: 'k' } }).title, '명령을 실행해도 될까요?');
  assert.deepEqual(approvalTitle({ tool: 'Write', ai: 'codex', kind: 'tool', scope: { kind: 'solo', key: 'k' } }), { title: '파일을 써도 될까요?', label: '쓸 내용' });
  // Codex·ACP 에이전트의 승인은 도구 이름이 '명령 실행'·'파일 수정'이라, Mac 이 알려 준 종류(act)로 제목·내용 이름을 고릅니다(폰 확인: '도구를 쓰려고 해요'·'보낼 내용'으로 보였음).
  assert.deepEqual(approvalTitle({ tool: '명령 실행', ai: 'cursor', kind: 'tool', act: 'command' }), { title: '명령을 실행해도 될까요?', label: '실행할 명령' });
  assert.deepEqual(approvalTitle({ tool: '파일 수정', ai: 'codex', kind: 'tool', act: 'file', diff: true }), { title: '파일을 수정해도 될까요?', label: '바뀌는 내용' });
  // 주어: 에이전트 대화의 요청은 실제 에이전트 이름에 조사를 붙이고, "내 AI가"는 대화방의 내 AI 요청에만(두 앱 공통 표 2).
  assert.equal(approvalSubject({ ai: 'claude', scope: { kind: 'solo', key: 'k' } }), 'Claude Code가');
  assert.equal(approvalSubject({ ai: 'codex', scope: { kind: 'solo', key: 'k' } }), 'Codex가');
  assert.equal(approvalSubject({ ai: 'claude', scope: { kind: 'room', roomId: 7 } }), '내 에이전트가');
  assert.equal(approvalTitle({ kind: 'choice', ai: 'claude', scope: { kind: 'solo', key: 'k' } }).title, 'Claude Code가 묻고 있어요');
  assert.equal(approvalTitle({ kind: 'form', ai: 'claude', scope: { kind: 'room', roomId: 7 } }).title, '내 에이전트가 입력을 기다려요');
  assert.equal(approvalTitle({ kind: 'plan', ai: 'claude' }).title, '계획을 확인해 주세요');
  // 위쪽 알림 줄은 Mac 띠와 같은 글(두 앱 공통 표 3)
  assert.equal(approvalStripText([{ ai: 'claude', scope: { kind: 'solo', key: 'k' }, roomTitle: '에이전트 · 파일 쓰기 시험' }]), 'Claude Code가 승인을 기다려요 · ‘파일 쓰기 시험’');
  // 방 위 띠(U-115): 지금 보는 방은 빼고 '다른 작업 N개가 …'
  const two = [{ ai: 'claude', scope: { kind: 'solo', key: 'k' }, roomTitle: '에이전트 · 파일 쓰기 시험' }, { ai: 'claude', scope: { kind: 'room', roomId: 7 }, roomTitle: '제품' }, { ai: 'codex', scope: { kind: 'solo', key: 'j' }, roomTitle: '에이전트 · 정리' }];
  assert.equal(approvalStripText(two, 7), '다른 작업 2개가 승인·답을 기다려요 · ‘파일 쓰기 시험’');
  assert.equal(approvalStripText(two), '작업 3개가 승인·답을 기다려요 · ‘파일 쓰기 시험’');
  // 요약 끝의 "(2줄)"은 빼고, 내용 칸 줄 수는 Mac 이 붙인 "파일: 경로"와 빈 줄을 뺀 본문 기준(G16: "(2줄)"과 "쓸 내용 · 4줄"이 달랐음)
  assert.equal(approvalSummary({ summary: '‘a.txt’ 파일을 새로 쓰거나 통째로 바꿔요 (2줄).' }), '‘a.txt’ 파일을 새로 쓰거나 통째로 바꿔요.');
  assert.equal(approvalLines({ detail: '파일: /w/a.txt\n\nhello\n', lines: 4 }), 2);
  assert.equal(approvalLines({ detail: 'echo hi' }), 1);
  assert.match(macOnlyText('off'), /폰에서도 승인 받기/);
  assert.match(macOnlyText('long'), /너무 길어/);
  const qs = [{ id: 'q1' }, { id: 'q2' }];
  assert.equal(choiceAnswer(qs, { q1: ['가'] }, {}), null, '모든 질문에 답해야 보냄');
  assert.deepEqual(choiceAnswer(qs, { q1: ['가', '나'], q2: ['다'] }, { q2: ' 직접 ' }), { q1: '가, 나', q2: '직접' });
});

// ---------- 스트림 이어 붙이기·다시 구독

const liveOf = (feed) => ({ on: feed.state.live.on, parts: feed.state.live.parts }); // since·dropped 는 따로 확인

function soloFeed({ remote = fakeRemote(), room = new Emitter(), timers = fakeTimers() } = {}) {
  remote.replies['solo.watch'] = { scope: { kind: 'solo', key: 'claude:k1' }, live: { streamId: 's1', kind: 'chat', parts: [{ id: 'p', kind: 'text', text: '1+1' }] }, queued: 0, activity: { label: '답하는 중' }, recent: [{ id: 'm1', type: 'me', text: '1+1은?' }] };
  remote.replies['solo.history'] = { entries: [{ id: 'h0', type: 'me', text: '옛 질문' }, { id: 'm1', type: 'me', text: '1+1은?' }], cursor: 'c1' };
  const feed = new ScopeFeed({ remote, room, scope: { kind: 'solo', key: 'claude:k1' }, timers });
  return { remote, room, timers, feed };
}

test('홈 대화: watch → 지난 쪽 + 이번 실행 줄을 id 로 합치고, 스트림 조각을 이어 붙이며 다른 범위의 것은 무시', async () => {
  const { remote, feed } = soloFeed();
  feed.start();
  await settle();
  assert.deepEqual(remote.calls.map((c) => c.op), ['solo.watch', 'solo.history']);
  assert.deepEqual(feed.state.entries.map((e) => e.id), ['h0', 'm1'], '겹치는 줄은 하나');
  assert.equal(feed.state.cursor, 'c1');
  assert.deepEqual(liveOf(feed), { on: true, parts: [{ id: 'p', kind: 'text', text: '1+1' }] });
  assert.equal(feed.state.activity.label, '답하는 중');
  remote.fire('stream', { scope: { kind: 'solo', key: 'claude:k1' }, items: [{ streamId: 's1', changes: [{ id: 'p', kind: 'text', from: 3, add: '=2' }, { id: 't', kind: 'tool', label: '파일 읽기', target: 'a.js', status: 'running' }] }] });
  remote.fire('stream', { scope: { kind: 'solo', key: 'claude:other' }, items: [{ streamId: 'zz', begin: true }] });
  remote.fire('stream', { scope: { kind: 'room', roomId: 4 }, items: [{ streamId: 'zz', begin: true }] });
  assert.deepEqual(feed.state.live.parts.map((p) => p.text || p.label), ['1+1=2', '파일 읽기']);
  remote.fire('activity', { scope: { kind: 'solo', key: 'claude:k1' }, activity: null });
  remote.fire('stream', { scope: { kind: 'solo', key: 'claude:k1' }, items: [{ streamId: 's1', end: true }] });
  assert.equal(feed.state.live.on, false);
  assert.equal(feed.state.live.parts.length, 2, '답 줄이 오기 전까지는 끝난 진행을 그대로 보임');
  remote.fire('entry', { scope: { kind: 'solo', key: 'claude:k1' }, entry: { id: 'a1', type: 'ai', text: '1+1=2 입니다.' } });
  assert.deepEqual(liveOf(feed), { on: false, parts: [] }, '답이 기록에 생기면 진행 칸을 비움');
  // 요약은 Mac 의 접은 줄과 같은 글(묶음이 없는 도구는 "도구 N번 씀")이고, 끝 상태를 못 받은 도구도 끝난 것으로 셉니다.
  assert.deepEqual(feed.state.entries.at(-1), { id: 'a1', type: 'ai', text: '1+1=2 입니다.', note: '도구 1번 씀' });
  // 지난 대화 위로 불러오기
  remote.replies['solo.history'] = { entries: [{ id: 'old', type: 'ai', text: '아주 옛 답' }], cursor: null };
  assert.equal(await feed.loadOlder(), true);
  assert.deepEqual(remote.ops('solo.history').at(-1).args, { key: 'claude:k1', cursor: 'c1' });
  assert.equal(feed.state.entries[0].id, 'old');
  assert.equal(feed.state.cursor, null);
  assert.equal(await feed.loadOlder(), false, '더 없으면 부르지 않음');
  feed.stop();
});

test('답 줄이 진행이 끝나기 전에 와도, 끝나면 진행 칸을 그 답에 접어 넣음(도구 수·알림 글)', async () => {
  const { remote, feed } = soloFeed();
  feed.start();
  await settle();
  const scope = { kind: 'solo', key: 'claude:k1' };
  remote.fire('stream', { scope, items: [{ streamId: 's1', changes: [{ id: 'n', kind: 'notice', tone: 'info', text: '주간 한도의 54%를 썼어요.' }, { id: 't', kind: 'tool', label: '파일 읽기', status: 'done' }] }] });
  remote.fire('entry', { scope, entry: { id: 'a9', type: 'ai', text: '2' } });
  assert.equal(feed.state.live.on, true, '아직 진행 중이면 그대로');
  assert.equal(feed.state.entries.at(-1).id, 'a9');
  remote.fire('stream', { scope, items: [{ streamId: 's1', end: true }] });
  assert.deepEqual(liveOf(feed), { on: false, parts: [] });
  assert.deepEqual(feed.state.entries.at(-1), { id: 'a9', type: 'ai', text: '2', note: '도구 1번 씀', notices: [{ tone: 'info', text: '주간 한도의 54%를 썼어요.' }] });
  // 새 진행이 시작되면 앞의 답과 묶지 않음
  remote.fire('entry', { scope, entry: { id: 'a10', type: 'ai', text: '다음' } });
  remote.fire('stream', { scope, items: [{ streamId: 's2', begin: true }, { streamId: 's2', changes: [{ id: 'x', kind: 'text', from: 0, add: '새' }] }] });
  assert.deepEqual(liveOf(feed), { on: true, parts: [{ id: 'x', kind: 'text', text: '새' }] });
  feed.stop();
});

test("스트림이 'stale' 이면 다시 watch 해서 진행 전체를 새로 받음", async () => {
  const { remote, feed } = soloFeed();
  feed.start();
  await settle();
  remote.replies['solo.watch'] = { scope: { kind: 'solo', key: 'claude:k1' }, live: { streamId: 's1', parts: [{ id: 'p', kind: 'text', text: '1+1=2, 맞아요' }] }, queued: 1, activity: null };
  remote.fire('stream', { scope: { kind: 'solo', key: 'claude:k1' }, items: [{ streamId: 's1', changes: [{ id: 'p', kind: 'text', from: 99, add: '놓친 뒤' }] }] });
  await settle();
  assert.equal(remote.ops('solo.watch').length, 2, '놓친 조각이 있으면 다시 watch');
  assert.deepEqual(feed.state.live.parts, [{ id: 'p', kind: 'text', text: '1+1=2, 맞아요' }]);
  assert.equal(feed.state.queued, 1);
  // 다른 진행(streamId 가 다름)의 조각도 놓친 것으로 봄
  remote.fire('stream', { scope: { kind: 'solo', key: 'claude:k1' }, items: [{ streamId: 's9', changes: [] }] });
  await settle();
  assert.equal(remote.ops('solo.watch').length, 3);
  feed.stop();
});

test('다시 구독: 앱이 앞에 올 때·보낼 Mac이 다시 켜질 때·오래 열어 둘 때. 닫으면 unwatch 하고 더 듣지 않음', async () => {
  const { remote, room, timers, feed } = soloFeed();
  feed.start();
  await settle();
  room.emit('foreground');
  await settle();
  assert.equal(remote.ops('solo.watch').length, 2, '앱이 앞에 오면 다시 watch');
  remote.macs = remote.macs.map((m) => ({ ...m, online: false }));
  remote.fire('macs', remote.macs);
  room.emit('foreground');
  await settle();
  assert.equal(remote.ops('solo.watch').length, 2, 'Mac이 꺼져 있으면 부르지 않음');
  remote.macs = remote.macs.map((m) => ({ ...m, online: true }));
  remote.fire('macs', remote.macs);
  await settle();
  assert.equal(remote.ops('solo.watch').length, 3, 'Mac이 다시 켜지면 다시 watch');
  remote.fire('macs', remote.macs);
  await settle();
  assert.equal(remote.ops('solo.watch').length, 3, '같은 Mac이면 다시 부르지 않음');
  timers.fns.filter(Boolean).forEach((fn) => fn());
  await settle();
  assert.equal(remote.ops('solo.watch').length, 4, '오래 열어 두면 다시 지켜봄');
  feed.stop();
  assert.equal(remote.ops('unwatch').length, 1);
  assert.equal(timers.fns.filter(Boolean).length, 0);
  remote.fire('entry', { scope: { kind: 'solo', key: 'claude:k1' }, entry: { id: 'late', type: 'ai', text: '늦은 답' } });
  room.emit('foreground');
  await settle();
  assert.equal(feed.state.entries.some((e) => e.id === 'late'), false);
  assert.equal(remote.ops('solo.watch').length, 4);
});

test('보내기: 내 말을 먼저 그리고 Mac의 내 말로 바꿈, 실패는 줄에 표시. Mac이 꺼져 있으면 불러오지 않음', async () => {
  const { remote, feed } = soloFeed();
  remote.replies['solo.send'] = { queued: true };
  feed.start();
  await settle();
  const img = { name: 'a.png', bytes: new Uint8Array([1, 2]) };
  await feed.send('파일 만들어 줘', img);
  assert.deepEqual(remote.ops('solo.send')[0].args, { key: 'claude:k1', text: '파일 만들어 줘', image: img });
  const local = feed.state.entries.at(-1);
  assert.equal(local.local && local.sent, true);
  assert.deepEqual(local.files, [{ name: 'a.png', image: true }]);
  remote.fire('entry', { scope: { kind: 'solo', key: 'claude:k1' }, entry: { id: 'm2', type: 'me', text: '파일 만들어 줘' } });
  assert.equal(feed.state.entries.at(-1).id, 'm2');
  assert.equal(feed.state.entries.filter((e) => e.text === '파일 만들어 줘').length, 1);
  remote.replies['solo.send'] = () => { throw err('remote_off', 'Mac 설정에서 폰의 작업 공간 사용이 꺼져 있어요.'); };
  await assert.rejects(feed.send('또'), (e) => e.code === 'remote_off');
  assert.match(feed.state.entries.at(-1).failed, /꺼져/);
  feed.drop(feed.state.entries.at(-1).id);
  assert.notEqual(feed.state.entries.at(-1).text, '또');
  remote.fire('error', { scope: { kind: 'solo', key: 'claude:k1' }, message: '도구가 실패했어요' });
  assert.equal(feed.state.notice, '도구가 실패했어요');
  await feed.stopRun();
  assert.deepEqual(remote.ops('solo.stop')[0].args, { key: 'claude:k1' });
  feed.stop();

  const off = soloFeed({ remote: fakeRemote({ online: false }) });
  off.feed.start();
  await settle();
  assert.equal(off.remote.calls.length, 0);
  assert.equal(off.feed.state.loading, false);
  off.feed.stop();
  assert.equal(off.remote.ops('unwatch').length, 0, '꺼진 Mac 에는 unwatch 도 보내지 않음');
});

test('대화의 작업 공간: room.watch·room.log·room.ask·room.stop 을 씀', async () => {
  const remote = fakeRemote();
  remote.replies['room.watch'] = { scope: { kind: 'room', roomId: 7 }, live: null, queued: 0, activity: null };
  remote.replies['room.log'] = { entries: [{ id: '1', type: 'me', text: '정리해 줘' }, { id: '2', type: 'ai', text: '정리했어요' }], cursor: 12 };
  remote.replies['room.ask'] = { queued: true };
  const feed = new ScopeFeed({ remote, scope: { kind: 'room', roomId: 7 }, timers: fakeTimers() });
  feed.start();
  await settle();
  assert.deepEqual(remote.calls.map((c) => [c.op, c.args]), [['room.watch', { roomId: 7 }], ['room.log', { roomId: 7, cursor: null }]]);
  assert.equal(feed.state.cursor, 12);
  remote.fire('stream', { scope: { kind: 'room', roomId: 7 }, items: [{ streamId: 'r1', begin: true, kind: 'chat' }, { streamId: 'r1', changes: [{ id: 'x', kind: 'text', from: 0, add: '음' }] }] });
  assert.deepEqual(liveOf(feed), { on: true, parts: [{ id: 'x', kind: 'text', text: '음' }] });
  await feed.send('요약해 줘');
  await feed.stopRun();
  await feed.loadOlder();
  assert.deepEqual(remote.calls.slice(2).map((c) => [c.op, c.args]), [['room.ask', { roomId: 7, text: '요약해 줘' }], ['room.stop', { roomId: 7 }], ['room.log', { roomId: 7, cursor: 12 }]]);
  feed.stop();
});

// ---------- 승인 대기 목록

test('승인 대기: 새 요청은 더하고 열기, 닫힘은 빼고 알림(내가 답한 것은 알리지 않음), 이미 답한 것·Mac 꺼짐·앱이 앞에 옴', async () => {
  const remote = fakeRemote();
  const room = new Emitter();
  const toasts = [];
  remote.replies['approval.list'] = [{ id: 3, kind: 'tool', canRespond: true }];
  remote.replies['approval.respond'] = { answered: true };
  const q = new ApprovalQueue({ remote, room, toast: (t) => toasts.push(t) });
  q.start();
  await settle();
  assert.deepEqual(q.state.list.map((a) => a.id), [3], '시작할 때 Mac의 대기 목록을 받음');
  assert.equal(q.state.openId, null, '받아 온 목록은 저절로 열지 않음(배지로 남음)');
  remote.fire('approval', { approval: { id: 5, kind: 'tool', canRespond: true } });
  assert.deepEqual([q.state.list.map((a) => a.id), q.state.openId], [[3, 5], 5], '새 요청은 시트로 엶');
  remote.fire('approval', { approval: { id: 4, kind: 'plan', canRespond: false, macOnly: 'off' } });
  assert.equal(q.state.openId, 5, '이미 열린 시트는 그대로');
  assert.equal(await q.respond(q.state.list.find(a => a.id === 5), 'once'), true);
  assert.deepEqual(remote.ops('approval.respond')[0].args, { id: 5, answer: 'once' });
  assert.deepEqual([q.state.list.map((a) => a.id), q.state.openId], [[3, 4], 3], '답하면 다음 요청을 엶');
  remote.fire('approval_closed', { id: 5, reason: 'answered' });
  assert.deepEqual(toasts, [], '이 폰에서 답한 것은 닫힘 알림 없음');
  remote.fire('approval_closed', { id: 3, reason: 'timeout' });
  assert.deepEqual([q.state.list.map((a) => a.id), q.state.openId], [[4], null]);
  assert.match(toasts.at(-1), /10분/);
  remote.replies['approval.respond'] = () => { throw err('answered'); };
  assert.equal(await q.respond(q.state.list.find(a => a.id === 4), 'deny'), false);
  assert.equal(q.state.list.length, 0);
  assert.match(toasts.at(-1), /이미 처리/);
  remote.fire('approval', { approval: { id: 8, kind: 'tool', canRespond: true } });
  remote.replies['approval.respond'] = () => { throw err('mac_only', 'Mac에서 답해야 하는 요청이에요.'); };
  await assert.rejects(q.respond(q.state.list.find(a => a.id === 8), 'once'), (e) => e.code === 'mac_only');
  assert.deepEqual(q.state.list.map((a) => a.id), [8], '다른 실패는 목록에 남김');
  remote.macs = [];
  remote.fire('macs', []);
  assert.deepEqual([q.state.list, q.state.openId], [[], null], 'Mac이 꺼지면 비움');
  remote.macs = [{ sid: MAC2, device: 'iMac', online: true }];
  remote.fire('macs', remote.macs);
  await settle();
  assert.deepEqual(q.state.list.map((a) => a.id), [3], 'Mac이 켜지면 다시 받음');
  const before = remote.ops('approval.list').length;
  room.emit('foreground');
  await settle();
  assert.equal(remote.ops('approval.list').length, before + 1, '앱이 앞에 오면 다시 받음');
  q.open(999);
  assert.equal(q.state.openId, 3, '없는 번호면 첫 요청');
  q.close();
  assert.equal(q.state.openId, null);
  q.stop();
  remote.fire('approval', { approval: { id: 11, kind: 'tool' } });
  assert.deepEqual(q.state.list, []);
});

test('승인 대기: 서비스 봇 확인은 받지 않아요(폰에는 서비스 봇이 없음, 결정 D2)', async () => {
  const remote = fakeRemote();
  remote.replies['approval.list'] = [{ id: 3, kind: 'tool', canRespond: true }, { id: 4, kind: 'tool', canRespond: true, svcBot: { botId: 1, runId: 9 } }];
  const q = new ApprovalQueue({ remote });
  q.start();
  await settle();
  assert.deepEqual(q.state.list.map((a) => a.id), [3], '받아 온 목록에서 서비스 봇 확인은 빠져요');
  remote.fire('approval', { approval: { id: 6, kind: 'tool', canRespond: true, svcBot: { botId: 1, runId: 10 } } });
  assert.deepEqual([q.state.list.map((a) => a.id), q.state.openId], [[3], null], '새 서비스 봇 확인은 시트를 열지 않아요');
  q.stop();
});

test('Mac 전환 중 이전 승인 목록과 처리 결과가 도착해도 선택한 Mac의 요청을 유지한다', async (t) => {
  const remote = fakeRemote({ macs: [{ sid: MAC1, online: true }, { sid: MAC2, online: true }] });
  const queue = new ApprovalQueue({ remote });
  t.after(() => queue.stop());
  const first = { id: 1, detail: 'MacBook 요청', canRespond: true };
  const second = { id: 1, detail: 'iMac 요청', canRespond: true };
  let completeOldList;
  let completeOldResponse;
  remote.replies['approval.list'] = [first];
  queue.start();
  await settle();
  const opened = queue.state.list[0];
  queue.open(opened.id);
  remote.replies['approval.respond'] = () => new Promise(resolve => { completeOldResponse = resolve; });
  const approving = queue.respond(opened, 'once');
  remote.replies['approval.list'] = () => new Promise(resolve => { completeOldList = resolve; });
  const refreshing = queue.refresh();
  remote.replies['approval.list'] = [second];
  remote.pickMac(MAC2);
  assert.deepEqual(queue.state, { list: [], openId: null });
  await settle();
  completeOldList([first]);
  completeOldResponse({ answered: true });
  assert.equal((await Promise.all([approving, refreshing]))[0], false);
  assert.deepEqual(queue.state, { list: [second], openId: null });
  await assert.rejects(queue.respond(opened, 'once'), e => e.code === 'mac_changed');
  assert.equal(remote.ops('approval.respond').length, 1);
});

test('승인 목록을 읽는 동안 도착한 새 요청과 닫힌 요청을 뒤늦은 목록으로 덮지 않는다', async (t) => {
  const remote = fakeRemote();
  const queue = new ApprovalQueue({ remote });
  t.after(() => queue.stop());
  const closed = { id: 1, detail: '종료될 요청' };
  const waiting = { id: 2, detail: '아직 대기 중' };
  const incoming = { id: 3, detail: '새 요청' };
  let completeList;
  remote.replies['approval.list'] = () => new Promise(resolve => { completeList = resolve; });
  queue.start();
  remote.fire('approval', { approval: incoming });
  remote.fire('approval_closed', { id: closed.id, reason: 'answered' });
  completeList([closed, waiting]);
  await settle();
  assert.deepEqual(queue.state, { list: [waiting, incoming], openId: incoming.id });
});

// ---------- 화면(라우트·승인 시트·Mac 꺼짐)

async function screens(fn) {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try { await fn((p) => server.ssrLoadModule(p)); } finally { await server.close(); }
}
const ctxOf = (remote, extra = {}) => {
  const gone = [];
  return {
    gone,
    room: Object.assign(new Emitter(), { remote, api: async () => ({}) }), toast: () => {}, me: { id: 1, name: '김하늘' },
    rooms: [{ id: 7, title: '쇼핑몰', joined: true }, { id: 8, title: '나', dm: { userId: 2 }, joined: true }, { id: 9, title: '보관', joined: true, archived: true }],
    listState: { loading: false, problem: '' }, back: () => gone.push(['back']), go: (...a) => gone.push(a), refreshAll: async () => {}, loadTurn: () => {},
    turn: { questions: new Set(), decisions: new Set() }, ...extra,
  };
};

test('화면 라우트: 에이전트 최근 작업·홈 대화·대화의 작업 공간, 방 화면의 "작업 공간" 단추', async () => {
  await screens(async (load) => {
    const { ROUTES } = await load('/src/ui/routes.jsx');
    for (const k of ['homeAi.chat', 'channelAi.room']) assert.equal(typeof ROUTES[k], 'function', k);
    const { default: HomeAi } = await load('/src/ui/HomeAi.jsx');
    const c = ctxOf(fakeRemote());
    ROUTES.room({ roomId: 7 }, c).props.onAskAi();
    assert.deepEqual(c.gone, [['channelAi.room', { roomId: 7 }]]);
    const html = (k, p, ctx = c) => renderToStaticMarkup(React.createElement(() => ROUTES[k](p, ctx)));
    const chat = html('homeAi.chat', { key: 'claude:k1', ai: 'claude', name: '1+1은?', cwd: '/Users/me/work/shop' });
    assert.match(chat, /1\+1은\?/);
    // 에이전트 이름은 Mac 의 agentLabel("Claude Code"), 입력칸은 Mac 말 "○○에게 물어보기"(최종 검토 G10)
    assert.match(chat, /Claude Code · shop/);
    assert.doesNotMatch(chat, /내 Mac이 꺼져 있어요/);
    assert.match(chat, /placeholder="Claude Code에게 물어보기"/);
    assert.doesNotMatch(chat, /<textarea[^>]*disabled/);
    assert.match(html('channelAi.room', { roomId: 7 }), /# 쇼핑몰/);
    const tab = renderToStaticMarkup(React.createElement(HomeAi, { room: c.room, toast: () => {}, active: true, onOpen: () => {} }));
    assert.doesNotMatch(tab, /role="tablist" aria-label="AI 종류"/);
    // 2026-11 시각 개편: 큰 제목은 스크롤 안 h1(.big-title), 새 대화는 머리줄 오른쪽 아이콘 단추, 거르기는 고르기 칸 대신 칩 묶음
    assert.match(tab, /<h1 class="big-title">에이전트<\/h1>/);
    assert.match(tab, /aria-label="새 작업"/);
    // B7: 칩 줄·정렬 글자 단추 대신 머리의 거르기 아이콘 하나(누르면 에이전트 · 정렬 시트), 큰 제목 아래 Mac 한 줄
    assert.doesNotMatch(tab, /<select|chat-chip|task-sort/);
    assert.match(tab, /aria-label="작업 보기"/);
    assert.match(tab, /class="big-sub-btn mac-line on"[^>]*aria-label="실행할 Mac: MacBook, 연결됨"><span class="mac-dot on" aria-hidden="true"><\/span><span>MacBook · 연결됨<\/span>/);
  });
});

test('에이전트 필터는 저장한 플랫폼을 복원하고 기본은 전체 최근 대화다', async () => {
  await screens(async (load) => {
    const { savedTaskPlatform, tasksOnPlatform } = await load('/src/ui/HomeAi.jsx');
    const items = ['claude', 'codex', 'claude', 'codex'].map((ai, id) => ({ id, ai }));
    assert.deepEqual(tasksOnPlatform(items, 'codex').map((x) => x.id), [1, 3]);
    assert.deepEqual(tasksOnPlatform(items, 'all'), []);
    assert.equal(savedTaskPlatform({ get: () => 'codex' }), 'codex');
    assert.equal(savedTaskPlatform({ get: () => 'all' }), 'all');
    assert.equal(savedTaskPlatform(), 'all');
    // 예전에 저장한 연결한 모델 보기('llm'·'llm:<공급자>')는 그 에이전트를 없애 전체로 돌아갑니다.
    assert.equal(savedTaskPlatform({ get: () => 'llm' }), 'all');
    assert.equal(savedTaskPlatform({ get: () => 'llm:openai' }), 'all');
  });
});

test('에이전트 목록·이름·묶음은 Mac 정보(info.ais)에서 만들고 ACP 에이전트도 고를 수 있다', async () => {
  await screens(async (load) => {
    const { savedTaskPlatform, TaskList, chipKinds } = await load('/src/ui/HomeAi.jsx');
    const { agentKinds, aiName, aiTone, rememberAgents } = await load('/src/ui/aiState.js');
    const ais = [{ id: 'claude', ok: true }, { id: 'codex', ok: true }, { id: 'cursor', name: 'Cursor', connected: true, ok: true, choices: [] }, { id: 'qwen-code', name: 'Qwen Code', ok: false }];
    assert.deepEqual(agentKinds(ais), [{ id: 'claude', label: 'Claude Code' }, { id: 'codex', label: 'Codex' }, { id: 'cursor', label: 'Cursor' }, { id: 'qwen-code', label: 'Qwen Code' }]);
    assert.deepEqual(agentKinds(undefined), []);
    // 최종 검토 G6: 칩은 쓸 수 있는 에이전트(연결 + 설치·로그인 됨)나 대화가 있는 에이전트만. '설치 필요'(ok: false)는 빼요.
    const chipAis = [...ais, { id: 'grok', name: 'Grok', connected: true, ok: false }, { id: 'kiro', name: 'Kiro', connected: true, ok: false }];
    // 2026-12-18 소유자 결정: 연결한(쓸 수 있는) 에이전트만. 대화가 남은 끊긴 에이전트도 칩에 두지 않아요(Mac [전체 에이전트] 고르기와 같음).
    assert.deepEqual(chipKinds(agentKinds(chipAis), chipAis, [{ key: 'k', ai: 'kiro' }]).map((k) => k.id), ['claude', 'codex', 'cursor']);
    assert.deepEqual(chipKinds(agentKinds(chipAis), chipAis).map((k) => k.id), ['claude', 'codex', 'cursor']);
    const offFirst = [{ id: 'grok', name: 'Grok', connected: true, ok: false }, { id: 'claude', ok: true }];
    assert.deepEqual(chipKinds(agentKinds(offFirst), offFirst, [{ key: 'g', ai: 'grok' }]).map((k) => `${k.id}:${k.off}`), ['claude:false']);
    // 모르는 id 는 id 를 다듬어 쓰지 않습니다. Mac 이 준 이름 → 앱의 플랫폼 목록(Mac 과 같은 이름) → '작업 공간' 순.
    // (폰 확인: Mac 을 다시 켠 직후 정보에 ACP 에이전트가 빠져 열어 둔 대화 이름이 '내 AI'로 보였음)
    assert.equal(aiName('qwen-code'), 'Qwen Code');
    assert.equal(aiName('no-such-agent'), '작업 공간');
    rememberAgents(ais);
    assert.equal(aiName('qwen-code'), 'Qwen Code');
    rememberAgents([{ id: 'claude', ok: true }]);
    assert.equal(aiName('cursor'), 'Cursor', '나중 정보에 빠져도 받아 둔 이름은 남김');
    // 에이전트 이름은 Mac 의 agentLabel 과 같은 "Claude Code"(목록·머리·승인·칩이 같은 이름, 최종 검토 G10)
    assert.equal(aiName('claude'), 'Claude Code');
    assert.equal(aiName('kiro', { kiro: 'Kiro' }), 'Kiro');
    assert.equal(aiTone('claude'), 0);
    assert.equal(aiTone('codex'), 1);
    assert.equal(aiTone('cursor'), aiTone('cursor'));
    // 모든 플랫폼이 같은 규칙(플랫폼 목록의 차례): 0…5 안의 고정 색, 모르는 id 도 같은 범위
    // 다른 플랫폼은 Claude·Codex 색(0·1)과 겹치지 않음(Grok·OpenCode 가 Claude·Codex 와 같은 색이던 것)
    for (const id of ['cursor', 'kiro', 'antigravity', 'gemini', 'grok', 'opencode', 'omp', 'new-agent']) assert.ok(aiTone(id) >= 2 && aiTone(id) <= 5, id);
    assert.equal(savedTaskPlatform({ get: () => 'cursor' }), 'cursor');
    assert.equal(savedTaskPlatform({ get: () => 'internal' }), 'all');
    const rows = [{ key: 'solo:cursor:1', ai: 'cursor', name: '정리', at: 30 }, { key: 'solo:claude:1', ai: 'claude', name: '회의록', at: 20 }, { key: 'solo:kiro:1', ai: 'kiro', name: '남은 대화', at: 10 }];
    const html = renderToStaticMarkup(React.createElement(TaskList, { rows, onOpen() {}, groupByAgent: true, kinds: agentKinds(ais) }));
    assert.match(html, /<h2>Cursor <span>1<\/span><\/h2>/);
    assert.match(html, /<h2>Claude Code <span>1<\/span><\/h2>/);
    assert.match(html, /남은 대화/, '연결 목록에 없는 에이전트의 대화도 묶음에 남음');
    rememberAgents([]);
  });
});

test('에이전트 작업은 기본으로 모든 플랫폼의 최근 기록을 보여 주고 에이전트별 보기로 묶을 수 있다', async () => {
  await screens(async (load) => {
    const { savedTaskPlatform, TaskList } = await load('/src/ui/HomeAi.jsx');
    assert.equal(savedTaskPlatform(), 'all');
    const rows = [
      { key: 'claude:1', ai: 'claude', name: '회의록', at: 30 },
      { key: 'codex:1', ai: 'codex', name: '릴리스', at: 20 },
    ];
    const html = renderToStaticMarkup(React.createElement(TaskList, { rows, onOpen() {}, groupByAgent: true }));
    assert.match(html, /Claude Code/);
    assert.match(html, /Codex/);
    assert.match(html, /회의록/);
    assert.match(html, /릴리스/);
  });
});

test('AI 최근 작업은 AI 종류와 관계없이 마지막 활동 순으로 정렬한다', async () => {
  await screens(async (load) => {
    const { recentSoloRows } = await load('/src/ui/HomeAi.jsx');
    const rows = recentSoloRows([
      { key: 'claude:1', ai: 'claude', at: '2026-11-23T01:00:00Z' },
      { key: 'codex:1', ai: 'codex', at: '2026-11-23T03:00:00Z' },
      { key: 'claude:2', ai: 'claude', at: '2026-11-22T03:00:00Z' },
    ]);
    assert.deepEqual(rows.map((r) => r.key), ['codex:1', 'claude:1', 'claude:2']);
  });
});

// 2026-11 시각 개편: '진행 중 / 새 답변 / 지난 대화' 묶음 대신 Mac 에이전트 목록과 같은 날짜 묶음(오늘·어제·이번 주·그 전), 순서는 마지막 활동 순.
// 일하는 중·새 답변은 줄 끝의 스피너·점과 제목 굵기로만 보여요.
test('에이전트 대화는 날짜 묶음 안에서 마지막 활동 순이고, 일하는 중·새 답변은 줄 안에 표시하며 같은 작업을 중복 표시하지 않는다', async () => {
  await screens(async (load) => {
    const { TaskList } = await load('/src/ui/HomeAi.jsx');
    const rows = [
      { key: 'a', ai: 'claude', name: '일반', at: 30 },
      { key: 'b', ai: 'codex', name: '답변 도착', at: 20, unread: true },
      { key: 'c', ai: 'codex', name: '먼저 시작', at: 9, busy: true },
      { key: 'd', ai: 'claude', name: '나중에 시작', at: 10, busy: true, unread: true },
    ];
    const html = renderToStaticMarkup(React.createElement(TaskList, { rows, onOpen() {} }));
    assert.deepEqual([...html.matchAll(/<strong>([^<]+)<\/strong>/g)].map((m) => m[1]), ['일반', '답변 도착', '나중에 시작', '먼저 시작']);
    assert.match(html, /aria-label="나중에 시작[^"]*진행 중, 새 답변"/);
    // 2026-11 불러오기 표시 통일: '일하는 중' 알약 + 숨 쉬는 점 대신 시각 아래 강조색 작은 스피너 하나(Mac 목록 줄과 같은 자리·뜻)로 바꿨어요.
    assert.equal([...html.matchAll(/class="spin md work"/g)].length, 2, '일하는 중 O 고리는 일하는 두 줄에만');
    assert.doesNotMatch(html, /task-busy|일하는 중</, '알약 글은 없음(화면 읽기는 줄 이름의 진행 중)');
    assert.equal([...html.matchAll(/<h2>그 전<\/h2>/g)].length, 1, '같은 날짜 묶음은 한 번만');
  });
});

test('Mac 꺼짐: Mac이 없거나 꺼져 있으면 띠와 비활성 입력, 고른 Mac만 꺼져 있으면 다른 Mac 고르기, 여러 대면 보낼 Mac 줄', async () => {
  await screens(async (load) => {
    const { ROUTES } = await load('/src/ui/routes.jsx');
    const html = (k, p, remote) => renderToStaticMarkup(React.createElement(() => ROUTES[k](p, ctxOf(remote))));
    for (const k of ['homeAi.chat', 'channelAi.room']) {
      const off = html(k, { key: 'claude:k1', ai: 'claude', roomId: 7 }, fakeRemote({ online: false }));
      assert.match(off, /내 Mac 꺼짐/, k);
      assert.match(off, /<textarea[^>]*disabled=""/, k);
      // Mac 꺼짐은 위 띠 하나로만 알리고 입력칸은 흐리게(같은 안내를 입력칸에 또 쓰지 않음, U-123)
      assert.doesNotMatch(off, /켜져 있어야 보낼 수 있어요/, k);
    }
    const { default: HomeAi } = await load('/src/ui/HomeAi.jsx');
    const tab = (remote) => renderToStaticMarkup(React.createElement(HomeAi, { room: ctxOf(remote).room, toast: () => {}, active: true, onOpen: () => {} }));
    // 에이전트 탭은 가운데 빈 상자 없이(B7) 큰 제목 아래 Mac 줄이 알리고(누르면 까닭과 Mac 연결 안내 시트), 본문은 한 줄, 연필은 흐리게 막아요.
    const none = tab(fakeRemote({ online: false }));
    assert.match(none, /class="big-sub-btn mac-line"[^>]*aria-label="실행할 Mac: Mac 없음, 연결 안 됨"/);
    assert.doesNotMatch(none, /class="empty/, '가운데 상자 없음');
    assert.match(none, /<p class="sec-empty">Mac이 켜지면 할 수 있어요\.<\/p>/);
    assert.match(none, /aria-label="새 작업" disabled=""/);
    assert.doesNotMatch(none, /<textarea[^>]*disabled=""/, '오프라인에서는 본문에 입력창을 중복 표시하지 않음');
    assert.doesNotMatch(none, /aria-label="작업 보기"/, 'Mac이 없으면 거르기 아이콘을 숨김');
    const sleeping = tab(fakeRemote({ macs: [{ sid: MAC1, device: 'MacBook', online: false }] }));
    assert.match(sleeping, /<span>Mac 꺼짐<\/span>/);
    const pickedTwo = fakeRemote({ macs: [{ sid: MAC1, device: 'MacBook', online: false }, { sid: MAC2, device: 'iMac', online: true }] });
    pickedTwo.picked = MAC1;
    const pickedTab = tab(pickedTwo);
    // 말씨 기준(docs/glossary.md): '고르다' → '선택'
    assert.match(pickedTab, /선택한 Mac\(MacBook\)이 꺼져 있어요/);
    assert.doesNotMatch(pickedTab, /class="empty/, '다른 Mac 고르기는 Mac 줄의 시트 안(B7)');
    const two = fakeRemote({ macs: [{ sid: MAC1, device: 'MacBook', online: false }, { sid: MAC2, device: 'iMac', online: true }] });
    two.picked = MAC1;
    const picked = html('homeAi.chat', { key: 'claude:k1', ai: 'claude' }, two);
    // 말씨 기준(docs/glossary.md): '고르다' → '선택'
    assert.match(picked, /선택한 Mac\(MacBook\)이 꺼져 있어요/);
    assert.match(picked, />다른 Mac</);
    assert.match(picked, /보낼 Mac/);
    two.picked = null;
    const auto = html('homeAi.chat', { key: 'claude:k1', ai: 'claude' }, two);
    assert.doesNotMatch(auto, /꺼져 있어요/);
    assert.match(auto, /iMac · 자동/);
  });
});

test('승인 시트: canRespond true 면 명령·바뀌는 내용 전문(길면 접기)과 한 번 허용·거절, false 면 "Mac에서 승인이 필요해요"와 까닭만', async () => {
  await screens(async (load) => {
    const { ApprovalSheet } = await load('/src/ui/Approvals.jsx');
    const sheet = (a, more = 0) => renderToStaticMarkup(React.createElement(ApprovalSheet, { a, more, onClose: () => {}, onRespond: async () => {} }));
    // 말씨 기준(docs/glossary.md): Mac은 에이전트 대화 제목 앞에 '에이전트 · '를 붙여 보내요(화면 이름 '홈' → '에이전트')
    const tool = sheet({ id: 1, scope: { kind: 'solo', key: 'claude:k1' }, roomTitle: '에이전트 · 파일 만들기', ai: 'claude', tool: 'Bash', kind: 'tool', canRespond: true, summary: 'hello.txt 만들기', detail: 'echo hi > hello.txt', lines: 1, cwd: '/w/shop', expiresAt: Date.now() + 9 * 60e3 }, 2);
    // 2026-11 시각 개편: 시트 제목은 사람이 답할 질문, 아래 줄에 AI 이름 · 어디서 온 요청
    assert.match(tool, /명령을 실행해도 될까요\?/);
    // 최종 검토 G16: 부제는 한 줄 "Claude Code · ‘대화 제목’"(에이전트 이름이 이미 앞에 있어 '에이전트 대화'는 붙이지 않음),
    // 뒤에 남은 건수는 부제와 따로 둬 부제가 말줄임으로 잘려도 보여요.
    assert.match(tool, /<span class="ap-sub"><span class="agent-icon"><svg [^>]*>.*?<\/svg><\/span>Claude Code · ‘파일 만들기’<\/span><span class="ap-more-n">뒤에 2건 더<\/span>/);
    assert.match(tool, /echo hi &gt; hello\.txt/);
    assert.match(tool, /명령 실행 \(Bash\)/);
    assert.match(tool, />이번만 승인</);
    assert.match(tool, />거절</);
    assert.match(tool, /항상 승인·다시 묻지 않기는 Mac에서만/);
    assert.match(tool, /분 \d\d초 남음/);
    assert.doesNotMatch(tool, /Mac에서 승인이 필요해요/);
    const long = Array.from({ length: 40 }, (_, i) => (i % 2 ? `+ 넣는 줄 ${i}` : `- 지우는 줄 ${i}`)).join('\n');
    const diff = sheet({ id: 2, scope: { kind: 'room', roomId: 7 }, roomTitle: '쇼핑몰', ai: 'codex', tool: 'Edit', kind: 'tool', canRespond: true, diff: true, detail: long, lines: 40, outside: true, context: { kind: 'question', asker: '이서준' } });
    assert.match(diff, /‘쇼핑몰’(?! 채널)/); // 방 목록도 모르면 종류 없는 말
    assert.match(diff, /class="ap-pre selectable folded"/, '길면 접어 둠');
    assert.match(diff, /전체 보기 · 40줄/);
    // 한 줄짜리 긴 명령: "1줄" 이 아니라 글자 수로
    const oneLine = sheet({ id: 4, scope: { kind: 'room', roomId: 7 }, roomTitle: '쇼핑몰', ai: 'kiro', tool: 'Bash', kind: 'tool', canRespond: true, detail: '가'.repeat(19500), lines: 1 });
    assert.match(oneLine, /전체 보기 · 19,500자/);
    assert.doesNotMatch(oneLine, /전체 보기 · 1줄/);
    assert.match(diff, /class="diff-add">\+ 넣는 줄 39/, '마지막 줄까지 전문');
    assert.match(diff, /class="diff-del">- 지우는 줄 0/);
    assert.match(diff, /이서준 님이 보낸 질문을 조사하다/);
    assert.match(diff, /밖의 파일이에요/);
    const WHY = { off: /폰에서도 승인 받기/, form: /입력 칸을 채워야/, long: /내용이 너무 길어/ };
    for (const why of ['off', 'form', 'long']) {
      const mac = sheet({ id: 3, scope: { kind: 'solo', key: 'claude:k1' }, ai: 'claude', tool: 'Bash', kind: why === 'form' ? 'form' : 'tool', canRespond: false, macOnly: why, ...(why === 'long' ? { detail: 'x'.repeat(10) } : {}) });
      assert.match(mac, /Mac에서 승인이 필요해요/, why);
      assert.match(mac, WHY[why], why);
      assert.doesNotMatch(mac, /이번만 승인|답 보내기|승인하고 진행/, why);
      assert.doesNotMatch(mac, /class="ap-pre/, `${why}: 폰에서는 내용을 보이지 않음`);
    }
    const plan = sheet({ id: 4, scope: { kind: 'solo', key: 'codex:k' }, ai: 'codex', tool: 'plan', kind: 'plan', canRespond: true, detail: '# 계획\n1. 파일 만들기', planChoices: [{ value: 'plan-default', label: '지금 승인 방식', description: '' }, { value: 'plan-acceptEdits', label: '', description: '' }] });
    assert.match(plan, /계획을 확인해 주세요/);
    assert.match(plan, /지금 승인 방식/);
    assert.match(plan, /편집 자동 수락/, 'Mac이 이름을 주지 않은 선택지는 기본 이름');
    assert.match(plan, />승인하고 진행</);
    assert.match(plan, />계속 계획</);
    const choice = sheet({ id: 5, scope: { kind: 'room', roomId: 7 }, ai: 'claude', kind: 'choice', canRespond: true, questions: [{ id: 'q1', header: '언어', question: '어떤 언어로 만들까요?', multi: false, options: [{ label: 'JS', description: '자바스크립트' }, { label: 'Py' }] }] });
    // 되묻기 제목은 두 앱 공통 표 "{주어} 묻고 있어요"(대화방의 작업 공간 요청이라 "작업 공간이")
    assert.match(choice, /내 에이전트가 묻고 있어요/);
    assert.match(choice, /어떤 언어로 만들까요\?/);
    assert.match(choice, /자바스크립트/);
    // 말씨 기준(docs/glossary.md): '써 주세요' → '입력해 주세요'
    assert.match(choice, /보기에 없으면 직접 입력해 주세요/);
    assert.match(choice, /disabled=""[^>]*>답 보내기<\/button>/, '고르기 전에는 보낼 수 없음');
    const { ApprovalStrip } = await load('/src/ui/Approvals.jsx');
    // 위쪽 알림 줄은 Mac 띠와 같은 글(두 앱 공통 표 3). 예전 "승인 요청 2"는 누가 어디서 기다리는지 알 수 없었어요.
    const pending = [{ id: 1, ai: 'claude', scope: { kind: 'solo', key: 'k' }, roomTitle: '에이전트 · 파일 만들기' }, { id: 2, ai: 'codex', scope: { kind: 'solo', key: 'j' } }];
    // 작업이 여럿이면 주어 없이 작업 수(최종 검토 M5, U-008 '작업 N개'), 한 작업의 요청 여러 건은 작업 하나라 지금 글
    assert.match(renderToStaticMarkup(React.createElement(ApprovalStrip, { list: pending, onOpen: () => {} })), /작업 2개가 승인·답을 기다려요 · ‘파일 만들기’/);
    assert.match(renderToStaticMarkup(React.createElement(ApprovalStrip, { list: [pending[0], { ...pending[0], id: 3 }], onOpen: () => {} })), /Claude Code가 승인을 기다려요 · ‘파일 만들기’/);
    assert.equal(renderToStaticMarkup(React.createElement(ApprovalStrip, { list: [], onOpen: () => {} })), '');
    // 최종 검토 G2: 닫히는 동안(요청이 비어도) 마지막으로 보인 요청으로 그려 제목이 기본 "도구를 써도 될까요?"로 바뀌지 않아요.
    // 시트를 여는지는 지금 요청으로만 정해요(요청이 없으면 닫힘).
    const closed = renderToStaticMarkup(React.createElement(ApprovalSheet, { a: null, onClose: () => {}, onRespond: async () => {} }));
    assert.doesNotMatch(closed, /도구를 써도 될까요/);
    const src = readFileSync(fileURLToPath(new URL('../src/ui/Approvals.jsx', import.meta.url)), 'utf8');
    assert.match(src, /const a = current \|\| last\.current;/);
    assert.match(src, /open=\{!!current\}/);
  });
});

test('진행 칸: 실시간 글·생각 중·도구 한 줄·할 일·승인 대기, 기록 줄은 내 말 말풍선·AI 카드·오류', async () => {
  await screens(async (load) => {
    const { LiveCard, AiEntry } = await load('/src/ui/AiParts.jsx');
    const live = renderToStaticMarkup(React.createElement(LiveCard, {
      ai: 'claude', me: { name: '김하늘' }, activity: { label: '명령을 실행하는 중', progress: '2/3' },
      live: { on: true, parts: [{ id: 'p', kind: 'text', text: '**1+1** 은' }, { id: 't1', kind: 'tool', group: 'read', label: '파일 읽기', target: 'a.js', status: 'done' }, { id: 't2', kind: 'tool', group: 'command', label: '명령 실행', target: 'npm test', status: 'running' }, { id: 'td', kind: 'todo', items: [{ text: '읽기', status: 'done' }, { text: '고치기', status: 'in_progress' }] }, { id: 'ap', kind: 'approval', approvalId: 9, tool: 'Bash', summary: 'touch a.txt', state: 'pending' }] },
    }));
    // 2026-11 불러오기 표시 통일: 도는 고리는 입력칸 위 상태 줄에만 있어요(docs/design/principles.md 8절). 머리의 숨 쉬는 점 "답하는 중" 알약은
    // 지웠고(흐르는 글이 곧 표시), 실행 중인 도구 줄은 멈춘 종류 아이콘이에요. 할 일 진행 중은 정지 점이에요.
    assert.doesNotMatch(live, /답하는 중|ai-pulse/);
    assert.match(live, /<b>1\+1<\/b> 은/);
    // 최종 검토 G4: 승인을 기다리는 동안 도구는 멈춰 나를 기다리므로 스피너 대신 멈춘 시계(Mac 과 같음). 그래서 이 칸에는 도는 표시가 없어요.
    assert.equal([...live.matchAll(/class="spin /g)].length, 0, '승인 대기 중에는 도는 표시 없음');
    assert.match(live, /class="ai-kind ai-tool-wait"[^>]*aria-label="승인 기다리는 중"/);
    const running = renderToStaticMarkup(React.createElement(LiveCard, { ai: 'claude', live: { on: true, parts: [{ id: 't2', kind: 'tool', group: 'command', label: '명령 실행', target: 'npm test', status: 'running' }] }, activity: null }));
    assert.doesNotMatch(running, /class="spin |ai-shimmer/, '도구 줄에는 도는 고리가 없음(상태 줄 하나에만)');
    assert.match(running, /<svg[^>]*class="ai-kind"[^>]*role="img"[^>]*aria-label="하는 중"|<svg[^>]*aria-label="하는 중"[^>]*class="ai-kind"/, '화면 읽기 프로그램에는 하는 중');
    // 할 일은 입력칸 위 줄(TodoStrip)이 맡아 진행 칸 안에는 없어요.
    assert.doesNotMatch(live, /ai-todo/);
    // 도구 한 줄은 Mac 의 접은 줄과 같은 요약(runSummary): 하는 중이면 "지금 하는 일 · 대상"
    assert.match(live, /명령을 실행하는 중<\/span><span class="ai-step-target">npm test/, '지금 도구 한 줄');
    const done = renderToStaticMarkup(React.createElement(LiveCard, { ai: 'claude', live: { on: false, parts: [{ id: 'a', kind: 'tool', group: 'command', status: 'done' }, { id: 'b', kind: 'tool', group: 'read', status: 'error' }, { id: 'c', kind: 'diff', file: 'x.js', status: 'done' }] }, activity: null }));
    assert.match(done, /명령 1개 실행함 · 파일 1개 읽음 · 파일 1개 고침<\/span><span class="ai-step-state error">1개 실패/);
    // 기다리는 승인은 말풍선 안에 한 줄만(Mac 의 승인 칸 줄과 같은 글), 카드는 입력칸 위 승인 칸이 맡아요.
    assert.match(live, /승인 기다리는 중 · 명령 실행 \(Bash\) · touch a\.txt/);
    // 영어 폰: 주어와 문장이 한 키(chat.turn.aiWaitApproval)라 한국어 꼬리가 붙지 않음
    const { I18nProvider } = await load('/@fs/' + fileURLToPath(new URL('../../app/src/lib/i18n.jsx', import.meta.url)));
    const core = await load('@core/i18n/index.mjs');
    core.setLocale('en');
    let en;
    try { en = renderToStaticMarkup(React.createElement(I18nProvider, { locale: 'en' }, React.createElement(LiveCard, {
      ai: 'claude', me: { name: 'Hana' }, activity: null,
      live: { on: true, parts: [{ id: 'w1', kind: 'approval', approvalId: 9, tool: 'Bash', summary: 'touch a.txt', state: 'pending' }] },
    }))); } finally { core.setLocale('ko'); }
    assert.match(en, /Waiting for approval · Run command \(Bash\) · touch a\.txt/);
    assert.doesNotMatch(en, /승인/);
    // 같은 이유로 실행 중인 도구 줄이 있으면 맨 아래 진행 줄은 숨겨요. 도구 줄이 없을 때만 반짝 글씨 한 줄로 보여요.
    assert.doesNotMatch(live, /명령을 실행하고 있어요/);
    // 최종 검토 G4: 진행 줄은 Mac 공용 activityLine 으로 한 단계만 "~하는 중"(엔진이 알린 단계가 있으면 그것만). 예전에는
    // "내 요청을 처리하고 있어요 · 훅을 실행하고 있어요"처럼 두 문장을 이어 붙였어요.
    const working = renderToStaticMarkup(React.createElement(LiveCard, { ai: 'claude', live: { on: true, parts: [] }, activity: { label: '처리하는 중', progress: '훅을 실행하고 있어요' } }));
    assert.match(working, /<p class="ai-activity"><span class="ai-shimmer">훅을 실행하는 중<span class="ai-shimmer-band" aria-hidden="true" data-text="훅을 실행하는 중"><\/span><\/span><\/p>/);
    const plain = renderToStaticMarkup(React.createElement(LiveCard, { ai: 'claude', live: { on: true, parts: [] }, activity: { label: '처리하는 중' } }));
    assert.match(plain, /<span class="ai-shimmer">처리하는 중<span class="ai-shimmer-band"/);
    assert.doesNotMatch(working, /class="spin /);
    // 입력칸 위 상태 줄이 지금 하는 일을 보이면(strip) 대화 안 진행 줄은 두지 않음: 고리와 반짝 글씨가 함께 움직이지 않게(Mac 과 같음)
    const underStrip = renderToStaticMarkup(React.createElement(LiveCard, { ai: 'claude', strip: true, live: { on: true, parts: [] }, activity: { label: '처리하는 중' } }));
    assert.doesNotMatch(underStrip, /ai-shimmer|ai-activity/);
    const think = renderToStaticMarkup(React.createElement(LiveCard, { ai: 'codex', live: { on: true, parts: [{ id: 'th', kind: 'thinking', done: false }] }, activity: { label: '생각하는 중' } }));
    assert.match(think, /<span class="ai-shimmer">생각하는 중<span class="ai-shimmer-band" aria-hidden="true" data-text="생각하는 중">/, '생각 중은 반짝 글씨 "생각하는 중"(말줄임표·기울임 없음)');
    assert.doesNotMatch(think, /ai-activity/, '생각하는 중 한 줄이 있으면 진행 줄은 숨김(반짝 글씨는 하나만)');
    assert.doesNotMatch(think, /Codex/, '진행 칸에도 이름 줄이 없음(누구의 대화인지는 머리글이, 설계 agent-activity P5)');
    assert.equal(renderToStaticMarkup(React.createElement(LiveCard, { ai: 'claude', live: { on: false, parts: [] }, activity: null })), '');
    const row = (e) => renderToStaticMarkup(React.createElement(AiEntry, { e, ai: 'claude', me: { name: '김하늘' }, onRetry: () => {}, onDrop: () => {} }));
    assert.match(row({ id: 'm', type: 'me', text: '1+1은?', local: true }), /보내는 중/);
    assert.match(row({ id: 'm', type: 'me', text: '1+1은?', failed: '켜져 있는 내 Mac이 없어요.' }), /보내지 못했어요 · 켜져 있는 내 Mac이 없어요\.[\s\S]*다시 보내기/);
    assert.match(row({ id: 'a', type: 'ai', text: '2 예요', note: '도구 1번', stopped: true }), /ai-card[\s\S]*도구 1번[\s\S]*2 예요[\s\S]*멈춤/);
    assert.match(row({ id: 'e', type: 'error', text: '실패' }), /role="alert"/);
    assert.match(row({ id: 's', type: 'session', text: '새 세션' }), /msg-system/);
  });
});

// 승인 시트의 폴더 칸(아이폰 Xs 실기기에서 긴 경로가 여섯 줄을 차지했음): 사용자 폴더는 ~, 길면 끝의 두 폴더만
test('승인 시트 폴더: 사용자 폴더는 ~ 로, 길면 끝 두 폴더만 보이고 전체는 펼쳐 봄', () => {
  assert.deepEqual(folderShown('/Users/me/work/shop'), { full: '~/work/shop', short: '' });
  assert.deepEqual(folderShown('/private/tmp/claude-501/aaa-bbb-ccc/scratchpad/env/work'), { full: '/private/tmp/claude-501/aaa-bbb-ccc/scratchpad/env/work', short: '…/env/work' });
  assert.deepEqual(folderShown('/Users/me/projects/acme/team/workspace/ohabout'), { full: '~/projects/acme/team/workspace/ohabout', short: '…/workspace/ohabout' });
  assert.deepEqual(folderShown(''), { full: '', short: '' });
});

// 말씨 기준(docs/glossary.md): 화면 이름 '홈' → '에이전트'. 예전 Mac이 보내는 '홈 · ' 제목도 같은 모양으로 보여요.
// 최종 검토 G16: 부제 앞에 에이전트 이름이 붙어("Claude Code · ‘…’") '에이전트 대화'를 다시 쓰지 않고, 이름에 섞인 경로는 Mac 처럼 떼요.
test('승인 출처: 에이전트 작업은 "‘이름’", 예전 Mac의 "홈 · " 제목도 떼고 보임, 방은 그 종류(채널 · 다이렉트 메시지)로', () => {
  assert.equal(approvalWhere({ scope: { kind: 'solo' }, roomTitle: '에이전트 · 로그인 버그 고치기' }), '‘로그인 버그 고치기’');
  assert.equal(approvalWhere({ scope: { kind: 'solo' }, roomTitle: '홈 · 메모' }), '‘메모’');
  assert.equal(approvalWhere({ scope: { kind: 'solo' }, roomTitle: '' }), '에이전트 작업');
  assert.equal(approvalWhere({ scope: { kind: 'solo' }, roomTitle: '에이전트 · 파일 쓰기 시험이에요. /private/tmp/claude-501/x' }), '‘파일 쓰기 시험이에요’');
  assert.equal(approvalWhere({ scope: { kind: 'room', roomId: 7 }, roomTitle: '쇼핑몰' }), '‘쇼핑몰’'); // 방 목록도 Mac 의 dm 도 없으면 종류 없는 말
  const rooms = [{ id: 7, title: '쇼핑몰' }, { id: 8, title: '이동료', dm: { userId: 3 } }];
  assert.equal(approvalWhere({ scope: { kind: 'room', roomId: 7 }, roomTitle: '쇼핑몰' }, rooms), '‘쇼핑몰’ 채널');
  assert.equal(approvalWhere({ scope: { kind: 'room', roomId: 8 }, roomTitle: '이동료' }, rooms), '이동료 님과의 다이렉트 메시지');
  // 방 목록에 없는 방: Mac 이 보낸 dm 을 먼저, 그것도 없으면 채널이라 하지 않고 종류 없는 말
  assert.equal(approvalWhere({ scope: { kind: 'room', roomId: 99 }, roomTitle: '이동료', dm: true }, rooms), '이동료 님과의 다이렉트 메시지');
  assert.equal(approvalWhere({ scope: { kind: 'room', roomId: 99 }, roomTitle: '쇼핑몰' }, rooms), '‘쇼핑몰’');
});

// ---------- Mac 과 같은 흐름: 접은 일 한 줄·단계 줄·보기 방식·승인 칸·할 일 줄·일하는 중 시계

const tl = (id, group, status = 'done', extra = {}) => ({ id, kind: 'tool', group, status, label: { read: '파일 읽기', command: '명령 실행', search: '검색' }[group] || '도구', target: `${id}.js`, ...extra });
const TURN = [
  { id: 'th', kind: 'thinking', done: true, title: '실패 원인 찾기', ms: 4000 },
  tl('r1', 'read'), tl('r2', 'read'), tl('c1', 'command', 'error', { target: 'npm test', exit: 1, ms: 3200 }),
  { id: 'd1', kind: 'diff', file: 'src/cart.js', added: 8, removed: 2, status: 'done' },
  { id: 'ap', kind: 'approval', approvalId: 4, tool: 'Bash', summary: 'npm test', state: 'once' },
];
const turnRow = (extra = {}) => ({ id: 'a1', type: 'ai', text: '다 고쳤어요.', at: '2026-12-09T05:00:00.000Z', took: 192_000, parts: TURN, note: 'Mac 요약', changed: 1, ...extra });

test('진행: 시계의 시작은 Mac 이 준 흐른 시간(elapsed)으로, 없으면 시작 시각으로, 새 진행은 지금부터', async () => {
  const { remote, feed } = soloFeed();
  const scope = { kind: 'solo', key: 'claude:k1' };
  remote.replies['solo.watch'] = { scope, live: { streamId: 's9', kind: 'chat', startedAt: 5, elapsed: 63_000, partsDropped: 4, parts: [{ id: 'p', kind: 'text', text: '1+1' }] }, queued: 0, activity: null };
  const before = Date.now();
  feed.start();
  await settle();
  assert.ok(Math.abs(feed.state.live.since - (before - 63_000)) < 1500, 'Mac 과 폰의 시계가 달라도 흐른 시간으로 셈');
  assert.equal(feed.state.live.dropped, 4);
  remote.fire('stream', { scope, items: [{ streamId: 's10', begin: true, kind: 'chat' }] });
  assert.ok(Math.abs(feed.state.live.since - Date.now()) < 1500 && feed.state.live.dropped === 0, '새 진행은 지금부터');
  remote.replies['solo.watch'] = { scope, live: { streamId: 's11', startedAt: Date.now() - 20_000, parts: [] }, queued: 0, activity: null }; // 옛 Mac: elapsed 없음
  await feed.rewatch();
  assert.ok(Math.abs(feed.state.live.since - (Date.now() - 20_000)) < 1500);
  feed.stop();
});

test('끝난 답(간단히): 일을 "작업함 · 3분 12초" 한 줄로 접고(요약 곁붙임), 단계 줄은 닫혀 있고, 답 글·바뀐 파일 줄은 그대로. 조각이 없으면 지금까지처럼 note 줄', async () => {
  await screens(async (load) => {
    const { AiEntry } = await load('/src/ui/AiParts.jsx');
    const row = (e) => renderToStaticMarkup(React.createElement(AiEntry, { e, ai: 'claude', me: { name: '김하늘' }, onRetry: () => {}, onDrop: () => {} }));
    const html = row(turnRow());
    assert.match(html, /class="ai-work-label">작업함 · 3분 12초<\/span><span class="ai-work-sum"[^>]*><span>파일 2개 읽음<\/span><span> · 명령 1개 실행함<\/span><span> · 파일 1개 고침<\/span><span> · 승인 1번<\/span><\/span><span class="ai-step-state error">1개 실패/);
    assert.match(html, /aria-expanded="false"/);
    assert.doesNotMatch(html, /ai-step-head|ai-note/, '접힌 동안 단계 줄·옛 요약 줄은 없음');
    assert.match(html, /ai-work[\s\S]*다 고쳤어요\.[\s\S]*파일 1개를 바꿨어요/, '접은 줄 → 답 글 → 바뀐 파일 줄');
    // 걸린 시간을 모르면 "작업 과정"
    assert.match(row(turnRow({ took: 0 })), /class="ai-work-label">작업 과정</);
    // 앞 단계를 뺐으면(60개 넘음) Mac 이 전체로 센 요약을 씀
    assert.match(row(turnRow({ partsDropped: 30, counts: { kinds: [['command', 90]], error: 0, denied: 0, stopped: 0 } })), /ai-work-sum[^>]*><span>명령 90개 실행함</);
    // 옛 Mac·옛 기록: parts 없음 → note 한 줄 그대로
    const old = row({ id: 'a2', type: 'ai', text: '답', note: '도구 1번 씀' });
    assert.match(old, /class="ai-note">[\s\S]*도구 1번 씀/);
    assert.doesNotMatch(old, /ai-work/);
    // 접은 일이 없는 차례(답 글만)·생각 하나뿐인 차례는 접지 않음
    assert.doesNotMatch(row(turnRow({ parts: [{ id: 'th', kind: 'thinking', done: true }] })), /ai-work/);
    // 멈춘 줄: 쓰던 답(said)은 그대로, 일은 접음
    const stopped = row({ id: 'e1', type: 'error', stopped: true, text: '멈췄어요', said: '쓰던 답', parts: [tl('r1', 'read'), tl('r2', 'read')], took: 5000 });
    assert.match(stopped, /작업함 · 5초[\s\S]*쓰던 답[\s\S]*멈췄어요/);
  });
});

test('보기 방식: 보통은 접지 않고(이어진 일만 접음), 자세히는 도구마다 한 줄씩 묶지 않고 보임(줄은 닫힌 채)', async () => {
  await screens(async (load) => {
    const { TurnParts, PartList } = await load('/src/ui/AiSteps.jsx');
    const draw = (mode) => renderToStaticMarkup(React.createElement(TurnParts, { id: 'x', parts: TURN, took: 192_000, mode }));
    const normal = draw('normal');
    assert.doesNotMatch(normal, /ai-work/);
    // 실패·중지한 차례만 접은 줄의 실패 수를 빨갛게(.failed), 성공한 차례는 흐리게(최종 검토 S2)
    assert.match(renderToStaticMarkup(React.createElement(TurnParts, { id: 'x', parts: TURN, took: 1000, mode: 'compact', failed: true })), /class="ai-work failed"/);
    assert.match(renderToStaticMarkup(React.createElement(TurnParts, { id: 'x', parts: TURN, took: 1000, mode: 'compact' })), /class="ai-work"/);
    assert.match(normal.replaceAll('</span><span> · ', ' · '), /파일 2개 읽음 · 명령 1개 실행함 · 파일 1개 고침 · 승인 1번/, '이어진 일은 한 줄로 접힘');
    const verbose = draw('verbose');
    assert.doesNotMatch(verbose, /ai-work/);
    assert.equal([...verbose.matchAll(/class="ai-step[ "]/g)].length, 6, '생각·읽기 2·명령·고친 파일·승인이 모두 자기 줄');
    assert.doesNotMatch(verbose, /ai-step open/, '자세히도 줄은 닫힌 채 시작(> 표시, 2026-12-16 소유자): 누르면 펼침');
    assert.match(verbose, /aria-expanded="false"/);
    // 접은 줄 안(단계 줄 목록): 종류 아이콘·이름·대상·상태·+/−
    const steps = renderToStaticMarkup(React.createElement(PartList, { parts: TURN, grouped: false }));
    assert.match(steps, /파일 읽기<\/span><span class="ai-step-target">r1\.js/);
    assert.match(steps, /명령 실행<\/span><span class="ai-step-target">npm test<\/span><span class="ai-step-state error">종료 1 · 3\.2초<\/span><span class="ai-step-state error">실패/);
    assert.match(steps, /ai-step-target">src\/cart\.js<\/span><span class="ai-diff-n"><span class="add">\+8<\/span> <span class="del">−2<\/span>/)
    assert.match(steps, /생각함 · 4초<\/span><span class="ai-step-target plain think-title">· 실패 원인 찾기<\/span>/, '생각 제목은 쪼개지 않은 한 덩어리 글(고정폭 글꼴 아님)');
    assert.match(readFileSync(fileURLToPath(new URL('../src/mobile.css', import.meta.url)), 'utf8'), /\.ai-step-target\.plain \{ font-family: inherit/);
    assert.match(steps, /승인함/);
    assert.equal([...steps.matchAll(/class="spin /g)].length, 0, '끝난 줄에는 도는 표시 없음(종류 아이콘)');
  });
});

test('일하는 중: 단계가 온 차례대로, 글은 중간에 끼어 보이고, 지금 하는 일과 시계("명령을 실행하는 중 · 1분 03초")는 입력칸 위 상태 줄에', async () => {
  await screens(async (load) => {
    const { LiveCard } = await load('/src/ui/AiParts.jsx');
    const { LiveText, TodoStrip } = await load('/src/ui/AiSteps.jsx');
    const parts = [{ id: 'x1', kind: 'text', text: '먼저 파일을 볼게요.' }, tl('r1', 'read'), tl('c1', 'command', 'running', { target: 'npm test' }), { id: 'td', kind: 'todo', items: [{ text: '고치기', status: 'running' }] }];
    const html = renderToStaticMarkup(React.createElement(LiveCard, { ai: 'claude', live: { on: true, parts, since: Date.now() - 63_000, dropped: 2 }, activity: null }));
    assert.ok(html.indexOf('먼저 파일을 볼게요') < html.indexOf('class="ai-step"'), '글 → 단계 줄 순서');
    assert.doesNotMatch(html, /1분 03초/, '시계는 답 칸이 아니라 입력칸 위 상태 줄 하나에(설계 agent-activity P2)');
    assert.doesNotMatch(html, /ai-head|class="ai-mark"/, '답에는 이름·로고 줄이 없음(P5)');
    assert.match(renderToStaticMarkup(React.createElement(LiveText, { since: Date.now() - 63_000, parts })), /명령을 실행하는 중 · 1분 03초/);
    assert.match(renderToStaticMarkup(React.createElement(LiveText, { since: Date.now() - 63_000, parts: [tl('r1', 'read')] })), /작업 중 · 1분 03초/, '다음 신호 전의 틈');
    assert.equal(renderToStaticMarkup(React.createElement(LiveText, { since: Date.now() - 8000, activity: { label: '처리하는 중' } })), '<span class="live-time">준비하는 중 · 8초</span>', '첫 조각 전에도 같은 시계(Mac 과 같음)');
    // 종류가 있는 일(activity.why, 새 Mac)은 그 글이 앞. 옛 Mac 은 why 를 보내지 않아 하는 일로
    const why = (activity) => renderToStaticMarkup(React.createElement(LiveText, { since: Date.now() - 8000, parts, activity }));
    assert.match(why({ label: '질문을 조사하고 있어요', progress: '', why: 'question' }), />질문을 조사하는 중 · 8초/);
    assert.match(why({ label: '질문을 조사하고 있어요', progress: '' }), />명령을 실행하는 중 · 8초/);
    assert.doesNotMatch(html, /멈추기/, '멈추기는 입력칸의 것 하나뿐');
    assert.match(html, /앞의 단계 2개는 숨겼어요/);
    assert.doesNotMatch(html, /class="spin /, '도는 고리는 상태 줄에만');
    assert.match(renderToStaticMarkup(React.createElement(LiveText, { since: 0, waiting: true })), /승인 기다리는 중/);
    const asking = [tl('c2', 'command', 'running'), { id: 'q', kind: 'question', state: 'asking' }];
    assert.match(renderToStaticMarkup(React.createElement(LiveText, { since: Date.now(), waiting: true, parts: asking })), /답 기다리는 중/, '질문은 답을 기다림');
    assert.doesNotMatch(renderToStaticMarkup(React.createElement(LiveCard, { ai: 'claude', live: { on: true, parts: asking }, activity: { label: '작업 중' } })), /ai-shimmer|class="spin /, '질문을 기다리는 동안 반짝임도 고리도 없음');
    assert.equal(renderToStaticMarkup(React.createElement(LiveText, { since: 0 })), '<span>준비하는 중</span>', '시작을 모르면 시간 없이 글만');
    // 할 일 줄: "할 일 1/3 · 지금 하는 일"
    const strip = renderToStaticMarkup(React.createElement(TodoStrip, { parts: [{ id: 'td', kind: 'todo', items: [{ text: '찾기', status: 'done' }, { text: '고치기', status: 'running' }, { text: '시험', status: 'pending' }] }] }));
    assert.match(strip, /할 일 1\/3 · 고치기/);
    assert.match(strip, /aria-expanded="false"/);
    assert.equal(renderToStaticMarkup(React.createElement(TodoStrip, { parts: [] })), '');
  });
});

test('입력칸 위 승인 칸: 이 대화의 요청만, 여러 건이면 1/3 으로 넘김, 말풍선에는 한 줄만', async () => {
  await screens(async (load) => {
    const { AiDock, useDock, DockProvider, LiveParts } = await load('/src/ui/AiSteps.jsx');
    const { ApprovalContext } = await load('/src/ui/Approvals.jsx');
    const scope = { kind: 'solo', key: 'k1' };
    const req = (id, extra = {}) => ({ id, scope, ai: 'claude', tool: 'Bash', kind: 'tool', canRespond: true, summary: '테스트를 돌려요', detail: 'npm test', lines: 1, ...extra });
    const list = [req(1), req(2, { tool: 'ExitPlanMode', kind: 'plan' }), { ...req(3), scope: { kind: 'solo', key: 'other' } }];
    const parts = [{ id: 'ap1', kind: 'approval', approvalId: 1, tool: 'Bash', summary: '테스트를 돌려요', state: 'pending' }];
    const approvals = { list, open: () => {}, respond: async () => {} };
    function Probe() {
      const dock = useDock(approvals, scope, parts);
      return React.createElement(DockProvider, { value: dock.ctx }, React.createElement(AiDock, { dock, approvals }), React.createElement(LiveParts, { parts, on: true, ai: 'claude', scope, approvals }));
    }
    const html = renderToStaticMarkup(React.createElement(ApprovalContext.Provider, { value: approvals }, React.createElement(Probe)));
    assert.match(html, /class="ai-dock"[^>]*aria-label="기다리는 요청"/);
    assert.match(html, /1\/2/, '다른 대화의 요청은 세지 않음');
    assert.match(html, /class="ap-card"/, '승인 카드(ApprovalCard)가 칸 안에 있음');
    assert.match(html, /aria-label="승인 기다리는 중 · 명령 실행 \(Bash\) · 테스트를 돌려요"/, '말풍선 안에는 그 한 줄만(화면 읽기에는 자세히)');
    assert.match(html, /<span class="ai-step-label">승인을 기다려요<\/span>/, '승인 칸이 같은 요청을 보이는 동안 대화 안은 조용한 한 줄(설계 agent-activity P6)');
    assert.equal([...html.matchAll(/class="ap-card"/g)].length, 1, '카드는 한 번에 하나');
    assert.ok(html.indexOf('ai-dock-pager') > html.indexOf('ap-card-head') && html.indexOf('ai-dock-pager') < html.indexOf('ap-card-line'), '‹ 1/2 › 는 카드 머리 줄 안에');
    // 승인 칸의 카드는 접힘(설계 agent-activity P6): 머리 줄 + 명령 한 줄 + 단추, 미리보기·폴더·[자세히 보기]는 그 줄을 눌러 펼침
    assert.match(html, /class="ap-card-line" aria-expanded="false"><span class="mono">\$ npm test<\/span>/);
    assert.doesNotMatch(html, /ap-card-pre|ap-card-foot/);
    assert.match(html, /class="ap-btns"/);
    // 승인 칸에 올라간 기다리는 요청이 둘이면 말풍선에는 "승인 기다리는 중 · 2건" 한 줄만
    const two = [...parts, { id: 'ap2', kind: 'approval', approvalId: 2, tool: 'ExitPlanMode', summary: '', state: 'pending' }];
    function Probe2() {
      const dock = useDock(approvals, scope, two);
      return React.createElement(DockProvider, { value: dock.ctx }, React.createElement(LiveParts, { parts: two, on: true, ai: 'claude', scope, approvals }));
    }
    const many = renderToStaticMarkup(React.createElement(ApprovalContext.Provider, { value: approvals }, React.createElement(Probe2)));
    assert.equal([...many.matchAll(/승인 기다리는 중 · 2건/g)].length, 1);
    assert.equal([...many.matchAll(/승인 2건을 기다려요/g)].length, 1);
    // 질문·계획 한 줄: 조사 붙은 에이전트 이름 대신 첫 질문 · 주어 없는 계획 글(Mac 과 같은 공용 dockedWaitText)
    const askList = { ...approvals, list: [req(5, { kind: 'choice', tool: '', questions: [{ id: 'q', question: '어느 폴더로 옮길까요?', options: [] }] }), req(6, { tool: 'ExitPlanMode', kind: 'plan' })] };
    const askParts = [{ id: 'ap5', kind: 'approval', approvalId: 5, tool: '', state: 'pending' }];
    const planParts = [{ id: 'ap6', kind: 'approval', approvalId: 6, tool: 'ExitPlanMode', state: 'pending' }];
    const row = (ps) => renderToStaticMarkup(React.createElement(ApprovalContext.Provider, { value: askList }, React.createElement(() => { const d = useDock(askList, scope, ps); return React.createElement(DockProvider, { value: d.ctx }, React.createElement(LiveParts, { parts: ps, on: true, ai: 'claude', scope, approvals: askList })); })));
    assert.match(row(askParts), /답 기다리는 중 · 어느 폴더로 옮길까요\?/);
    assert.match(row(planParts), /aria-label="계획 승인 기다리는 중"/);
    assert.match(row(planParts), /계획 승인을 기다려요<\/span>/);
    assert.match(row(askParts), /답을 기다려요<\/span>/);
    // 승인 칸에 없는 요청(다른 대화의 승인 목록 등)은 무엇을 기다리는지 자세히
    const outside = renderToStaticMarkup(React.createElement(ApprovalContext.Provider, { value: approvals }, React.createElement(LiveParts, { parts, on: true, ai: 'claude', scope, approvals })));
    assert.match(outside, /<span class="ai-step-label">승인 기다리는 중 · 명령 실행 \(Bash\) · 테스트를 돌려요<\/span>/);
    assert.doesNotMatch(row(askParts) + row(planParts), /Claude Code가/);
    // 승인 칸에 카드가 있으면 일하는 중 줄의 "승인 기다리는 중"은 그리지 않음(표시 하나)
    const { LiveText } = await load('/src/ui/AiSteps.jsx');
    const status = renderToStaticMarkup(React.createElement(LiveText, { since: 0, waiting: true, dockIds: new Set([1]) }));
    assert.equal(status, '');
    assert.ok(!/명령 실행 \(Bash\)/.test(many), '둘째 줄은 따로 그리지 않음');
    const none = renderToStaticMarkup(React.createElement(ApprovalContext.Provider, { value: { list: [], open: () => {}, respond: async () => {} } }, React.createElement(() => { const d = useDock({ list: [] }, scope, []); return React.createElement(AiDock, { dock: d, approvals }); })));
    assert.equal(none, '');
    // 계획 승인 카드: Mac 계획 카드처럼 본문(40줄 넘으면 접음)·승인한 뒤 방식·[계속 계획] [승인하고 진행]을 카드에서 바로(최종 검토 S13)
    const { ApprovalCard } = await load('/src/ui/Approvals.jsx');
    const planCard = (detail) => renderToStaticMarkup(React.createElement(ApprovalCard, { a: req(9, { kind: 'plan', tool: 'ExitPlanMode', detail, summary: '' }), onRespond: async () => {}, onOpen: () => {} }));
    const short = planCard('# 계획\n1. 시험 고치기\n2. 배포');
    assert.match(short, /class="ap-plan selectable"[\s\S]*시험 고치기/);
    assert.match(short, />계속 계획<\/button>[\s\S]*>승인하고 진행<\/button>/);
    assert.doesNotMatch(short, /열어서 답하기/);
    const arrays = renderToStaticMarkup(React.createElement(ApprovalCard, { a: req(10, { kind: 'plan', tool: 'ExitPlanMode', detail: '계획', planChoices: [['plan-default', '매번 묻기', ''], ['plan-acceptEdits', '자동 수정', '']] }), onRespond: async () => {}, onOpen: () => {} }));
    assert.match(arrays, /<b>매번 묻기<\/b>[\s\S]*<b>자동 수정<\/b>/, '선택지가 [값, 이름, 설명] 모양이어도 이름이 보임');
    assert.match(planCard(Array.from({ length: 41 }, (_, i) => `줄 ${i}`).join('\n')), /class="ap-plan selectable folded"/, '40줄을 넘으면 접음');
    assert.doesNotMatch(planCard(Array.from({ length: 30 }, (_, i) => `줄 ${i}`).join('\n')), /ap-plan selectable folded/, '40줄까지는 펼친 채(안에서 스크롤)');
  });
});

test('설정 › 에이전트: 보기 방식(간단히·보통·자세히), 영어도 · 화면 설정에는 없음(2026-12-16 소유자)', async () => {
  await screens(async (load) => {
    const me = await load('/src/ui/Me.jsx');
    const { I18nProvider } = await load('/@fs/' + fileURLToPath(new URL('../../app/src/lib/i18n.jsx', import.meta.url)));
    const core = await load('@core/i18n/index.mjs');
    const conn = await load('/src/ui/AgentConnections.jsx');
    const display = renderToStaticMarkup(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(me.DisplayPage, { theme: { mode: 'system', accent: 'blue' }, onTheme: () => {}, onBack: () => {} })));
    assert.doesNotMatch(display, /보기 방식|간단히/, '화면 설정에는 보기 방식이 없음');
    const draw = (locale) => renderToStaticMarkup(React.createElement(I18nProvider, { locale }, React.createElement(conn.AiViewSection)));
    const ko = draw('ko');
    assert.match(ko, /보기 방식[\s\S]*role="radiogroup"[\s\S]*간단히[\s\S]*보통[\s\S]*자세히/);
    assert.match(ko, /aria-checked="true" class="on"><span>간단히/, '기본은 간단히');
    core.setLocale('en');
    try { assert.match(draw('en'), /View[\s\S]*Compact[\s\S]*Normal[\s\S]*Verbose/); } finally { core.setLocale('ko'); }
  });
});

test('진행 모으기: 뺀 조각(droppedIds)의 늦은 바뀜은 맨 뒤에 붙이지 않고, 생각 조각은 제목이 빠진 바뀜에도 제목을 지킴', async () => {
  const { StreamView } = await import('../src/bridge/remote.js');
  const v = new StreamView({ live: { streamId: 's', parts: [{ id: 'th', kind: 'thinking', done: false, title: '계획 세우기' }], partsDropped: 2, droppedIds: ['old1', 'old2'] } });
  assert.equal(v.apply([{ streamId: 's', changes: [{ id: 'old1', kind: 'tool', status: 'done' }, { id: 'old2', kind: 'text', from: 5, add: '뒤' }] }]), 'ok', '뺀 조각의 늦은 바뀜은 버리고 다시 받지 않음');
  assert.deepEqual(v.parts.map((p) => p.id), ['th']);
  v.apply([{ streamId: 's', changes: [{ id: 'th', kind: 'thinking', done: true, ms: 3000 }] }]);
  assert.deepEqual(v.parts[0], { id: 'th', kind: 'thinking', done: true, title: '계획 세우기', ms: 3000 });
  v.apply([{ streamId: 's', changes: [{ id: 'new', kind: 'tool', status: 'running' }] }]);
  assert.deepEqual(v.parts.map((p) => p.id), ['th', 'new'], '새 조각은 그대로 붙음');
});

test('답 줄이 왔는데 걸린 시간이 없으면 진행 시계로 채움(다시 불러와도 접은 줄의 시간이 같도록)', async () => {
  const { remote, feed } = soloFeed();
  const scope = { kind: 'solo', key: 'claude:k1' };
  remote.replies['solo.watch'] = { scope, live: { streamId: 's9', elapsed: 63_000, parts: [{ id: 't', kind: 'tool', status: 'done' }] }, queued: 0, activity: null };
  feed.start();
  await settle();
  remote.fire('entry', { scope, entry: { id: 'x1', type: 'error', stopped: true, text: '멈췄어요' } });
  const row = feed.state.entries.find((e) => e.id === 'x1');
  assert.ok(row.took >= 63_000 && row.took < 70_000);
  remote.fire('entry', { scope, entry: { id: 'x2', type: 'ai', text: '다른 답', took: 5000 } });
  assert.equal(feed.state.entries.find((e) => e.id === 'x2').took, 5000, 'Mac 이 준 시간은 그대로');
  feed.stop();
});

test('답마다 아래에 작은 복사 아이콘(소유자 결정, 마지막 답만이 아님); 앞을 뺀 차례의 요약은 내 언어로, 잘린 글은 안내', async () => {
  await screens(async (load) => {
    const { AiEntry } = await load('/src/ui/AiParts.jsx');
    const row = (e, extra = {}) => renderToStaticMarkup(React.createElement(AiEntry, { e, ai: 'claude', me: { name: '김하늘' }, onRetry: () => {}, onDrop: () => {}, ...extra }));
    assert.match(row(turnRow()), /<div class="ai-actions"><button type="button" class="icon-btn" aria-label="복사">/);
    assert.doesNotMatch(row(turnRow({ text: '' })), /class="ai-actions"/, '글이 없는 답에는 없음');
    const dropped = row(turnRow({ partsDropped: 30, counts: { kinds: [['command', 90], ['read', 12]], error: 2, denied: 0, stopped: 0 } }));
    assert.match(dropped, /명령 90개 실행함<\/span><span> · 파일 12개 읽음<\/span><\/span><span class="ai-step-state error">2개 실패/);
    const { TurnParts } = await load('/src/ui/AiSteps.jsx');
    const cut = renderToStaticMarkup(React.createElement(TurnParts, { id: 'c', parts: [{ id: 'x', kind: 'text', text: '앞부분', cut: true }], answer: false, mode: 'normal' }));
    assert.match(cut, /일부만 보여요/);
    const { I18nProvider } = await load('/@fs/' + fileURLToPath(new URL('../../app/src/lib/i18n.jsx', import.meta.url)));
    const core = await load('@core/i18n/index.mjs');
    core.setLocale('en');
    try {
      const en = (n) => renderToStaticMarkup(React.createElement(I18nProvider, { locale: 'en' }, React.createElement(AiEntry, { e: turnRow({ partsDropped: n }), ai: 'claude', onRetry: () => {}, onDrop: () => {}, mode: 'normal' })));
      void en;
      const { LiveCard } = await load('/src/ui/AiParts.jsx');
      const live = (n) => renderToStaticMarkup(React.createElement(I18nProvider, { locale: 'en' }, React.createElement(LiveCard, { ai: 'claude', live: { on: true, parts: [], since: 0, dropped: n }, activity: null })));
      assert.match(live(1), /1 earlier step is hidden/);
      assert.match(live(5), /5 earlier steps are hidden/);
    } finally { core.setLocale('ko'); }
  });
});

test('폰 누름 영역: 단계 줄·기다리는 줄은 44px, 넘기기 단추는 겉모습 그대로 누르는 자리만 44px(최종 검토 S14)', () => {
  const css = readFileSync(fileURLToPath(new URL('../src/mobile.css', import.meta.url)), 'utf8');
  assert.match(css, /\.ai-step-head \{[^}]*min-height: var\(--tap\);/);
  assert.match(css, /\.ai-wait-row \{[^}]*min-height: var\(--tap\);/);
  assert.match(css, /\.ai-dock-step \{[^}]*width: var\(--tap\); height: var\(--tap\); margin: -8px -10px;/); // 아이콘 단추 44·12(SPEC 2.2), 머리 줄 높이·넘김 칸 폭은 음수 바깥 여백으로 그대로
});

test('대화 화면의 사용 한도 줄은 Mac 처럼 경고 구간일 때만(평소에는 정보 시트, 최종 검토 S15)', () => {
  const src = readFileSync(fileURLToPath(new URL('../src/ui/AiParts.jsx', import.meta.url)), 'utf8');
  assert.match(src, /\{limit && warnLine\(limit, limits\?\.warnAt\) \? <LimitNote data=\{limits\} ai=\{ai\} className="ai-limit" onRefresh=\{refreshLimits\} \/> : null\}/);
});

// ---------- WP6: 당겨서 새로고침(U-119)·한도 한 줄(U-120)·답 길게 누르기(U-121)·Mac 꺼짐 안내(U-123)·작업 공간 머리(U-124)·승인 방식 이름(U-125)

test('당겨서 새로고침: 승인 대기 목록은 strict 로 부르면 실패를 던지고(보이던 목록은 그대로), 평소에는 조용히 넘어감', async (t) => {
  const remote = fakeRemote();
  const queue = new ApprovalQueue({ remote });
  t.after(() => queue.stop());
  remote.replies['approval.list'] = [{ id: 1, canRespond: true }];
  queue.start();
  await settle();
  remote.replies['approval.list'] = () => { throw err('busy', 'Mac이 바빠요'); };
  await queue.refresh(); // 앱이 앞에 올 때 같은 평소 다시 읽기: 던지지 않음
  await assert.rejects(() => queue.refresh(true), /Mac이 바빠요/);
  assert.deepEqual(queue.state.list.map((a) => a.id), [1], '실패해도 보이던 요청은 남음');
  const off = new ApprovalQueue({ remote: fakeRemote({ online: false }) });
  off.start();
  await assert.rejects(() => off.refresh(true), (e) => e.code === 'offline');
  off.stop();
});

test('당겨서 새로고침·머리 단추: 작업 대화와 작업 공간은 아래 끝 당기기, 작업 공간 머리는 ⋯ 대신 [변경 사항 검토] 하나', async () => {
  await screens(async (load) => {
    const { ROUTES } = await load('/src/ui/routes.jsx');
    const c = ctxOf(fakeRemote());
    const html = (k, p) => renderToStaticMarkup(React.createElement(() => ROUTES[k](p, c)));
    const chat = html('homeAi.chat', { key: 'claude:k1', ai: 'claude', name: '배포 점검', cwd: '/Users/me/work/shop' });
    assert.match(chat, /<div class="pull bottom"/, '작업 대화: 최신 끝에서 밀어 올려 새로고침');
    assert.match(chat, /aria-label="작업 정보"/, '작업 대화는 정보·동작이 여럿이라 ⋯ 그대로');
    const ws = html('channelAi.room', { roomId: 7 });
    assert.match(ws, /<div class="pull bottom"/, '작업 공간도 같은 당기기');
    assert.match(ws, /aria-label="변경 사항 검토"/);
    assert.doesNotMatch(ws, /aria-label="작업 정보"/, '항목이 하나뿐인 시트 대신 그 단추');
  });
  const src = (p) => readFileSync(new URL(`../src/ui/${p}`, import.meta.url), 'utf8');
  // 작업 공간 정보를 받지 못한 줄은 [다시 시도] 모양 하나(U-010), Mac 꺼짐 제목은 따로 두지 않음(위 띠 하나)
  const ws = src('WorkspaceScreen.jsx');
  assert.match(ws, /<ErrorLine className="ws-note" text=\{failed\.text\}/);
  assert.doesNotMatch(ws, /macOffTitle|className="link-btn" onClick=\{read\}/);
  assert.match(ws, /onRefresh=\{\(\) => \(remote\.mac \? read\(true\) : null\)\}/);
});

test('에이전트 탭: 당기기는 작업과 한도를 읽고, 에이전트 없음 빈 화면은 단추 대신 당기기 안내', async () => {
  const src = readFileSync(new URL('../src/ui/HomeAi.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /svcView|pullSvc/, '서비스 봇 칸 없음(결정 D2)');
  assert.match(src, /Promise\.all\(\[load\(\{ pull: true \}\), refreshLimits\(\)/, '작업 칸은 작업과 한도를');
  assert.doesNotMatch(src, /settings\.agents\.recheck/, '[다시 확인] 단추 없음');
  assert.match(src, /mobile\.aiHome\.pullToCheck/);
  await screens(async (load) => {
    const { default: HomeAi, dimSheetItems } = await load('/src/ui/HomeAi.jsx');
    const html = renderToStaticMarkup(React.createElement(HomeAi, { room: ctxOf(fakeRemote()).room, toast: () => {}, active: true, onOpen: () => {} }));
    assert.match(html, /<div class="scroll list-scroll"[^>]*><div class="pull"/);
    // Mac 이 꺼졌을 때 흐린 작업 줄의 시트: 같은 작업 항목을 모두 흐리게
    const items = dimSheetItems({ key: 'claude:k1', ai: 'claude', name: '배포', pinned: false });
    assert.ok(items.some((x) => !x.sep), '항목이 있음');
    assert.ok(items.filter((x) => !x.sep).every((x) => x.disabled), '모두 흐림');
    assert.deepEqual(dimSheetItems(null), []);
  });
});

test('승인 방식 이름: 목록에 없는 값(Cursor 의 default)은 "기본 설정"이 아니라 Mac 단추처럼 맨 위 이름', async () => {
  await screens(async (load) => {
    const { modeLabel } = await load('/src/ui/AiTaskMeter.jsx');
    assert.equal(modeLabel('cursor', 'default'), '매번 묻기');
    // Codex: 고르지 않았을 때 Mac 이 알려 준 실제 방식의 이름("내 Codex 설정 따르기" 없음, 2026-12-18), 모르면 그렇다고
    assert.equal(modeLabel('codex', 'by-trust'), '읽기 전용 또는 자동(폴더 신뢰에 따라)');
    assert.equal(modeLabel('codex', 'auto'), '자동');
    assert.equal(modeLabel('codex', ''), 'Codex 설정을 읽지 못함');
    assert.equal(modeLabel('claude', 'dontAsk'), '묻지 않고 거절');
    assert.equal(modeLabel('cursor', ''), '매번 묻기');
    assert.equal(modeLabel('cursor', null), '');
  });
});

test('에이전트 답: 길게 누르기 시트 없음(B7), 멈춘 답도 쓴 글이 있으면 복사 아이콘', async () => {
  await screens(async (load) => {
    const parts = await load('/src/ui/AiParts.jsx');
    const row = (p) => renderToStaticMarkup(React.createElement(parts.AiEntry, { e: { type: 'ai', id: 'x', text: '끝났어요' }, ai: 'claude', me: { name: 'A' }, onRetry: () => {}, onDrop: () => {}, ...p }));
    assert.match(row({}), /class="ai-actions"[\s\S]*aria-label="복사"/);
    const stopped = renderToStaticMarkup(React.createElement(parts.AiEntry, { e: { type: 'error', stopped: true, id: 's', said: '쓰던 답' }, ai: 'claude', me: { name: 'A' }, onRetry: () => {}, onDrop: () => {} }));
    assert.match(stopped, /class="ai-actions"/);
  });
  assert.doesNotMatch(readFileSync(new URL('../src/ui/AiParts.jsx', import.meta.url), 'utf8'), /lastReply/);
  const src = readFileSync(new URL('../src/ui/AiParts.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /useLongPress|setMenu|navigator\.share/, '복사 줄과 겹치던 길게 누르기 시트는 뺐어요');
  assert.match(src, /<div className="ai-card">/);
  assert.doesNotMatch(src, /macOffPlaceholder/, 'Mac 꺼짐은 띠 하나(입력칸 안내 글 없음)');
});

test('폰 대화 화면: 상태 줄·진행 칸·승인 칸이 같은 "기다림"을 보고(승인·질문), 답의 시작·끝만 숨은 자리에서 알림', async (ctx) => {
  const src = readFileSync(new URL('../src/ui/AiParts.jsx', import.meta.url), 'utf8');
  assert.match(src, /const liveWaiting = dock\.list\.length > 0 \|\| waitsForMe\(s\.live\.parts\);/);
  assert.match(src, /const liveShown = s\.live\.on && !\(liveWaiting && dock\.list\.length > 0\);/);
  assert.match(src, /<LiveCard [^\n]*strip=\{liveShown\} waiting=\{liveWaiting\}/);
  assert.match(src, /<StatusStrip live=[^\n]*waiting=\{liveWaiting\}/);
  assert.match(src, /<p className="sr-only" aria-live="polite">\{liveNote\}<\/p>/);
  // 상태 줄 위아래에 구분선이 없음(2026-12-22 소유자 결정). 다른 화면의 입력칸 윗선은 그대로
  const css = readFileSync(new URL('../src/mobile.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css.match(/\n\.ai-task-strip \{[^}]*\}/)[0], /border/);
  assert.match(css, /\.ai-task-strip \+ :is\(\.ai-composer, \.ws-open\) \{ border-top-color: transparent; \}/);

  const doc = { nodeType: 9, addEventListener() {}, removeEventListener() {} };
  const box = { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, addEventListener() {}, removeEventListener() {}, textContent: '' };
  const view = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} };
  doc.defaultView = view;
  await screens(async (load) => {
    const { useLiveNote } = await load('/src/ui/AiParts.jsx');
    const { act } = React;
    const before = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT };
    Object.assign(globalThis, { window: view, document: doc, IS_REACT_ACT_ENVIRONMENT: true });
    ctx.after(() => { for (const [k, v] of Object.entries(before)) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; } });
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(box);
    let note = null;
    const Probe = (p) => { note = useLiveNote(p.scope, p.on, p.loading); return null; };
    const at = async (scope, on, loading = false) => { await act(async () => root.render(React.createElement(Probe, { scope, on, loading }))); return note; };
    assert.equal(await at('a', false, true), '');
    assert.equal(await at('a', true, true), '');
    assert.equal(await at('a', true), '', '처음 열 때 이미 도는 답은 알리지 않음');
    assert.equal(await at('a', false), '답을 다 썼어요.');
    assert.equal(await at('a', true), '답을 쓰고 있어요.');
    assert.equal(await at('b', false), '', '다른 대화로 바꾼 것은 알리지 않음');
    assert.equal(await at('b', false), '');
    await act(async () => root.unmount());
  });
});
