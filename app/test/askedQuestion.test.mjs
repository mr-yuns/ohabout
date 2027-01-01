// 답을 받지 못한 질문(입력칸에 남음): 번호로 물어 이미 갔으면 입력칸을 비우고, 아니면 그대로 둠(폰 mobile/test/unsent-keep.test.mjs 와 같은 규칙).
// Composer.jsx 의 되살리기·묻기·보내기 줄을 잘라 React 로 돌리고, 보내기는 App 이 쓰는 postQuestion 그대로입니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React, { act } from 'react';
import { mountMini } from './support/miniDom.mjs';
import * as sendBlock from '../src/lib/sendBlock.js';
import { followNames, saidNames } from '../core/people.mjs';
import { parseNames } from '../src/lib/draftKey.js';
import * as heldHook from '../src/lib/useHeldSend.js';
import * as outbox from '../src/lib/outbox.js';
import * as askedLib from '../src/lib/useAskedQuestion.js';
import * as unsent from '../src/lib/unsent.js';
import { postQuestion } from '../src/lib/postSent.js';
import { applyDraftMoves, popoutDraftMoves, roomDraftKey } from '../src/lib/draftKey.js';
import { draftRooms } from '../src/lib/aiRooms.js';
import { createDraftMemo } from '../src/lib/roomCache.js';
import { createHeldAway } from '../src/lib/heldAway.js';
import { noteFiles } from '../src/lib/keptFiles.js';

const mac = readFileSync(new URL('../src/components/Composer.jsx', import.meta.url), 'utf8');
const cut = (a, b) => { const i = mac.indexOf(a); const j = mac.indexOf(b, i); assert.ok(i >= 0 && j > i, `${a} … ${b}`); return mac.slice(i, j); };
const quiet = new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : k === Symbol.iterator ? function* () {} : quiet), apply: () => undefined, set: () => true });
const scope = (own) => new Proxy(own, { has: (o, k) => typeof k === 'string' && k !== 'out' && k !== 'env' && (k in o || !(k in globalThis)), get: (o, k) => (k === Symbol.unscopables ? undefined : k in o ? o[k] : quiet), set: (o, k, v) => { o[k] = v; return true; } });
const Code = new Function('env', 'out', `with (env) { ${cut('  // 답을 받지 못해 입력칸에 남은 질문이', '  // 답장할 때 답한 사람·봇을')}\n${cut('  const body = text.trim();', '  // 경고·오류는 입력칸 아래에')}\n${cut('  useEffect(() => { if (!sending.current) saveDraft(draftKey, text); }', '  const movedWhileSending')}\n${cut('  const [heldNow, ', '  // 예약 단추: 질문')}\n out.send = send; }`);
const SERVER = 'https://s.example';
const KEY = roomDraftKey(SERVER, 1, 5);
const members = [{ userId: 1, name: '나' }, { userId: 2, name: '하늘' }];
const settle = () => act(async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); });
const fail = (code) => Object.assign(new Error(code), { code });

async function start(t) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 11, 24, 9) });
  const disk = {}; const store = { getItem: (k) => (Object.hasOwn(disk, k) ? disk[k] : null), setItem: (k, v) => { disk[k] = String(v); }, removeItem: (k) => { delete disk[k]; } };
  const server = { posts: [], asks: [], made: new Set(), post: async () => {}, look: null };
  const api = async (method, path, body) => {
    if (method === 'POST') {
      server.posts.push(body);
      await server.post(body);
      server.made.add(body.clientId);
      return { messages: [{ id: 9, kind: 'question', body: body.body, targetUserId: body.targetUserId, meta: { files: body.files.map((id) => ({ id })), ...body.meta } }] };
    }
    server.asks.push(path.split('/').at(-1));
    if (server.look) return server.look(path.split('/').at(-1));
    return { messages: server.made.has(path.split('/').at(-1)) ? [{ id: 9, kind: 'question', body: '이대로 할까요?', targetUserId: 2, meta: { files: [{ id: 71 }], needsDecision: false } }] : [] };
  };
  const out = {}; let own;
  const boot = () => { own = new Function('localStorage', 'createDraftMemo', 'createHeldAway', 'replyDraftKey', 'noteFiles', 'window', `${cut('const loadDraft = ', '// 입력 중 표시는').replaceAll('export ', '')}\nreturn { loadDraft, saveDraft, loadReplyTarget, saveReplyTarget, composerMemo, heldAway, BLANK_OPTIONS };`)(store, createDraftMemo, createHeldAway, outbox.replyDraftKey, (key, ids) => noteFiles(key, ids, store), { room: {} }); };
  boot();
  const hooks = { useState: React.useState, useRef: React.useRef, useEffect: React.useEffect };
  function Composer({ roomId, connected }) {
    const draftKey = roomDraftKey(SERVER, 1, roomId);
    const st = {};
    const use = (name, init) => { const [v, set] = React.useState(init); st[name] = v; st[`set${name[0].toUpperCase()}${name.slice(1)}`] = set; };
    for (const [k, v] of Object.entries({ text: () => own.loadDraft(draftKey), files: [], memoBusy: 0, failures: [], busy: false, reply: null, asking: false, targets: [], due: '', needsDecision: false, decisionKind: 'tech', quotes: [], askOptions: false, optionRows: [{ text: '', impact: '' }, { text: '', impact: '' }], namesWait: false })) use(k, v);
    const held = React.useRef(null);
    const refs = held.current ??= Object.fromEntries([...['pickedMacro', 'beforeEdit', 'questionClientId', 'openedSeq', 'rewriteRequest', 'slashOff', 'checkingConsent', 'sending', 'movedWhileSending', 'textRef', 'liveDraft', 'draftKeyRef', 'input'].map((k) => [k, { current: null }]), ['picked', { current: [] }], ['pickedAi', { current: [] }]]);
    refs.draftKeyRef.current = draftKey; refs.textRef.current = st.text; refs.liveDraft.current = { files: st.files, reply: st.reply };
    React.useLayoutEffect(() => { refs.input.current = { focus() {}, setSelectionRange() {} }; return () => { refs.input.current = null; }; }, []);
    const attach = {
      files: st.files, restore: st.setFiles, add: (l) => st.setFiles((c) => [...c, ...l]),
      reset: (sent) => { const ids = new Set(sent.map((f) => f.id)); own.composerMemo.forgetFiles(draftKey, ids); st.setFiles((c) => c.filter((f) => !ids.has(f.id))); },
    };
    Code(scope({
      ...hooks, ...refs, ...own, ...outbox, ...sendBlock, followNames, saidNames, parseNames, ...heldHook, ...askedLib, ...st, restoreUnsent: unsent.restoreUnsent, draftAfterSend: unsent.draftAfterSend, window: { room: { api } }, attach, uploading: 0,
      draftKey, roomId, user: { id: 1 }, members, others: members.slice(1), connected, targetMembers: members.filter((m) => st.targets.includes(m.userId)), targetMember: members.find((m) => st.targets.includes(m.userId)), many: false,
      queueOffline: true, threadMode: false, dm: false, threadRoot: null, keyWaiting: false, focusOnOpen: false, early: [], svcBots: [], roomBot: null, myBot: { ok: true }, alsoChannel: false, mentionWait: null, MSG_LIMIT: 4000, toWire: (x) => x, withSeq: (x) => x, t: (k) => k,
      resolveAiMentions: (x) => ({ ids: [], error: '', question: x }), svcMentionsOf: () => ({ ids: [], error: '' }), roomMacroOf: () => null, resolveMentions: () => [], hasMentionAll: () => false, withRoomMacro: (x) => x, gameSlash: () => null, dueFromChoice: () => '', duePassed: () => false,
      onSend: (body, _view, retry) => postQuestion(api, roomId, body, retry),
    }), out);
    Object.assign(out, { ...st, text: st.text });
    return null;
  }
  const page = await mountMini(t, act); let props = { connected: true, roomId: 5 };
  const draw = async (next = {}) => { props = { ...props, ...next }; await page.render(React.createElement(Composer, props)); await settle(); };
  await draw();
  const run = async (fn) => { await act(async () => { await fn(); }); await settle(); };
  const later = async (ms) => { await act(async () => { t.mock.timers.tick(ms); }); await settle(); };
  /** 질문을 쓰고 보냄(답은 server.post 대로) */
  const ask = async (text = '이대로 할까요?', { files = [{ id: 71 }] } = {}) => {
    await run(() => { out.setText(text); out.setAsking(true); out.setTargets([2]); out.setFiles(files); own.composerMemo.save(KEY, { asking: true, files }); });
    await run(() => { out.send(); });
  };
  return { disk, server, out, draw, run, later, ask, now: () => [out.text, out.asking, out.files.length], restart: async () => { await page.render(null); boot(); await draw(); } };
}
const KEPT = ['이대로 할까요?', true, 1];
const EMPTY = ['', false, 0];
const marker = (d) => d.disk[outbox.questionDraftKey(KEY)];

test('기준: 질문이 가면 입력칸이 비고, 더 묻거나 적어 둔 것이 없음', async (t) => {
  const d = await start(t); await d.ask(); await d.later(10000);
  assert.deepEqual([d.now(), d.server.posts.length, d.server.asks.length, marker(d), d.disk[KEY]], [EMPTY, 1, 0, undefined, undefined]);
});

test('답을 받지 못했지만 늦게 만들어진 질문은 4초 뒤 한 번 더 물어 입력칸을 비우고, 다시 보내지 않음', async (t) => {
  for (const code of ['offline', 'server_busy', 'timeout', 'session_changed']) await t.test(code, async (t) => {
    const d = await start(t); let cid;
    d.server.post = async (b) => { cid = b.clientId; throw fail(code); };
    await d.ask(); assert.deepEqual(d.now(), KEPT); assert.ok(marker(d));
    await d.later(1); assert.deepEqual(d.now(), KEPT, '첫 "없음"으로 정하지 않음');
    d.server.made.add(cid);
    await d.later(5000);
    assert.deepEqual([d.now(), d.server.posts.length, marker(d), d.disk[KEY]], [EMPTY, 1, undefined, undefined]);
  });
});

test('끊겨서 묻지 못하면 다시 연결됐을 때 묻고, 두 번 없으면 그대로 두고 더 묻지 않음', async (t) => {
  const d = await start(t);
  d.server.post = async () => { throw fail('offline'); };
  d.server.look = async () => { throw fail('offline'); };
  await d.ask(); await d.draw({ connected: false }); await d.later(60000);
  const before = d.server.asks.length;
  d.server.look = null;
  await d.draw({ connected: true }); await d.later(1); await d.later(5000); await d.later(60000);
  assert.deepEqual([d.now(), d.server.asks.length - before, marker(d)], [KEPT, 2, undefined]);
  // 다시 누르면 같은 번호로 한 번
  d.server.post = async () => {}; await d.run(() => { d.out.send(); });
  assert.deepEqual([d.now(), new Set(d.server.posts.map((b) => b.clientId)).size, d.server.posts.length], [EMPTY, 1, 2]);
});

test('연결된 채 두 번 알 수 없으면 쉬었다가 다음 연결 때 다시 물음(쉬지 않고 묻지 않음)', async (t) => {
  const d = await start(t);
  d.server.post = async () => { throw fail('server_busy'); };
  d.server.look = async () => { throw fail('server_busy'); };
  await d.ask(); await d.later(1); await d.later(5000); const n = d.server.asks.length; await d.later(600000);
  assert.deepEqual([d.now(), d.server.asks.length], [KEPT, n]);
  d.server.look = async () => { throw fail('post_unavailable'); }; // 갔지만 그 뒤 지워짐
  await d.draw({ connected: false }); await d.draw({ connected: true }); await d.later(1);
  assert.deepEqual(d.now(), EMPTY);
});

test('서버가 분명히 거절한 질문은 묻지 않음', async (t) => {
  const d = await start(t);
  d.server.post = async () => { throw fail('archived'); };
  await d.ask(); await d.later(10000); assert.deepEqual([d.now(), d.server.asks.length, marker(d)], [KEPT, 0, undefined]);
});

test('기다리는 사이 고친 질문은 갔다는 답이 와도 지우지 않음', async (t) => {
  for (const [what, edit] of Object.entries({ 글: (o) => o.setText('고친 질문'), 첨부: (o) => o.setFiles([{ id: 71 }, { id: 72 }]), 기한: (o) => { o.setNeedsDecision(true); o.setDue('today'); }, 선택지: (o) => o.setAskOptions(true) })) await t.test(what, async (t) => {
    const e = await start(t);
    e.server.post = async (b) => { throw Object.assign(fail('offline'), { cid: b.clientId }); };
    await e.ask(); await e.run(() => edit(e.out)); const was = e.now();
    e.server.made.add(e.server.posts[0].clientId); await e.later(5000);
    assert.deepEqual([e.now(), e.server.asks.length >= 1], [was, true]); assert.equal(e.out.asking, true);
  });
});

test('보내는 사이 새로 친 글은 남기고 간 질문만 뺌', async (t) => {
  const d = await start(t); let drop;
  d.server.post = () => new Promise((_, no) => { drop = () => no(fail('offline')); });
  await d.run(() => { d.out.setText('이대로 할까요?'); d.out.setAsking(true); d.out.setTargets([2]); }); await d.run(() => { d.out.send(); });
  await d.run(() => d.out.setText('다음 이야기')); await d.run(() => drop());
  assert.equal(d.out.text, '이대로 할까요?\n다음 이야기');
  d.server.made.add(d.server.posts[0].clientId); await d.later(1);
  assert.deepEqual([d.now(), d.disk[KEY]], [['다음 이야기', false, 0], '다음 이야기']);
});

test('다른 채널에 다녀오거나 앱을 껐다 켜도 이어서 묻고, 간 질문이 보통 글로 남지 않음', async (t) => {
  for (const how of ['다른 채널', '껐다 켬', '보내는 중에 껐다 켬', '껐다 켜서 고침']) await t.test(how, async (t) => {
    const d = await start(t);
    d.server.post = how === '보내는 중에 껐다 켬' ? () => new Promise(() => {}) : async () => { throw fail('offline'); };
    d.server.look = async () => { throw fail('offline'); };
    await d.ask(); d.server.look = null;
    if (how === '다른 채널') { await d.draw({ roomId: 6 }); assert.deepEqual(d.now(), EMPTY); await d.draw({ roomId: 5 }); assert.deepEqual(d.now(), KEPT); } else await d.restart();
    assert.equal(d.out.text, '이대로 할까요?');
    if (how === '껐다 켜서 고침') await d.run(() => d.out.setText('이대로 할까요? 내일까지'));
    d.server.made.add(d.server.posts[0].clientId); await d.later(5000);
    assert.deepEqual([d.now(), d.server.posts.length, marker(d)], [how === '껐다 켜서 고침' ? ['이대로 할까요? 내일까지', false, 0] : EMPTY, 1, undefined]);
  });
});

test('적어 둔 번호는 쓰던 글로 세지 않고, 별도 창을 닫으면 그 글과 함께 주 창으로 옮김', () => {
  const pop = roomDraftKey(SERVER, 1, 5, true);
  const saved = JSON.stringify({ cid: 'c1', text: '이대로 할까요?', files: [] });
  const disk = { [pop]: '이대로 할까요?', [outbox.questionDraftKey(pop)]: saved };
  const read = (k) => disk[k] ?? null;
  assert.deepEqual([...draftRooms([outbox.questionDraftKey(KEY)], SERVER, 1, () => saved)], []);
  applyDraftMoves({ setItem: (k, v) => { disk[k] = v; }, removeItem: (k) => { delete disk[k]; } }, popoutDraftMoves(Object.keys(disk), read, SERVER, 1));
  assert.deepEqual(disk, { [KEY]: '이대로 할까요?', [outbox.questionDraftKey(KEY)]: saved });
  assert.equal(askedLib.askSaved(saved, '다른 글'), null); assert.equal(askedLib.askSaved('{깨짐', '글'), null);
});
