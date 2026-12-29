// 보낸 것이 갔는지 모를 때(답만 끊김)와 새 작업의 첫 요청: 글은 늘 다시 볼 수 있고, 두 번 일하지 않으며, 보내기와 ↻ 가 까닭 없이 막혀 있지 않아요.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { e2ee, openSigned, sealSigned } from '../../app/core/index.mjs';
import { RemoteAi } from '../src/bridge/remote.js';
import { DraftStore } from '../src/bridge/draftStore.js';
import { ScopeFeed } from '../src/ui/aiFeed.js';
import { AiDraft, aiDraft, onUnsent, unsentTasks, watchUnsure, withFailed } from '../src/ui/aiDraft.js';
import { startTask } from '../src/ui/startTask.js';
import { keepReviewNotes } from '../src/ui/reviewNotes.js';
import { addReviewComment, clearReviewNotes, reviewComments, setReviewComments } from '../../app/src/lib/review.js';
import { memoryBackends } from './support/fakes.mjs';

const ME = { userId: 4, ...e2ee.generateKeyPair(), ...e2ee.generateSignKeyPair() };
const A = '1'.repeat(24);
const B = '2'.repeat(24);
const ASK = '결제 오류 고쳐 줘';
const wait = (ms = 5) => new Promise((r) => { setTimeout(r, ms); });
const row = (sid, online, lastSeen) => ({ sid, device: sid === A ? 'MacBook' : 'iMac', online, lastSeen });
const macs = (r, a, b) => r.onMessage({ type: 'mac_status', macs: [row(A, a, '2026-12-22T02:00:00Z'), ...(b === undefined ? [] : [row(B, b, '2026-12-22T01:00:00Z')])] });
const fail = (code) => Object.assign(new Error('안 됨'), { code });

/** 폰의 RemoteAi 와, 요청을 하나씩 손으로 답하는 Mac */
// lostMs: 답을 잃는 보내기(동의 확인 바로 다음 요청)만 이만큼 기다려요. 답을 줄 요청은 컴퓨터가 바빠도 끊기지 않게 넉넉히
function link({ lostMs = 3e3, two = false } = {}) {
  const sent = [];
  const remote = new RemoteAi({ send: (m) => { sent.push(m); remote.timeoutMs = openSigned(m.body, ME, { id: m.id, dir: 'p2m' }).value.op === 'consent.preflight' ? lostMs : 3e3; }, me: () => ME, timeoutMs: 3e3, authorizeAi: () => true });
  macs(remote, true, two ? true : undefined);
  const ops = () => sent.map((m) => ({ id: m.id, to: m.toSid, ...openSigned(m.body, ME, { id: m.id, dir: 'p2m' }).value }));
  const reply = async (op, value) => {
    await wait(); const x = ops().at(-1); assert.equal(x.op, op);
    const s = sealSigned({ t: 'result', re: x.id, ok: true, value }, ME, { dir: 'm2p', from: `dev-${x.to[0]}` });
    remote.onMessage({ type: 'remote', id: s.id, fromSid: x.to, body: s.body }); await wait();
  };
  const sends = () => ops().filter((x) => x.op === 'solo.send').map((x) => [x.to[0], x.args.key, x.args.text]);
  return { remote, ops, reply, sends };
}
async function phone(backends = memoryBackends()) {
  const drafts = new DraftStore({ backend: backends.open('u4'), key: new Uint8Array(32).fill(7), userId: 4 });
  await drafts.open();
  return { backends, room: { epoch: 1, user: { id: 4 }, drafts } };
}
const relaunch = async (p) => { await p.room.drafts.flush(); clearReviewNotes(); return phone(p.backends); };
const sheet = (p) => aiDraft(p.room, 4, 'new');
/** 새 작업 시트의 보내기: HomeAi.jsx 와 같은 startTask 를 부르고, 시트를 비움 */
async function press(m, p, sid = A) {
  const from = sheet(p); const { text } = from.state;
  const r = await startTask({ room: p.room, remote: m.remote, sid, from, ai: 'claude', cwd: '/w/shop', create: () => m.remote.solo.start('claude', '/w/shop'), c: { body: text, typed: text, list: [], img: null }, why: (e) => e.message });
  from.set('text', '');
  return r;
}
const listed = (p) => unsentTasks(p.room, 4).map((x) => [x.key, x.ai, x.cwd, x.name, x.mac[0]]);

test('높음 1: 첫 요청이 닿지 않은 작업은 앱을 껐다 켠 뒤에도 목록에 있고, 열면 글이 그대로이며, Mac 이 받으면 빠짐', async () => {
  const m = link(); const p = await phone(); let told = 0;
  onUnsent(p.room, () => { told += 1; });
  sheet(p).set('text', ASK);
  const go = press(m, p);
  await m.reply('solo.start', { key: 'claude:k1' });
  assert.deepEqual([m.ops().at(-1).op, m.sends()], ['consent.preflight', []], '아직 요청은 가지 않음(동의 확인·파일 올리기 중)');
  const killed = await relaunch(p);
  assert.deepEqual([sheet(killed).state.text, listed(killed)], ['', [['claude:k1', 'claude', '/w/shop', ASK, '1']]], '보내던 중에 앱이 꺼짐');

  m.remote.disconnected();
  assert.equal((await go).sent, false);
  assert.deepEqual([sheet(p).state.text, listed(p), told > 0], ['', [['claude:k1', 'claude', '/w/shop', ASK, '1']], true], '끊긴 채 목록으로 나옴');
  assert.equal(unsentTasks(p.room, 4), unsentTasks(p.room, 4), '바뀌지 않으면 같은 목록(다시 그리지 않음)');
  assert.deepEqual(unsentTasks(p.room, 9), [], '다른 계정에는 없음');
  const own = aiDraft(p.room, 4, 'solo:claude:k1');
  const c = own.attach.links.get(own.failed[0].tag);
  own.dropTag(c.tag); own.bounced(own.asking(c), { failed: '안 됨', failedCode: 'busy' }); // ↻ 를 눌렀는데 또 못 보냄: 입력칸으로 돌아온 글도
  assert.deepEqual([own.state.text, listed(p).map((x) => x[3])], [ASK, [ASK]]);
  own.received(own.asking(c)); own.set('text', '');
  assert.deepEqual(listed(p), []);
  own.set('text', '이어서 쓰던 글');
  assert.deepEqual([listed(p), listed(await relaunch(p))], [[], []], '받은 작업은 Mac 의 목록에 있음');
});

test('높음 1: 줄을 지우거나 그 작업을 지우면 목록에서도 빠지고, 로그아웃하면 남지 않음', async () => {
  for (const how of ['drop', 'deleted', 'logout']) {
    const m = link(); const p = await phone(); sheet(p).set('text', ASK);
    const go = press(m, p); await m.reply('solo.start', { key: 'claude:k1' }); m.remote.disconnected(); await go;
    const own = aiDraft(p.room, 4, 'solo:claude:k1');
    assert.equal(listed(p).length, 1);
    if (how === 'drop') own.drop(own.failed[0].id); else if (how === 'deleted') p.room.drafts.drop('solo:claude:k1'); else p.room.epoch = 2;
    assert.deepEqual(listed(p), [], how);
  }
});

test('중간 1: 보내는 중에는 시트가 새로 그려져도 보내는 중이라 다시 누를 수 없음', () => {
  const home = readFileSync(new URL('../src/ui/HomeAi.jsx', import.meta.url), 'utf8');
  assert.match(home, /const \{ text, start, sending: busy, filing \} = useSyncExternalStore\(draft\.subscribe/);
  assert.match(home, /draft\.set\('sending', true\);[\s\S]{0,2600}finally \{ draft\.set\('sending', false\); draft\.set\('filing', null\); \}/);
  assert.doesNotMatch(home, /const \[busy, setBusy\] = useState\(false\);\n\s+const \[pickOpen/);
});

test('중간 2: Mac 두 대에서 보내던 Mac 이 꺼져 다른 Mac 을 보게 되면, 답만 끊긴 글은 그 작업의 줄로 가고 시트에서 또 보낼 수 없음', async () => {
  const m = link({ lostMs: 60, two: true }); const p = await phone();
  sheet(p).set('text', ASK);
  const go = press(m, p);
  await m.reply('solo.start', { key: 'claude:k1' }); await m.reply('consent.preflight', { provider: 'claude' });
  macs(m.remote, false, true);
  const r = await go;
  assert.deepEqual([r.sent, r.here, sheet(p).state.text, sheet(p).task, listed(p).map((x) => [x[3], x[4]])], [false, false, '', null, [[ASK, '1']]]);
  assert.deepEqual(m.sends(), [['1', 'claude:k1', ASK]]);
});

test('중간 2: 보내기 전에 다른 Mac 을 골랐으면 가지 않은 것이라 글이 시트에 남고, 같은 Mac 이면 같은 번호로 다시 감', async () => {
  const m = link({ two: true }); const p = await phone();
  m.remote.pickMac(A); sheet(p).set('text', ASK);
  const went = press(m, p).then(() => 'ok', (e) => e.code);
  await m.reply('solo.start', { key: 'claude:k1' });
  m.remote.pickMac(B);
  await m.reply('consent.preflight', { provider: 'claude' });
  assert.deepEqual([await went, sheet(p).state.text, listed(p), m.sends()], ['consent_changed', ASK, [], []]);
  const { tag } = sheet(p).task;
  m.remote.pickMac(A);
  const again = press(m, p);
  await m.reply('consent.preflight', { provider: 'claude' }); await m.reply('solo.send', { queued: true });
  assert.deepEqual([(await again).sent, sheet(p).state.text, m.ops().filter((x) => x.op === 'solo.start').length, m.sends(), m.ops().at(-1).args.askId], [true, '', 1, [['1', 'claude:k1', ASK]], tag]);
});

test('중간 6: AI에게 묻기의 [작업으로 맡기기]도 같은 길이라, 답만 끊긴 뒤 다시 눌러도 작업이 둘이 되지 않음', async () => {
  const ask = readFileSync(new URL('../src/ui/Ask.jsx', import.meta.url), 'utf8');
  assert.match(ask, /await startTask\(\{ room: c\.room, remote, /);
  assert.doesNotMatch(ask, /remote\.solo\.send\(/);
  assert.match(ask, /aiDraft\(c\.room, c\.room\.user\?\.id, `handoff:\$\{crypto\.randomUUID\(\)\}`\)/, '새 작업 시트와 같은 보관, 답마다 따로(ask-task.test.mjs)');
  assert.match(ask, /draft\.set\('text', text\);\n\s+draft\.set\('sending', true\);\n\s+draft\.keepNow\(\);[^\n]*\n\s+try \{/, '보내기 전에 남김');
  const m = link(); const p = await phone(); const from = aiDraft(p.room, 4, 'handoff'); from.set('text', ASK);
  const hand = () => startTask({ room: p.room, remote: m.remote, sid: A, from, ai: 'claude', cwd: '', create: () => m.remote.solo.start('claude', ''), c: { body: ASK, typed: ASK, list: [], img: null }, why: (e) => e.message });
  const go = hand();
  await m.reply('solo.start', { key: 'claude:k1' }); await m.reply('consent.preflight', { provider: 'claude' }); m.remote.disconnected();
  assert.equal((await go).sent, false);
  assert.deepEqual(listed(p).map((x) => x[3]), [ASK], '그 작업의 줄로 남아 다시 누를 시트가 없음');
});

// ---------- 갔는지 확인

/** 한 작업의 기록(진짜 ScopeFeed)과 손으로 바꾸는 Mac. asked: 받은 번호 목록(null 이면 번호를 모르는 옛 Mac) */
function scope(own, { asked = [], sid = A, kind = 'room' } = {}) {
  const on = {}; const w = { asked, log: [], cursor: null, reads: [], down: false, sid };
  const watch = async () => { w.reads.push('watch'); if (w.down) throw fail('timeout'); return { ...(w.asked ? { asked: [...w.asked] } : {}), queued: w.queued || 0 }; };
  const history = async () => { w.reads.push('log'); return { entries: w.log.slice(-30), cursor: w.log.length > 30 ? w.log.length - 30 : null }; };
  const api = { watch, history, log: history, unwatch: async () => {}, ask: (...a) => w.send(...a), send: (...a) => w.send(...a) };
  const remote = { get mac() { return w.sid ? { sid: w.sid } : null; }, get picked() { return w.picked || null; }, macs: [{ sid: A }, { sid: B }], on: (k, fn) => { (on[k] ||= new Set()).add(fn); }, off: (k, fn) => on[k]?.delete(fn), room: api, solo: api };
  w.go = (next) => { w.sid = next; for (const fn of [...(on.macs || [])]) fn(); };
  w.feed = new ScopeFeed({ remote, scope: kind === 'room' ? { kind, roomId: 5 } : { kind, key: 'claude:k1' }, timers: { set: () => 1, clear() {} } });
  own.follow(w.feed); w.feed.start(); w.stop = watchUnsure({ draft: own, feed: w.feed, remote });
  w.end = () => { w.stop(); w.feed.stop(); };
  return w;
}
const NOTE = { id: 'c1', folder: 0, path: 'a.js', side: 'new', line: 3, text: '이름을 바꿔 주세요' };
const BODY = '변경 의견\n- a.js:3 이름을 바꿔 주세요';
const withNote = async () => { clearReviewNotes(); const p = await phone(); keepReviewNotes(p.room, 4, 'room:5'); addReviewComment('room:5', NOTE); return p; };
const flush = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };
const pass = async (ms) => { for (let left = ms; left > 0; left -= 500) { mock.timers.tick(500); await flush(); } };
/** AiParts.jsx run 의 차례: 적어 두고 → 보내고 → 못 보냈으면 bounced */
const send = async (own, feed, text, more = {}) => { const tag = own.asking({ body: text, typed: text, mac: A, ...more }); own.set('text', ''); try { await feed.send(text, null, tag); own.received(tag); return 'ok'; } catch (e) { return own.bounced(tag, { failed: e.message, failedCode: e.code }); } };

test('더한 것 2·중간 5·낮음 6: 보통 요청의 답만 끊기면 갔는지 알 때까지 보내는 중으로 두고, 받은 번호를 물어 정함', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date', 'setInterval'], now: Date.UTC(2026, 11, 24) });
  try {
    for (const got of [true, false]) {
      const own = new AiDraft('room:5'); const w = scope(own); await flush();
      let tag = '';
      w.send = async (_room, _text, o) => { tag = o.askId; throw fail('timeout'); };
      assert.equal(await send(own, w.feed, '계속'), 'wait');
      const shown = () => withFailed(w.feed.state.entries, own.failed, true).filter((e) => e.failed).map((e) => !!e.back);
      assert.deepEqual([shown(), own.unsure()], [[true], true], '아직 모름');
      if (got) { w.asked = [tag]; w.log = [{ id: 'm1', type: 'me', text: '계속', askId: tag, at: new Date().toISOString() }]; }
      const off = own.subscribe(() => { if (!own.unsure()) w.stop(); }); // 화면(useAiScope)은 정해지면 바로 그만 물음
      await pass(5000); off();
      assert.deepEqual(w.feed.state.entries.filter((e) => !e.local).map((e) => e.text), got ? ['계속'] : [], '간 말은 기록의 줄로 보임');
      assert.deepEqual([shown(), own.unsure()], [got ? [] : [false], false], got ? '간 것' : '가지 않은 것: 바로 ↻');
      const reads = w.reads.length; await pass(120e3); assert.equal(w.reads.length, reads, '정한 뒤에는 묻지 않음');
      w.end();
    }
  } finally { mock.timers.reset(); }
});

test('더한 것 2: 거절된 요청의 ↻ 는 바로 눌리고, 껐다 켠 뒤에도 막지 않음. 파일을 올리다 끊긴 것도 가지 않은 것', async () => {
  const p = await phone(); const own = aiDraft(p.room, 4, 'solo:claude:k1'); const w = scope(own, { kind: 'solo' }); await wait();
  w.send = async () => { throw fail('busy'); };
  assert.equal(await send(own, w.feed, '하나'), 'row');
  w.send = async () => { throw Object.assign(fail('timeout'), { file: 'a.pdf' }); };
  assert.equal(await send(own, w.feed, '둘'), 'row');
  assert.deepEqual([own.failed.map((e) => !!e.back), own.unsure()], [[false, false], false]);
  w.end();
  const again = aiDraft((await relaunch(p)).room, 4, 'solo:claude:k1');
  assert.deepEqual([again.failed.map((e) => [e.text, !!e.back]), again.unsure()], [[['하나', false], ['둘', false]], false]);
});

test('중간 3: 끝내 알 수 없으면 1분 안에 사람에게 맡기고, 그때까지 읽기는 몇 번뿐이며 겹치지 않음', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date', 'setInterval'], now: Date.UTC(2026, 11, 24) });
  try {
    const cases = { '번호를 모르는 옛 Mac': { asked: null }, '옛 Mac 에 보류된 요청이 남음': { asked: null, queued: 1 }, '기록 읽기가 계속 실패함': { asked: [], down: true } };
    for (const [name, o] of Object.entries(cases)) {
      const p = await withNote(); const own = aiDraft(p.room, 4, 'room:5'); const w = scope(own); Object.assign(w, o); w.feed.state.asked = o.asked; await flush();
      let done = null; own.sendNotes({ body: BODY, notes: ['c1'], mac: A }, async () => { throw fail('timeout'); }).then((v) => { done = v; });
      await flush(); w.reads.length = 0;
      await pass(55e3); assert.deepEqual([done, own.checking()], [null, true], `${name}: 아직 확인하는 중`);
      await pass(5e3); assert.deepEqual([done, own.checking(), own.unsure()], [false, false, false], name);
      const { length } = w.reads.filter((x) => x === 'watch'); assert.ok(length <= 5, `${name}: ${length}번`);
      await pass(300e3); assert.equal(w.reads.filter((x) => x === 'watch').length, length, `${name}: 그 뒤로는 읽지 않음`);
      w.end();
    }
    // 답이 오지 않는 읽기 위에 또 읽지 않음
    const own = new AiDraft('room:5'); const w = scope(own); await flush();
    w.send = async () => { throw fail('timeout'); }; let open = 0; let most = 0;
    w.feed.api.watch = async () => { open += 1; most = Math.max(most, open); await new Promise((r) => { setTimeout(r, 30e3); }); open -= 1; throw fail('timeout'); };
    await send(own, w.feed, '계속'); await pass(60e3);
    assert.deepEqual([most, own.failed.map((e) => !!e.back)], [1, [false]]);
    w.end();
  } finally { mock.timers.reset(); }
});

test('중간 3: Mac 이 꺼진 동안은 세지 않고, 다시 켜지면 처음부터 확인함', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date', 'setInterval'], now: Date.UTC(2026, 11, 24) });
  try {
    const own = new AiDraft('room:5'); const w = scope(own, { asked: null }); await flush();
    w.send = async () => { w.go(null); throw fail('offline'); };
    assert.equal(await send(own, w.feed, '계속'), 'wait');
    await pass(600e3); assert.equal(own.unsure(), true, '꺼져 있으면 정하지 않음');
    w.log = [{ id: 'm1', type: 'me', text: '계속', at: new Date(Date.now() - 600e3).toISOString() }];
    w.go(A); await flush(); await flush();
    assert.deepEqual([own.failed.length, own.unsure()], [0, false], '옛 Mac 도 기록에 있으면 바로 앎');
    w.end();
  } finally { mock.timers.reset(); }
});

test('중간 3: 직접 고른 다른 Mac 을 보고 있거나 의견을 모두 지웠으면 [보내기]를 막지 않고, 지운 글은 기기에도 남지 않음', async () => {
  let p = await withNote(); let own = aiDraft(p.room, 4, 'room:5'); let w = scope(own, { asked: null }); await wait();
  const lose = () => own.sendNotes({ body: BODY, notes: ['c1'], mac: A }, async () => { throw fail('offline'); });
  let went = null; lose().then((v) => { went = v; }); await wait();
  assert.equal(own.checking(), true);
  w.go(B); await wait();
  assert.deepEqual([own.checking(), went], [true, null], '저절로 바뀌었으면 보낸 Mac 이 받았을 수 있어 1분은 기다림(resend-mac.test.mjs)');
  w.go(A); await wait(); w.picked = B; w.go(B); await wait();
  assert.deepEqual([own.checking(), went, reviewComments('room:5').length], [false, false, 1], '직접 고른 다른 Mac');
  w.end();

  p = await withNote(); own = aiDraft(p.room, 4, 'room:5'); w = scope(own, { asked: null }); await wait();
  went = 'x'; lose().then((v) => { went = v; }); await wait();
  setReviewComments('room:5', []); own.pruneNotes(reviewComments('room:5')); await wait();
  assert.deepEqual([own.checking(), went], [false, null], '모두 지움: 실패라고 알리지도, 시트를 닫지도 않음');
  addReviewComment('room:5', { ...NOTE, id: 'c9', text: '새 의견' }); own.pruneNotes(reviewComments('room:5'));
  assert.equal(own.checking(), false);
  w.end();
  await p.room.drafts.flush();
  assert.deepEqual((await relaunch(p)).room.drafts.kept((_s, v) => !!v.asks), []);
  assert.match(readFileSync(new URL('../src/ui/AiParts.jsx', import.meta.url), 'utf8'), /useEffect\(\(\) => \{ draft\.pruneNotes\(notes\); \}, \[draft, notes\]\);/);
});

test('낮음 1: 끊긴 사이 기록이 한 쪽 넘게 쌓였으면 새 쪽부터 다시 보여, 사이의 줄이 빠지지 않고 위로 이어 볼 수 있음', async () => {
  const own = new AiDraft('room:5'); const w = scope(own);
  const say = (i) => ({ id: `e${i}`, type: 'ai', text: `답 ${i}`, at: new Date(i * 1000).toISOString() });
  w.log = Array.from({ length: 3 }, (_, i) => say(i)); await wait(); await w.feed.load();
  assert.deepEqual([w.feed.state.entries.length, w.feed.state.cursor], [3, null]);
  w.send = async () => { throw fail('busy'); }; await send(own, w.feed, '못 간 말');
  w.log = Array.from({ length: 40 }, (_, i) => say(i)); await w.feed.load();
  assert.deepEqual([w.feed.state.entries.filter((e) => !e.local).map((e) => e.id).slice(0, 2), w.feed.state.cursor, w.feed.state.entries.filter((e) => e.local).length], [['e10', 'e11'], 10, 1], '보내지 못한 줄은 그대로');
  w.log.push(say(40)); await w.feed.load();
  assert.deepEqual([w.feed.state.entries.filter((e) => !e.local).length, w.feed.state.cursor], [31, 10], '이어지면 전처럼 더하기만 함');
  w.end();
});

test('낮음 2·3: 번호로 정하는 Mac 은 같은 말을 두 번 보내도 둘째가 사라지지 않고 시계가 달라도 앎. 옛 Mac 은 시계 차이를 빼고 봄', async () => {
  const late = (ms) => new Date(Date.now() - ms).toISOString();
  for (const asked of [[], null]) {
    const own = new AiDraft('room:5'); const w = scope(own, { asked }); await wait(); let first = '';
    w.send = async (_r, _t, o) => { first = o.askId; w.queued = 1; return { queued: true }; };
    assert.equal(await send(own, w.feed, '계속'), 'ok');
    w.send = async () => { throw fail('offline'); };
    assert.equal(await send(own, w.feed, '계속'), 'wait');
    if (asked) w.asked = [first];
    w.queued = 0; w.log = [{ id: 'q1', type: 'me', text: '계속', at: late(0), ...(asked ? { askId: first } : {}) }];
    w.feed.on.entry({ scope: { kind: 'room', roomId: 5 }, entry: w.log[0] }); await w.feed.load();
    assert.deepEqual(own.failed.map((e) => e.text), ['계속'], '둘째 줄은 남음');
    w.end();
  }
  const own = new AiDraft('room:5'); const w = scope(own, { asked: null }); await wait();
  w.send = async () => { throw fail('offline'); }; await send(own, w.feed, '시계가 늦은 Mac');
  w.feed.api.watch = async () => ({ extra: { at: Date.now() - 60e3 } });
  w.log = [{ id: 'm1', type: 'me', text: '시계가 늦은 Mac', at: late(60e3) }]; await w.feed.load();
  assert.deepEqual(own.failed, []);
  w.end();
});

test('낮음 5: 끊긴 바로 뒤에 읽어 없는 것은 아직 가지 않았다고 보지 않음', async () => {
  const own = new AiDraft('room:5'); const w = scope(own); await wait();
  w.send = async () => { throw fail('offline'); };
  await send(own, w.feed, '계속'); await wait(); await w.feed.load();
  assert.equal(own.failed[0].back, true);
  w.end();
});

// ---------- 알림이 바꾼 Mac

test('중간 4: 알림으로 연 다른 Mac 의 작업에서 보내고 바로 나와도 요청은 그 Mac 으로 가고, 사람이 직접 Mac 을 바꾸면 멈춤', async () => {
  for (const how of ['return', 'push', 'pick', 'off']) {
    const m = link({ two: true }); m.remote.pickMac(A); m.remote.pickMac(B, { keep: false });
    const go = m.remote.solo.send('claude:kb', '고쳐 줘').then(() => 'ok', (e) => e.code); await wait();
    assert.equal(m.ops().at(-1).op, 'consent.preflight');
    if (how === 'return' || how === 'off') m.remote.returnMac(); else if (how === 'push') m.remote.pickMac(A, { keep: false }); else m.remote.pickMac(A);
    assert.equal(m.remote.mac.sid, A, '화면은 바로 고른 Mac 으로');
    if (how === 'off') { macs(m.remote, true, false); assert.notEqual(await go, 'ok'); assert.deepEqual(m.sends(), [], '그 Mac 이 꺼지면 다른 Mac 으로 가지 않음'); continue; }
    await m.reply('consent.preflight', { provider: 'claude' });
    if (how === 'pick') { assert.deepEqual([await go, m.sends()], ['consent_changed', []]); continue; }
    assert.deepEqual(m.sends(), [['2', 'claude:kb', '고쳐 줘']], how);
    await m.reply('solo.send', { queued: true }); assert.equal(await go, 'ok');
  }
});

test('중간 4: 돌아온 뒤 로그아웃하거나 다른 계정이 되면 기다리던 요청은 가지 않음', async () => {
  let me = ME; const sent = []; const open = [];
  const remote = new RemoteAi({ send: (m) => sent.push(m), me: () => me, timeoutMs: 3e3, authorizeAi: () => new Promise((ok) => { open.push(ok); }) });
  macs(remote, true, true); remote.pickMac(B, { keep: false });
  const go = remote.solo.send('claude:kb', '고쳐 줘').then(() => 'ok', (e) => e.code); await wait();
  const x = sent.at(-1); const s = sealSigned({ t: 'result', re: x.id, ok: true, value: { provider: 'claude' } }, ME, { dir: 'm2p', from: 'dev-2' });
  remote.onMessage({ type: 'remote', id: s.id, fromSid: B, body: s.body }); await wait();
  remote.returnMac(); me = { ...ME, userId: 9 }; open[0](true);
  assert.deepEqual([await go, sent.length], ['consent_changed', 1]);
});

test('화면: Mac 이 꺼져 있어도 보내지 못한 작업은 흐린 지난 목록 밖에 있어 누르면 열림', () => {
  const home = readFileSync(new URL('../src/ui/HomeAi.jsx', import.meta.url), 'utf8');
  const at = home.indexOf("offline && unsent.length ? <TaskList title={t('mobile.aiHome.onPhone')} rows={unsent} onOpen={openTask}");
  assert.ok(at > 0 && at < home.indexOf('className="task-offline"'));
  assert.match(home, /useEffect\(\(\) => \{ if \(rows\) taskListed\(room, room\.user\?\.id, rows\.map\(\(r\) => r\.key\)\); \}, \[room, rows\]\);/);
});

test('화면: 확인하는 동안은 보내는 중 모습이고, 닫은 의견 시트의 늦은 실패는 의견이라고 밝혀 알림', () => {
  const read = (f) => readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8');
  assert.match(read('AiParts.jsx'), /const asking = !!e\.back && !offline;/);
  assert.match(read('AiParts.jsx'), /useEffect\(\(\) => \(unsure \? watchUnsure\(\{ draft, feed \}\) : undefined\), \[unsure, draft, feed\]\);/);
  assert.match(read('Review.jsx'), /if \(alive\.current\) throw e;/);
});
