// 답을 놓친 요청을 다시 보낼 때 어느 Mac 으로 언제 가는지(6b 검토의 남은 것): 보냈던 Mac 이 켜져 있으면 그 Mac 으로,
// 꺼져 있으면 저절로 다른 Mac 을 보게 됐어도 1분은 확인한 뒤에 ↻ 를 열어요. 진짜 RemoteAi·ScopeFeed·DraftStore 에 흉내 낸 Mac 을 붙여요.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { e2ee, openSigned, sealSigned } from '../../app/core/index.mjs';
import { RemoteAi } from '../src/bridge/remote.js';
import { DraftStore } from '../src/bridge/draftStore.js';
import { ScopeFeed } from '../src/ui/aiFeed.js';
import { aiDraft, onUnsent, takeHandoff, taskListed, unsentTasks, watchUnsure, withFailed } from '../src/ui/aiDraft.js';
import { startTask } from '../src/ui/startTask.js';
import { keepReviewNotes } from '../src/ui/reviewNotes.js';
import { addReviewComment, clearReviewNotes, reviewComments } from '../../app/src/lib/review.js';
import { memoryBackends } from './support/fakes.mjs';

const ME = { userId: 4, ...e2ee.generateKeyPair(), ...e2ee.generateSignKeyPair() };
const [A, B] = ['1'.repeat(24), '2'.repeat(24)];
const fail = (code) => Object.assign(new Error('안 됨'), { code });
const turn = async () => { for (let i = 0; i < 4; i += 1) await new Promise((r) => { setImmediate(r); }); };
const pass = async (ms) => { const step = ms <= 5000 ? 20 : 250; for (let left = ms; left > 0; left -= step) { mock.timers.tick(Math.min(step, left)); await turn(); } };
const it = (name, fn) => test(name, async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.UTC(2026, 11, 24) }); clearReviewNotes();
  try { await fn(); } finally { mock.timers.reset(); }
});

/** 흉내 낸 Mac. numbered: 받은 번호를 알려 주고 두 번 일하지 않는 새 Mac. ran: 일한 글 · slow: 기록 답이 늦는 시간 · mute: 기록을 읽지 못함 · silent: 기록에 답이 없음 · reads: 기록을 읽어 간 수 · tells: 받은 말을 답보다 먼저 알려 줌 */
const mac = (sid, more = {}) => ({ sid, on: true, numbered: true, ran: [], ids: [], log: [], keys: new Set(), files: 0, refuse: '', slow: 0, reads: 0, tells: false, epoch: 0, ...more });
async function answer(m, { op, args }) {
  if (op === 'consent.preflight') return { provider: 'claude' };
  if (op === 'solo.start') { const key = `claude:k${m.keys.size + 1}`; m.keys.add(key); return { key }; }
  if (op === 'room.watch' || op === 'solo.watch') return { live: null, queued: 0, ...(m.numbered ? { asked: [...m.ids] } : {}) };
  if (op === 'room.log' || op === 'solo.history') {
    m.reads += 1; if (m.mute) throw fail('timeout'); if (m.silent) await new Promise(() => {});
    const v = { entries: structuredClone(m.log.slice(-30)), cursor: null }; if (m.slow) await new Promise((r) => { setTimeout(r, m.slow); });
    return v;
  }
  if (op === 'room.file') { m.files += 1; return { id: 'f'.repeat(22) }; }
  if (op === 'room.ask' || op === 'solo.send') {
    if (args.key && !m.keys.has(args.key)) throw fail('task_gone');
    if (m.refuse) throw fail(m.refuse);
    if (m.numbered && m.ids.includes(args.askId)) return { queued: true, known: true };
    m.ran.push(args.text); m.ids.push(args.askId);
    m.log.push({ id: `${m.sid[0]}-${m.log.length}`, type: 'me', text: args.text, at: new Date().toISOString(), ...(m.numbered ? { askId: args.askId } : {}) });
    if (m.tells) m.tell?.(m.log.at(-1));
    return { queued: true };
  }
  return {};
}
/** 폰: 화면(AiParts.jsx 의 useAiScope·AiComposer)이 부르는 차례 그대로 */
async function phone(list, backends = memoryBackends()) {
  const p = { list, lose: 0, eat: 0, asks: [] };
  const remote = new RemoteAi({ me: () => ME, timeoutMs: 30e3, authorizeAi: () => true, send: (m) => {
    const to = list.find((x) => x.sid === m.toSid); const x = openSigned(m.body, ME, { id: m.id, dir: 'p2m' }).value; const { epoch } = to;
    const ask = x.op === 'room.ask' || x.op === 'solo.send';
    if (ask) p.asks.push([to.sid === A ? 'A' : 'B', x.args.text, x.args.askId]);
    setTimeout(async () => {
      if (!to.on) { remote.onMessage({ type: 'remote_error', id: m.id, code: 'offline' }); return; }
      if (ask && p.eat > 0) { p.eat -= 1; return; } // 지시가 Mac 에 닿기 전에 없어짐
      let r; try { r = { ok: true, value: await answer(to, x) }; } catch (e) { r = { ok: false, error: { code: e.code, message: e.message } }; }
      if (ask && p.lose > 0) { p.lose -= 1; return; }
      setTimeout(() => { if (!to.on || to.epoch !== epoch) return; const s = sealSigned({ t: 'result', re: m.id, ...r }, ME, { dir: 'm2p', from: `dev-${to.sid[0]}` }); remote.onMessage({ type: 'remote', id: s.id, fromSid: to.sid, body: s.body }); }, 20);
    }, 20);
    return true;
  } });
  const status = () => remote.onMessage({ type: 'mac_status', macs: list.map((x, i) => ({ sid: x.sid, device: x.sid === A ? 'MacBook' : 'iMac', online: x.on, lastSeen: `2026-12-22T0${3 - i}:00:00Z` })) });
  for (const x of list) x.tell = (entry) => setTimeout(() => { if (!x.on) return; const s = sealSigned({ t: 'event', ev: 'entry', scope: { kind: 'room', roomId: 5 }, entry }, ME, { dir: 'm2p', from: `dev-${x.sid[0]}` }); remote.onMessage({ type: 'remote', id: s.id, fromSid: x.sid, body: s.body }); }, 10);
  p.off = (x) => { x.on = false; x.epoch += 1; status(); };
  p.on = (x) => { x.on = true; status(); };
  const drafts = new DraftStore({ backend: backends.open('u4'), key: new Uint8Array(32).fill(7), userId: 4 });
  await drafts.open(); status();
  Object.assign(p, { remote, backends, room: { epoch: 1, user: { id: 4 }, drafts, remote } });
  p.open = (key) => {
    const own = aiDraft(p.room, 4, key); keepReviewNotes(p.room, 4, key);
    const feed = new ScopeFeed({ remote, room: { on() {}, off() {} }, scope: key.startsWith('solo:') ? { kind: 'solo', key: key.slice(5) } : { kind: 'room', roomId: 5 } });
    own.follow(feed); let stop = null; p.away = []; feed.onAway = (sid) => p.away.push(sid === A ? 'A' : 'B');
    const look = () => { if (own.unsure() && !stop) stop = watchUnsure({ draft: own, feed, remote }); else if (!own.unsure() && stop) { stop(); stop = null; } };
    const unsub = own.subscribe(look); feed.start(); look();
    p.view = { own, feed, end: () => { unsub(); stop?.(); feed.stop(); } };
    return p.view;
  };
  const run = async ({ own, feed }, c, tag) => {
    try { await feed.send(c.body, null, tag); own.received(tag); return 'sent'; } catch (e) { const at = own.bounced(tag, { failed: e.message, failedCode: e.code }); own.attach.links.set(tag, { ...c, tag }); return at; }
  };
  p.say = (body) => { const c = { body, typed: body, list: [], img: null }; return run(p.view, c, p.view.own.asking({ ...c, mac: remote.mac.sid })); };
  /** 줄의 ↻. 눌리지 않으면 'no' */
  p.again = (i = 0) => {
    const { own, feed } = p.view; const e = own.failed[i]; if (!e || e.back || !remote.mac) return Promise.resolve('no');
    const c = own.attach.links.get(e.tag); feed.dropTag(c.tag); own.dropTag(c.tag);
    return run(p.view, c, own.asking({ ...c, mac: remote.mac.sid }));
  };
  p.rows = () => p.view.own.failed.map((e) => [e.text, e.back ? '확인 중' : '↻']);
  p.relaunch = async () => { p.view?.end(); await drafts.flush(); drafts.stop(); return phone(list, backends); };
  return p;
}
const names = (p) => p.asks.map((x) => x[0]).join('');
/** 채널에서 A 가 요청을 받은 바로 뒤 꺼져 저절로 B 를 보게 됨 */
async function lostOnA(a = mac(A), b = mac(B)) {
  const p = await phone([a, b]); p.open('room:5'); await pass(200);
  assert.equal(p.remote.mac.sid, A);
  p.lose = 1; void p.say('배포해 줘'); await pass(100); assert.deepEqual(a.ran, ['배포해 줘']);
  p.off(a); assert.equal(p.remote.mac.sid, B, '저절로 바뀜');
  return { a, b, p };
}

// ---------- ↻ 가 가는 Mac 과 열리는 때

it('중간 1: 보낸 Mac 이 꺼져 저절로 다른 Mac 을 보게 되면 1분은 확인 중이고, 그 뒤 ↻ 가 열려 지금 보는 Mac 으로 감', async () => {
  const { a, b, p } = await lostOnA();
  await pass(30e3); assert.deepEqual(p.rows(), [['배포해 줘', '확인 중']]);
  await pass(50e3); assert.deepEqual([p.rows(), await p.again()], [[['배포해 줘', '확인 중']], 'no'], '아직 누를 수 없음');
  await pass(15e3); assert.deepEqual(p.rows(), [['배포해 줘', '↻']]);
  void p.again(); await pass(500);
  assert.deepEqual([names(p), a.ran.length, b.ran.length, p.rows()], ['AB', 1, 1, []]);
});

it('중간 1: 1분 안에 보낸 Mac 이 돌아오면 그 Mac 에 물어 줄이 정리되고 다른 Mac 은 일하지 않음', async () => {
  const { a, b, p } = await lostOnA(); await pass(45e3);
  p.on(a); assert.equal(p.remote.mac.sid, A); await pass(6e3);
  assert.deepEqual([p.rows(), a.ran.length, b.ran.length], [[], 1, 0]);
});

it('중간 1: 다른 Mac 을 보고 있어도 보냈던 Mac 이 켜져 있으면 ↻ 는 그 Mac 으로 같은 번호로 가서 두 번 일하지 않음', async () => {
  const { a, b, p } = await lostOnA(); await pass(95e3); assert.deepEqual(p.rows(), [['배포해 줘', '↻']]);
  p.remote.pickMac(B); p.on(a); assert.equal(p.remote.mac.sid, B); await pass(200);
  void p.again(); await pass(500);
  assert.deepEqual([names(p), p.asks[0][2] === p.asks[1][2], a.ran.length, b.ran.length, p.rows()], ['AA', true, 1, 0, []]);
});

it('중간 1: 사람이 직접 다른 Mac 을 골랐으면 보냈던 Mac 이 꺼져 있을 때 바로 열고, 알림이 잠깐 바꾼 Mac 이면 확인을 기다림', async () => {
  for (const [keep, seen] of [[true, '↻'], [false, '확인 중']]) {
    const a = mac(A); const p = await phone([a, mac(B)]); p.open('room:5'); await pass(200);
    p.lose = 1; void p.say('배포해 줘'); await pass(100); p.remote.pickMac(B, { keep }); p.off(a); await pass(35e3);
    assert.deepEqual(p.rows(), [['배포해 줘', seen]], `keep ${keep}`); p.view.end();
  }
});

it('거절된 것은 가지 않은 것: 저절로 바뀌었으면 고른 적 없는 Mac 이 아니라 보냈던 Mac 으로, 직접 고른 Mac 이 있으면 그 Mac 으로', async () => {
  for (const [how, to] of [['auto', 'AA'], ['pick', 'AB']]) {
    const a = mac(A, { refuse: 'busy' }); const p = await phone([a, mac(B)]); p.open('room:5'); await pass(200);
    void p.say('배포해 줘'); await pass(200); assert.deepEqual(p.rows(), [['배포해 줘', '↻']]);
    a.refuse = ''; if (how === 'pick') p.remote.pickMac(B); else p.remote.pickMac(B, { keep: false });
    await pass(200); void p.again(); await pass(500);
    assert.deepEqual([names(p), p.rows()], [to, []], how); p.view.end();
  }
});

it('중간 1: 다른 Mac 이 거절하면 처음 받았을지 모르는 Mac 을 잊지 않아, 돌아온 뒤 ↻ 는 그 Mac 으로 감', async () => {
  const b = mac(B, { refuse: 'busy' }); const { a, p } = await lostOnA(mac(A, { numbered: true }), b);
  await pass(95e3); void p.again(); await pass(500); assert.deepEqual([names(p), p.rows()], ['AB', [['배포해 줘', '↻']]]);
  p.remote.pickMac(B); p.on(a); await pass(200); void p.again(); await pass(500);
  assert.deepEqual([names(p), a.ran.length, p.rows()], ['ABA', 1, []]);
});

it('중간 1: 앱을 껐다 켠 뒤에도 같은 규칙(보냈던 Mac 이 남음)', async () => {
  const first = await lostOnA(); await pass(35e3);
  const p = await first.p.relaunch(); p.open('room:5'); await pass(500);
  assert.equal(p.remote.mac.sid, B); p.remote.pickMac(B); await pass(5e3); p.on(first.a); await pass(200);
  void p.again(); await pass(500);
  assert.deepEqual([names(p), first.a.ran.length, first.b.ran.length], ['A', 1, 0]);
});

it('중간 1: 변경 의견의 [보내기]도 같은 규칙(확인하는 1분은 막고, 보냈던 Mac 이 켜져 있으면 그 Mac 으로)', async () => {
  for (const back of [false, true]) {
    clearReviewNotes(); const [a, b] = [mac(A), mac(B)]; const p = await phone([a, b]); const { own, feed } = p.open('room:5'); await pass(200);
    addReviewComment('room:5', { id: 'c1', folder: 0, path: 'a.js', side: 'new', line: 3, text: '이름을 바꿔 주세요' });
    const press = () => own.sendNotes({ body: '의견', notes: ['c1'], mac: p.remote.mac.sid }, (tag) => feed.send('의견', undefined, tag));
    p.lose = 1; let went = null; void press().then((v) => { went = v; }); await pass(100); p.off(a);
    await pass(80e3); assert.deepEqual([went, own.checking()], [null, true], '1분은 확인 중');
    await pass(15e3); assert.deepEqual([went, own.checking(), reviewComments('room:5').length], [false, false, 1]);
    if (back) { p.remote.pickMac(B); p.on(a); await pass(200); }
    void press(); await pass(500);
    assert.deepEqual([names(p), a.ran.length, b.ran.length, reviewComments('room:5').length], back ? ['AA', 1, 0, 0] : ['AB', 1, 1, 0]); p.view.end();
  }
});

it('보낼 Mac 을 정한 요청(to)은 그 Mac 이 꺼지면 다른 Mac 으로 가지 않고, 붙인 파일도 그 Mac 에 올림', async () => {
  const [a, b] = [mac(A), mac(B)]; const p = await phone([a, b]); p.remote.pickMac(B); await pass(50); p.remote.filePaceMs = 0;
  const file = { name: 'a.txt', blob: new Blob(['글']), image: false };
  const go = p.remote.room.ask(5, '이 파일', { files: [file], askId: 'n1', to: A }).then(() => 'ok', (e) => e.code); await pass(2e3);
  assert.deepEqual([await go, a.files, b.files, a.ran, b.ran], ['ok', 1, 0, ['이 파일'], []]);
  p.off(a); const no = p.remote.room.ask(5, '둘', { to: A }).then(() => 'ok', (e) => e.code); await pass(200);
  assert.deepEqual([await no, b.ran], ['offline', []]);
  const parts = readFileSync(new URL('../src/ui/AiParts.jsx', import.meta.url), 'utf8');
  assert.match(parts, /uploadMemo\(store\.memo, draft\.macOf\(tag\) \|\| macSid\)/, '받은 첨부 번호는 그 요청이 가는 Mac 의 것만');
});

it('보낼 Mac 을 정한 요청도 기다리는 사이 다른 계정이 되면 가지 않음', async () => {
  const [a, b] = [mac(A), mac(B)]; const p = await phone([a, b]); p.remote.pickMac(B); await pass(50);
  let who = ME; p.remote.meFn = () => who; p.remote.authorizeAi = async () => { who = { ...ME, userId: 9 }; return true; };
  const go = p.remote.room.ask(5, '글', { to: A }).then(() => 'ok', (e) => e.code); await pass(500);
  assert.deepEqual([await go, a.ran, b.ran], ['consent_changed', [], []]);
});

// ---------- 갔는지 알아보기

it('낮음 1: 옛 Mac 이 받은 뒤 새 판으로 업데이트돼도 기록의 글로 알아봐 ↻ 가 열리지 않음(채널·새 작업의 첫 요청)', async () => {
  for (const what of ['room', 'first']) {
    const a = mac(A, { numbered: false }); const p = await phone([a]); let key = 'room:5';
    if (what === 'room') { p.open(key); await pass(200); }
    p.lose = 1;
    if (what === 'room') void p.say('계속');
    else {
      const from = aiDraft(p.room, 4, 'new'); from.set('text', '계속');
      void startTask({ room: p.room, remote: p.remote, sid: A, from, ai: 'claude', create: () => p.remote.solo.start('claude', ''), c: { body: '계속', typed: '계속', list: [], img: null }, why: (e) => e.message }); key = 'solo:claude:k1';
    }
    await pass(300); assert.deepEqual(a.ran, ['계속']);
    p.off(a); a.numbered = true; a.ids = []; await pass(35e3); p.on(a); if (what === 'first') p.open(key);
    await pass(40e3);
    assert.deepEqual([p.rows(), p.view.feed.state.entries.map((e) => e.text), a.ran.length], [[], ['계속'], 1], what); p.view.end();
  }
});

it('낮음 1: 번호를 몰랐던 지시가 가지 않았으면, 업데이트된 Mac 의 기록까지 읽고 곧 ↻ 를 염', async () => {
  const a = mac(A, { numbered: false }); const p = await phone([a]); p.open('room:5'); await pass(200);
  const real = a.ran; a.refuse = ''; p.lose = 1; a.on = false; void p.say('계속'); await pass(100); p.off(a); a.numbered = true;
  await pass(5e3); p.on(a); await pass(6e3);
  assert.deepEqual([p.rows(), real.length], [[['계속', '↻']], 0]);
});

it('낮음 4: 같은 번호로 다시 보내도 처음 보낸 때를 남겨, 처음 받은 옛 Mac 의 기록을 알아봄', async () => {
  const { a, b, p } = await lostOnA(mac(A, { numbered: false }), mac(B, { refuse: 'busy' }));
  await pass(95e3); void p.again(); await pass(500); assert.deepEqual([names(p), p.rows().length], ['AB', 1]);
  p.on(a); await pass(6e3);
  assert.deepEqual([p.rows(), a.ran.length, b.ran.length], [[], 1, 0]);
});

it('낮음 6: 번호를 모르는 옛 Mac 도 놓친 지 1분이 넘었고 기록을 다 읽었으면 다시 기다리지 않음(다시 열 때·자꾸 끊길 때)', async () => {
  for (const how of ['reopen', 'cuts']) {
    const a = mac(A, { numbered: false }); const p = await phone([a]); p.open('room:5'); await pass(200);
    a.on = false; void p.say('계속'); await pass(100); p.off(a); await pass(1e3); p.on(a); await pass(500);
    assert.deepEqual(p.rows(), [['계속', '확인 중']]);
    if (how === 'reopen') { p.view.end(); mock.timers.tick(3600e3); p.open('room:5'); await pass(500); }
    else for (let i = 0; i < 3; i += 1) { p.off(a); await pass(1e3); p.on(a); await pass(40e3); }
    assert.deepEqual(p.rows(), [['계속', '↻']], how); p.view.end();
  }
});

// ---------- 답을 놓친 글은 입력칸으로 돌아오지 않음(새 번호로 두 번 가지 않게)

const OLD_LINE = { id: '1-old', type: 'me', text: '앞의 말', at: new Date(Date.UTC(2026, 11, 23)).toISOString(), askId: 'old' };

it('화면을 열자마자 보내 기록이 늦게 와도 방금 보낸 말이 한 번도 사라지지 않고, 답을 놓쳐도 입력칸으로 돌아오지 않음', async () => {
  for (const slow of [0, 800]) {
    const a = mac(A, { slow, tells: true, log: [OLD_LINE] }); const p = await phone([a]); const { own, feed } = p.open('room:5'); await pass(100);
    const gone = []; let said = false; const off = feed.subscribe((s) => { if (said && !s.entries.some((e) => e.text === '배포해 줘')) gone.push(s.entries.map((e) => e.text)); });
    p.lose = 1; const went = p.say('배포해 줘'); said = true; await pass(2e3);
    assert.deepEqual([gone, feed.state.entries.map((e) => e.text)], [[], ['앞의 말', '배포해 줘']], `기록이 ${slow}ms 늦음: 사라지지 않고 차례도 맞음`);
    await pass(40e3); off();
    assert.deepEqual([await went, own.state.text, p.rows(), gone, a.ran.length], ['sent', '', [], [], 1]); p.view.end();
  }
});

it('끊긴 사이 한 쪽 넘게 쌓였으면 새 쪽부터 보이되, 다시 읽는 사이에 온 말은 끝에 남음', async () => {
  const a = mac(A, { tells: true, log: [OLD_LINE] }); const p = await phone([a]); const { feed } = p.open('room:5'); await pass(200);
  a.log = Array.from({ length: 30 }, (_, i) => ({ id: `n${i}`, type: 'me', text: `새 말 ${i}`, at: new Date(Date.now() + i).toISOString(), askId: `n${i}` })); a.slow = 500;
  p.off(a); await pass(100); p.on(a); await pass(200); void p.say('배포해 줘'); await pass(3e3);
  const texts = feed.state.entries.map((e) => e.text);
  assert.deepEqual([texts.includes('앞의 말'), texts.length, texts.at(-1), texts.at(-2)], [false, 31, '배포해 줘', '새 말 29']);
});

it('보낸 뒤 다른 Mac 을 골라 그 기록이 보여도, Mac 이 받은 것을 본 말이면 답을 놓쳐도 갔다고 앎', async () => {
  const [a, b] = [mac(A, { tells: true }), mac(B, { log: [{ ...OLD_LINE, id: '2-old', text: 'B 의 앞말' }] })]; const p = await phone([a, b]); p.remote.pickMac(A); const { own } = p.open('room:5'); await pass(200);
  p.lose = 1; const went = p.say('배포해 줘'); await pass(3e3); p.remote.pickMac(B); await pass(40e3);
  assert.deepEqual([await went, own.state.text, p.rows(), a.ran.length, b.ran.length], ['sent', '', [], 1, 0]);
});

it('줄이 없어진 뒤 답을 놓치면 번호를 지닌 채 확인 중 줄로 두고, 쓰던 글은 건드리지 않음. 거절된 것만 입력칸으로', async () => {
  for (const typed of ['', '새로 쓰던 글']) {
    const a = mac(A); const p = await phone([a]); const { own } = p.open('room:5'); await pass(200);
    const ask = () => { const tag = own.asking({ body: '배포해 줘', typed: '배포해 줘', list: [], img: null, mac: A }); own.set('text', typed); return tag; };
    const tag = ask();
    assert.deepEqual([own.bounced(tag, { failed: '답 없음', failedCode: 'timeout' }), own.state.text, p.rows(), own.failed[0].tag === tag, own.unsure()], ['wait', typed, [['배포해 줘', '확인 중']], true, true], '확인 중');
    await pass(6e3); assert.deepEqual(p.rows(), [['배포해 줘', '↻']], '가지 않은 것을 확인하면 ↻');
    own.drop(own.failed[0].id);
    assert.deepEqual([own.bounced(ask(), { failed: '바쁨', failedCode: 'busy' }), own.state.text, p.rows()], typed ? ['row', typed, [['배포해 줘', '↻']]] : ['composer', '배포해 줘', []], '거절');
    if (own.failed[0]) own.drop(own.failed[0].id);
    assert.equal(own.bounced(ask(), { failed: '파일', failedCode: 'timeout', file: 'a.png' }), typed ? 'row' : 'composer', '파일을 올리다 끊긴 것은 지시를 보내지 않은 것'); p.view.end();
  }
  assert.match(readFileSync(new URL('../src/ui/AiParts.jsx', import.meta.url), 'utf8'), /draft\.bounced\(tag, \{[^}]*file: e\??\.file/, '화면이 파일에서 끊긴 것을 알려 줌');
});

// ---------- 번호를 모르는 옛 Mac 으로 다시 갈 때는 기록과 견준 뒤

/** 옛 Mac 둘. A 에 보내고 답을 놓친 뒤 B 를 직접 고름. eat: A 에 닿기 전에 없어짐 · mute: A 의 기록을 읽지 못함 */
async function lostOnOld({ eat = false, mute = false, numbered = false } = {}) {
  const [a, b] = [mac(A, { numbered, mute }), mac(B, { numbered: false })]; const p = await phone([a, b]); p.remote.pickMac(A); p.open('room:5'); await pass(200);
  if (eat) p.eat = 1; else p.lose = 1;
  void p.say('배포해 줘'); await pass(100); p.off(a); await pass(200); p.remote.pickMac(B); p.on(a);
  for (let i = 0; i < 100 && !p.view.own.unsure(); i += 1) await pass(400); // 답을 놓친 것을 폰이 알 때까지
  return { a, b, p };
}
it('보냈던 Mac 이 켜져 있는 옛 Mac 이면 다른 Mac 을 직접 골랐어도 바로 열지 않고, 그 Mac 의 기록에 있으면 줄이 정리됨', async () => {
  const { a, b, p } = await lostOnOld(); await pass(6e3);
  assert.deepEqual([p.remote.mac.sid, p.rows(), a.ran.length, b.ran.length], [B, [], 1, 0]);
});
it('그 옛 Mac 의 기록에 없거나 읽을 수 없으면 1분 뒤에 열리고, ↻ 는 그 Mac 으로 감', async () => {
  for (const how of ['eat', 'mute']) {
    const { a, b, p } = await lostOnOld({ [how]: true });
    await pass(50e3); assert.deepEqual(p.rows(), [['배포해 줘', '확인 중']], how);
    await pass(15e3); assert.deepEqual(p.rows(), [['배포해 줘', '↻']], how);
    void p.again(); await pass(500);
    assert.deepEqual([names(p), a.ran.length, b.ran.length, p.rows()], ['AA', how === 'eat' ? 1 : 2, 0, []], how); p.view.end();
  }
});
it('↻ 를 누른 때 그 옛 Mac 의 기록을 읽을 수 있게 됐으면 한 번 더 견줘, 이미 받은 것은 다시 보내지 않음', async () => {
  const { a, p } = await lostOnOld({ mute: true }); await pass(65e3); assert.deepEqual(p.rows(), [['배포해 줘', '↻']]);
  a.mute = false; void p.again(); await pass(1e3);
  assert.deepEqual([names(p), a.ran.length, p.rows(), p.view.feed.state.entries.filter((e) => e.local).length], ['A', 1, [], 0]);
});
it('그 옛 Mac 의 기록을 기다리는 사이 로그아웃하거나 계정을 바꾸면 이어서 보내지 않음', async () => {
  const { a, b, p } = await lostOnOld({ eat: true }); await pass(65e3); assert.deepEqual(p.rows(), [['배포해 줘', '↻']]);
  a.slow = 2e3; void p.again(); await pass(500); p.room.epoch = 2; p.room.user = { id: 9 }; await pass(5e3);
  assert.deepEqual([names(p), a.ran, b.ran], ['A', [], []]);
});
it('보냈던 Mac 이 번호를 아는 새 Mac 이면 기록을 한 번만 보고, 받지 않았거나 읽을 수 없으면 기다리지 않고 열림. 꺼져 있으면 바로 열림', async () => {
  for (const [how, seen, went, ran] of [['', [], 'A', 1], ['eat', [['배포해 줘', '↻']], 'AA', 1], ['mute', [['배포해 줘', '↻']], 'AA', 1]]) {
    const { a, b, p } = await lostOnOld({ numbered: true, [how]: true }); await pass(1e3); // 답을 놓친 바로 뒤
    assert.deepEqual(p.rows(), seen, how); const { reads } = a; await pass(40e3); assert.equal(a.reads, reads, '한 번만');
    void p.again(); await pass(500); assert.deepEqual([names(p), a.ran.length, b.ran.length, p.rows()], [went, ran, 0, []], how); p.view.end();
  }
  const q = await lostOnOld({ eat: true }); await pass(1e3); assert.deepEqual(q.p.rows(), [['배포해 줘', '확인 중']]); q.p.off(q.a); await pass(6e3); assert.deepEqual(q.p.rows(), [['배포해 줘', '↻']], '꺼짐');
});

// ---------- 지금 보지 않는 Mac 의 소식: 화면에 섞지 않고, 그 Mac 으로 보낸 것이 갔는지만 봄

const screen = ({ view: { own, feed } }) => withFailed(feed.state.entries, own.failed, !!feed.state.asked, feed.state.skew).map((e) => `${e.text}${e.failed ? '(못 보냄)' : e.local ? '(폰)' : ''}`);
const reply = (m, text) => { const e = { id: `ans-${text}`, type: 'ai', text, at: new Date().toISOString() }; m.log.push(e); m.tell(e); };

it('다른 Mac 을 보며 ↻ 를 누르면 답이 오든 놓치든 그 화면에는 아무것도 남지 않고, 보낸 Mac 으로 돌아오면 한 번만 보임', async () => {
  for (const an of [true, false]) for (const bn of [true, false]) for (const how of ['옴', '놓침']) {
    const what = `A 번호 ${an}, B 번호 ${bn}, 답 ${how}`; const [a, b] = [mac(A, { numbered: an, tells: true }), mac(B, { numbered: bn, tells: true })]; const p = await phone([a, b]);
    p.remote.pickMac(A); p.open('room:5'); await pass(200); p.eat = 1; void p.say('일'); await pass(100); p.off(a); await pass(200); p.remote.pickMac(B); p.on(a);
    await pass(100e3); assert.deepEqual([p.rows(), p.away], [[['일', '↻']], []], what);
    if (how === '놓침') p.lose = 1; void p.again(); await pass(500); assert.deepEqual([screen(p), p.away], [[], ['A']], `${what}: 간 것을 알면 바로 빼고 어디로 갔는지 알림`);
    reply(a, 'A 의 답'); await pass(500); assert.deepEqual(screen(p), [], what);
    await pass(90e3); assert.deepEqual([screen(p), p.rows(), p.away, a.ran, b.ran], [[], [], ['A'], ['일'], []], what);
    p.remote.pickMac(A); await pass(3e3); assert.deepEqual([screen(p), p.rows()], [['일', 'A 의 답'], []], what); p.view.end();
  }
});

it('보낸 바로 뒤 답이 오기 전에 다른 Mac 을 골라도(답이 온 때 보는 Mac 으로 봄), 그 화면에서 빠지고 어디로 갔는지 한 번 알림', async () => {
  for (const numbered of [true, false]) for (const tells of [true, false]) {
    const [a, b] = [mac(A, { numbered, tells }), mac(B, { log: [{ ...OLD_LINE, text: 'B 의 말' }] })]; const p = await phone([a, b]); p.remote.pickMac(A); p.open('room:5'); await pass(200);
    const went = p.say('일'); while (!a.ran.length) await pass(20); p.remote.pickMac(B); await pass(1e3);
    assert.deepEqual([await went, screen(p), p.away, p.rows(), a.ran, b.ran], ['sent', ['B 의 말'], ['A'], [], ['일'], []], `번호 ${numbered}, 먼저 알림 ${tells}`);
    p.remote.pickMac(A); await pass(1e3); assert.deepEqual([screen(p), p.away], [['일'], ['A']]); p.view.end();
  }
});

it('보내지 못한 글은 다른 Mac 을 골라도 남고, 지금 보는 Mac 으로 간 것은 알리지 않음', async () => {
  const [a, b] = [mac(A, { refuse: 'busy' }), mac(B)]; const p = await phone([a, b]); p.remote.pickMac(A); p.open('room:5'); await pass(200);
  void p.say('일'); p.remote.pickMac(B); await pass(1e3); assert.deepEqual([screen(p), p.away], [['일(못 보냄)'], []]);
  p.remote.pickMac(A); await pass(1e3); assert.deepEqual(screen(p), ['일(못 보냄)']); p.remote.pickMac(B); await pass(1e3); void p.again(); await pass(1e3);
  assert.deepEqual([screen(p), p.away, b.ran], [['일(폰)'], [], ['일']]);
});

it('다시 붙자마자 다른 Mac 을 골라 앞 Mac 의 답을 화면에 쓰지 않아도, 받은 번호로 간 것을 앎(그 Mac 이 곧 꺼져도 두 번 가지 않음)', async () => {
  const [a, b] = [mac(A), mac(B)]; const p = await phone([a, b]); p.remote.pickMac(A); p.open('room:5'); await pass(200);
  p.lose = 1; void p.say('일'); await pass(100); p.off(a); await pass(32e3); assert.deepEqual(p.rows(), [['일', '확인 중']]);
  a.silent = true; p.on(a); await pass(20); p.remote.pickMac(B); await pass(500); p.off(a); await pass(500);
  assert.deepEqual([p.rows(), screen(p), a.ran, b.ran], [[], [], ['일'], []]);
});

it('기다리는 사이 다른 계정이 되면 앞 Mac 의 소식으로 아무것도 바꾸지 않음', async () => {
  const [a, b] = [mac(A), mac(B)]; const p = await phone([a, b]); p.remote.pickMac(A); const { own, feed } = p.open('room:5'); await pass(200);
  p.eat = 1; void p.say('일'); await pass(100); p.off(a); await pass(32e3); p.remote.pickMac(B); await pass(500); const { tag } = own.failed[0];
  p.room.epoch = 2; p.room.user = { id: 9 }; feed.heard(A, { asked: [tag] }); assert.deepEqual([own.failed.length, p.away], [1, []]);
  p.room.epoch = 1; p.room.user = { id: 4 }; feed.heard(A, { asked: ['남의 번호'], log: [OLD_LINE] }); assert.equal(own.failed.length, 1); feed.heard(A, { asked: [tag] }); assert.equal(own.failed.length, 0);
});

it('↻ 의 답을 또 놓치면, 나갔다 늦게 열어도 그 Mac 의 기록을 다시 본 뒤에 엶', async () => {
  const { a, p } = await lostOnOld({ eat: true }); await pass(65e3); assert.deepEqual(p.rows(), [['배포해 줘', '↻']]);
  p.lose = 1; void p.again(); await pass(200); assert.equal(a.ran.length, 1); p.view.end(); await pass(35e3); a.slow = 2e3; mock.timers.tick(120e3); p.open('room:5');
  const seen = []; for (let i = 0; i < 30; i += 1) { await pass(100); seen.push(p.rows()[0]?.[1] || '정리됨'); }
  assert.deepEqual([...new Set(seen)], ['확인 중', '정리됨']);
});

it('옛 Mac 에 같은 글 둘을 보내 둘째만 가지 않았으면, 화면을 나갔다 열어도 둘째 줄이 보임', async () => {
  const a = mac(A, { numbered: false, tells: true }); const p = await phone([a]); p.open('room:5'); await pass(200);
  void p.say('계속'); await pass(200); p.eat = 1; void p.say('계속'); await pass(35e3); assert.deepEqual(screen(p), ['계속', '계속(못 보냄)']);
  p.view.end(); p.open('room:5'); await pass(1e3); assert.deepEqual(screen(p), ['계속', '계속(못 보냄)']);
});

it('옛 Mac 에 가지 않은 같은 글 셋을 다른 Mac 을 보며 차례로 ↻ 하면, 앞 ↻ 의 줄을 제 것으로 보지 않고 셋 다 감', async () => {
  for (const tells of [true, false]) {
    const [a, b] = [mac(A, { numbered: false, tells }), mac(B)]; const p = await phone([a, b]); p.remote.pickMac(A); p.open('room:5'); await pass(200);
    p.eat = 3; for (let i = 0; i < 3; i += 1) { void p.say('계속'); await pass(500); } p.off(a); await pass(200); p.remote.pickMac(B); p.on(a); await pass(100e3); assert.equal(p.rows().length, 3);
    for (let i = 0; i < 3; i += 1) { void p.again(); await pass(1e3); assert.deepEqual([a.ran.length, p.rows().length], [i + 1, 2 - i], `먼저 알림 ${tells}, ${i + 1}째`); }
    assert.deepEqual([b.ran, p.away], [[], ['A', 'A', 'A']]); p.view.end();
  }
});

it('옛 Mac 이 받은 글의 줄을 보기 전에 다른 Mac 을 골랐어도, 그 뒤에 보인 줄을 가지 않은 같은 글의 것으로 보지 않음', async () => {
  const [a, b] = [mac(A, { numbered: false }), mac(B)]; const p = await phone([a, b]); p.remote.pickMac(A); p.open('room:5'); await pass(200);
  void p.say('계속'); await pass(200); assert.deepEqual(screen(p), ['계속(폰)']); p.eat = 1; void p.say('계속'); await pass(100); p.remote.pickMac(B); await pass(100e3);
  assert.deepEqual([a.ran, p.rows()], [['계속'], [['계속', '↻']]]); p.remote.pickMac(A); await pass(3e3); assert.deepEqual(screen(p), ['계속', '계속(못 보냄)']);
  p.view.end(); const c = mac(A, { numbered: false }); const q = await phone([c, mac(B)]); q.remote.pickMac(A); q.open('room:5'); await pass(200);
  void q.say('계속'); await pass(200); q.eat = 1; void q.say('계속'); await pass(100); q.remote.pickMac(B); await pass(500); q.remote.pickMac(A); await pass(100e3);
  assert.deepEqual([c.ran, screen(q)], [['계속'], ['계속', '계속(못 보냄)']], '답을 놓치기 전에 바로 돌아와도');
});

it('새 Mac 에 가지 않은 글을, 옛 Mac 으로 간 같은 글의 줄로 잘못 보지 않음(그 옛 Mac 을 다시 볼 때)', async () => {
  const [a, b] = [mac(A), mac(B, { numbered: false, tells: true })]; const p = await phone([a, b]); p.remote.pickMac(A); p.open('room:5'); await pass(200);
  p.eat = 1; void p.say('계속'); await pass(40e3); assert.deepEqual(p.rows(), [['계속', '↻']]);
  p.remote.pickMac(B); await pass(500); void p.say('계속'); while (!b.ran.length) await pass(20); p.remote.pickMac(A); await pass(1e3); assert.deepEqual([p.rows(), p.away], [[['계속', '↻']], ['B']]);
  p.remote.pickMac(B); await pass(3e3); assert.deepEqual([screen(p), a.ran, b.ran], [['계속(못 보냄)', '계속'], [], ['계속']]);
});

// ---------- 작업 목록과 맡기기 글

it('옛 Mac 에 같은 글 둘을 보내 하나만 갔으면, 다른 하나는 다른 Mac 을 볼 때도 돌아와 볼 때도 사라지지 않고 한 번씩만 일함', async () => {
  const a = mac(A, { numbered: false }); const p = await phone([a, mac(B)]); p.remote.pickMac(A); p.open('room:5'); await pass(200);
  p.lose = 1; void p.say('계속'); await pass(100); p.eat = 1; void p.say('계속'); await pass(100); assert.deepEqual(a.ran, ['계속']);
  p.remote.pickMac(B); await pass(35e3); assert.deepEqual(p.rows(), [['계속', '확인 중']], '간 것 하나만 정리됨');
  await pass(60e3); assert.deepEqual(p.rows(), [['계속', '↻']]);
  const seen = ({ view: { own, feed } }) => withFailed(feed.state.entries, own.failed, !!feed.state.asked, feed.state.skew).map((e) => [e.text, !!e.failed]);
  p.remote.pickMac(A); await pass(5e3); assert.deepEqual([p.rows(), seen(p)], [[['계속', '↻']], [['계속', false], ['계속', true]]], '앞 것의 기록 줄을 이 글의 것으로 보지 않음');
  const q = await p.relaunch(); q.remote.pickMac(A); q.open('room:5'); await pass(5e3); assert.deepEqual([q.rows(), seen(q)], [[['계속', '↻']], [['계속', false], ['계속', true]]], '껐다 켜도');
  void q.again(); await pass(1e3); assert.deepEqual([a.ran, q.rows()], [['계속', '계속'], []]);
});

it('그 옛 Mac 을 보는 중에 앞 글이 기록으로 정리돼도, 뒤에 보낸 같은 글이 그 줄로 함께 정리되지 않음', async () => {
  const a = mac(A, { numbered: false }); const p = await phone([a]); p.open('room:5'); await pass(200);
  p.lose = 1; void p.say('계속'); await pass(100); p.off(a); await pass(500);
  p.on(a); p.eat = 1; void p.say('계속'); // 다시 붙은 바로 뒤: 앞 글의 기록 줄이 화면에 보이기 전
  await pass(6e3); assert.deepEqual([a.ran, p.rows()], [['계속'], []], '앞 글만 정리됨, 둘째는 보내는 중');
  await pass(95e3); assert.deepEqual(p.rows(), [['계속', '↻']]);
  void p.again(); await pass(5e3); assert.deepEqual([a.ran, p.rows()], [['계속', '계속'], []]);
});

it('껐다 켜 다른 Mac 을 보게 됐어도 보냈던 Mac 이 켜져 있으면 그 기록을 본 뒤에 열고, 답이 없으면 30초까지만 기다림', async () => {
  for (const numbered of [true, false]) for (const how of ['갔음', '안 갔음', '답 없음']) {
    const a = mac(A, { numbered }); const first = await phone([mac(B), a]); first.remote.pickMac(A); first.open('room:5'); await pass(200);
    first[how === '안 갔음' ? 'eat' : 'lose'] = 1; void first.say('배포해 줘'); await pass(100);
    const p = await first.relaunch(); await pass(70e3); a.slow = 5e3; a.silent = how === '답 없음';
    assert.equal(p.remote.mac.sid, B); p.open('room:5'); const what = `${how}, 번호를 아는 Mac ${numbered}`;
    await pass(2e3); assert.deepEqual(p.rows(), [['배포해 줘', '확인 중']], what);
    if (how === '답 없음') { await pass(25e3); assert.deepEqual(p.rows(), [['배포해 줘', '확인 중']], what); }
    await pass(5e3); assert.deepEqual(p.rows(), how === '갔음' ? [] : [['배포해 줘', '↻']], what);
    p.view.end();
  }
});

it('낮음 2: Mac 의 목록에 그 작업이 보이면, 열어 보지 않았어도 폰이 그린 줄은 없어져 다른 Mac 을 볼 때나 지운 뒤에도 나오지 않음', async () => {
  const a = mac(A); const p = await phone([a, mac(B)]); let told = 0; onUnsent(p.room, () => { told += 1; });
  p.lose = 1; const from = aiDraft(p.room, 4, 'new'); from.set('text', '결제 고쳐 줘');
  const go = startTask({ room: p.room, remote: p.remote, sid: A, from, ai: 'claude', create: () => p.remote.solo.start('claude', ''), c: { body: '결제 고쳐 줘', typed: '결제 고쳐 줘', list: [], img: null }, why: (e) => e.message });
  await pass(35e3); await go;
  assert.deepEqual(unsentTasks(p.room, 4).map((r) => [r.key, r.checking]), [['claude:k1', true]], '갔는지 아직 모름');
  taskListed(p.room, 4, ['claude:다른 것']); assert.equal(unsentTasks(p.room, 4).length, 1);
  told = 0; taskListed(p.room, 4, ['claude:k1']);
  assert.deepEqual([unsentTasks(p.room, 4), told > 0], [[], true]);
  assert.deepEqual(aiDraft(p.room, 4, 'solo:claude:k1').failed.map((e) => e.text), ['결제 고쳐 줘'], '쓴 글은 그 작업에 그대로');
  assert.deepEqual(unsentTasks((await p.relaunch()).room, 4), [], '껐다 켠 뒤에도');
});

it('낮음 8: 갔는지 확인하는 중인 줄과 보내지 못한 줄을 나눠 알려 줌', async () => {
  const a = mac(A); const p = await phone([a]); a.on = false;
  const from = aiDraft(p.room, 4, 'new'); from.set('text', '하나'); a.on = true; p.lose = 1;
  void startTask({ room: p.room, remote: p.remote, sid: A, from, ai: 'claude', create: () => p.remote.solo.start('claude', ''), c: { body: '하나', typed: '하나', list: [], img: null }, why: (e) => e.message });
  await pass(200); a.ids = []; a.log = []; await pass(35e3);
  const row = () => unsentTasks(p.room, 4).map((r) => [!!r.failed, !!r.checking]);
  assert.deepEqual(row(), [[false, true]]);
  p.open('solo:claude:k1'); await pass(6e3);
  assert.deepEqual(row(), [[true, false]]);
});

it('낮음 7: 맡기기 글도 기기에 남아, 작업이 만들어지기 전에 앱이 꺼지면 새 작업 시트로 돌아옴(쓰던 글은 그대로)', async () => {
  for (const [mine, both] of [['', '고친 글'], ['쓰던 글', '쓰던 글\n\n고친 글']]) {
    const p = await phone([mac(A)]); const from = aiDraft(p.room, 4, 'handoff'); from.set('text', '고친 글'); if (mine) aiDraft(p.room, 4, 'new').set('text', mine);
    const q = await p.relaunch(); takeHandoff(q.room, 4);
    assert.deepEqual([aiDraft(q.room, 4, 'new').state.text, aiDraft(q.room, 4, 'handoff').state.text], [both, '']);
    takeHandoff(q.room, 4); assert.equal(aiDraft(q.room, 4, 'new').state.text, both, '한 번만');
    const r = await q.relaunch(); takeHandoff(r.room, 4); assert.equal(aiDraft(r.room, 4, 'new').state.text, both);
  }
  const p = await phone([mac(A)]); const from = aiDraft(p.room, 4, 'handoff'); from.set('text', '보내는 중'); from.set('sending', true); takeHandoff(p.room, 4);
  assert.deepEqual([aiDraft(p.room, 4, 'new').state.text, from.state.text], ['', '보내는 중'], '보내는 중인 것은 가져오지 않음');
  assert.equal(aiDraft(p.room, 9, 'new').state.text, '', '다른 계정에는 없음');
});

it('옮긴 글은 원래 자리를 비우기 전에 기기에 적혀, 바로 앱이 꺼져도 남음', async () => {
  const p = await phone([mac(A)]); aiDraft(p.room, 4, 'handoff').set('text', '질문에서 온 글'); await pass(1500);
  takeHandoff(p.room, 4); await turn(); await p.room.drafts.writing; // 0.8초를 기다리지 않고 꺼짐
  const q = await phone(p.list, p.backends);
  assert.deepEqual([aiDraft(q.room, 4, 'new').state.text, aiDraft(q.room, 4, 'handoff').state.text], ['질문에서 온 글', '']);
});

it('새 작업을 보내는 중이면 옮기지 않고, 끝난 뒤 새로 열 때 옮김', async () => {
  const p = await phone([mac(A)]); const to = aiDraft(p.room, 4, 'new'); const from = aiDraft(p.room, 4, 'handoff');
  from.set('text', '질문에서 온 글'); to.set('text', '첫 일'); to.set('sending', true); takeHandoff(p.room, 4);
  assert.deepEqual([to.state.text, from.state.text], ['첫 일', '질문에서 온 글']);
  to.set('text', ''); to.set('sending', false); takeHandoff(p.room, 4);
  assert.deepEqual([to.state.text, from.state.text], ['질문에서 온 글', '']);
});

it('답마다 따로 남은 맡기기 글을 모두(껐다 켠 뒤에도) 옮기고, 보내는 중이거나 시트에 열려 있는 것은 두며, 하나만 옮길 수도 있음', async () => {
  const p = await phone([mac(A)]); const at = (r, k) => aiDraft(r, 4, `handoff:${k}`);
  for (const [k, text] of [['a', '하나'], ['b', '둘'], ['c', '셋'], ['d', '넷']]) at(p.room, k).set('text', text);
  at(p.room, 'c').set('sending', true); at(p.room, 'd').open = true;
  takeHandoff(p.room, 4, at(p.room, 'b')); assert.equal(aiDraft(p.room, 4, 'new').state.text, '둘');
  takeHandoff(p.room, 4); assert.equal(aiDraft(p.room, 4, 'new').state.text, '둘\n\n하나');
  assert.deepEqual([at(p.room, 'c').state.text, at(p.room, 'd').state.text], ['셋', '넷']);
  const q = await p.relaunch(); takeHandoff(q.room, 4);
  assert.equal(aiDraft(q.room, 4, 'new').state.text, '둘\n\n하나\n\n셋\n\n넷');
});

it('옛 Mac 에 보낸 글과 같은 글을 바로 다른 Mac 으로 보냈다가 못 갔으면, 앞 Mac 을 다시 봐도 그 줄이 말없이 사라지지 않음', async () => {
  for (const numbered of [false, true]) for (const wait of [100, 1500]) for (const tells of [false, true]) {
    const [a, b] = [mac(A, { numbered: false, tells }), mac(B, { numbered })]; const p = await phone([a, b]); p.remote.pickMac(A); p.open('room:5'); await pass(200);
    void p.say('계속'); await pass(wait); p.remote.pickMac(B); await pass(200);
    p.eat = 1; void p.say('계속'); await pass(100); p.remote.pickMac(A);
    await pass(130e3);
    assert.deepEqual([a.ran.length, b.ran.length, p.rows()], [1, 0, [['계속', '↻']]], `새 B ${numbered}, ${wait}, ${tells}`); p.view.end();
  }
});

it('같은 옛 Mac 에 같은 글을 잇달아 보내 뒤의 것이 못 갔으면, 앞의 줄을 뒤의 것으로 보지 않음', async () => {
  const [a, b] = [mac(A, { numbered: false, tells: true }), mac(B)]; const p = await phone([a, b]); p.remote.pickMac(A); p.open('room:5'); await pass(200);
  void p.say('계속'); await pass(1200); p.remote.pickMac(B); await pass(100);
  a.slow = 800; p.remote.pickMac(A); await pass(50); p.eat = 1; void p.say('계속'); await pass(130e3); // 기록을 다 읽기 전에 보냄
  assert.deepEqual([a.ran.length, p.rows()], [1, [['계속', '↻']]]);
});
