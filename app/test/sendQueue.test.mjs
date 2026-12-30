// 보내기 줄을 App.jsx 의 함수 그대로 떼어 가짜 서버와 돌려 봄: 한 번만 가는지, 다시 켠 뒤의 정리, 채널에도 보내기 사본
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as O from '../src/lib/outbox.js';
import { applyDraftMoves, draftJoin, roomDraftKey } from '../src/lib/draftKey.js';
import { meIn } from '../src/lib/members.js';
import { createDraftMemo } from '../src/lib/roomCache.js';
import { createHeldAway } from '../src/lib/heldAway.js';
import { FILES_PER_MESSAGE } from '../src/lib/format.js';
import { reviveFiles } from '../src/lib/keptFiles.js';
import { addDraftFiles, finishUpload } from '../src/lib/draftUploads.js';
import { createFits } from '../src/lib/fitJobs.js';
import { roomDraftKeys } from '../src/lib/dmList.js';

const src = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
const cut = (a, b) => { const i = src.indexOf(a); assert.ok(i > 0, a); const j = src.indexOf(b, i); assert.ok(j > i, b); return src.slice(i, j); };
const parts = [
  cut('const asMe = ()', 'const toInputRef'),
  cut('const stopRetry = (cid)', '// 지난 실행에서 돌아온 줄(back)'),
  cut('const settleBack = useCallback(', '// 연결이 붙는 순간에도'),
  cut('function settleSent(it, messages)', '// 보내기를 누른 채(파일을 올리는 중 등)'),
  cut('function retrySend(cid)', 'const applyUpdated ='),
  `const arrive = (event, data) => { const user = { id: 1 };\n${cut("const sentCid = event === 'message.created'", '// 쪽으로 받는 중에')}\n};`,
];
const CID = 'cid-00000001';
const me = { id: 1, name: '나' };
const error = (code) => Object.assign(new Error(code), { code });
const tick = () => new Promise((r) => setTimeout(r, 5));

function screen(api, more = {}) {
  const toasts = []; const overlays = []; const outboxRef = { current: [] }; const store = {}; let timers = [];
  const localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  const composerMemo = createDraftMemo();
  const env = {
    composerMemo, FILES_PER_MESSAGE, tellFiles() {}, unreadableNotice: (names) => `못 읽음: ${names.join(', ')}`, reviveKept: { current: null },
    putKept: () => (key, files) => { assert.ok(files.every((f) => f.group === 'room' && f.roomId === 5 && f.keep)); composerMemo.restore(key, files); },
    ...O, api, outboxRef, useCallback: (f) => f, useRef: (v) => ({ current: v }), setTimeout: (fn) => { timers.push(fn); return fn; }, clearTimeout: (id) => { timers = timers.filter((x) => x !== id); }, sessionGen: { current: 0 }, switchingRef: { current: false }, connectedRef: { current: true }, retryTimers: { current: new Map() }, sendChains: { current: new Map() },
    deliverRef: { current: null }, roomsRef: { current: [] }, snapRef: { current: null }, roomCache: { current: { peek: () => null } }, meIn, threadRef: { current: null }, setThread() {}, setSnap() {}, tNow: (k) => k,
    toInputRef: { current: null }, applyDraftMoves, draftJoin, roomDraftKey, localStorage, config: { serverUrl: 'http://s' }, serverUrlRef: { current: 'http://s' }, userRef: { current: me }, window: { dispatchEvent() {} }, StorageEvent: class {},
    updateOutbox: (fn) => { outboxRef.current = fn(outboxRef.current); }, notify: (...a) => toasts.push(a), setOverlay: (o) => overlays.push(o), ...more,
  };
  const fns = new Function(...Object.keys(env), `${parts.join('\n')}\nreturn { settleBack, fillKept, flushQueued, enqueue, retrySend, askRetry, discardSend, deliver, arrive };`)(...Object.values(env));
  // 5초가 지남: 걸어 둔 시계를 울림(한 번 더 묻기)
  const later = async () => { const now = Date.now; Date.now = () => now() + 5000; const due = timers; timers = []; try { for (const f of due) f(); await tick(); } finally { Date.now = now; } };
  return { ...fns, env, toasts, files: (key) => (composerMemo.take(key)?.files || []).map((f) => f.name), overlays, store, later, waits: () => timers.length, list: () => outboxRef.current, put: (...rows) => { outboxRef.current = rows; } };
}
// 같은 번호의 글은 한 번만 만드는 서버(server.js clientReceipt). fail(본문): 던질 오류
function server(fail = () => null) {
  const made = new Map(); const posts = []; const gone = new Set();
  const api = async (method, path, body, as) => {
    assert.deepEqual(as, { serverUrl: 'http://s', userId: 1 }, '묻고 보낼 때마다 쓴 계정을 함께 알림(그 계정일 때만 가게)');
    const cid = method === 'POST' ? body.clientId : path.split('/').at(-1);
    if (method === 'POST') { posts.push(body); const e = fail(body); if (e) throw e; }
    if (gone.has(cid)) throw error('post_unavailable');
    if (method === 'POST' && !made.has(cid)) made.set(cid, { id: made.size + 1, ...body });
    return { messages: made.has(cid) ? [made.get(cid)] : [] };
  };
  return { api, made, posts, gone, channel: () => [...made.values()].filter((m) => m.meta?.fromThread) };
}
const row = (state, over = {}) => ({ ...O.outItem({ roomId: 5, body: { kind: 'chat', body: '안녕' }, text: '안녕', me, cid: CID }), state, ...over });
const reply = (state, files = 0) => row(state, { threadId: 7, also: { rootId: 7, body: '안녕', files } });
const restarted = (x) => O.unsentRows(JSON.stringify(O.unsentRecords([x], x.roomId, x.threadId)));

test('↻ 를 두 번 누르거나 지웠다가 되돌려도 글은 한 번만 감', async () => {
  const s = server(); const a = screen(s.api);
  a.put(row('failed')); a.retrySend(CID); a.retrySend(CID); await tick();
  assert.deepEqual([s.posts.length, a.list().length], [1, 0]);
  const s2 = server(); const b = screen(s2.api);
  b.env.connectedRef.current = false; b.put(row('queued')); b.discardSend(CID);
  b.env.connectedRef.current = true; b.flushQueued(); await tick();
  assert.equal(s2.posts.length, 0, '지운 글은 연결돼도 가지 않음');
  const undo = b.toasts[0][3].run; undo(); undo(); await tick();
  assert.deepEqual([s2.posts.length, b.list().length], [1, 0]);
  const c = screen(server().api);
  c.put(row('failed')); c.discardSend(CID); c.env.sessionGen.current = 1; c.toasts[0][3].run(); await tick();
  assert.equal(c.list().length, 0, '로그아웃한 뒤의 되돌리기는 아무 일도 하지 않음');
});

test('다시 켠 뒤 돌아온 줄: 이미 간 글은 빠지고, 묻는 사이 ↻ 를 눌러도 한 번만 가며, 묻지 못하면 남음', async () => {
  const s = server(); s.made.set(CID, { id: 9, body: '안녕' });
  const a = screen(s.api);
  a.put(...restarted(row('sending'))); await a.settleBack();
  assert.deepEqual([a.list().length, s.posts.length], [0, 0]);
  a.put(...restarted(row('sending'))); const asking = a.settleBack(); a.retrySend(CID); await asking; await tick();
  assert.deepEqual([s.made.size, a.list().length], [1, 0]);
  const b = screen(async () => { throw error('offline'); }); b.env.connectedRef.current = false;
  b.put(...restarted(row('failed'))); await b.settleBack();
  assert.equal(b.list()[0].back, true);
  assert.equal(O.matchPending(b.list(), { roomId: 5, authorId: 1, kind: 'chat', body: '안녕' }, 1), null, '같은 글을 새로 써도 대신 빠지지 않음');
});

const photo = { id: 'f1', keep: 'k1', name: '사진.png', size: 3, image: true };
const withPhoto = (over = {}) => row('failed', { ...O.outItem({ roomId: 5, body: { kind: 'chat', body: '안녕', files: ['f1'] }, text: '안녕', files: [photo], me, cid: CID }), state: 'failed', ...over });

test('파일을 붙인 글이 가지 못하고 앱이 꺼졌으면: 다시 켠 뒤 ↻ 한 번에 파일까지 한 번만 감', async () => {
  const s = server(); const a = screen(s.api);
  a.put(...restarted(withPhoto())); await a.settleBack();
  assert.deepEqual([a.list().length, a.list()[0].filling, s.posts.length], [1, true, 0], '파일을 읽기 전에는 기다림');
  a.fillKept(new Map([['k1', photo]])); await tick(); await a.later();
  assert.deepEqual([a.list()[0].back, a.list()[0].files.map((f) => f.name), s.posts.length], [false, ['사진.png'], 0], '저절로 보내지 않음');
  a.retrySend(CID); a.retrySend(CID); await tick();
  assert.deepEqual([s.posts.map((b) => b.files), a.list().length], [[['f1']], 0]);
});

const DRAFT = 'draft:http://s:1:5';
const noKeep = { ...photo, keep: undefined };
const lostRow = (over = {}) => restarted(withPhoto({ files: [noKeep], tries: 1, code: 'offline', ...over }));
const onlyFiles = (files) => ({ ...O.outItem({ roomId: 5, body: { kind: 'chat', body: '', files: files.map((f) => f.id) }, text: '', files, me, cid: CID }), state: 'failed', tries: 1, code: 'offline' });
const doc = { id: 'f2', keep: 'k2', name: '견적.pdf', size: 4 };

test('첨부를 남기지 못한 글: 가지 않은 것이 확인되면 글만 그 입력칸의 쓰던 글 뒤로 가고 빠진 파일을 한 번 알림, 간 글이면 조용히 빠짐', async () => {
  const s = server(); const a = screen(s.api);
  a.store[DRAFT] = '쓰던 글'; a.put(...lostRow()); await a.settleBack(); await a.later();
  assert.deepEqual([a.list().length, a.store[DRAFT], s.posts.length, a.toasts.map((x) => x[0])], [0, '쓰던 글\n\n안녕', 0, ['못 읽음: 사진.png']]);
  const c = screen(s.api); s.made.set(CID, { id: 9 });
  c.put(...lostRow()); await c.settleBack();
  assert.deepEqual([c.list().length, c.store[DRAFT], c.toasts.length], [0, undefined, 0]);
});

test('첨부를 남기지 못한 글의 ↻: 이미 갔는지 먼저 묻고, 모르면 줄을 그대로 둬 두 번 가지 않음', async () => {
  const s = server(); s.made.set(CID, { id: 9, body: '안녕' }); let down = true;
  const a = screen(async (...x) => { if (down) throw error('server_busy'); return s.api(...x); });
  a.put(...lostRow()); await a.settleBack(); await a.later();
  assert.deepEqual([face(a), a.list()[0].back], [['failed'], true], '두 번 물어도 모르면 ↻ 를 보임');
  a.retrySend(CID); a.retrySend(CID); assert.deepEqual(face(a), ['sending'], '묻는 동안 도는 표시'); await tick();
  assert.deepEqual([face(a), a.store[DRAFT], a.toasts.splice(0).map((x) => x[0])], [['failed'], undefined, ['core.conn.unreachable']], '여전히 모르면 줄로 남음');
  down = false; a.retrySend(CID); await tick();
  assert.deepEqual([a.list().length, a.store[DRAFT], s.posts.length, a.toasts.length], [0, undefined, 0, 0], '이미 간 글은 입력칸으로 오지 않음');
  // 끊겨 있으면 묻지 못한다고 알리고 그대로 둠
  const b = screen(server().api); b.env.connectedRef.current = false;
  b.put(...lostRow({ code: 'timeout' })); b.retrySend(CID); await tick();
  assert.deepEqual([face(b), b.store[DRAFT], b.toasts[0][0]], [['failed'], undefined, 'core.conn.unreachable']);
  // 가지 않은 것이 확인되면 바로 입력칸으로
  b.env.connectedRef.current = true; b.retrySend(CID); await tick();
  assert.deepEqual([b.list().length, b.store[DRAFT]], [0, '안녕']);
  // 앞의 물음에 답을 기다리는 중에 누르면 거듭 묻지 않고 그 답을 따름
  let asks = 0; let open; const c = screen(async () => { asks += 1; await new Promise((r) => { open = r; }); return { messages: [] }; });
  c.put(...lostRow({ code: 'timeout' })); void c.settleBack(); await tick(); c.retrySend(CID); await tick();
  assert.deepEqual([asks, face(c)], [1, ['sending']]);
  open(); await tick(); await c.later(); open(); await tick();
  assert.deepEqual([asks, c.list().length, c.store[DRAFT]], [2, 0, '안녕']);
});

test('파일만 보낸 글이 파일을 잃었으면: 말없이 사라지지 않고 빠진 파일을 알림. 이름을 모르면 이름 없이', async () => {
  const a = screen(server().api);
  a.put(...restarted(onlyFiles([noKeep]))); await a.settleBack(); await a.later();
  assert.deepEqual([a.list().length, a.store[DRAFT], a.toasts], [0, undefined, [['못 읽음: 사진.png', null, 'error']]]);
  const b = screen(server().api); // 메인이 남겨 둔 것이 사라짐: 이름은 메인만 알았음
  b.put(...restarted(onlyFiles([photo]))); b.fillKept(new Map()); assert.ok(O.pendingMessage(b.list()[0]).body, '빈 말풍선이 아님');
  await tick(); await b.later();
  assert.deepEqual([b.list().length, b.toasts.map((x) => x[0])], [0, ['main.fileKeep.missed']]);
});

test('파일 가운데 일부만 없으면: 남은 파일은 글과 함께 입력칸으로, 껐다 켜도 남은 파일의 번호와 빠진 이름을 잊지 않음', async () => {
  for (const [files, gone] of [[[noKeep, doc], '못 읽음: 사진.png'], [[photo, doc], 'main.fileKeep.missed']]) {
    const a = screen(server().api);
    a.put(...restarted(restarted({ ...onlyFiles(files), body: { kind: 'chat', body: '안녕', files: ['f1', 'f2'] } })[0]));
    a.fillKept(new Map([['k2', doc]])); await tick(); await a.later();
    assert.deepEqual([a.list().length, a.store[DRAFT], a.files(DRAFT), a.toasts.map((x) => x[0])], [0, '안녕', ['견적.pdf'], [gone]]);
  }
  // 다 올라가지 않은 채 남은 파일도 버리지 않음(입력칸에서 이어 올림)
  const b = screen(server().api);
  b.put(...restarted(onlyFiles([doc]))); b.fillKept(new Map([['k2', { ...doc, id: '' }]])); await tick(); await b.later();
  assert.deepEqual([b.list().length, b.files(DRAFT), b.toasts.length], [0, ['견적.pdf'], 0]);
});

test('남은 파일을 돌려놓을 입력칸에 다른 답장·질문이 있거나 자리가 모자라면 줄로 두고, 누르면 까닭을 알림', async () => {
  const five = [1, 2, 3, 4, 5].map((n) => ({ id: `x${n}`, keep: `y${n}`, name: `${n}` }));
  const answer = { kind: 'chat', body: '안녕', files: ['f1', 'f2'], meta: { replyTo: 3 } };
  for (const [name, busy, body] of [['답장', (a) => { a.store[`${DRAFT}:unsent:reply`] = '3'; }], ['질문', (a) => a.env.composerMemo.save(DRAFT, { asking: true, files: [] })], ['다섯', (a) => a.env.composerMemo.restore(DRAFT, five)], ['이미 붙인 파일(기다리는 보내기에 섞이지 않게)', (a) => a.env.composerMemo.restore(DRAFT, five.slice(0, 1)), { ...answer, body: '', meta: {} }], ['답장이 쓰던 글에', (a) => { a.store[DRAFT] = '쓰던 글'; }, answer]]) {
    const a = screen(server().api); busy(a);
    const before = [a.store[DRAFT], a.files(DRAFT)];
    a.put(...restarted({ ...onlyFiles([noKeep, doc]), ...(body ? { body } : {}) })); a.fillKept(new Map([['k2', doc]])); await tick(); await a.later();
    assert.deepEqual([face(a), a.toasts.length], [['failed'], 0], name);
    a.retrySend(CID); await tick();
    assert.deepEqual([face(a), [a.store[DRAFT], a.files(DRAFT)], a.toasts.map((x) => x[0])], [['failed'], before, ['composer.backBusy']], name);
  }
  // 빈 입력칸이면 파일만 보낸 답장도 답장인 채로
  const a = screen(server().api);
  a.put(...restarted({ ...onlyFiles([noKeep, doc]), body: { ...answer, body: '' } })); a.fillKept(new Map([['k2', doc]])); await tick(); await a.later();
  assert.deepEqual([a.list().length, a.files(DRAFT), a.store[`${DRAFT}:unsent:reply`]], [0, ['견적.pdf'], '3']);
});

test('남겨 둔 파일 목록을 이번에 읽지 못하면: 줄이 숨지 않고 ↻ 를 보이며, 누르면 다시 읽어 파일까지 보냄', async () => {
  const s = server(); const a = screen(s.api); let kept = null;
  a.env.reviveKept.current = async () => { a.fillKept(kept); return !!kept; };
  a.put(...restarted(onlyFiles([photo]))); assert.deepEqual(O.pendingFor(a.list(), 5), []);
  a.fillKept(null); await tick(); await a.later();
  assert.deepEqual([face(a), !!O.pendingFor(a.list(), 5)[0].body, a.toasts.length], [['failed'], true, 0]);
  assert.deepEqual(O.unsentRecords(a.list(), 5)[0].row.att, ['k1'], '다음에 켤 때 다시 읽을 번호는 그대로');
  a.retrySend(CID); a.retrySend(CID); await tick();
  assert.deepEqual([face(a), s.posts.length, a.toasts.map((x) => x[0])], [['failed'], 0, ['main.fileKeep.unread']]);
  kept = new Map([['k1', photo]]); a.retrySend(CID); await tick();
  assert.deepEqual([s.posts.map((b) => b.files), a.list().length], [[['f1']], 0]);
  // 일부를 이미 잃은 줄도 읽기 전에는 남은 파일을 버리지 않음
  const b = screen(server().api); b.put(...restarted(onlyFiles([noKeep, doc]))); b.fillKept(null); await tick(); await b.later();
  assert.deepEqual([face(b), O.unsentRecords(b.list(), 5)[0].row.att], [['failed'], ['k2']]);
  // 물어 보니 이미 간 글이면 파일을 읽지 못해도 조용히 빠짐
  const c = screen(s.api); s.made.set(CID, { id: 9 }); c.put(...restarted(onlyFiles([photo]))); c.fillKept(null); await tick();
  assert.deepEqual([c.list().length, c.toasts.length], [0, 0]);
});

test('남겨 둔 파일을 읽는 중에 또 부르면 함께 기다림: 두 줄의 ↻ 를 이어서 눌러도 앞 줄이 "읽지 못했어요"가 되지 않음', async () => {
  const reviveKept = {}; const answers = []; const filled = [];
  const env = { reviveKept, revived: {}, reviveFiles, mine: () => true, putKept: () => () => {}, tellFiles() {}, fillKept: (k) => filled.push(k?.size), window: { room: { keptFiles: () => new Promise((ok) => answers.push(ok)) } } };
  const real = { localStorage: globalThis.localStorage }; globalThis.localStorage = {};
  try {
    new Function(...Object.keys(env), cut('let reading = null;', 'reviveKept.current(fileIds);'))(...Object.values(env));
    const both = [reviveKept.current(), reviveKept.current()]; answers.forEach((ok) => ok([photo]));
    assert.deepEqual([await Promise.all(both), answers.length, filled], [[true, true], 1, [1]]);
    const again = reviveKept.current(); answers[1](null);
    assert.deepEqual([await again, answers.length], [false, 2], '끝난 뒤에는 새로 읽음');
  } finally { globalThis.localStorage = real.localStorage; }
});

test('채널에도 보내기: 답글만 가고 앱이 꺼졌으면 다시 켤 때 사본을 한 번 보내고, 이미 갔으면 더 보내지 않음', async () => {
  const s = server(); const a = screen(s.api);
  s.made.set(CID, { id: 9, body: '안녕' });
  a.put(...restarted(reply('sending', 2))); await a.settleBack();
  assert.deepEqual([a.list().length, s.channel().map((m) => [m.body, m.meta])], [0, [['안녕', { fromThread: 7, fromThreadFiles: 2 }]]], '답글과 함께 간 파일의 수도 그대로');
  a.put(...restarted(reply('sending', 2))); await a.settleBack(); // 사본까지 갔는데 줄을 지우기 전에 꺼짐
  assert.equal(s.channel().length, 1);
  assert.deepEqual(a.toasts, []);
  // 두 번 껐다 켜도 파일의 수를 잊지 않음(답글도 파일째 가므로)
  const [twice] = restarted(restarted(reply('failed', 2))[0]);
  assert.deepEqual(O.copyBody(twice.also, CID).meta, { fromThread: 7, fromThreadFiles: 2 });
});

test('채널에도 보내기: 답글이 지워졌으면 보내지 않고, 사본이 가지 못하면 한 줄로 알림', async () => {
  const s = server(); const a = screen(s.api); s.gone.add(CID);
  a.put(...restarted(reply('sending'))); await a.settleBack();
  assert.deepEqual([a.list().length, s.posts.length, a.toasts.length], [0, 0, 0]);
  const s2 = server((b) => (b.meta?.fromThread ? error('server_busy') : null)); const b = screen(s2.api); s2.made.set(CID, { id: 9 });
  b.put(...restarted(reply('sending'))); await b.settleBack();
  assert.deepEqual([b.list().length, b.toasts], [0, [['nav.app.postFailed', null, 'error']]]);
  const s3 = server(); const c = screen(s3.api); s3.made.set(CID, { id: 9 }); s3.gone.add(`${CID}-ch`);
  c.put(...restarted(reply('sending'))); await c.settleBack();
  assert.deepEqual([c.list().length, c.toasts.length], [0, 0], '사본도 이미 갔고 그 뒤 지워졌으면 말하지 않음');
});

test('채널에도 보내기: ↻ 로 다시 보내거나, 답글은 이벤트로 왔는데 답만 받지 못해도 사본은 한 번', async () => {
  let down = true;
  const s = server((b) => (down && !b.meta?.fromThread ? error('server_busy') : null)); const a = screen(s.api);
  a.put(reply('sending')); a.deliver(CID); await tick();
  assert.equal(a.list()[0].state, 'failed');
  down = false; a.retrySend(CID); await tick(); a.put(reply('sending')); a.deliver(CID); await tick();
  assert.deepEqual([s.channel().length, a.list().length], [1, 0]);
  let b = null;
  const s2 = server((x) => { if (x.meta?.fromThread) return null; b.env.updateOutbox((list) => O.markSent(list, CID, 9)); return error('offline'); });
  b = screen(s2.api); b.put(reply('sending')); b.deliver(CID); await tick();
  assert.equal(s2.channel().length, 0, '이벤트는 본문으로 짐작한 것이라 갔는지 묻기 전에는 사본을 보내지 않음');
  assert.equal(b.list()[0].state, 'sent');
  s2.made.set(CID, { id: 9 }); await b.later();
  assert.deepEqual([s2.channel().length, b.list().length], [1, 0]);
});

test('채널에도 보내기: 실패·줄 섬으로 있던 답글이 뒤늦게 이벤트로 오면 번호로 확인해 줄을 빼고 사본을 한 번, 보내는 중이면 응답 쪽에서만', async () => {
  const came = { id: 9, roomId: 5, threadId: 7, authorId: 1, kind: 'chat', body: '안녕' };
  for (const state of ['failed', 'queued', 'sending']) {
    const s = server(); const a = screen(s.api); s.made.set(CID, { id: 9 });
    a.put({ ...reply(state, 2), tries: state === 'sending' ? 0 : 1 }); a.arrive('message.created', came); a.arrive('message.created', came); await tick();
    assert.deepEqual([a.list().map((x) => x.state), s.channel().map((m) => m.meta)], state === 'sending' ? [['sent'], []] : [[], [{ fromThread: 7, fromThreadFiles: 2 }]], state);
  }
});

test('채널에도 보내기: 답글이 닿은 직후 끊겨 사본만 못 갔으면 알리지 않고 줄을 숨긴 채 기다렸다가, 이어지면 사본만 한 번', async () => {
  let down = true;
  const cut = () => { if (down && a) a.env.connectedRef.current = false; };
  let a = null;
  const s = server((b) => { if (!down || !b.meta?.fromThread) return null; cut(); return error('offline'); }); a = screen(s.api);
  a.put(reply('sending')); a.deliver(CID); await tick();
  assert.deepEqual([a.list().map((x) => [x.state, x.back]), O.pendingFor(a.list(), 5, 7).length, a.toasts], [[['sent', true]], 0, []], '줄은 남고, 화면에는 답글 하나만');
  down = false; a.env.connectedRef.current = true; a.flushQueued(); await tick();
  assert.deepEqual([a.list().length, s.channel().length, s.posts.length, a.toasts], [0, 1, 3, []], '답글 한 번, 가지 못한 사본과 다시 보낸 사본');
  a.flushQueued(); await tick(); assert.equal(s.posts.length, 3);
});

test('채널에도 보내기: 연결은 붙어 있는데 사본만 닿지 못하면 잠시 뒤 스스로, 쉬지 않고 되풀이하지는 않음', async () => {
  let down = true;
  const s = server((b) => (down && b.meta?.fromThread ? error('offline') : null)); const a = screen(s.api);
  a.put(reply('sending')); a.deliver(CID); await tick();
  assert.deepEqual([a.list()[0].state, a.waits(), s.posts.length], ['sent', 1, 2]);
  await a.later(); assert.deepEqual([s.posts.length, a.waits(), a.toasts], [3, 1, []], '한 번에 한 번씩만');
  down = false; const now = Date.now; Date.now = () => now() + 60_000; try { a.flushQueued(); await tick(); } finally { Date.now = now; }
  assert.deepEqual([a.list().length, s.channel().length], [0, 1]);
});

test('채널에도 보내기: 답글 여럿이 이어지다 사본이 빠르기 한도(too_fast)에 걸려도 버려지지 않고, 쓴 차례대로 채널에 올라감', async () => {
  for (const hits of [1, 4]) {
    let left = hits;
    const s = server((b) => (b.meta?.fromThread && left-- > 0 ? error('too_fast') : null)); const a = screen(s.api);
    a.put(...['가', '나', '다'].map((body, i) => ({ ...reply('queued'), cid: `cid-copy-00${i}`, text: body, body: { kind: 'chat', body, clientId: `cid-copy-00${i}` }, also: { rootId: 7, body, files: 0 } })));
    a.flushQueued(); await tick(); await tick();
    assert.deepEqual([s.posts.filter((b) => !b.meta?.fromThread).map((b) => b.body), O.pendingFor(a.list(), 5, 7).length, a.toasts], [['가', '나', '다'], 0, []], '답글은 모두 갔고 알림이 없음');
    for (let i = 0; i < 6 && a.list().length; i += 1) await a.later();
    assert.deepEqual([s.channel().map((m) => m.body), a.list().length, a.toasts, a.waits()], [['가', '나', '다'], 0, [], 0], `${hits}번 걸림`);
  }
  // 줄이 없는 사본(질문에 답하며 올린 것)과 거절된 사본은 전처럼 알림
  assert.deepEqual(['too_fast', 'server_busy', 'archived'].map((code) => O.copyWaits(error(code), true)), [true, false, false]);
});

test('채널에도 보내기: 앞 답글의 사본이 가는 중이면 뒤 답글의 사본은 앞지르지 않고, 앞의 것이 끝나는 대로 감', async () => {
  let open; const gate = new Promise((r) => { open = r; });
  const s = server(); const a = screen(async (m, p, b, as) => { if (b?.meta?.fromThread && b.body === '가') await gate; return s.api(m, p, b, as); });
  for (const body of ['가', '나']) a.enqueue(5, 7, { kind: 'chat', body }, { text: body, files: [] }, { rootId: 7, body, files: 0 });
  await tick(); await tick();
  assert.deepEqual([s.posts.map((b) => b.body), s.channel().length], [['가', '나'], 0]);
  open(); await tick(); await tick();
  assert.deepEqual([s.channel().map((m) => m.body), a.list().length, a.toasts, a.waits()], [['가', '나'], 0, [], 0]);
});

// 사람이 새로 보낸 글과 닿지 못해 기다리던 앞 글(재확인 참고 3)
const chat = (a, body, to = {}) => { a.enqueue(5, to.thread || null, { kind: 'chat', body }, { text: body, files: [] }); return tick(); };
const line = (a) => a.list().map((x) => [x.text, x.state]);
test('앞 글이 닿지 못해 기다리는 중에 새 글을 보내면: 앞 글부터 바로 한 번 더 보내고 쓴 차례대로 감', async () => {
  let drop = 3; const s = server(() => (drop-- > 0 ? error('offline') : null)); const a = screen(s.api);
  await chat(a, '가'); await a.later(); await a.later();
  assert.deepEqual([line(a), s.posts.length, a.waits()], [[['가', 'queued']], 3, 1], '15초를 기다리는 중');
  await chat(a, '나');
  assert.deepEqual([[...s.made.values()].map((m) => m.body), a.list().length, a.waits()], [['가', '나'], 0, 0], '새 글이 앞지르지도, 함께 기다리지도 않음');
});
test('앞 글이 또 닿지 못하면: 새 글도 앞지르지 않고 함께 기다렸다가 차례대로 가고, 누를 때마다 한 번씩만 더 보내 봄', async () => {
  let down = true; const s = server(() => (down ? error('offline') : null)); const a = screen(s.api);
  await chat(a, '가'); await chat(a, '나'); await chat(a, '다');
  assert.deepEqual([line(a), s.posts.map((b) => b.body)], [[['가', 'queued'], ['나', 'queued'], ['다', 'queued']], ['가', '가', '가']]);
  await a.later(); assert.equal(s.posts.length, 4, '기다리는 뒤 글이 따로 보내지 않음');
  await chat(a, '옆', { thread: 7 }); assert.deepEqual(s.posts.map((b) => b.body).slice(4), ['옆'], '다른 대화의 글은 앞 글을 건드리지 않음');
  down = false; await a.later(); await tick();
  assert.deepEqual([[...s.made.values()].map((m) => m.body).filter((x) => x !== '옆'), a.list().length, a.waits()], [['가', '나', '다'], 0, 0], '한 번에 이어서');
});
test('기다리던 앞 글을 지우거나 ↻ 로 돌아서면 뒤의 글이 묶여 있지 않음', async () => {
  for (const how of ['지움', '거절']) {
    let e = error('offline'); const s = server((b) => (b.body === '가' ? e : null)); const a = screen(s.api);
    await chat(a, '가'); await chat(a, '나'); assert.deepEqual(line(a), [['가', 'queued'], ['나', 'queued']], how);
    if (how === '지움') a.discardSend(a.list()[0].cid); else e = error('archived');
    await a.later(); await a.later();
    assert.deepEqual([[...s.made.values()].map((m) => m.body), line(a)], [['나'], how === '지움' ? [] : [['가', 'failed']]], how);
  }
});
test('앞 글이 닿지 못해 다시 줄을 서는 동안 먼저 차례를 기다리던 뒤 글이 앞지르지 않음(다시 보내는 시계·새 글 모두)', async () => {
  for (const how of ['시계', '새 글']) {
    let open; let drop; const slow = new Promise((r) => { open = r; }); const lost = new Promise((_, no) => { drop = no; }); lost.catch(() => {});
    let first = true;
    const s = server(); const a = screen(async (m, p, b, as) => {
      if (b?.body === '예전 글') await slow;
      if (b?.body === '가' && first) { first = false; await lost; }
      return s.api(m, p, b, as);
    });
    a.put({ ...row('failed', { text: '예전 글', tries: 1, code: 'server_busy' }), body: { kind: 'chat', body: '예전 글', clientId: CID } });
    await chat(a, '가'); a.retrySend(CID); await chat(a, '나'); // 가 → 예전 글 → 나 차례로 섬
    drop(error('offline')); await tick();
    assert.deepEqual(line(a), [['예전 글', 'sending'], ['가', 'queued'], ['나', 'sending']], how);
    if (how === '시계') await a.later(); else await chat(a, '다');
    assert.deepEqual(line(a).slice(1, 3), [['가', 'sending'], ['나', 'sending']], '가는 다시 맨 뒤에 섰고, 나는 먼저 서 있던 그대로');
    open(); await tick(); await tick();
    assert.deepEqual([[...s.made.values()].map((m) => m.body), a.list().length, a.waits()], [['예전 글', '가', '나', ...(how === '시계' ? [] : ['다'])], 0, 0], how);
  }
});
test('차례를 기다리던 글을 지워도 남은 글은 모두 한 번씩 감', async () => {
  let open; const slow = new Promise((r) => { open = r; });
  const s = server(); const a = screen(async (m, p, b, as) => { if (b?.body === '가') await slow; return s.api(m, p, b, as); });
  for (const x of ['가', '나', '다', '라']) await chat(a, x);
  a.discardSend(a.list()[1].cid); a.retrySend(a.list()[2].cid); open(); await tick(); await tick();
  assert.deepEqual([s.posts.map((b) => b.body), a.list().length, a.waits()], [['가', '다', '라'], 0, 0]);
});
test('앞 글이 기다리는 중에 다른 글의 ↻ 를 눌러도 쓴 차례대로', async () => {
  let down = true; const s = server((b) => (b.body === '나' && down ? error('archived') : down ? error('offline') : null)); const a = screen(s.api);
  a.put({ ...row('queued', { text: '가', tries: 3 }), body: { kind: 'chat', body: '가', clientId: CID } }, { ...row('failed', { cid: 'cid-00000002', text: '나', tries: 1, code: 'archived' }), body: { kind: 'chat', body: '나', clientId: 'cid-00000002' } });
  down = false; a.retrySend('cid-00000002'); await tick(); await tick();
  assert.deepEqual([[...s.made.values()].map((m) => m.body), a.list().length], [['가', '나'], 0]);
});

test('끊긴 채 띠가 떠 있는 동안: 갔는지 묻던 글(하루가 지난 글·다시 켠 뒤의 글)은 "보내는 중"이 아니라 ↻. 이어지면 물어 이미 간 글은 빠지고, ↻ 를 눌러도 한 번만 감(재확인 참고 5)', async () => {
  assert.match(src, /useEffect\(\(\) => \{ if \(connStrip\) updateOutbox\(restAsks\); \}, \[connStrip, outbox, updateOutbox\]\);/);
  const DAY = 24 * 3600e3 + 60e3;
  const rows = () => [...O.stopLate([row('queued', { tries: 1, code: 'offline', createdAt: Date.now() - DAY })]), ...restarted(row('sending'))];
  for (const [i, old] of rows().entries()) for (const reached of [true, false]) for (const press of [true, false]) {
    const s = server(); const a = screen(s.api); a.env.connectedRef.current = false; a.put(old);
    assert.deepEqual([face(a), a.list()[0].back], [['sending'], true]);
    a.env.updateOutbox(O.restAsks);
    assert.deepEqual([face(a), a.list()[0].back, O.maybeDelivered(a.list()[0]), O.showsFailed(a.list()[0]), O.failReason(a.list()[0])], [['failed'], true, true, true, ''], '↻ 만, 까닭 줄 없음');
    const same = a.list(); a.env.updateOutbox(O.restAsks); assert.equal(a.list(), same, '바꿀 것이 없으면 그대로');
    if (reached) s.made.set(CID, { id: 9, body: '안녕' });
    if (press) { a.retrySend(CID); assert.deepEqual(face(a), ['queued']); }
    a.env.connectedRef.current = true; a.flushQueued(); await tick(); await a.later();
    const what = `${i} ${reached} ${press}`;
    assert.equal(s.made.size, reached || press ? 1 : 0, `${what}: 두 번 가지 않고, 누르지 않은 글은 저절로 가지 않음`);
    assert.deepEqual(face(a), reached || press ? [] : ['failed'], what);
    assert.equal(s.posts.length, press ? 1 : 0, what);
  }
});

test('채널에도 보내기: 하루가 지난 사본은 저절로 올리지 않고 알림. 봇을 부른 답글의 사본도 5분이 아니라 하루', async () => {
  const HOUR = 3600e3;
  for (const [ago, sent] of [[1, true], [25, false]]) {
    const s = server(); const a = screen(s.api); s.made.set(CID, { id: 9 });
    a.put({ ...reply('sent'), back: true, createdAt: Date.now() - ago * HOUR, body: { kind: 'chat', body: '@봇 안녕', clientId: CID, meta: { aiMentions: [2] } } });
    a.flushQueued(); await tick();
    assert.deepEqual([a.list().length, s.channel().length, a.toasts.length], [0, sent ? 1 : 0, sent ? 0 : 1], `${ago}시간`);
  }
});

test('줄 선 일반 글: 하루 안이면 저절로 가고, 하루가 지났으면 보내지 않고 ↻ 로. 누르면 감', async () => {
  const HOUR = 3600e3;
  const s = server(); const a = screen(s.api);
  a.put(row('queued', { createdAt: Date.now() - 23 * HOUR })); a.flushQueued(); await tick();
  assert.equal(s.posts.length, 1);
  a.put(row('queued', { cid: 'cid-old00001', createdAt: Date.now() - 24 * HOUR })); a.flushQueued(); await tick();
  assert.deepEqual([s.posts.length, a.list()[0].state, O.showsFailed(a.list()[0]), O.failReason(a.list()[0])], [1, 'failed', true, '']);
  a.retrySend('cid-old00001'); await tick();
  assert.deepEqual([s.posts.length, a.list().length], [2, 0]);
});

test('줄을 세운 사이 기기 시계가 뒤로 가면 그때부터 다시 세어, 봇을 부른 글이 몇 시간씩 저절로 갈 수 있게 남지 않음', () => {
  const at = 1_000_000_000_000; const MIN = 60_000;
  const one = (meta) => ({ ...O.outItem({ roomId: 5, body: { kind: 'chat', body: 'x', meta }, text: 'x', me, cid: CID, now: at }), state: 'queued' });
  for (const [meta, wait] of [[{ aiMentions: [2] }, 5 * MIN], [{}, 24 * 60 * MIN]]) {
    const back = at - 180 * MIN;
    assert.equal(O.nextLate([one(meta)], back), wait, '시계 차이만큼 더 기다리지 않음');
    const [again] = O.stopLate([one(meta)], back);
    assert.deepEqual([again.state, again.createdAt, O.stopLate([again], back + wait - 1)[0].state, O.stopLate([again], back + wait)[0].state], ['queued', at, 'queued', 'failed']);
  }
});

test('같은 말을 새로 보내도 앞의 실패 줄·줄 선 글은 사라지지 않고, 잠깐이라도 숨거나 실패로 바뀌지 않음(남은 일 3)', async () => {
  const came = { id: 9, roomId: 5, threadId: null, authorId: 1, kind: 'chat', body: '안녕' };
  for (const state of ['failed', 'queued']) {
    const s = server(); const a = screen(s.api);
    a.put(row(state, { tries: 1 })); a.arrive('message.created', came);
    const seen = [face(a)[0]]; await tick(); seen.push(face(a)[0]); await a.later(); seen.push(face(a)[0]);
    assert.deepEqual([seen, a.list()[0].back, s.posts.length], [[state, state, state], false, 0], '그 번호의 글은 간 적이 없음');
  }
  // 정말 그 글이었으면 조용히 빠짐
  const s = server(); const a = screen(s.api); s.made.set(CID, { id: 9 });
  a.put(row('failed', { tries: 1 })); a.arrive('message.created', came); await tick();
  assert.deepEqual([a.list().length, s.posts.length], [0, 0]);
});

test('봇을 부른 글이 끊겨 줄을 섰으면 5분 안에 연결될 때만 저절로 가고, 늦었으면 보내지 못한 글로 남아 ↻ 를 눌러야 감', async () => {
  const MIN = 60_000;
  const ask = (state, ago, over = {}) => ({ ...O.outItem({ roomId: 5, body: { kind: 'chat', body: '@봇 확인', meta: { aiMentions: [2] } }, text: '@봇 확인', me, cid: CID, now: Date.now() - ago }), state, ...over });
  const s = server(); const a = screen(s.api);
  a.put(ask('queued', 4 * MIN)); a.flushQueued(); await tick();
  assert.equal(s.posts.length, 1, '5분 안');
  a.put(ask('queued', 180 * MIN)); a.flushQueued(); await tick();
  assert.deepEqual([s.posts.length, a.list()[0].state, O.failReason(a.list()[0])], [1, 'failed', ''], '잠들었다 깨어나 연결돼도 가지 않음');
  a.retrySend(CID); await tick();
  assert.deepEqual([s.posts.length, a.list().length], [2, 0], '다시 누르면 바로 감');
  // 끊긴 채 ↻ 를 누르면 그때부터 다시 5분
  a.env.connectedRef.current = false; a.put(ask('failed', 180 * MIN)); a.retrySend(CID);
  assert.equal(a.list()[0].state, 'queued');
  a.env.connectedRef.current = true; a.flushQueued(); await tick();
  assert.equal(s.posts.length, 3);
  // 보통 글은 오래 끊겼어도 예전처럼 저절로 감
  a.put(row('queued', { createdAt: Date.now() - 180 * MIN })); a.flushQueued(); await tick();
  assert.equal(s.posts.length, 4);
});

test('답만 받지 못하고 이미 간 봇 부르기는 5분이 지나도 "보내지 못했어요"로 남지 않음: 연결되면 갔는지 번호로 물음', async () => {
  const late = () => ({ ...O.outItem({ roomId: 5, body: { kind: 'chat', body: '@봇 배포', meta: { aiMentions: [2] } }, text: '@봇 배포', me, cid: CID, now: Date.now() - 6 * 60_000 }), state: 'sending' });
  for (const reached of [true, false]) {
    const s = server(() => error('offline')); const a = screen(s.api);
    a.put(late()); if (reached) s.made.set(CID, { id: 1, clientId: CID });
    a.env.connectedRef.current = false; a.put(...O.applyFail(a.list(), CID, error('offline'), false));
    a.put(...O.stopLate(a.list()));
    assert.deepEqual([a.list()[0].back, O.pendingMessage(a.list()[0]).pending], [true, 'sending'], '갔는지 모르는 동안에는 보내지 못했다고 하지 않음');
    a.env.connectedRef.current = true; a.flushQueued(); await tick(); await a.later();
    assert.deepEqual([s.posts.length, a.list().map((x) => [x.state, x.back])], [0, reached ? [] : [['failed', false]]], '봇을 다시 부르지 않고 묻기만 함');
    if (!reached) assert.equal(O.pendingMessage(a.list()[0]).pending, 'failed', '가지 않은 것을 안 뒤에만');
  }
  // 한 번도 보내지 않은 줄은 물을 것이 없음. 연결된 채 멈춘 줄도 바로 물음
  assert.equal('back' in O.stopLate([{ ...late(), state: 'queued' }])[0], false);
  const s = server(); const a = screen(s.api); s.made.set(CID, { id: 1, clientId: CID });
  a.put({ ...late(), state: 'queued', tries: 1 }); a.flushQueued(); await tick();
  assert.deepEqual([s.posts.length, a.list().length], [0, 0]);
  assert.match(src, /stopLate\(list\)\); if \(connectedRef\.current\) settleBack\(\); \}, left \+ 50\)/);
});

test('보내는 차례를 기다리다 잠들었다 깬 봇 부르기: 한 번 보낸 것이면 갔는지 묻고, 보낸 적이 없으면 보내지 못한 글로', async () => {
  const call = (tries) => ({ ...O.outItem({ roomId: 5, body: { kind: 'chat', body: '@봇 배포', meta: { aiMentions: [2] } }, text: '@봇 배포', me, cid: CID, now: Date.now() - 6 * 60_000 }), state: 'sending', tries });
  for (const [tries, reached] of [[1, true], [1, false], [0, false]]) {
    const s = server(); const a = screen(s.api); if (reached) s.made.set(CID, { id: 1, clientId: CID });
    a.put(call(tries)); a.deliver(CID); await tick(); await a.later();
    assert.deepEqual([s.posts.length, a.list().map((x) => O.pendingMessage(x).pending)], [0, reached ? [] : ['failed']], `${tries} ${reached}`);
  }
  // 물어도 답할 수 없는 서버면 끝없이 돌지 않고 ↻ 를 보임. 끊겨서 못 물었으면 다음 연결 때 다시 물음
  const a = screen(async () => { throw error('not_found'); }); a.put(call(1)); a.deliver(CID); await tick(); await a.later();
  assert.deepEqual([a.list()[0].back, O.pendingMessage(a.list()[0]).pending, a.waits()], [true, 'failed', 0]);
  const b = screen(async () => { b.env.connectedRef.current = false; throw error('offline'); }); b.put(call(1)); b.deliver(CID); await tick();
  assert.equal(O.pendingMessage(b.list()[0]).pending, 'sending');
  // 묻는 동안 앱을 껐다 켜도 이미 갔을 수 있는 줄로 적힘
  assert.equal(O.unsentRecords(b.list(), 5)[0].maybe, true);
});

// 3차 검토 3~8번: 이미 간 글이 "보내지 못했어요"로 남는 길, 채널 사본이 말없이 빠지는 길
const face = (a) => a.list().map((x) => O.pendingMessage(x).pending);
test('다시 켠 뒤: 이미 갔을 수 있는 글은 물어 알기 전에는 "보내지 못했어요"라고 하지 않고, 분명히 거절된 글은 바로 알림(검토 4번)', async () => {
  const s = server(); const a = screen(s.api); a.env.connectedRef.current = false;
  a.put(...restarted(row('sending'))); assert.deepEqual(face(a), ['sending']);
  a.put(...restarted(restarted(row('sending'))[0])); assert.deepEqual(face(a), ['sending'], '두 번 껐다 켜도');
  a.put(...restarted(row('failed', { tries: 1, code: 'archived' }))); assert.deepEqual(face(a), ['failed']);
  a.put(...restarted(row('sending'))); a.env.connectedRef.current = true; a.flushQueued(); await tick();
  assert.deepEqual([face(a), s.posts.length], [['sending'], 0]);
  await a.later();
  assert.deepEqual([face(a), a.list()[0].back, a.waits(), s.posts.length], [['failed'], false, 0, 0], '두 번 없으면 가지 않은 글: 저절로 보내지 않고 ↻ 를 보임');
});

test('다시 켠 뒤 끊긴 채 ↻ 를 누르고 5분이 지나도, 이미 간 봇 부르기는 연결되면 번호로 확인해 빠짐(검토 3번)', async () => {
  const s = server(); const a = screen(s.api); s.made.set(CID, { id: 9 }); a.env.connectedRef.current = false;
  a.put(...restarted(row('sending', { body: { kind: 'chat', body: '안녕', meta: { aiMentions: [2] } } }))); a.retrySend(CID);
  a.put(...O.stopLate(a.list(), Date.now() + 6 * 60_000));
  assert.deepEqual(face(a), ['sending']);
  a.env.connectedRef.current = true; a.flushQueued(); await tick();
  assert.deepEqual([a.list().length, s.posts.length], [0, 0]);
});

test('서버가 만들고도 바쁘다고 답한 글: 다시 연결되면 번호로 물어 빠지고, 묻는 동안 보이던 줄이 깜빡이지 않음(검토 5번)', async () => {
  const s = server((b) => (s.busy ? (s.made.set(b.clientId, { id: 9 }), error('server_busy')) : null)); s.busy = true;
  const a = screen(s.api); a.put(row('sending')); a.deliver(CID); await tick();
  assert.deepEqual(face(a), ['failed']);
  a.flushQueued(); assert.deepEqual(face(a), ['failed']); await tick();
  assert.deepEqual([a.list().length, s.posts.length], [0, 1]);
  a.put(row('failed', { tries: 1, code: 'archived' })); a.flushQueued(); await tick();
  assert.equal(a.list()[0].back, undefined, '분명히 거절된 글은 묻지 않음');
});

test('묻는 사이에 만들어진 글과 한 번 실패한 물음: 4초 뒤 한 번 더 물어 끝냄(검토 6·7번)', async () => {
  for (const first of ['없음', '모름']) {
    const s = server(); let asks = 0;
    const a = screen(async (m, p, b, as) => { if (m === 'GET' && !asks++) { if (first === '모름') throw error('server_busy'); return { messages: [] }; } return s.api(m, p, b, as); });
    a.put(...restarted(row('sending'))); s.made.set(CID, { id: 9 });
    await Promise.all([a.settleBack(), a.settleBack(), a.settleBack()]); await a.settleBack();
    assert.deepEqual([asks, a.waits(), face(a)], [1, 1, ['sending']], '겹쳐 불러도 한 번만 묻고, 4초를 기다림');
    await a.later();
    assert.deepEqual([asks, a.list().length, s.posts.length], [2, 0, 0], first);
  }
});

test('채널에도 보내기: 답글이 이벤트로 먼저 온 뒤 응답 전에 앱을 끄거나 계정을 바꿔도, 돌아오면 사본을 한 번(검토 8번)', async () => {
  const s = server(); const a = screen(s.api); s.made.set(CID, { id: 9 });
  const came = O.markSent([reply('sending', 2)], CID, 9);
  const [back] = restarted(came[0]);
  assert.deepEqual([back.state, back.back, back.kept, O.pendingFor([back], 5, 7).length], ['sent', true, undefined, 0], '진짜 답글 옆에 같은 말이 또 보이지 않음');
  a.put(back); await a.settleBack();
  assert.deepEqual([a.list().length, s.channel().map((m) => m.meta)], [0, [{ fromThread: 7, fromThreadFiles: 2 }]]);
  // 사본을 보내는 동안에는 줄이 남아 있어 그 사이에 꺼져도 이어짐
  let open; const s2 = server(); const b = screen(async (m, p, x, as) => { if (x?.meta?.fromThread) await new Promise((r) => { open = r; }); return s2.api(m, p, x, as); });
  b.put(reply('sending', 2)); b.deliver(CID); await tick();
  assert.deepEqual([b.list().map((x) => x.state), s2.channel().length], [['sent'], 0]);
  assert.equal(O.copyBody(restarted(b.list()[0])[0].also, CID, true).meta.fromThreadFiles, 2);
  open(); await tick(); assert.deepEqual([b.list().length, s2.channel().length], [0, 1]);
  // 짝을 잘못 맞춘 것이면(그 번호의 글이 없음) 사본 없이 보내지 못한 글로 다시 보임
  const s3 = server(); const c = screen(s3.api); c.put(...restarted(came[0])); await c.settleBack(); await c.later();
  assert.deepEqual([face(c), s3.posts.length], [['failed'], 0]);
  const tagged = [{ id: 9, cid: CID, body: '안녕' }, { id: 10 }];
  assert.deepEqual(O.untagFailed(tagged, c.list()), [{ id: 9, body: '안녕' }, { id: 10 }]);
  assert.equal(O.untagFailed(tagged, came), tagged);
});

test('묻거나 사본을 보내는 사이 계정을 바꾸면 그 계정으로는 아무것도 가지 않고, 돌아오면 다시 물음', async () => {
  const s = server(); let answer;
  const b = screen((m, p, x, as) => (m === 'GET' ? new Promise((r) => { answer = () => r({ messages: [{ id: 9 }] }); }) : s.api(m, p, x, as)));
  const [mine] = restarted(reply('sending'));
  b.put(mine); void b.settleBack(); await tick();
  b.env.sessionGen.current = 1; b.put(); answer(); await tick();
  assert.equal(s.posts.length, 0, '앞 계정의 사본이 새 계정으로 가지 않음');
  b.env.sessionGen.current = 2; b.put(mine); void b.settleBack(); await tick(); answer(); await tick();
  assert.deepEqual([s.posts.length, b.list().length], [1, 0], '앞 세대의 물음이 자리를 막지 않음');
});

test('채널에도 보내기: 사본을 보내는 사이 계정이 바뀌면 사본을 잃지 않고, 돌아오면 한 번만 보냄', async () => {
  const s = server(); let other = true;
  const a = screen(async (m, p, b, as) => { if (m === 'POST' && b.meta?.fromThread && other) { a.env.switchingRef.current = true; throw error('session_changed'); } return s.api(m, p, b, as); });
  a.put(reply('sending', 2)); a.deliver(CID); await tick();
  assert.deepEqual([a.list().map((x) => [x.state, x.back]), s.channel().length, a.toasts.length], [[['sent', true]], 0, 0]);
  other = false; a.env.switchingRef.current = false; await a.settleBack(); await tick();
  assert.deepEqual([a.list().length, s.channel().map((m) => m.meta)], [0, [{ fromThread: 7, fromThreadFiles: 2 }]]);
});

test('계정을 바꾸는 중에는 갔는지 묻지도 않고, 바꾸지 못하고 돌아오면 이어서 물어 끝냄', async () => {
  const s = server(); const asked = []; const a = screen((m, p, x, as) => { asked.push(m); return s.api(m, p, x, as); }); s.made.set(CID, { id: 9 });
  a.put(...restarted(row('sending'))); a.env.switchingRef.current = true;
  await a.settleBack(); await tick();
  assert.deepEqual([asked, a.list().length], [[], 1], '새 계정으로 물으면 "없음"이 돌아와 간 글이 실패로 남아요');
  a.env.switchingRef.current = false; await a.settleBack(); await tick();
  assert.deepEqual([asked, a.list().length], [['GET'], 0]);
});

test('보내는 차례를 기다리는 사이 이벤트가 먼저 온 줄도 숨은 채 남지 않고 끝남', async () => {
  const s = server(); const a = screen(s.api); s.made.set(CID, { id: 9 });
  a.put(...O.markSent([row('sending')], CID, 9)); a.deliver(CID); await tick();
  assert.deepEqual([a.list().length, s.posts.length], [0, 0]);
});

test('파일을 잃고 돌아온 답글이 가지 않은 것을 알면 파일 없이 보내지 않고, 글만 그 스레드의 입력칸으로', async () => {
  const s = server(); const a = screen(s.api);
  a.put(...restarted({ ...reply('sending', 1), files: [{ id: 'f1', name: '표.png' }] })); assert.equal(O.copyBody(a.list()[0].also, CID, true).meta.fromThreadFiles, 1);
  await a.settleBack(); await a.later();
  assert.deepEqual([a.list().length, a.store['draft:http://s:1:5:t7'], s.posts.length], [0, '안녕', 0]);
});

test('끊긴 채여도 5분이 지나면 "연결되면 보내요"로 남겨 두지 않음', () => {
  const at = 1_000_000; const WAIT = 5 * 60_000;
  const mk = (cid, meta, state = 'queued') => ({ ...O.outItem({ roomId: 5, body: { kind: 'chat', body: 'x', meta }, text: 'x', me, cid, now: at }), state });
  const list = [mk('cid-bot00001', { svcMentions: [3] }), mk('cid-plain001', {}), mk('cid-going001', { aiMentions: [2] }, 'sending')];
  assert.equal(O.nextLate(list, at + 60_000), WAIT - 60_000);
  assert.equal(O.stopLate(list, at + WAIT - 1), list, '아직이면 그대로');
  assert.deepEqual(O.stopLate(list, at + WAIT).map((x) => x.state), ['failed', 'queued', 'sending']);
  assert.equal(O.nextLate([list[1]], at), O.QUEUE_MAX_MS, '봇을 부르지 않은 글은 하루');
  assert.equal(O.nextLate([list[2]], at), null);
  assert.match(src, /const left = nextLate\(outbox\);[\s\S]{0,160}stopLate\(list\)/);
});

test('원문을 볼 수 없는 답장은 ↻ 를 눌러도 말없이 일반 메시지가 되지 않고 한 번 물은 뒤에 감(검토 11번)', async () => {
  const s = server((b) => (b.meta?.replyTo ? error('reply_unavailable') : null)); const a = screen(s.api);
  const answer = { ...row('failed'), body: { kind: 'chat', body: '안녕', meta: { replyTo: 3 } } };
  a.put(answer); a.askRetry(CID); await tick();
  assert.deepEqual([a.overlays, a.list()[0].code, s.posts.length], [[], 'reply_unavailable', 1], '아직 모르는 까닭이면 그대로 다시 보냄');
  a.askRetry(CID); await tick();
  assert.deepEqual([a.overlays, s.posts.length, a.list()[0].state], [[{ type: 'sendPlain', cid: CID }], 1, 'failed'], '묻기만 하고 보내지 않음');
  a.retrySend(CID); await tick();
  assert.deepEqual([s.posts.length, s.posts[1].meta?.replyTo, a.list().length], [2, undefined, 0], '[보내기]를 누르면 원문 없이 감');
  assert.match(src, /\{overlay\?\.type === 'sendPlain' && <Confirm title=\{tNow\('chat\.msg\.askSendPlain'\)\} onClose=\{close\} onConfirm=\{\(\) => \{ close\(\); retrySend\(overlay\.cid\); \}\} \/>\}/);
  const phone = readFileSync(new URL('../../mobile/src/ui/RoomScreen.jsx', import.meta.url), 'utf8');
  assert.match(phone, /\?\.code === 'reply_unavailable'\) setPlainAsk\(cid\);\s+else sendAgain\(cid\);/);
});

// ---------- 20MB 넘는 동영상을 줄이는 중에 보낸 글(finishUploads): 줄이기는 fitJobs.js 그대로, 남기기·올리기는 흉내
const gate = () => { let open; let fail; const wait = new Promise((ok, no) => { open = ok; fail = no; }); wait.catch(() => {}); return { wait, open, fail }; };
function film(api) {
  const works = []; const ups = []; const moved = [];
  const fits = createFits({ work: (blob, id, { or }) => { const g = gate(); works.push(g); return or(g.wait); }, stop() {}, problem: (e) => e });
  const source = { fit: fits.fit, keep: async () => true, askPlaces: async () => [], again: (id) => { const g = gate(); ups.push(g); return g.wait.then(() => ({ id: `srv-${id}`, name: 'a.mov', size: 3, keep: id })); } };
  const a = screen(api, { roomFiles: () => source, finishUpload, stopFit: fits.stop, moveLook: (_s, from, to) => moved.push([from, to]) });
  const small = () => new File(['abc'], 'a.mov', { type: 'video/quicktime' });
  const big = () => { const x = { uploadId: 'k1', name: 'a.mov', size: 9, file: new File(['abcdefghi'], 'a.mov') }; return O.withUploads(row('sending', { files: [{ id: `${O.NEW}k1`, name: 'a.mov' }] }), [x]); };
  return { a, works, ups, moved, small, big, undo: () => a.toasts.at(-1)[3].run() };
}
const sentOnce = (s, a) => assert.deepEqual([s.posts.map((b) => b.files), s.made.size, a.list().length], [[['srv-k1']], 1, 0]);

test('큰 동영상을 줄이는 중에 [보내기 취소] 하고 바로 [되돌리기]: 저절로 가지 않고 ↻ 로 남으며, ↻ 를 누르면 처음부터 줄여 한 번만 감', async () => {
  for (const pause of [tick, async () => {}]) { // 멈춘 답이 닿은 뒤에, 닿기도 전에
    const s = server(); const { a, works, ups, small, big, undo } = film(s.api);
    a.put(big()); a.deliver(CID); await tick();
    a.discardSend(CID);
    assert.deepEqual([a.list().length, a.toasts.at(-1)[0]], [0, 'chat.msg.sendStopped']);
    await pause(); undo(); undo(); await tick();
    assert.deepEqual([a.list().map((x) => x.state), s.posts.length, works.length], [['failed'], 0, 1]);
    a.retrySend(CID); a.retrySend(CID); await tick();
    assert.equal(works.length, 2, '두 번 눌러도 한 번만 줄임');
    works[1].open(small()); await tick();
    for (const u of ups) u.open();
    await tick();
    sentOnce(s, a);
  }
});

test('올리는 중에 취소하고 되돌린 뒤 ↻: 먼저 하던 올리기가 늦게 끝나도 글은 한 번만 감. 되돌리지 않으면 아무것도 가지 않음', async () => {
  const s = server(); const { a, works, ups, moved, small, big, undo } = film(s.api);
  a.put(big()); a.deliver(CID); await tick(); works[0].open(small()); await tick();
  assert.equal(ups.length, 1);
  a.discardSend(CID); undo(); a.retrySend(CID); await tick();
  for (const u of ups) u.open();
  await tick();
  sentOnce(s, a);
  assert.deepEqual(moved[0], ['new-k1', 'srv-k1']);
  const s2 = server(); const b = film(s2.api);
  b.a.put(b.big()); b.a.deliver(CID); await tick(); b.works[0].open(b.small()); await tick();
  b.a.discardSend(CID); b.ups[0].open(); await tick();
  assert.deepEqual([s2.posts.length, b.a.list().length], [0, 0]);
});

test('큰 동영상을 줄이는 중에 끊겼다 이어짐: 하던 일을 이어서 하고, 이어지는 알림이 두 번 와도 한 번만 줄이고 한 번만 감', async () => {
  const s = server(); const { a, works, ups, small, big } = film(s.api);
  a.put(big()); a.deliver(CID); await tick();
  a.env.connectedRef.current = false;
  works[0].open(small()); await tick();
  ups[0].fail(error('offline')); await tick();
  assert.deepEqual(a.list().map((x) => [x.state, !!x.uploads]), [['queued', true]]);
  a.env.connectedRef.current = true; a.flushQueued(); a.flushQueued(); await tick();
  assert.deepEqual([works.length, ups.length], [1, 2], '줄인 것을 다시 씀');
  ups[1].open(); await tick();
  sentOnce(s, a);
  // 줄이는 동안에만 끊겼다 이어지면 아무 일도 더 하지 않음
  const s2 = server(); const b = film(s2.api);
  b.a.put(b.big()); b.a.deliver(CID); await tick();
  b.a.env.connectedRef.current = false; b.a.env.connectedRef.current = true; b.a.flushQueued(); await tick();
  b.works[0].open(b.small()); await tick(); b.ups[0].open(); await tick();
  assert.deepEqual([b.works.length, b.ups.length], [1, 1]);
  sentOnce(s2, b.a);
});

test('큰 동영상을 줄이고 올리는 동안 뒤에 쓴 글은 기다리지 않고 바로 가고, 다 올린 동영상은 그다음에 감', async () => {
  const s = server(); const { a, works, ups, small, big } = film(s.api);
  a.put(big()); a.deliver(CID); await chat(a, '나');
  assert.deepEqual([[...s.made.values()].map((m) => m.body), works.length, ups.length], [['나'], 1, 0], '줄이는 중');
  works[0].open(small()); await tick(); await chat(a, '다');
  assert.deepEqual([[...s.made.values()].map((m) => m.body), ups.length], [['나', '다'], 1], '올리는 중');
  ups[0].open(); await tick();
  assert.deepEqual([s.posts.map((b) => b.files?.[0] || b.body), a.list().length], [['나', '다', 'srv-k1'], 0]);
});

test('큰 동영상 글이 갔는데 답을 받지 못함: 다시 올리지 않고 같은 번호로 물어 글은 하나', async () => {
  let down = true;
  const s = server(); const { a, works, ups, small, big } = film(async (...x) => { const r = await s.api(...x); if (down) throw error('offline'); return r; });
  a.put(big()); a.deliver(CID); await tick(); works[0].open(small()); await tick(); ups[0].open(); await tick();
  assert.deepEqual([a.list().map((x) => [x.state, x.uploads]), s.made.size], [[['queued', undefined]], 1]);
  down = false; a.flushQueued(); await tick();
  assert.deepEqual([ups.length, s.made.size, a.list().length], [1, 1, 0]);
});

test('채널에서 나가거나 내보내지면 그 채널의 보낼 줄에서 줄이던 동영상도 그만두고, 다른 채널의 것은 이어감', async () => {
  const s = server(); const { a, works, ups, small, big } = film(s.api);
  const other = O.withUploads({ ...row('sending', { files: [{ id: `${O.NEW}k2`, name: 'b.mov' }] }), cid: 'cid-00000002', roomId: 6 }, [{ uploadId: 'k2', name: 'b.mov', size: 9, file: new File(['abcdefghi'], 'b.mov') }]);
  a.put(big(), other); a.deliver(CID); a.deliver('cid-00000002'); await tick();
  assert.equal(works.length, 1, '하나씩');
  const drop = () => {};
  const forget = new Function('heldAway', 'roomCache', 'outboxRef', 'stopRetry', 'stopFit', 'updateOutbox', 'dropRoom', 'sendChains', 'clearPlanDrafts', 'dropRoomEdits', 'answerReviewEdits', 'composerMemo', 'roomDraftKeys', 'serverUrlRef', 'userRef',
    `${cut('const forgetRoom = (roomId) =>', 'const timers = useRef')}\nreturn forgetRoom;`)({ drop }, { current: { drop } }, a.env.outboxRef, drop, a.env.stopFit, a.env.updateOutbox, O.dropRoom, { current: new Map() }, drop, drop, { current: new Map() }, { drop }, () => [], a.env.serverUrlRef, a.env.userRef);
  forget(5); await tick();
  assert.deepEqual([a.list().map((x) => x.roomId), works.length], [[6], 2], '멈춰서 다음 것이 바로 시작함');
  works[1].open(small()); await tick(); ups[0].open(); await tick();
  assert.deepEqual([s.posts.map((b) => b.files), ups.length], [[['srv-k2']], 1]);
});

// 워크스페이스에서 빠지거나 워크스페이스가 지워진 채널: App.jsx 의 pauseRoom 그대로
const pauser = (a, memo, heldAway = { drop() {} }) => new Function('heldAway', 'roomCache', 'outboxRef', 'stopRetry', 'stopFit', 'updateOutbox', 'parkRoom', 'composerMemo', 'roomDraftKeys', 'serverUrlRef', 'userRef',
  `${cut('const pauseRoom = (roomId) =>', 'const timers = useRef')}\nreturn pauseRoom;`)(heldAway, { current: { drop() {} } }, a.env.outboxRef, (cid) => { clearTimeout(a.env.retryTimers.current.get(cid)); a.env.retryTimers.current.delete(cid); },
  a.env.stopFit || (() => {}), a.env.updateOutbox, O.parkRoom, memo, roomDraftKeys, a.env.serverUrlRef, a.env.userRef);
const noMemo = createDraftMemo();

test('워크스페이스에서 빠짐: 그 채널의 줄은 남고 저절로 가지 않음. 채널이 돌아오면 ↻ 로 한 번만 감', async () => {
  const s = server(() => (away ? error('no_room') : null)); let away = false;
  const a = screen(s.api);
  const mine = [row('queued'), { ...row('failed', { code: 'too_long', error: '너무 길어요' }), cid: 'cid-00000003' }, { ...row('queued', { body: { kind: 'chat', body: '안녕', clientId: 'cid-00000004' } }), cid: 'cid-00000004', roomId: 6 }];
  a.env.connectedRef.current = false; a.put(...mine);
  away = true; pauser(a, noMemo)(5);
  assert.deepEqual(a.list().map((x) => [x.roomId, x.state, x.code || '']), [[5, 'failed', ''], [5, 'failed', 'too_long'], [6, 'queued', '']]);
  a.env.connectedRef.current = true; a.flushQueued(); await tick();
  assert.deepEqual(s.posts.map((b) => b.clientId), ['cid-00000004'], '다른 채널의 것만 감');
  // 켜기 전 것까지: 다시 켜도 그 자리의 줄로 돌아오고, 채널이 없는 동안 물은 것으로 지워지지 않음
  const back = screen(async (method, path, body, as) => { if (away) throw error('no_room'); return s.api(method, path, body, as); });
  back.put(...restarted(a.list()[0])); await back.settleBack();
  assert.deepEqual(back.list().map((x) => [x.cid, x.state]), [[CID, 'failed']]);
  back.retrySend(CID); await tick();
  assert.deepEqual([back.list()[0].state, O.failReason(back.list()[0])], ['failed', ''], '없는 채널로 다시 보내도 낡은 까닭을 남기지 않음');
  away = false; back.retrySend(CID); await tick();
  assert.deepEqual([back.list().length, s.made.has(CID)], [0, true]);
});

test('워크스페이스에서 빠지는 사이 보내던 글: 답이 끊김으로 늦게 와도 다시 줄 서지 않고, 간 것이면 줄이 빠짐', async () => {
  for (const [end, want] of [[(no) => no(error('offline')), ['failed']], [(_no, ok) => ok({ messages: [{ id: 9 }] }), []]]) {
    let done; const a = screen(() => new Promise((ok, no) => { done = () => end(no, ok); }));
    a.put(row('sending')); a.deliver(CID); await tick();
    pauser(a, noMemo)(5); done(); await tick();
    assert.deepEqual([a.list().map((x) => x.state), a.env.retryTimers.current.size], [want, 0]);
  }
});

test('워크스페이스에서 빠짐: 줄이던 동영상은 멈추고, 보낼 줄과 입력칸의 붙인 칸 모두 ↻ 로 처음부터 다시 할 수 있음', async () => {
  const s = server(); const { a, works, ups, small, big } = film(s.api);
  const key = roomDraftKey('http://s', 1, 5); const memo = createDraftMemo();
  const fits = createFits({ work: (_f, _k, { or }) => or(new Promise(() => {})), stop() {}, problem: (e) => e, onNames() {} });
  const source = { fit: fits.fit, canFit: async () => true, cancelDraft: () => assert.fail('붙인 것을 버리면 안 됨') };
  const film2 = new File(['x'], 'c.mov'); Object.defineProperty(film2, 'size', { value: 30 * 1024 * 1024 });
  void addDraftFiles(memo, key, source, [film2]); await tick();
  assert.equal(memo.uploads(key).length, 1);
  a.put(big()); a.deliver(CID); await tick();
  const { stopFit } = a.env; a.env.stopFit = (ids) => { stopFit(ids); fits.stop(ids); };
  pauser(a, memo)(5); await tick();
  assert.deepEqual([a.list().map((x) => [x.state, x.uploads.length]), memo.pending(key), memo.failed(key).map((f) => [f.name, !!f.fit])], [[['failed', 1]], 0, [['c.mov', true]]]);
  a.flushQueued(); await tick();
  assert.equal(works.length, 1, '저절로 다시 줄이지 않음');
  a.retrySend(CID); await tick();
  assert.equal(works.length, 2);
  works[1].open(small()); await tick(); ups[0].open(); await tick();
  assert.deepEqual([s.posts.length, a.list().length], [1, 0]);
});

test('워크스페이스와 함께 빠진 것만 남김: 서버가 space 를 붙였거나, 워크스페이스가 지워졌거나, 까닭 없이 사라졌는데 그 워크스페이스에 이제 없을 때', async () => {
  assert.match(src, /if \(msg\.type === 'spaces\.changed' && msg\.removed === true\) for \(const r of roomsRef\.current\) if \(r\.spaceId === msg\.spaceId && !r\.dm\) pauseRoom\(r\.id\);/);
  assert.match(src, /if \(keep\) pauseRoom\(id\); else \{ clearRoomDrafts\(id\); forgetRoom\(id\); \}/);
  const heard = cut("if (msg.type === 'room.accessLost') {", "if (msg.type === 'room.prefs')");
  const run = async (spaces, room = { id: 5, spaceId: 3 }, told = false) => {
    const did = [];
    new Function('dropLeftRooms', 'msg', 'roomLoads', 'roomsRef', 'snapRef', 'revokeRoomAccess', 'loadSpaces', 'clearRoomDrafts', 'forgetRoom', 'refreshRooms', heard)(
      async () => told, { type: 'room.accessLost', roomId: 5 }, { current: { invalidate() {} } }, { current: room ? [room] : [] }, { current: null }, (id, how) => did.push(['뺌', id, how]), spaces,
      (id) => did.push(['쓰던 글 지움', id]), (id) => did.push(['줄 지움', id]), () => {});
    await tick();
    return did;
  };
  const kept = [['뺌', 5, { keep: true }]];
  assert.deepEqual(await run(async () => [{ id: 1 }]), kept, '워크스페이스도 없음');
  assert.deepEqual(await run(async () => { throw error('offline'); }), kept, '알 수 없음');
  assert.deepEqual(await run(async () => [{ id: 3 }], null), kept, '모르는 채널');
  assert.deepEqual(await run(async () => [{ id: 3 }]), [...kept, ['쓰던 글 지움', 5], ['줄 지움', 5]], '옛 서버: 채널에서만 빠짐');
  assert.deepEqual(await run(async () => [{ id: 3 }], undefined, true), kept, '까닭을 아는 서버: 지울 것은 dropLeftRooms 가 지움(워크스페이스에만 먼저 돌아와도 남음)');
});

test('스스로 나갔거나 내보내졌거나 지워진 채널의 글은 서버가 알려 준 만큼만, 한 번 지움. 옛 서버·끊김·계정 바뀜이면 건드리지 않음', async () => {
  const body = cut('const dropLeftRooms = useCallback(', '  const aiShownRef');
  const make = (api) => {
    const did = []; const sessionGen = { current: 0 };
    const drop = new Function('api', 'useCallback', 'sessionGen', 'leftSeen', 'clearRoomDrafts', 'forgetRoom', `${body}\nreturn dropLeftRooms;`)(api, (f) => f, sessionGen, { current: new Set() }, (id) => did.push(['글', id]), (id) => did.push(['줄', id]));
    return { drop, did, sessionGen };
  };
  let rooms = [{ roomId: 5, why: 'removed', at: 'a' }];
  const a = make(async (method, path) => { assert.deepEqual([method, path], ['GET', '/api/me/left-rooms']); return { rooms }; });
  assert.equal(await a.drop(), true);
  await a.drop();
  assert.deepEqual(a.did, [['글', 5], ['줄', 5]], '다시 연결돼도 한 번만');
  rooms = [{ roomId: 5, why: 'left', at: 'b' }];
  await a.drop();
  assert.equal(a.did.length, 4, '돌아왔다가 다시 나감');
  const old = make(async () => { throw Object.assign(error('not_found'), { status: 404 }); });
  assert.deepEqual([await old.drop(), old.did], [false, []]);
  const cut2 = make(async () => { throw error('network'); });
  assert.deepEqual([await cut2.drop(), cut2.did], [true, []]);
  const moved = make(async () => { moved.sessionGen.current += 1; return { rooms }; });
  assert.deepEqual([await moved.drop(), moved.did], [true, []]);
  assert.match(src, /refreshRooms\(undefined, true\);[^\n]*\n\s*dropLeftRooms\(\);/);
});

test('파일을 올리는 중에 보내기를 누르고 떠난 채널이 워크스페이스와 함께 사라짐: 다 오르거나 채널이 돌아와도 저절로 가지 않고 글은 남음', async () => {
  const key = roomDraftKey('http://s', 1, 5); const other = roomDraftKey('http://s', 1, 6);
  const memo = createDraftMemo(); const texts = { [key]: '안녕', [other]: '다른 채널' }; const posts = [];
  const away = createHeldAway({ memo, read: (k) => texts[k], clear: (k) => { texts[k] = ''; } });
  away.connect({ connected: true, mine: () => true, post: (job) => posts.push(job.roomId), allowed: async () => true });
  const up = [[key, 5], [other, 6]].map(([k, roomId]) => { const ticket = memo.begin(k); away.leave(k, { roomId, text: texts[k], files: 1, bot: false, at: Date.now(), offAt: 0, payload: { body: texts[k] } }); return ticket; });
  pauser(screen(server().api), memo, away)(5);
  up.forEach((ticket, i) => memo.end(ticket, [{ id: i + 1, name: 'a.txt', size: 1 }]));
  await tick();
  assert.deepEqual([posts, texts[key], away.back(key)], [[6], '안녕', null]);
});

test('줄이던 큰 동영상을 두고 앱을 끔: 남은 파일은 그 줄에 그대로(동영상의 이름은 videoFit.js 가 알림), 남기지 못한 다른 파일이 있으면 그 이름만 알림', () => {
  const film = { id: `${O.NEW}v1`, name: 'a.mov' }; const saved = (files) => O.unsentRecords([O.withUploads(row('sending', { files }), [{ uploadId: 'v1' }])], 5)[0].row;
  const pick = ({ att, lost, gone }) => ({ att, lost, gone });
  assert.deepEqual(pick(saved([{ id: 3, name: 'b.txt', keep: 'k3' }, film])), { att: ['k3'], lost: undefined, gone: undefined });
  assert.deepEqual(pick(saved([{ id: 3, name: 'b.txt' }, { id: 4, name: 'c.txt', keep: 'k4' }, film])), { att: ['k4'], lost: true, gone: ['b.txt'] });
  assert.deepEqual(pick(saved([film])), { att: undefined, lost: true, gone: [] }, '이름은 따로 알리니 다시 알리지 않음');
});

test('글과 큰 동영상만 있던 줄: 다시 켜면 글만 입력칸으로 가고, 이미 이름을 알린 동영상을 또 알리지 않음', async () => {
  const s = server(); const { a, big } = film(s.api);
  a.put(...restarted(big())); await a.settleBack(); await a.later(); await a.later();
  assert.deepEqual([a.toasts, a.list().length, Object.values(a.store)], [[], 0, ['안녕']]);
  // 끊긴 채 두 번 껐다 켜도 마찬가지
  const t = film(s.api); t.a.put(...restarted(...restarted(t.big()))); await t.a.settleBack(); await t.a.later(); await t.a.later();
  assert.deepEqual([t.a.toasts, t.a.list().length, Object.values(t.a.store)], [[], 0, ['안녕']], '두 번째');
});

test('다 올리지 못한 동영상의 이름은 지난번 것을 꺼내 알린 뒤에 적음(먼저 적으면 지난번 이름이 덮임)', () => {
  const [open, note] = ['openFitNote({', 'noteOwed(cutFiles(outbox));'].map((x) => src.indexOf(x));
  assert.ok(open > 0 && note > open, `${open} ${note}`);
  assert.match(src.slice(note), /^noteOwed\(cutFiles\(outbox\)\);[\s\S]*?\n  \}, \[outbox, /, '줄이 바뀔 때마다');
});

test('봇을 부른 글의 큰 동영상: 연결된 채 줄이고 올리느라 5분이 지나도 가고, 누른 지 30분이 지나면 보내지 않고 줄로 남음', async () => {
  for (const [minutes, sent, state] of [[6, 1, []], [31, 0, ['failed']]]) {
    const s = server(); const { a, works, ups, small, big } = film(s.api); const x = big();
    a.put({ ...x, body: { ...x.body, meta: { ...x.body.meta, aiMentions: [2] } } }); a.deliver(CID); await tick();
    const now = Date.now; Date.now = () => now() + minutes * 60e3;
    try { works[0].open(small()); await tick(); ups[0].open(); await tick(); } finally { Date.now = now; }
    assert.deepEqual([s.posts.length, a.list().map((r) => r.state)], [sent, state], `${minutes}분`);
  }
});

test('아직 올리지 못한 글은 간 적이 없으니, 늦은 봇 부르기로 그만둘 때 갔는지 묻지 않음', () => {
  const x = { ...O.withUploads(row('queued', { files: [{ id: `${O.NEW}k1`, name: 'a.mov' }] }), [{ uploadId: 'k1' }]), tries: 1, createdAt: 1 };
  const [y] = O.stopLate([{ ...x, body: { ...x.body, meta: { aiMentions: [2] } } }]);
  assert.deepEqual([y.state, y.back, y.checking], ['failed', undefined, undefined]);
});
