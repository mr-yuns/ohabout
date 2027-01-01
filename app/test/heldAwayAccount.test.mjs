// 보내기를 누르고 기다리는 채(파일을 올리는 중·끊긴 채 봇을 부름) 계정이 바뀌거나 로그인이 끝나거나 채널에서 나가면: 어디로도 가지 않고 쓰던 글이 그대로 남아야 함.
// 화면은 첨부 기억을 먼저 비우고 그 뒤에 입력칸을 내리므로("비운 뒤 맡김"), 그 순서 그대로 App.jsx(로그인 정리·계정 바꾸기·보낼 줄)와 Composer.jsx(기다리기·떠날 때 맡기기)의 코드를 잘라 React 로 돌립니다.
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
import * as consent from '../src/lib/botConsent.js';
import * as keys from '../src/lib/draftKey.js';
import { meIn } from '../src/lib/members.js';
import { createDraftMemo } from '../src/lib/roomCache.js';
import { roomDraftKeys } from '../src/lib/dmList.js';
import { createHeldAway } from '../src/lib/heldAway.js';
import { noteFiles } from '../src/lib/keptFiles.js';

const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
const [app, mac] = [read('App.jsx'), read('components/Composer.jsx')];
const cut = (src, a, b) => { const i = src.indexOf(a); const j = src.indexOf(b, i); assert.ok(i >= 0 && j > i, `${a} … ${b}`); return src.slice(i, j); };
// 이 시험에 필요 없는 이름은 무엇을 해도 조용한 값으로 둡니다
const quiet = new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : k === Symbol.iterator ? function* () {} : quiet), apply: () => undefined, set: () => true });
const scope = (own) => new Proxy(own, { has: (o, k) => typeof k === 'string' && k !== 'out' && k !== 'env' && (k in o || !(k in globalThis)), get: (o, k) => (k === Symbol.unscopables ? undefined : k in o ? o[k] : quiet), set: (o, k, v) => { o[k] = v; return true; } });
const ComposerCode = new Function('env', 'out', `with (env) { ${cut(mac, '  const restoring = useRef(true);', '  // 답장할 때 답한 사람·봇을')}\n${cut(mac, '  const body = text.trim();', '  // 경고·오류는 입력칸 아래에')}\n${cut(mac, '  const [heldNow, ', '  // 예약 단추: 질문')}\n out.waiting = waitingSend; out.send = send; }`);
const AppCode = new Function('env', 'out', `with (env) { ${[
  cut(app, '  const sendChains = useRef(new Map());', '  // 지난 실행에서 돌아온 줄(back)'), cut(app, '  const settleBack = useCallback(', '  // 로그인하면 지금 상태를 한 번 읽어 옵니다'),
  cut(app, '  const resetSession = useCallback((hold = false) => {', '  // ⌘Q·업데이트에서'), cut(app, '  const ownApi = ', '\n'), cut(app, '  function settleSent(it, messages)', '  const applyUpdated ='), cut(app, '  const switchAsking = useRef(false);', '  switchAccountRef.current = switchAccount;'),
  cut(app, '  async function logout(', '  useEffect(() => {\n    if (!renewed || user) return;'), cut(app, '  const clearRoomDrafts = (roomId)', '  const timers = useRef({});'),
].join('\n')}\n Object.assign(out, { resetSession, switchAccount, logout, forgetRoom, pauseRoom, enqueue, ownApi }); }`);
const isConnected = new Function('conn', 'switchingAccount', 'connSlow', `${cut(app, '  const connected = ', '\n')} return connected;`);
const settle = () => act(async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); });
const SERVER = 'https://s.example'; const OTHER = 'https://t.example';
const A = { id: 1, name: '회사' }; const B = { id: 2, name: '개인' };
const KEY = keys.roomDraftKey(SERVER, A.id, 5);
const members = [{ userId: 1, name: A.name, ai: 'claude' }, { userId: 2, name: B.name, ai: 'claude' }, { userId: 3, name: '하늘', ai: 'claude' }];
const hooks = { useState: React.useState, useRef: React.useRef, useEffect: React.useEffect, useCallback: React.useCallback, useMemo: React.useMemo };

async function start(t, { connected = true, bServer = SERVER } = {}) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 11, 23, 9) });
  const disk = {}; const hide = (k, v) => Object.defineProperty(disk, k, { value: v, enumerable: false });
  hide('getItem', (k) => (Object.hasOwn(disk, k) ? disk[k] : null)); hide('setItem', (k, v) => { disk[k] = String(v); }); hide('removeItem', (k) => { delete disk[k]; });
  let me = A; const posts = []; const out = {}; const box = {};
  const room = {
    api: async (method, path, body) => {
      if (path.includes('ai-consents')) return { grants: [{ provider: 'claude', scope: 'bot', roomId: 5, version: 1 }] };
      if (method === 'POST') { posts.push({ as: me?.name || '', body: body.body, files: body.files }); await box.wait?.(body); return { messages: [{ id: posts.length, ...body }] }; }
      box.asked?.(path, me?.name || '');
      if (box.found && path.includes('/messages/sent/')) return { messages: [{ id: 1 }] };
      return { messages: [] };
    },
    switchAccountAsk: async () => true, switchAccount: async () => { if (box.stay) return box.stay(); me = B; await box.gap?.(); return { status: 'ok', user: B, serverUrl: bServer }; }, logout: async () => { me = null; return true; }, setBadge: async () => {}, svcBot: async () => null,
  };
  const own = new Function('localStorage', 'createDraftMemo', 'createHeldAway', 'replyDraftKey', 'noteFiles', 'window', 'stopFit', `${cut(mac, 'const loadDraft = ', '// 입력 중 표시는').replaceAll('export ', '')}\nreturn { loadDraft, saveDraft, loadReplyTarget, saveReplyTarget, composerMemo, heldAway, BLANK_OPTIONS };`)(disk, createDraftMemo, createHeldAway, outbox.replyDraftKey, (key, ids) => noteFiles(key, ids, disk), { room: {} }, () => {});
  const session = new Function('localStorage', 'sessionKeys', 'claimDrafts', 'ownGuideDrafts', 'HELD_DRAFTS', `${cut(app, 'const clearSessionKeys = ', '// 이 Mac 에 로그인해 둔 계정과')}\n${cut(app, 'const readHeld = ', '// 계정이 삭제돼 로그인이 끝난 까닭')}\nreturn { clearSessionKeys, settleHeldDrafts };`)(disk, keys.sessionKeys, keys.claimDrafts, keys.ownGuideDrafts, keys.HELD_DRAFTS);

  function Composer({ roomId, user, serverUrl, connected }) {
    const draftKey = keys.roomDraftKey(serverUrl, user.id, roomId);
    const [text, setText] = React.useState(own.loadDraft(draftKey)); const [files, setFiles] = React.useState([]); const [memoBusy, setMemoBusy] = React.useState(own.composerMemo.pending(draftKey));
    const [failures, setFailures] = React.useState([]); const [busy, setBusy] = React.useState(false); const [reply, setReply] = React.useState(null); const [namesWait, setNamesWait] = React.useState(false);
    const held = React.useRef(null);
    const refs = held.current ??= Object.fromEntries(['picked', 'pickedAi', 'pickedMacro', 'beforeEdit', 'questionClientId', 'openedSeq', 'rewriteRequest', 'slashOff', 'checkingConsent', 'sending', 'movedWhileSending', 'textRef', 'liveDraft', 'draftKeyRef', 'input'].map((k) => [k, { current: null }]));
    refs.draftKeyRef.current = draftKey; refs.textRef.current = text; refs.liveDraft.current = { files, reply }; refs.input.current ??= { focus() {}, setSelectionRange() {} };
    const attach = { files, restore: setFiles, reset: () => setFiles([]), add: (l) => setFiles((c) => [...c, ...l]) };
    const type = (v) => { setText(v); own.saveDraft(draftKey, v); own.composerMemo.save(draftKey, {}); };
    ComposerCode(scope({
      ...hooks, ...refs, ...own, ...outbox, ...sendBlock, followNames, saidNames, parseNames, ...heldHook, window: { room }, text, setText, files, attach, uploading: memoBusy, setMemoBusy, failures, setFailures, busy, setBusy, reply, setReply, asking: false, fitting: 0, quotes: [], targets: [], draftKey, roomId, user, members, others: members.filter((m) => m.userId !== user.id), connected,
      queueOffline: true, threadMode: false, dm: false, threadRoot: null, keyWaiting: false, focusOnOpen: false, targetMembers: [], many: false, needsDecision: false, due: '', askOptions: false, optionRows: [], early: [], svcBots: [], roomBot: null, myBot: { ok: true }, alsoChannel: false, mentionWait: box.mentionWait || null, MSG_LIMIT: 4000, toWire: (x) => x, withSeq: (x) => x, namesWait, setNamesWait, t: (k) => k,
      resolveAiMentions: (x) => ({ ids: x.includes('@하늘봇') ? [3] : [], error: '', question: x }), svcMentionsOf: () => ({ ids: [], error: '' }), roomMacroOf: () => null, resolveMentions: () => [], hasMentionAll: () => false, withRoomMacro: (x) => x, gameSlash: () => null, restoreUnsent: (a) => a, draftAfterSend: (cur, same) => (same ? String(cur || '') : ''),
      botConsent: { channel: () => (box.consent ? box.consent() : Promise.resolve(true)) }, onSend: (body, view) => { box.enqueue(body, view); return Promise.resolve(); },
    }), out);
    Object.assign(out, { text, type, attach: () => own.composerMemo.begin(draftKey, { uploadId: 'u1', name: '회의록.pdf' }) });
    return null;
  }
  const userRef = { current: null }; const connectedRef = { current: connected }; const outboxRef = { current: [] };
  function App({ connected: line, at }) { // line: true(연결됨)·false(끊김)·'connecting'(붙는 중)
    const [switchingAccount, setSwitchingAccount] = React.useState(false);
    const connected = isConnected({ status: line === true ? 'connected' : line || 'offline', reason: '' }, switchingAccount, false);
    const [user, setUser] = React.useState(A); const [snap, setSnap] = React.useState({ room: { id: 5 } }); const [config, setConfig] = React.useState({ serverUrl: SERVER }); const [, redraw] = React.useState(0);
    const held = React.useRef(null);
    const refs = held.current ??= { sessionGen: { current: 0 }, switchingRef: { current: false }, snapRef: { current: null }, threadRef: { current: null }, roomsRef: { current: [] }, serverUrlRef: { current: '' }, roomCache: { current: { clear() {}, drop() {}, peek: () => null } }, timers: { current: {} }, updateOutbox: (fn) => { outboxRef.current = fn(outboxRef.current); redraw((n) => n + 1); } };
    userRef.current = user; connectedRef.current = connected && !refs.switchingRef.current; refs.serverUrlRef.current = config.serverUrl;
    AppCode(scope({ meIn, ...hooks, ...refs, ...outbox, ...consent, ...session, ...keys, ...own, roomDraftKeys, window: { room }, api: room.api, userRef, connectedRef, outboxRef, user, setUser, setSnap, config, setConfig, connected, switchingAccount, setSwitchingAccount, outbox: outboxRef.current, setOutboxState: () => redraw((n) => n + 1), tNow: (k) => k }), out);
    box.enqueue = (body, view) => outboxRef.current.push({ body: body.body, view });
    Object.assign(out, { setUser, setSnap });
    return user && snap ? React.createElement(Composer, { roomId: at, user, serverUrl: config.serverUrl, connected, key: 'composer' }) : null;
  }
  const page = await mountMini(t, act); let props = { connected, at: 5 };
  const draw = async (next = {}) => { props = { ...props, ...next }; await page.render(React.createElement(App, props)); await settle(); };
  await draw();
  const run = async (fn) => { let r; await act(async () => { r = await fn(); }); await settle(); return r; };
  /** 글을 쓰고 (파일을 올리는 중) [보내기]를 누름. 돌려주는 것: 그 올리기 */
  const press = async (text, { file = true } = {}) => { await run(() => out.type(text)); const up = file ? await run(() => out.attach()) : null; await run(() => { out.send(); }); assert.equal(out.waiting, true, '기다리는 중'); return up; };
  return { disk, posts, out, box, own, run, draw, press, queued: () => outboxRef.current, uploaded: (up) => run(() => own.composerMemo.end(up, [{ id: 71, name: '회의록.pdf', size: 1 }])) };
}
/** 아무 데도 가지 않았고 앞 계정의 초안이 그대로 */
const kept = (d, text, why) => assert.deepEqual([d.posts, d.queued(), d.disk[KEY]], [[], [], text], why);

test('기준: 다른 채널로만 옮기면 다 오른 뒤 그 글과 파일이 한 번 가고 초안이 비워짐', async (t) => {
  const d = await start(t); const up = await d.press('회의록이에요');
  await d.draw({ at: 6 }); assert.equal(d.posts.length, 0);
  await d.uploaded(up); assert.deepEqual([d.posts, d.disk[KEY]], [[{ as: '회사', body: '회의록이에요', files: [71] }], undefined]);
});

test('계정을 바꿈: 올리는 중이던 글이 새 계정 이름으로 가지 않고 앞 계정의 초안에 남음(서버가 달라도)', async (t) => {
  for (const bServer of [SERVER, OTHER]) await t.test(bServer, async (t) => {
    const d = await start(t, { bServer }); const up = await d.press('비밀 회의록이에요');
    await d.run(() => d.out.switchAccount('B')); kept(d, '비밀 회의록이에요', '바꾼 직후');
    await d.uploaded(up); await d.draw({ connected: false }); await d.draw({ connected: true }); kept(d, '비밀 회의록이에요', '다시 연결된 뒤');
  });
});

test('끊긴 채 봇을 부르고 계정을 바꾼 뒤 5분 안에 연결돼도 새 계정 이름으로 봇을 부르지 않음', async (t) => {
  const d = await start(t, { connected: false }); await d.press('@하늘봇 정리해 줘', { file: false });
  await d.run(() => d.out.switchAccount('B')); await d.draw({ connected: true }); kept(d, '@하늘봇 정리해 줘');
});

test('로그인이 만료되거나, 비밀번호를 새로 정해 같은 계정으로 이어 가도 파일 없이 가지 않고 초안이 남음', async (t) => {
  for (const next of [null, A, B]) await t.test(next?.name || '로그인 화면', async (t) => {
    const d = await start(t); await d.press('회의록이에요');
    await d.run(() => d.out.resetSession(true)); kept(d, '회의록이에요', '로그인 화면');
    if (next) { await d.run(() => { d.out.setUser(next); d.out.setSnap({ room: { id: 5 } }); }); await d.draw({ connected: false }); await d.draw({ connected: true }); kept(d, '회의록이에요', next.name); }
  });
});

test('보고 있는 1:1 대화를 다른 기기에서 나감: 열려 있는 입력칸의 글도 비워지고, 새로 쓴 글은 그대로 저장됨', async (t) => {
  const d = await start(t); await d.run(() => d.out.type('나가기 전에 쓰던 글'));
  await d.run(() => { delete d.disk[KEY]; d.out.forgetRoom(5); }); // room.cleared: 저장한 초안을 지우고 화면의 기억도 지움
  assert.deepEqual([d.out.text, d.disk[KEY]], ['', undefined]);
  await d.run(() => d.out.type('새 글')); assert.deepEqual([d.out.text, d.disk[KEY]], ['새 글', '새 글']);
});

test('채널에서 나감: 입력칸이 아직 떠 있어도, 그 뒤 내려가도 나간 채널로 보내지 않음', async (t) => {
  const d = await start(t); await d.press('회의록이에요');
  await d.run(() => d.out.forgetRoom(5)); kept(d, '회의록이에요', '입력칸이 아직 있음'); assert.equal(d.out.waiting, false, '기다리기를 그만둠');
  await d.run(() => d.out.setSnap(null)); kept(d, '회의록이에요', '입력칸이 내려감');
});

test('채널에서 나가며 입력칸이 함께 내려가도 나간 채널로 보내지 않음', async (t) => {
  const e = await start(t); await e.press('회의록이에요'); await e.run(() => { e.out.forgetRoom(5); e.out.setSnap(null); }); kept(e, '회의록이에요', '함께 내려감');
});

test('워크스페이스에서 빠짐: 보고 있던 채널이면 멈춘 뒤에 입력칸이 내려가도 다시 맡기지 않아, 다 올라도 저절로 가지 않고 글이 남음', async (t) => {
  const d = await start(t); const up = await d.press('회의록이에요');
  await d.run(() => { d.out.pauseRoom(5); d.out.setSnap(null); }); await d.uploaded(up); kept(d, '회의록이에요', '내려가며');
  assert.equal(d.own.composerMemo.take(KEY).files.length, 1, '올리던 파일은 입력칸에 그대로');
});

test('워크스페이스에서 빠짐: 이미 다른 대화로 옮긴 것도 저절로 가지 않음', async (t) => {
  const d = await start(t); const up = await d.press('회의록이에요');
  await d.draw({ at: 6 }); await d.run(() => d.out.pauseRoom(5)); await d.uploaded(up); kept(d, '회의록이에요', '옮긴 뒤');
});

test('워크스페이스에서 빠짐: 끊긴 채 봇을 부르고 기다리던 것도 저절로 가지 않음', async (t) => {
  const d = await start(t, { connected: false }); await d.press('@하늘봇 정리해 줘', { file: false });
  await d.run(() => { d.out.pauseRoom(5); d.out.setSnap(null); }); await d.draw({ connected: true }); kept(d, '@하늘봇 정리해 줘');
});

test('로그아웃: 가지 않고, 그 계정의 초안은 전처럼 이 Mac 에 남기지 않음', async (t) => {
  const d = await start(t); await d.press('회의록이에요');
  await d.run(() => d.out.logout()); assert.deepEqual([d.posts, d.queued(), d.disk[KEY]], [[], [], undefined]);
});

// 이 시험의 입력칸(input.current)은 내려간 뒤에도 비지 않으므로, 기억의 표만으로 막는지 봅니다
test('큰 방의 멘션 명단을 기다리는 채 계정을 바꿔도 가지 않음', async (t) => {
  const d = await start(t); let names; d.box.mentionWait = () => new Promise((r) => { names = r; });
  await d.draw(); await d.press('@하늘 봐 주세요', { file: false });
  await d.run(() => d.out.switchAccount('B')); await d.run(() => names(members)); kept(d, '@하늘 봐 주세요');
});

test('봇 동의를 기다리는 채 계정을 바꿔도 가지 않음', async (t) => {
  const d = await start(t); let answer; d.box.consent = () => new Promise((r) => { answer = r; });
  await d.draw(); await d.run(() => d.out.type('@하늘봇 정리해 줘')); await d.run(() => { d.out.send(); });
  await d.run(() => d.out.switchAccount('B')); await d.run(() => answer(true)); kept(d, '@하늘봇 정리해 줘');
});

// ---- 메인은 이미 새 계정, 화면은 아직 앞 계정인 짧은 틈(독립 검토 지적 1)
/** 계정을 바꾸는 도중에 during() 을 하고, 메인의 답을 받음 */
async function inGap(d, during) {
  let reply; let p; d.box.gap = () => new Promise((r) => { reply = r; });
  await d.run(() => { p = d.out.switchAccount('B'); });
  await during(); await d.run(() => { reply(); return p; });
}
const row = (d, body, also = null) => d.run(() => { d.out.enqueue(5, also ? 9 : null, { kind: 'chat', body, files: [], meta: {} }, { text: body, files: [] }, also); });

test('계정을 바꾸는 틈에 새 계정의 "붙는 중"·"연결됨"이 먼저 그려져도 줄 선 글과 봇을 부른 글이 새 계정으로 가지 않음', async (t) => {
  for (const line of ['connecting', true]) for (const bot of [false, true]) await t.test(`${line} ${bot ? '봇' : '줄 선 글'}`, async (t) => {
    const d = await start(t, { connected: false });
    if (bot) { await d.press('@하늘봇 정리해 줘', { file: false }); await d.draw({ at: 6 }); } else await row(d, '회의록이에요');
    await inGap(d, () => d.draw({ connected: line }));
    await d.draw({ connected: true }); assert.deepEqual(d.posts, []);
    if (bot) assert.equal(d.disk[KEY], '@하늘봇 정리해 줘');
  });
});

test('같은 틈에 차례를 기다리던 두 번째 글·채널 사본·질문도 새 계정으로 가지 않음', async (t) => {
  const d = await start(t); let answer; d.box.wait = () => new Promise((r) => { answer = r; });
  await row(d, '첫째', { rootId: 9, body: '첫째', files: 0 }); await row(d, '둘째', { rootId: 9, body: '둘째', files: 0 }); assert.equal(d.posts.length, 1);
  const asked = []; d.box.asked = (path, as) => asked.push(as);
  await inGap(d, async () => {
    await d.run(() => answer());
    assert.deepEqual(d.queued().map((x) => [x.body.body, x.state, !!x.back]), [['첫째', 'sent', true], ['둘째', 'queued', false]], '돌아오면 이어 갈 모양으로 남음');
    await assert.rejects(d.out.ownApi('POST', '/api/rooms/5/messages', { body: '질문' }), { code: 'session_changed', quiet: true });
  });
  assert.deepEqual([d.posts.map((p) => [p.as, p.body]), asked], [[['회사', '첫째']], []]);
});

test('바꾸지 못하고 앞 계정에 남으면 기다리던 글이 저절로 한 번씩 이어서 감', async (t) => {
  for (const how of ['stayed', '오류']) await t.test(how, async (t) => {
    const d = await start(t); let answer; let end; d.box.wait = () => new Promise((r) => { answer = r; });
    await row(d, '첫째', { rootId: 9, body: '첫째', files: 0 }); await row(d, '둘째', { rootId: 9, body: '둘째', files: 0 });
    d.box.stay = () => new Promise((ok, no) => { end = () => (how === 'stayed' ? ok({ status: 'offline', stayed: true }) : no(new Error('안 됨'))); });
    let p; await d.run(() => { p = d.out.switchAccount('B'); });
    await d.run(() => answer()); d.box.wait = null; await row(d, '바꾸는 중에 쓴 글');
    assert.deepEqual(d.posts.map((x) => x.body), ['첫째'], '바꾸는 동안 새로 보내지 않음');
    d.box.found = true; await d.run(() => { end(); return p; });
    assert.ok(d.posts.every((x) => x.as === '회사'));
    assert.deepEqual([d.posts.map((x) => x.body).sort(), d.queued()], [['둘째', '둘째', '바꾸는 중에 쓴 글', '첫째', '첫째'], []], '답글마다 채널 사본도 한 번씩');
  });
});
