// 잠깐 막혔을 때의 저절로 보내기(재확인 참고 1·2·3·5): 채널 사본이 빠르기 한도에 걸림, 다른 기기의 연결이 많아 실시간만 막힌 때의 봇 부르기,
// 닿지 못해 기다리는 앞 글과 새로 보낸 글, 끊긴 채 하루가 지난 글. 기본 길은 auto-resend.test.mjs, 어려운 때는 auto-resend-hold.test.mjs.
import plain from 'node:test';
import assert from 'node:assert/strict';
import { onFakeTime } from '../../app/test/support/fakeTime.mjs';
import { DraftStore } from '../src/bridge/draftStore.js';
import { openRoom } from './support/roomWorld.mjs';
import { load } from './support/screen.mjs';

const { settleUnsent, backUnsent, restUnsent } = await load('ui/roomDraft.js');
const { installConsent } = await load('ui/aiConsent.js');
const Session = Object.values(await load('bridge/session.js')).find((x) => x?.prototype?.authorizeBotCalls);
const test = (name, run) => plain(name, (t) => onFakeTime(() => run(t))); // 몇 초 뒤 다시 보내는 때를 실제로 기다리지 않고, 바쁜 컴퓨터에서도 그 때가 어긋나지 않아요
const wait = (p, ms) => p.s.run(() => new Promise((ok) => { setTimeout(ok, ms); })).then(() => p.rest());
const bodies = (p) => p.server.posts.map((b) => b.body);
const outbox = (p) => p.draft().snapshot().outbox;
const tooFast = { code: 'too_fast', status: 429, message: '너무 빨라요' };
const clock = async (ms, fn) => { const now = Date.now; Date.now = () => now() + ms; try { return await fn(); } finally { Date.now = now; } };
const disk = () => { const rows = new Map(); const backend = { entries: async () => [...rows], set: async (k, v) => { rows.set(k, v); }, delete: async (k) => { rows.delete(k); } };
  return { open: async () => { const d = new DraftStore({ backend, key: new Uint8Array(32).fill(7), userId: 1 }); await d.open(); return d; } }; };

// ---------- 채널에도 보내기

for (const hits of [1, 2]) test(`채널에도 올리기: 답글 셋이 한꺼번에 이어지다 사본이 빠르기 한도에 ${hits}번 걸려도 버려지지 않고 쓴 차례대로 올라감`, async (t) => {
  const p = await openRoom(t, { total: 5, net: true, threadId: 3, base: 10 });
  await p.cut();
  for (const x of ['글 가.', '글 나.', '글 다.']) { await p.s.run(() => p.draft().update({ also: true })); await p.send(x); }
  let left = hits; p.server.refuse = (b) => (/-ch$/.test(b.clientId) && left-- > 0 ? tooFast : null);
  await p.link(); await wait(p, 100);
  assert.deepEqual([p.server.posts.filter((b) => b.threadId).map((b) => b.body), p.tail(3), p.toasts], [['글 가.', '글 나.', '글 다.'], [['글 가.', ''], ['글 나.', ''], ['글 다.', '']], []], '답글은 모두 갔고 알림이 없음');
  await wait(p, hits === 1 ? 4500 : 10_000);
  const copies = [...p.server.made].filter(([cid]) => /-ch$/.test(cid)).map(([, m]) => m.body);
  assert.deepEqual([copies, outbox(p).length, p.toasts, p.wrong()], [['글 가.', '글 나.', '글 다.'], 0, [], '']);
});

// ---------- 다른 기기의 연결이 많아 실시간만 막힘(limited): 띠는 떠 있지만 보내기는 됨

const limited = async (t) => {
  const p = await openRoom(t, { total: 5, net: true }), api = p.room.api, shown = [];
  p.room.api = async (m, path, b) => {
    if (/ai-consents/.test(path)) return { grants: [{ provider: 'claude', scope: 'bot', roomId: 7, version: 1 }], tells: true };
    const out = await api(m, path, b);
    if (out?.members) out.members = out.members.map((x) => (x.userId === 5 ? { ...x, ai: 'claude', aiStatus: 'online', aiMentionStatus: 'online', botAlias: '도우미', aiMention: { ready: true, status: 'online' } } : x));
    return out;
  };
  p.room.vault.me = { userId: 1 };
  p.room.authorizeBotCalls = (o) => Session.prototype.authorizeBotCalls.call(p.room, o);
  installConsent(p.room, 1, (x) => { if (x) shown.push(x); }, () => shown.push('실패 알림'));
  await p.link(); await p.cut();
  p.server.cut = false; p.room.conn.state = { status: 'waiting', reason: 'limited' };
  await p.s.run(() => { p.draft().update({}); }); await p.say({ type: 'keys' }); await p.rest();
  const press = async () => { await p.s.run(() => { p.s.propsOf(p.s.all('.composer-send')[0]).onClick({ preventDefault() {}, stopPropagation() {} }); }); await wait(p, 50); };
  return Object.assign(p, { shown, press, button: () => p.s.propsOf(p.s.all('.composer-send')[0]) });
};
test('실시간만 막힌 때 봇을 부른 글도 일반 글처럼 바로 감: 기다리는 글이 되지 않고 보내기 단추도 흐려지지 않음', async (t) => {
  const p = await limited(t);
  await p.send('글 가.');
  assert.deepEqual([bodies(p), p.tail(1)], [['글 가.'], [['글 가.', '']]]);
  await p.s.run(() => p.draft().edit({ text: '@도우미 정리해 줘', addAiPicks: [{ userId: 5, name: '도우미', start: 0, end: 4 }] }));
  assert.deepEqual([/queued/.test(p.button().className), p.button().disabled, p.button()['aria-label']], [false, false, '보내기']);
  await p.press();
  assert.deepEqual([bodies(p), p.draft().snapshot().text, p.draft().snapshot().error, p.shown], [['글 가.', '@도우미 정리해 줘'], '', '', []]);
});
test('실시간만 막힌 때 질문도 보낼 수 있고, 정말 끊긴 때는 전처럼 보낼 수 없음', async (t) => {
  const p = await limited(t);
  const ask = () => p.s.run(() => p.draft().edit({ text: '언제 하나요?', askTo: { userId: 5, name: '박세찬' } }));
  await ask();
  assert.deepEqual([p.button().disabled, p.s.all('.composer-card.offline').length], [false, 0]);
  await p.press();
  assert.deepEqual([p.server.posts.map((b) => [b.kind, b.body, b.targetUserId]), p.draft().snapshot().text], [[['question', '언제 하나요?', 5]], '']);
  await p.link(); await p.cut(); await ask();
  assert.deepEqual([p.button().disabled, p.s.all('.composer-card.offline').length], [true, 1]);
});
test('실시간만 막힌 때도 답을 받지 못한 글이 갔는지 끝까지 물어, "보내는 중"으로 남지 않음', async (t) => {
  const p = await limited(t);
  await p.s.run(() => { p.draft().setOutbox([{ cid: 'cid-lost0001', roomId: 7, threadId: null, state: 'failed', back: true, checking: true, tries: 1, text: '글 가.', files: [], createdAt: Date.now() - 60e3, authorId: 1, authorName: '나', body: { kind: 'chat', body: '글 가.', clientId: 'cid-lost0001' } }]); });
  assert.deepEqual(p.tail(1), [['글 가.', '돎']]);
  await p.s.run(() => { void settleUnsent(p.room, 1); }); await wait(p, 4300);
  assert.deepEqual([p.tail(1), p.server.posts.length], [[['글 가.', '↻']], 0], '두 번 물어도 없으면 ↻, 저절로 보내지 않음');
});

// ---------- 닿지 못해 기다리는 앞 글과 새로 보낸 글

test('앞 글이 닿지 못해 기다리는 중에 새 글을 보내면: 앞 글부터 바로 한 번 더 보내고 이어서 감', async (t) => {
  const p = await openRoom(t, { total: 5, net: true });
  p.server.drop = 3; await p.send('글 가.'); await wait(p, 7300);
  assert.deepEqual([outbox(p).map((x) => [x.state, x.tries]), p.tail(1), bodies(p)], [[['queued', 3]], [['글 가.', '시계']], []], '15초를 기다리는 중');
  await p.send('글 나.'); await wait(p, 200);
  assert.deepEqual([bodies(p), p.tail(2), p.wrong()], [['글 가.', '글 나.'], [['글 가.', ''], ['글 나.', '']], '']);
});
test('앞 글이 또 닿지 못하면 새 글도 함께 기다림: 누를 때마다 한 번만 더 해 보고, 이어지면 차례대로', async (t) => {
  const p = await openRoom(t, { total: 5, net: true });
  p.server.drop = 99; await p.send('글 가.'); await p.send('글 나.'); await p.send('글 다.'); await wait(p, 100);
  assert.deepEqual([99 - p.server.drop, p.tail(3)], [3, [['글 가.', '시계'], ['글 나.', '시계'], ['글 다.', '시계']]], '앞 글만 세 번');
  p.server.drop = 0; await p.send('글 라.'); await wait(p, 200);
  assert.deepEqual([bodies(p), outbox(p).length, p.wrong()], [['글 가.', '글 나.', '글 다.', '글 라.'], 0, '']);
});
test('서버가 잠시 막은 앞 글(too_fast)은 새 글을 보내도 정해 둔 간격을 지키고, 새 글도 앞지르지 않음', async (t) => {
  const p = await openRoom(t, { total: 5, net: true });
  await p.cut(); await p.send('글 가.');
  let left = 1; p.server.refuse = () => (left-- > 0 ? tooFast : null);
  await p.link(); await wait(p, 50);
  assert.deepEqual([bodies(p), outbox(p).map((x) => [x.state, x.code])], [['글 가.'], [['queued', 'too_fast']]]);
  await p.send('글 나.'); await wait(p, 300);
  assert.deepEqual([bodies(p), p.tail(2)], [['글 가.'], [['글 가.', '시계'], ['글 나.', '시계']]], '바로 다시 보내지 않음');
  await wait(p, 2200);
  assert.deepEqual([bodies(p), outbox(p).length, p.wrong()], [['글 가.', '글 가.', '글 나.'], 0, '']);
});

// ---------- 끊긴 채 오래 있던 글

for (const reached of [false, true]) test(`한 번 보내 본 글이 끊긴 채 하루가 지나면 "보내는 중"이 아니라 ↻: 저절로 다시 보내지 않고, 이어지면 갔는지 물음(${reached ? '이미 갔음' : '가지 않았음'})`, async (t) => {
  const p = await openRoom(t, { total: 5, net: true });
  if (reached) { p.server.lose = true; } else p.server.drop = 1;
  await p.send('글 가.'); await p.cut(); await p.send('글 나.');
  p.server.lose = false;
  assert.deepEqual(p.tail(2), [['글 가.', '시계'], ['글 나.', '시계']]);
  await clock(24 * 3600e3 + 60e3, async () => {
    await p.s.run(() => p.draft().stopLate()); await p.rest();
    assert.deepEqual([p.tail(2), outbox(p).map((x) => !!x.back)], [[['글 가.', '↻'], ['글 나.', '↻']], [true, false]], '둘이 같은 모양');
    const before = p.server.posts.length;
    await p.link(); await wait(p, 4300);
    assert.deepEqual([outbox(p).map((x) => x.text), p.server.posts.length - before, p.count('글 가.')], [reached ? ['글 나.'] : ['글 가.', '글 나.'], 0, 1], '이미 간 글만 조용히 빠지고, 아무것도 저절로 가지 않음');
  });
});
test('이미 간 글의 ↻ 를 끊긴 채 눌러도, 이어지면 같은 번호로 가서 하나만 남음', async (t) => {
  const p = await openRoom(t, { total: 5, net: true });
  p.server.lose = true; await p.send('글 가.'); await p.cut(); p.server.lose = false;
  await clock(24 * 3600e3 + 60e3, async () => {
    await p.s.run(() => p.draft().stopLate()); await p.rest();
    const cid = outbox(p)[0].cid;
    await p.s.run(() => { void p.draft().retry(cid, async () => {}); }); await p.rest();
    assert.deepEqual(p.tail(1), [['글 가.', '시계']]);
    await p.link(); await wait(p, 100);
  });
  assert.deepEqual([p.server.made.size, outbox(p).length, p.count('글 가.')], [1, 0, 1]);
});
test('껐다 켠 뒤 끊겨 있으면: 연결 띠가 뜬 뒤에는 갔는지 모르는 글도 ↻ 로 보이고, 이어지면 물어 이미 간 글은 빠짐', async (t) => {
  const d = disk(); let made;
  await t.test('끄기 전', async (t1) => {
    const p = await openRoom(t1, { total: 5, net: true, drafts: await d.open() });
    p.server.lose = true; await p.send('글 가.'); await p.cut();
    await clock(24 * 3600e3 + 60e3, async () => { await p.s.run(() => p.draft().stopLate()); await p.room.drafts.writing; });
    made = p.server.made;
  });
  await t.test('켠 뒤', async (t2) => {
    const p = await openRoom(t2, { total: 5, net: true, drafts: await d.open() });
    for (const [k, v] of made) p.server.made.set(k, v);
    await p.cut(); await p.s.run(() => backUnsent(p.room, 1)); await p.rest();
    assert.deepEqual(p.tail(1), [['글 가.', '돎']], '갔을 수 있는 글이라 띠가 뜨기 전에는 아직');
    await p.s.run(() => restUnsent(p.room)); await p.rest();
    assert.deepEqual([p.tail(1), outbox(p)[0].back], [[['글 가.', '↻']], true]);
    await p.link(); await wait(p, 100);
    assert.deepEqual([outbox(p).length, p.server.posts.length], [0, 0]);
    await p.s.run(() => restUnsent(p.room));
  });
});
