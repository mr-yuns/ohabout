// 저절로 보내기의 어려운 때(독립 재검토 R1~R6, 정함 125): 봇 허용 확인이 겹치거나 실패함, 다시 잇는 중에 ↻ 를 누름, 폰 시계가 바뀜,
// 띠가 뜨기 전에 봇을 부름, 채널 사본만 끊김, 껐다 켠 직후, 하루가 지남, 채널과 스레드를 함께 엶, 차단한 사람과의 대화. 기본 길은 auto-resend.test.mjs.
import plain from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { onFakeTime } from '../../app/test/support/fakeTime.mjs';
import { DraftStore } from '../src/bridge/draftStore.js';
import { openRoom, post } from './support/roomWorld.mjs';
import { load, phone, quietRoom } from './support/screen.mjs';

const { settleUnsent, roomDraft, backUnsent } = await load('ui/roomDraft.js');
const { installConsent } = await load('ui/aiConsent.js');
const { default: RoomScreen } = await load('ui/RoomScreen.jsx');
const test = (name, run) => plain(name, (t) => onFakeTime(() => run(t))); // 2초·5초·15초 뒤 다시 보내기를 흉내 시계로(auto-resend.test.mjs 와 같음). 기기 저장소를 여는 시험만 실제 시계(plain)
const Session = Object.values(await load('bridge/session.js')).find((x) => x?.prototype?.authorizeBotCalls);
const wait = (p, ms) => p.s.run(() => new Promise((ok) => { setTimeout(ok, ms); })).then(() => p.rest());
const sleep = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
const bodies = (p) => p.server.posts.map((b) => b.body);
const states = (d) => d.snapshot().outbox.map((x) => x.state);
const room5 = (t, more) => openRoom(t, { total: 5, net: true, ...more });
const row = (cid, roomId, text, more = {}) => ({ cid, roomId, threadId: null, state: 'sending', text, files: [], tries: 0, createdAt: Date.now(), authorId: 1, authorName: '나', body: { kind: 'chat', body: text, clientId: cid, ...(more.bot ? { meta: { aiMentions: [5] } } : {}) } });
const offline = () => Object.assign(new Error('끊김'), { code: 'offline', status: 0 });
const HOUR = 3600e3;
/** 폰 시계를 ms 만큼 옮긴 채 일해요 */
const clock = async (ms, fn) => { const now = Date.now; Date.now = () => now() + ms; try { return await fn(); } finally { Date.now = now; } };
const disk = () => { const rows = new Map(); const backend = { entries: async () => [...rows], set: async (k, v) => { rows.set(k, v); }, delete: async (k) => { rows.delete(k); } };
  return { open: async () => { const d = new DraftStore({ backend, key: new Uint8Array(32).fill(7), userId: 1 }); await d.open(); return d; } }; };

// ---------- R1 봇을 허용했는지 확인하기

/** 화면 없이 대화 여럿(7·8)과 진짜 허용 확인. allowed: 허용해 둔 대화, trouble: 확인이 실패할 횟수 */
function twoRooms({ allowed = [7, 8], trouble = 0 } = {}) {
  const sent = [], shown = [], out = { trouble };
  const room = { epoch: 1, user: { id: 1 }, vault: { me: { userId: 1 } }, connected: false, drafts: null, api: async (method, path) => {
    await sleep(5);
    if (/ai-consents/.test(path)) { if (out.trouble > 0) { out.trouble -= 1; throw Object.assign(new Error('바빠요'), { code: 'server_busy', status: 503 }); } return { grants: allowed.map((roomId) => ({ provider: 'claude', scope: 'bot', roomId, version: 1 })) }; }
    if (method === 'POST') { sent.push(path); return { messages: [{ id: 90 + sent.length }] }; }
    if (/sent\//.test(path)) return { messages: [] };
    return { members: [{ userId: 5, ai: 'claude' }] };
  } };
  room.authorizeBotCalls = (o) => Session.prototype.authorizeBotCalls.call(room, o);
  installConsent(room, 1, (x) => shown.push(x), () => shown.push('실패 알림'));
  const queue = (id, cid, text, more) => roomDraft(room, 1, id, null).push(row(cid, id, text, more), async () => { throw offline(); });
  return Object.assign(out, { room, sent, shown, queue, draft: (id) => roomDraft(room, 1, id, null), link: async (ms = 200) => { room.connected = true; await settleUnsent(room, 1); await sleep(ms); } });
}
test('두 대화에서 봇을 부른 글이 함께 이어져도 서로 막지 않고 둘 다 감', async () => {
  const w = twoRooms();
  for (const id of [7, 8]) void w.queue(id, `cid-bot-000${id}`, '봇아', { bot: true });
  await sleep(20);
  assert.deepEqual([7, 8].map((id) => states(w.draft(id))), [['queued'], ['queued']]);
  await w.link();
  assert.deepEqual([w.sent.length, [7, 8].map((id) => states(w.draft(id))), w.shown], [2, [[], []], []]);
});
test('묻는 창이 떠 있는 동안에도 조용한 확인은 되고, 그 창을 닫지 않음', async () => {
  const w = twoRooms({ allowed: [8] });
  w.room.connected = true;
  const asking = w.room.requestAiConsent([{ provider: 'claude', scope: 'bot', roomId: 7, version: 1 }]);
  await sleep(20);
  assert.equal(w.shown.length, 1);
  assert.equal(await w.room.requestAiConsent([{ provider: 'claude', scope: 'bot', roomId: 8, version: 1 }], { quiet: true }), true);
  assert.equal(await w.room.requestAiConsent([{ provider: 'claude', scope: 'bot', roomId: 9, version: 1 }], { quiet: true }), false, '허용하지 않은 것');
  assert.equal(w.shown.length, 1, '창은 그대로');
  w.shown[0].answer(false);
  assert.equal(await asking, false);
});
test('허용했는지 확인하지 못하면(서버 문제) ↻ 가 아니라 시계로 기다렸다 가고, 허용하지 않은 것이면 ↻', async () => {
  const w = twoRooms({ allowed: [7], trouble: 1 });
  void w.queue(7, 'cid-bot-0007', '봇아', { bot: true });
  await sleep(10); await w.link(100);
  assert.deepEqual([w.sent.length, states(w.draft(7))], [0, ['queued']], '확인하지 못함');
  await sleep(2300);
  assert.deepEqual([w.sent.length, states(w.draft(7))], [1, []], '2초 뒤 스스로');
  w.room.connected = false;
  void w.queue(8, 'cid-bot-0008', '봇아', { bot: true });
  await sleep(10); await w.link(100);
  assert.deepEqual([w.sent.length, states(w.draft(8)), w.shown], [1, ['failed'], []], '묻는 창도 띄우지 않음');
});

// ---------- R2 기다리게 하던 글이 끝나면 이어서

test('다시 잇는 중에 ↻ 를 누르고 답이 오기 전에 이어져도 뒤의 글이 시계에 묶이지 않음', async (t) => {
  const p = await room5(t);
  p.server.refuse = () => ({ code: 'server_busy', status: 503, message: '바빠요' });
  await p.send('글 가.');
  p.server.refuse = () => null;
  await p.cut();
  await p.s.run(() => p.draft().askUnsure());
  await p.send('글 나.');
  p.room.conn.state = { status: 'connecting', reason: '' };
  const api = p.room.api; let open;
  p.room.api = async (m, path, b) => { if (/sent\//.test(path)) { await new Promise((ok) => { open = ok; }); p.room.api = api; return { messages: [] }; } return api(m, path, b); };
  await p.s.run(() => { void p.draft().retry(p.draft().snapshot().outbox[0].cid, p.draft().hand); });
  await p.link();
  assert.deepEqual(p.tail(2), [['글 가.', '돎'], ['글 나.', '시계']], '갔는지 묻는 중');
  p.server.posts.length = 0;
  open(); await p.rest(); await wait(p, 50);
  assert.deepEqual([bodies(p), p.tail(2), p.draft().snapshot().outbox.length], [['글 가.', '글 나.'], [['글 가.', ''], ['글 나.', '']], 0]);
  await p.send('글 다.');
  assert.deepEqual([p.tail(1), p.wrong()], [[['글 다.', '']], '']);
});
test('앞의 글이 거절돼 ↻ 가 되면 그 글을 기다리던 글은 이어서 감', async (t) => {
  const p = await room5(t);
  await p.cut();
  for (const x of ['글 가.', '글 나.']) await p.send(x);
  p.server.refuse = (b) => (b.body === '글 가.' ? { code: 'too_long', message: '너무 길어요' } : null);
  await p.link(); await wait(p, 20);
  assert.deepEqual(p.tail(2), [['글 나.', ''], ['글 가.', '↻']]);
});
test('연결된 채 계속 닿지 못해도 쉬지 않고 되풀이하지 않음(2초·5초·15초)', async (t) => {
  const p = await room5(t);
  await p.cut();
  for (const x of ['글 가.', '글 나.', '글 다.']) await p.send(x);
  let tries = 0; const api = p.room.api;
  p.room.api = (m, path, b) => { if (m === 'POST' && /messages$/.test(path)) { tries += 1; return Promise.reject(offline()); } return api(m, path, b); };
  await p.link(); await wait(p, 1500);
  const first = tries;
  assert.ok(first <= 3, `이어진 뒤 1.5초 동안 ${first}번`);
  await wait(p, 1500);
  assert.ok(tries > first && tries <= first + 3, `그 뒤 1.5초 동안 ${tries - first}번`);
  assert.deepEqual(p.tail(3).map((x) => x[1]), ['시계', '시계', '시계']);
  p.room.api = api;
  await p.link(); await wait(p, 20);
  assert.deepEqual([bodies(p), p.wrong()], [['글 가.', '글 나.', '글 다.'], '']);
});

// ---------- R3·정함 125 폰 시계와 하루

test('줄을 세운 사이 폰 시계가 뒤로 가도 보이는 차례대로 모두 감', async (t) => {
  const p = await room5(t);
  await p.cut();
  await p.send('글 가.');
  await clock(-5000, () => p.send('글 나.'));
  await clock(-3 * HOUR, () => p.send('글 다.'));
  assert.deepEqual(p.tail(3).map((x) => x[0]), ['글 가.', '글 나.', '글 다.']);
  await p.link(); await wait(p, 20);
  assert.deepEqual([bodies(p), p.draft().snapshot().outbox.length], [['글 가.', '글 나.', '글 다.'], 0]);
});
test('✕ 로 지운 글을 되돌리면 폰 시계가 바뀌었어도 있던 자리로', async (t) => {
  const p = await room5(t);
  await p.cut();
  await p.send('글 가.');
  await clock(-5000, () => p.send('글 나.'));
  await p.send('글 다.');
  let undo;
  await p.s.run(() => { undo = p.draft().discard(p.draft().snapshot().outbox[1].cid); }); await p.rest();
  await p.send('글 라.');
  await p.s.run(() => undo()); await p.rest();
  assert.deepEqual(p.tail(4).map((x) => x[0]), ['글 가.', '글 나.', '글 다.', '글 라.']);
});
for (const [name, ms, sent] of [['하루가 되기 조금 전', 24 * HOUR - 60e3, true], ['하루가 지나', 24 * HOUR + 60e3, false], ['폰 시계가 사흘 뒤로 간 채', -3 * 24 * HOUR, true]]) {
  test(`줄 선 일반 글: ${name} 이어지면 ${sent ? '저절로 감' : '보내지 않고 ↻ | ✕, 누르면 감'}`, async (t) => {
    const p = await room5(t);
    await p.cut();
    await p.send('글 가.');
    await clock(ms, async () => {
      await p.link(); await wait(p, 20);
      assert.deepEqual([bodies(p).length, p.tail(1)], [sent ? 1 : 0, [['글 가.', sent ? '' : '↻']]]);
      if (sent) return;
      assert.ok(p.s.button('보내지 못한 글 삭제'), '✕ 도 있음');
      await p.link(); assert.equal(bodies(p).length, 0, '다시 이어져도 저절로 가지 않음');
      await p.send('글 나.');
      assert.deepEqual(bodies(p), ['글 나.'], '새 글은 막히지 않음');
      await p.s.run(() => { p.s.propsOf(p.s.button(/다시 보내기/)).onClick({ preventDefault() {}, stopPropagation() {} }); }); await p.rest();
      assert.deepEqual([bodies(p), p.draft().snapshot().outbox.length], [['글 나.', '글 가.'], 0]);
    });
  });
}
plain('껐다 켠 뒤에도 하루를 함께 셈: 26시간 뒤에 켜면 ↻', async (t) => {
  const d = disk();
  await t.test('끄기 전', async (t1) => { const p = await room5(t1, { drafts: await d.open() }); await p.cut(); await p.send('글 가.'); await p.room.drafts.writing; });
  await t.test('켠 뒤', async (t2) => {
    const p = await room5(t2, { drafts: await d.open() });
    await clock(26 * HOUR, async () => { await p.s.run(() => backUnsent(p.room, 1)); await p.link(); await wait(p, 20); assert.deepEqual([bodies(p), p.tail(1)], [[], [['글 가.', '↻']]]); });
  });
});

// ---------- R4 띠가 뜨기 전(끊긴 지 4.5초 안)에 봇을 부름

/** 진짜 허용 확인이 붙은 대화 화면. 5번 사람의 봇은 '@도우미' */
async function withBot(t, grants = [{ provider: 'claude', scope: 'bot', roomId: 7, version: 1 }]) {
  const p = await room5(t), api = p.room.api, shown = [];
  p.room.api = async (m, path, b) => {
    if (/ai-consents/.test(path)) { if (p.server.cut) throw offline(); return { grants, tells: true }; }
    const out = await api(m, path, b);
    if (out?.members) out.members = out.members.map((x) => (x.userId === 5 ? { ...x, ai: 'claude', aiStatus: 'online', aiMentionStatus: 'online', botAlias: '도우미', aiMention: { ready: true, status: 'online' } } : x));
    return out;
  };
  p.room.vault.me = { userId: 1 };
  p.room.authorizeBotCalls = (o) => Session.prototype.authorizeBotCalls.call(p.room, o);
  installConsent(p.room, 1, (x) => { if (x) shown.push(x); }, () => shown.push('실패 알림'));
  await p.link();
  const call = async () => {
    await p.s.run(() => p.draft().edit({ text: '@도우미 정리해 줘', addAiPicks: [{ userId: 5, name: '도우미', start: 0, end: 4 }] }));
    await p.s.run(() => { p.s.propsOf(p.s.all('.composer-send')[0]).onClick({ preventDefault() {}, stopPropagation() {} }); }); await p.rest();
  };
  return Object.assign(p, { shown, call, look: () => [p.draft().snapshot().text, p.draft().snapshot().error, p.server.posts.length] });
}
test('끊긴 직후(띠가 뜨기 전) 봇을 부르면 오류 없이 기다렸다가, 이어지면 저절로 한 번 감', async (t) => {
  const p = await withBot(t);
  await p.cut(false);
  await p.call();
  assert.deepEqual(p.look(), ['@도우미 정리해 줘', '', 0]);
  await p.link(); await wait(p, 50);
  assert.deepEqual([...p.look(), p.shown], ['', '', 1, []]);
});
test('끊긴 직후 부른 봇도 5분이 지나면 저절로 가지 않고 글은 입력칸에 그대로', async (t) => {
  const p = await withBot(t);
  await p.cut(false);
  await p.call();
  await clock(5 * 60e3 + 100, async () => { await p.link(); await wait(p, 50); });
  assert.deepEqual([...p.look(), p.shown], ['@도우미 정리해 줘', '', 0, []]);
});
test('연결돼 있으면 봇 부르기는 바로 감', async (t) => {
  const p = await withBot(t);
  await p.call();
  assert.deepEqual([...p.look(), p.shown], ['', '', 1, []]);
});
test('↻ 로 보내며 봇을 뺀 글이 또 닿지 못하면 뺀 그대로 기다렸다가, 묻지 않고 저절로 감', async (t) => {
  const p = await withBot(t, []);
  await p.cut();
  await p.s.run(() => { void p.draft().push(row('cid-bot-less', 7, '글 봇.', { bot: true }), p.draft().hand); });
  await p.link(); await wait(p, 50);
  assert.deepEqual([states(p.draft()), p.shown], [['failed'], []], '허용한 적 없는 봇이라 저절로는 가지 않음');
  p.server.drop = 1;
  await p.s.run(() => { void p.draft().retry('cid-bot-less', p.draft().hand); }); await wait(p, 50);
  assert.equal(p.shown.length, 1);
  await p.s.run(() => p.shown[0].answer('without')); await wait(p, 50);
  assert.deepEqual([states(p.draft()), p.server.posts.length], [['queued'], 0], '봇을 빼고 보냈지만 닿지 못함');
  await p.cut(); await p.link(); await wait(p, 50);
  assert.deepEqual([states(p.draft()), p.shown.length, p.server.posts.map((b) => [b.body, b.meta?.aiMentions])], [[], 1, [['글 봇.', undefined]]]);
});

// ---------- R5 채널에도 올리기

const inThread = async (t, more) => { const p = await room5(t, { threadId: 3, base: 10, ...more }); return Object.assign(p, { also: async (text) => { await p.s.run(() => p.draft().update({ also: true })); await p.send(text); } }); };
const places = (p) => p.server.posts.map((b) => [b.threadId || null, b.body]);
/** 채널 사본(-ch)만 n 번 e 로 실패 */
const failCopy = (p, n, e) => { const api = p.room.api; let left = n; p.room.api = async (m, path, b) => { if (m === 'POST' && /-ch$/.test(b?.clientId || '') && left > 0) { left -= 1; throw e; } return api(m, path, b); }; };
test('채널에도 올리기: 답글이 닿은 직후 끊겨도 알림 없이 기다렸다가, 이어지면 사본만 한 번 감', async (t) => {
  const p = await inThread(t);
  failCopy(p, 1, offline());
  await p.also('글 답.');
  await p.cut();
  assert.deepEqual([places(p), p.tail(1), p.count('글 답.'), p.toasts], [[[3, '글 답.']], [['글 답.', '']], 1, []], '답글은 갔고, 줄은 보이지 않음');
  await p.link(); await wait(p, 20);
  assert.deepEqual([places(p), p.toasts, p.draft().snapshot().outbox.length], [[[3, '글 답.'], [null, '글 답.']], [], 0]);
  await p.link(); await wait(p, 20);
  assert.equal(p.server.posts.length, 2, '한 번만');
});
test('채널에도 올리기: 사본이 거절되면 올리지 못했다고 알리고 또 보내지 않음', async (t) => {
  const p = await inThread(t);
  failCopy(p, 9, Object.assign(new Error('보관된 채널이에요'), { code: 'archived', status: 409 }));
  await p.also('글 답.');
  assert.deepEqual([p.toasts.length, p.draft().snapshot().outbox.length], [1, 0]);
  await p.link(); assert.equal(p.toasts.length, 1);
});
plain('채널에도 올리기: 사본을 기다리다 껐다 켜도 이어지면 감. 하루가 지났으면 올리지 않고 알림', async (t) => {
  for (const [hours, sent] of [[1, 1], [25, 0]]) {
    const d = disk(); let made;
    await t.test(`끄기 전(${hours}시간)`, async (t1) => { const p = await inThread(t1, { drafts: await d.open() }); failCopy(p, 9, offline()); await p.also('글 답.'); await p.cut(); await p.room.drafts.writing; made = p.server.made; });
    await t.test('켠 뒤', async (t2) => {
      const p = await inThread(t2, { drafts: await d.open() });
      for (const [k, v] of made) p.server.made.set(k, v);
      const said = [];
      await clock(hours * HOUR, async () => { await p.s.run(() => settleUnsent(p.room, 1, () => said.push('못 올림'))); await wait(p, 20); });
      assert.deepEqual([p.server.posts.length, said.length, p.draft().snapshot().outbox.length], [sent, 1 - sent, 0]);
    });
  }
});

// ---------- R6 껐다 켠 직후

for (const [name, same] of [['그 글이 이미 가 있음', true], ['같은 말인 다른 글이었음(다른 기기에서 보냄)', false]]) {
  plain(`답을 받지 못한 채 껐다 켰는데 연결이 붙기 전에 목록이 먼저 옴: 묻는 동안 같은 글이 둘로 보이지 않음 (${name})`, async (t) => {
    const d = disk(); let there;
    await t.test('끄기 전', async (t1) => {
      const p = await room5(t1, { drafts: await d.open() });
      p.server.lose = true; await p.send('글 가.'); await p.cut(); await p.room.drafts.writing;
      there = [p.server.list.at(-1), p.server.made];
    });
    await t.test('켠 뒤', async (t2) => {
      const p = await room5(t2, { drafts: await d.open() });
      if (same) for (const [k, v] of there[1]) p.server.made.set(k, v);
      p.server.list.push(there[0]);
      p.room.conn.state = { status: 'connecting', reason: '' };
      const api = p.room.api; let open; const gate = new Promise((ok) => { open = ok; });
      p.room.api = async (m, path, b) => { if (/sent\//.test(path)) await gate; return api(m, path, b); };
      await p.s.run(() => backUnsent(p.room, 1));
      assert.deepEqual(p.tail(1), [['글 가.', '시계']], '껐다 켠 뒤 줄로 돌아옴');
      await p.say({ type: 'keys' }); await p.rest();
      assert.equal(p.count('글 가.'), 1, '묻는 동안');
      open(); await p.rest(); await wait(p, 20);
      if (same) assert.deepEqual([p.count('글 가.'), p.tail(1), p.draft().snapshot().outbox.length], [1, [['글 가.', '']], 0]);
      else {
        assert.deepEqual(p.tail(2), [['글 가.', ''], ['글 가.', '시계']], '간 적 없는 글은 줄로 다시 보임');
        await p.say({ type: 'keys' }); await p.rest();
        assert.equal(p.count('글 가.'), 2, '목록을 또 받아도 다시 숨지 않음');
      }
      await p.s.run(() => { void settleUnsent(p.room, 1); }); await p.link(); await wait(p, 50);
      assert.deepEqual([p.count('글 가.'), p.draft().snapshot().outbox.length], [same ? 1 : 2, 0]);
    });
  });
}

// ---------- 재검토가 보지 못한 곳

test('채널과 스레드를 함께 연 채 이어지면 저마다 제 대화에 차례대로 한 번씩, 채널 사본도 채널에 한 번', async (t) => {
  const s = await phone(t), me = { id: 1, name: '나' }, posts = [], made = new Map();
  const lists = { room: [1, 2, 3].map((id) => post(id)), thread: [11, 12].map((id) => post(id, { threadId: 3 })) };
  let cut = false, last = 20;
  const api = async (method, path, body) => {
    await null;
    if (cut) throw offline();
    if (method === 'POST' && /\/messages$/.test(path)) {
      posts.push([body.threadId || null, body.body]);
      if (!made.has(body.clientId)) {
        const m = post(last += 1, { authorId: 1, authorName: '나', body: body.body, createdAt: new Date().toISOString(), meta: body.meta || {}, ...(body.threadId && { threadId: body.threadId }) });
        made.set(body.clientId, m); lists[body.threadId ? 'thread' : 'room'].push(m);
      }
      return { messages: [{ ...made.get(body.clientId) }] };
    }
    if (/threads\/3\?/.test(path)) return { root: { ...post(3), thread: { count: lists.thread.length } }, replies: lists.thread.map((m) => ({ ...m })), hasMore: false, hasNewer: false };
    if (!/^\/api\/rooms\/7\?/.test(path)) return {};
    return { room: { id: 7, title: '개발', kind: 'discussion', spaceId: 1, memberCount: 3 }, me: { userId: 1, lastReadId: 3 }, firstUnreadId: null, members: [{ userId: 1, name: '나' }, { userId: 5, name: '김하나' }], pins: [], tasks: [], messages: lists.room.map((m) => ({ ...m })), hasMore: false, hasNewer: false };
  };
  const quiet = { on: () => () => {}, off() {} };
  const room = quietRoom({ epoch: 1, user: me, api, ...quiet, content: { deletedFiles: new Set(), ...quiet }, vault: { roomState: () => 'ready', ...quiet }, remote: { mac: null, macs: [], solo: {}, room: {}, ...quiet }, conn: { state: { status: 'connected' }, get readable() { return !cut; } } });
  Object.defineProperty(room, 'connected', { get: () => !cut });
  const props = { room, roomId: 7, me, turn: { list: null, questions: new Set(), decisions: new Set() }, titleHint: '개발', app: { user: me, rooms: [] }, onBack() {}, onThread() {}, onTurnChanged() {}, toast() {} };
  const both = () => React.createElement(React.Fragment, null, React.createElement(RoomScreen, { ...props, key: 'a', active: false }), React.createElement(RoomScreen, { ...props, key: 'b', threadId: 3, active: true }));
  await s.open(both, {}); for (let i = 0; i < 4; i += 1) await s.settle();
  const [channel, thread] = [roomDraft(room, 1, 7, null), roomDraft(room, 1, 7, 3)];
  assert.ok(channel.hand && thread.hand && channel.hand !== thread.hand, '두 화면이 저마다 보냄');
  cut = true;
  const put = (draft, cid, text, more) => s.run(() => { void draft.push({ ...row(cid, 7, text), ...more }, draft.hand); });
  const inThread3 = (cid, text, more) => put(thread, cid, text, { threadId: 3, body: { kind: 'chat', body: text, clientId: cid, threadId: 3 }, ...more });
  await put(channel, 'cid-both-001', '글 가.'); await inThread3('cid-both-002', '글 나.', { also: { rootId: 3, body: '글 나.', files: 0 } });
  await put(channel, 'cid-both-003', '글 다.'); await inThread3('cid-both-004', '글 라.');
  assert.deepEqual([states(channel), states(thread)], [['queued', 'queued'], ['queued', 'queued']]);
  cut = false;
  await s.run(() => settleUnsent(room, 1)); for (let i = 0; i < 6; i += 1) await s.settle();
  assert.deepEqual([posts.filter(([x]) => x === 3).map((x) => x[1]), posts.filter(([x]) => !x).map((x) => x[1]).sort()], [['글 나.', '글 라.'], ['글 가.', '글 나.', '글 다.']]);
  assert.ok(posts.findIndex((x) => !x[0] && x[1] === '글 가.') < posts.findIndex((x) => !x[0] && x[1] === '글 다.'), '채널 글의 차례');
  assert.deepEqual([states(channel), states(thread)], [[], []]);
  const shown = s.all('.messages').map((el) => el.textContent);
  assert.deepEqual(['글 가.', '글 다.', '글 라.'].map((x) => shown.map((y) => y.split(x).length - 1)), [[1, 0], [1, 0], [0, 1]], '화면에도 제 대화에 하나씩');
});

test('줄을 세운 사이 상대를 차단한 1:1 대화: 이어지면 보내지지 않고 까닭과 ↻ | ✕ 로 남으며, 되풀이하지 않음', async (t) => {
  const p = await room5(t, { dm: true });
  await p.cut();
  for (const x of ['글 가.', '글 나.']) await p.send(x);
  p.server.refuse = () => ({ code: 'dm_unavailable', message: '지금은 이 사람과 메시지를 주고받을 수 없어요.' });
  p.server.room = { dmUnavailable: true };
  await p.link(); await wait(p, 50);
  assert.deepEqual([p.server.made.size, p.tail(2).map((x) => x[1])], [0, ['↻', '↻']]);
  assert.equal(p.s.all('.composer-input').length, 0, '입력칸은 닫힘');
  const n = p.server.posts.length;
  await p.link(); await wait(p, 2300);
  assert.equal(p.server.posts.length, n, '다시 이어져도 저절로 또 보내지 않음');
  await p.s.run(() => { p.s.propsOf(p.s.button('보내지 못한 글 삭제')).onClick({ preventDefault() {}, stopPropagation() {} }); }); await p.rest();
  assert.equal(p.draft().snapshot().outbox.length, 1, '✕ 로 지울 수 있음');
});
