// 답을 받지 못한 요청을 두 번 보내지 않아요(독립 검토 중간 1·2·3): 새 작업의 첫 요청과 변경 의견을 보내다 끊기거나 앱이 꺼진 때.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { e2ee, openSigned, sealSigned } from '../../app/core/index.mjs';
import { RemoteAi } from '../src/bridge/remote.js';
import { DraftStore } from '../src/bridge/draftStore.js';
import { ScopeFeed } from '../src/ui/aiFeed.js';
import { aiDraft } from '../src/ui/aiDraft.js';
import { startTask } from '../src/ui/startTask.js';
import { keepReviewNotes } from '../src/ui/reviewNotes.js';
import { addReviewComment, clearReviewNotes, reviewComments } from '../../app/src/lib/review.js';
import { memoryBackends } from './support/fakes.mjs';

const ME = { userId: 4, ...e2ee.generateKeyPair(), ...e2ee.generateSignKeyPair() };
const SID = '1'.repeat(24);
const OTHER = '2'.repeat(24);
const ASK = '결제 오류 고쳐 줘';
const wait = () => new Promise((r) => setTimeout(r, 5));
const status = (r, online = true, more = []) => r.onMessage({ type: 'mac_status', macs: [{ sid: SID, device: 'MacBook', online, lastSeen: '2026-12-22T01:00:00Z' }, ...more] });

// lostMs: 답을 잃는 보내기(동의 확인 바로 다음 요청)만 이만큼 기다려요. 답을 줄 요청은 컴퓨터가 바빠도 끊기지 않게 넉넉히
function mac({ lostMs = 3e3 } = {}) {
  const sent = [];
  const remote = new RemoteAi({ send: (m) => { sent.push(m); remote.timeoutMs = openSigned(m.body, ME, { id: m.id, dir: 'p2m' }).value.op === 'consent.preflight' ? lostMs : 3e3; }, me: () => ME, timeoutMs: 3e3, authorizeAi: () => true });
  status(remote);
  const ops = () => sent.map((m) => ({ id: m.id, ...openSigned(m.body, ME, { id: m.id, dir: 'p2m' }).value }));
  const reply = async (op, value) => {
    await wait();
    const x = ops().at(-1);
    assert.equal(x.op, op);
    const s = sealSigned({ t: 'result', re: x.id, ok: true, value }, ME, { dir: 'm2p', from: 'mac-dev' });
    remote.onMessage({ type: 'remote', id: s.id, fromSid: SID, body: s.body });
    await wait();
  };
  const started = async (key) => { await reply('solo.start', { key }); await reply('consent.preflight', { provider: 'claude' }); assert.equal(ops().at(-1).op, 'solo.send'); };
  const sends = () => ops().filter((x) => x.op === 'solo.send').map((x) => [x.args.key, x.args.text]);
  return { remote, reply, started, sends };
}
async function phone(backends = memoryBackends()) {
  const drafts = new DraftStore({ backend: backends.open('u4'), key: new Uint8Array(32).fill(7), userId: 4 });
  await drafts.open();
  return { backends, room: { epoch: 1, user: { id: 4 }, drafts } };
}
const relaunch = async (p) => { await p.room.drafts.flush(); clearReviewNotes(); return phone(p.backends); };
const box = (p) => aiDraft(p.room, 4, 'new');
const task = (p, key = 'claude:k1') => aiDraft(p.room, 4, `solo:${key}`);
const texts = (d) => d.failed.map((e) => e.text);

// HomeAi.jsx StartBox.send 와 같은 순서(startTask → 시트 비우기)
async function pressSend(m, p) {
  const { remote } = m; const draft = box(p); const text = draft.state.text;
  const { sent } = await startTask({ room: p.room, remote, sid: SID, from: draft, ai: 'claude', cwd: '/w', create: () => remote.solo.start('claude', '/w'), c: { body: text, typed: text, list: [], img: null }, why: (e) => e.message });
  if (draft.state.text === text) draft.set('text', '');
  return sent;
}
// 의견 시트의 [보내기](AiParts.jsx sendReview)
const pressNotes = (p, scope, body, send) => aiDraft(p.room, 4, scope).sendNotes({ body, notes: reviewComments(scope).map((c) => c.id), mac: SID }, send);
const fakeFeed = (own) => { const feed = { loaded: true, read: null, remote: { macs: [{ sid: SID }, { sid: OTHER }] }, subscribe: (fn) => { feed.say = (entries, more = {}) => fn({ entries, ...more }); return () => {}; }, drop() {} }; own.follow(feed); return feed; };
const mine = (text, id = 'm9') => ({ id, type: 'me', text, at: new Date().toISOString() });
const offline = () => Object.assign(new Error('끊김'), { code: 'offline' });
const NOTE = { id: 'c1', folder: 0, path: 'a.js', side: 'new', line: 3, text: '이름을 바꿔 주세요' };
const BODY = '변경 사항 의견 1개\n- a.js:3 이름을 바꿔 주세요';
const withNote = async (scope) => { clearReviewNotes(); const p = await phone(); keepReviewNotes(p.room, 4, scope); addReviewComment(scope, NOTE); return p; };

test('첫 요청을 보내는 도중 폰 연결이 끊기면 글은 그 작업의 줄 하나로만 남고, 이미 갔으면 다시 붙어 읽은 기록으로 저절로 지워짐', async () => {
  const m = mac(); const p = await phone();
  box(p).set('text', ASK);
  const go = pressSend(m, p);
  await m.started('claude:k1');
  m.remote.disconnected();
  assert.equal(await go, false);
  assert.deepEqual([box(p).state.text, texts(task(p))], ['', [ASK]]);
  assert.equal(task(p).failed[0].back, true, '기록과 견줄 때까지 ↻ 를 막음');
  status(m.remote);
  const feed = fakeFeed(task(p));
  feed.say([mine(ASK)]);
  assert.deepEqual([texts(task(p)), m.sends()], [[], [['claude:k1', ASK]]]);
});

test('첫 요청을 보내는 도중 앱이 꺼지면 그 작업의 줄 한 곳에만 돌아옴', async () => {
  const m = mac(); const p = await phone();
  box(p).set('text', ASK);
  pressSend(m, p).catch(() => {});
  await m.started('claude:k1');
  const q = await relaunch(p);
  assert.deepEqual([box(q).state.text, texts(task(q))], ['', [ASK]]);
});

test('짧게 끊겼다 붙은 뒤 고쳐 보낸 글은 앞 작업에 들어가지 않고 새 작업이 됨', async () => {
  const m = mac(); const p = await phone();
  box(p).set('text', ASK);
  const go = pressSend(m, p);
  await m.started('claude:k1');
  m.remote.disconnected(); await go.catch(() => {}); status(m.remote);
  box(p).set('text', '로그인 화면 고쳐 줘');
  const next = pressSend(m, p);
  await wait();
  await m.started('claude:k2'); await m.reply('solo.send', {});
  assert.equal(await next, true);
  assert.deepEqual(m.sends(), [['claude:k1', ASK], ['claude:k2', '로그인 화면 고쳐 줘']]);
});

test('변경 의견을 보내는 도중 앱이 꺼지면 의견 시트 한 곳에만 남고, 기록에 있으면 저절로 지워짐', async () => {
  const scope = 'solo:claude:k1';
  const p = await withNote(scope);
  pressNotes(p, scope, BODY, () => new Promise(() => {}));
  const q = await relaunch(p);
  keepReviewNotes(q.room, 4, scope);
  const own = aiDraft(q.room, 4, scope);
  assert.deepEqual([texts(own), reviewComments(scope).length], [[], 1]);
  fakeFeed(own).say([mine(BODY)]);
  assert.equal(reviewComments(scope).length, 0);
});

test('변경 의견의 답만 끊기면 다시 붙어 읽은 기록으로 의견을 거둠', async () => {
  const scope = 'solo:claude:k9';
  const p = await withNote(scope);
  const feed = fakeFeed(aiDraft(p.room, 4, scope));
  feed.say([]);
  const go = pressNotes(p, scope, BODY, async () => { throw offline(); });
  await wait();
  const own = aiDraft(p.room, 4, scope);
  feed.read = { at: Date.now() - 1000, mac: SID };
  feed.say([]);
  assert.deepEqual([reviewComments(scope).length, own.checking(), own.unsure()], [1, true, true], '끊기기 전에 읽은 기록으로는 정하지 않고, 확인하는 동안 [보내기]를 막음');
  addReviewComment(scope, { ...NOTE, id: 'c2', text: '그사이 단 의견' });
  feed.say([mine(BODY)]);
  assert.equal(await go, true);
  assert.deepEqual([reviewComments(scope).map((c) => c.id), own.checking(), texts(own)], [['c2'], false, []], '간 의견만 지움');
});

test('의견이 가지 않은 것을 확인하면 다시 보낼 수 있고, 끊긴 바로 뒤에 읽었거나 번호를 모르는 옛 Mac 이면 정하지 않음', async () => {
  const scope = 'room:5';
  const p = await withNote(scope);
  const own = aiDraft(p.room, 4, scope);
  const feed = fakeFeed(own);
  const read = (late = 0) => { feed.read = { at: Date.now() + late, mac: SID, full: true }; };
  let done = null;
  const go = pressNotes(p, scope, BODY, async () => { throw offline(); }).then((v) => { done = v; });
  await wait(); read(); feed.say([], { asked: [] });
  await wait(); read(5000); feed.say([]);
  await wait();
  assert.deepEqual([done, own.checking()], [null, true], '옛 Mac 은 기록에 없어도 줄에 서 있을 수 있음');
  feed.say([], { asked: [] });
  await go;
  assert.deepEqual([done, own.checking(), own.unsure(), reviewComments(scope).length], [false, false, false, 1]);
  assert.equal(await pressNotes(p, scope, BODY, async () => ({ queued: true })), true);
  assert.equal(reviewComments(scope).length, 0);
  await p.room.drafts.flush();
  assert.equal((await relaunch(p)).room.drafts.kept(() => true).length, 0, '기기에도 남지 않음');
});

test('의견을 Mac 이 거절하면 바로 다시 보낼 수 있고, 로그아웃하면 다른 계정의 의견을 건드리지 않음', async () => {
  const scope = 'solo:claude:k5';
  const p = await withNote(scope);
  const own = aiDraft(p.room, 4, scope);
  await assert.rejects(pressNotes(p, scope, BODY, async () => { throw Object.assign(new Error('바쁨'), { code: 'busy' }); }), /바쁨/);
  assert.deepEqual([own.checking(), reviewComments(scope).length], [false, 1]);
  const go = pressNotes(p, scope, BODY, async () => { throw offline(); });
  await wait();
  own.dispose();
  assert.equal(await go, true);
  assert.equal(reviewComments(scope).length, 1);
});

test('의견을 보내다 실패해도 대화에 같은 글의 줄을 만들지 않고, 다시 붙으면 기록을 읽어 정리함', async () => {
  const scope = 'solo:claude:k6';
  const p = await withNote(scope);
  const own = aiDraft(p.room, 4, scope);
  let log = []; const on = {};
  const remote = { mac: { sid: SID }, macs: [{ sid: SID }], on: (k, fn) => { on[k] = fn; }, off() {}, solo: { watch: async () => ({}), history: async () => ({ entries: log }), log: async () => ({ entries: log }), unwatch: async () => {}, send: async () => { remote.mac = null; throw offline(); } } };
  const feed = new ScopeFeed({ remote, scope: { kind: 'solo', key: 'claude:k6' }, timers: { set: () => 1, clear() {} } });
  own.follow(feed); feed.start();
  await wait();
  const go = pressNotes(p, scope, BODY, (tag) => feed.send(BODY, undefined, tag));
  await wait();
  assert.deepEqual([texts(own), feed.state.entries, own.checking()], [[], [], true]);
  on.macs(); log = [mine(BODY)]; remote.mac = { sid: SID }; on.macs();
  assert.equal(await go, true);
  assert.equal(reviewComments(scope).length, 0);
  feed.stop();
});

test('첫 요청의 답만 끊긴 사이 다른 Mac 을 골랐으면 글은 그 작업의 줄로 가고, 다른 계정이 되었으면 시트에 남음', async () => {
  for (const change of ['mac', 'account']) {
    const m = mac({ lostMs: 80 }); const p = await phone();
    status(m.remote, true, [{ sid: OTHER, device: 'iMac', online: true, lastSeen: '2026-12-21T01:00:00Z' }]);
    box(p).set('text', ASK);
    const own = task(p); const sheet = box(p);
    const go = pressSend(m, p);
    await m.started('claude:k1');
    if (change === 'mac') m.remote.pickMac(OTHER); else p.room.epoch = 2;
    if (change === 'mac') {
      assert.deepEqual([await go, texts(own), sheet.state.text, sheet.startedTask(SID, '', ASK)], [false, [ASK], '', null]);
      const q = await relaunch(p); assert.deepEqual([box(q).state.text, texts(task(q))], ['', [ASK]], '기기에도 한 곳에만');
      continue;
    }
    await assert.rejects(go, (e) => e.code === 'timeout', change);
    assert.deepEqual([own.failed, sheet.state.text], [[], ASK], change);
    assert.deepEqual([sheet.startedTask(SID, '', ASK)?.key, sheet.startedTask(SID, '', '다른 일')], ['claude:k1', null], '고친 글은 새 작업');
  }
});

test('같은 것을 다시 보내면 같은 번호로 가고(Mac 이 두 번 일하지 않게), 고친 글이나 다른 파일이면 새 번호', async () => {
  const p = await phone(); const sheet = box(p); const own = task(p);
  sheet.task = { sid: SID, settings: '', key: 'claude:k1' };
  const tags = []; const file = { key: 'f1', name: 'a.txt', size: 1 };
  const press = (c, e = offline()) => assert.rejects(own.firstAsk({ typed: c.body, list: [], img: null, ...c }, async (tag) => { tags.push(tag); throw e; }, { from: sheet, stay: () => true, why: String }));
  await press({ body: ASK }); await press({ body: ASK }); await press({ body: ASK, list: [file] }); await press({ body: ASK, list: [file] });
  assert.deepEqual([tags[0] === tags[1], tags[1] === tags[2], tags[2] === tags[3]], [true, false, true]);
  const scope = 'solo:claude:k7'; const q = await withNote(scope); const feed = fakeFeed(aiDraft(q.room, 4, scope)); const sent = []; feed.say([], { asked: [] }); // 화면은 기록을 읽은 뒤에 보내요
  for (let i = 0; i < 2; i += 1) {
    const go = pressNotes(q, scope, BODY, async (tag) => { sent.push(tag); throw offline(); });
    await wait(); feed.read = { at: Date.now() + 5000, mac: SID }; feed.say([], { asked: [] });
    assert.equal(await go, false);
  }
  assert.equal(sent[0], sent[1], '가지 않은 것으로 본 의견도 같은 번호');
});

test('보내지 않기로 했으면(동의 취소) 줄을 만들지 않고 시트에 그대로, 고친 글은 그 빈 작업에서 시작', async () => {
  const p = await phone(); const sheet = box(p); const own = task(p);
  sheet.set('text', ASK); sheet.task = { sid: SID, settings: '', key: 'claude:k1' };
  await assert.rejects(own.firstAsk({ body: ASK, typed: ASK, list: [], img: null }, async () => { throw Object.assign(new Error('취소'), { code: 'consent_declined' }); }, { from: sheet, stay: () => false, why: String }), { code: 'consent_declined' });
  assert.deepEqual([own.failed, sheet.state.text, sheet.startedTask(SID, '', '고친 글')?.key], [[], ASK, 'claude:k1']);
  assert.equal(box(await relaunch(p)).state.text, ASK);
});

test('받은 번호를 알려 주는 Mac 이면 번호로만 정함: 차례를 기다리는 요청도 간 것이고, 같은 말의 다른 지시는 아님', async () => {
  const scope = 'solo:claude:k8'; const p = await withNote(scope); const own = aiDraft(p.room, 4, scope); const feed = fakeFeed(own); feed.say([], { asked: [] });
  let tag = '';
  const lose = async (t) => { tag = t; throw offline(); };
  let go = pressNotes(p, scope, BODY, lose);
  await wait(); feed.read = { at: Date.now() + 5000, mac: SID }; feed.say([mine(BODY)], { asked: ['other-ask-1'], queued: 1 });
  assert.equal(await go, false, '같은 글이지만 다른 지시');
  go = pressNotes(p, scope, BODY, lose);
  await wait(); feed.say([], { asked: ['other-ask-1', tag], queued: 1 });
  assert.deepEqual([await go, reviewComments(scope).length], [true, 0]);
});

test('화면 연결: 새 작업 시트와 의견 시트가 이 길로 보냄', () => {
  const read = (f) => readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8');
  const home = read('HomeAi.jsx');
  assert.match(home, /const \{ key, own, sent, here \} = await startTask\(\{\n\s+room, remote, sid, from: draft,/);
  const parts = read('AiParts.jsx');
  assert.match(parts, /s\.draft\.sendNotes\(\{ body: text, notes, mac: remote\.mac\?\.sid \}, \(tag\) => send\(text, undefined, tag\)\)/);
  assert.match(parts, /checking=\{s\.checking\}/); assert.match(parts, /send: sendReview, checking: s\.checking,/);
  assert.match(read('WorkSheet.jsx'), /checking=\{snap\.checking\}/);
  assert.match(read('Review.jsx'), /pending=\{checking && ready\} disabled=\{!ready\}/);
});
