// 끊긴 동안 보낸 글이 다시 이어지면 저절로 가기(2026-12-27 소유자 결정, S2P-11). Mac 의 보낼 줄(app/src/App.jsx flushQueued)과 같은 규칙:
// 줄을 서는 동안 시계 | ✕, 이어지면 쓴 차례대로 한 번씩, 서버가 거절한 글만 ↻ | ✕. 진짜 채널 화면(RoomScreen)을 끊었다 이으며 봐요.
import plain from 'node:test';
import assert from 'node:assert/strict';
import { onFakeTime } from '../../app/test/support/fakeTime.mjs';
import { DraftStore } from '../src/bridge/draftStore.js';
import { openRoom, up } from './support/roomWorld.mjs';
import { load, loadApp } from './support/screen.mjs';

const { settleUnsent, roomDraft, pauseRooms, backUnsent } = await load('ui/roomDraft.js');
const { unsentIn } = await loadApp('src/lib/unsentMarks.js');
const test = (name, run) => plain(name, (t) => onFakeTime(() => run(t))); // auto-resend-hiccup.test.mjs 와 같은 까닭
const wait = (p, ms) => p.s.run(() => new Promise((ok) => { setTimeout(ok, ms); })).then(() => p.rest());
const press = (p, name) => p.s.run(() => { const b = p.s.button(name); assert.ok(b, `단추 없음: ${name}`); p.s.propsOf(b).onClick({ preventDefault() {}, stopPropagation() {} }); }).then(() => p.rest());
const bodies = (p) => p.server.posts.map((b) => b.body);
const once = (p) => assert.equal(new Set(p.server.posts.map((b) => b.clientId)).size, p.server.posts.length, '한 번씩만');
const room5 = (t, more) => openRoom(t, { total: 5, net: true, ...more });
const AGAIN = /다시 보내기/, DROP = '보내지 못한 글 삭제';

for (const [where, more] of [['채널', {}], ['1:1', { dm: true }], ['스레드', { threadId: 3, base: 10 }]]) {
  test(`${where}: 끊긴 동안 보낸 글은 입력칸을 비우고 시계로 줄을 섰다가, 이어지면 쓴 차례대로 한 번씩 감`, async (t) => {
    const p = await room5(t, more);
    await p.cut();
    for (const x of ['글 가.', '글 나.', '글 다.']) await p.send(x);
    assert.equal(p.s.propsOf(p.s.all('.composer-input')[0]) && p.draft().snapshot().text, '', '입력칸은 비움');
    assert.deepEqual(p.tail(3), [['글 가.', '시계'], ['글 나.', '시계'], ['글 다.', '시계']]);
    assert.equal(p.s.button(AGAIN), null, '↻ 가 없음');
    const look = async () => { await p.s.type('.composer-input', '글 라.'); const b = p.s.all('.composer-send')[0]; const at = [b.getAttribute('aria-label'), /queued/.test(b.getAttribute('class'))]; await p.s.type('.composer-input', ''); return at; };
    assert.deepEqual(await look(), ['연결되면 보내요', true], '보내기 단추도 Mac 처럼 흐림');
    assert.equal(unsentIn(7).n, 0, '목록에도 보내지 못함으로 세지 않음');
    await p.link();
    assert.deepEqual(bodies(p), ['글 가.', '글 나.', '글 다.']); once(p);
    assert.deepEqual(p.tail(3), [['글 가.', ''], ['글 나.', ''], ['글 다.', '']]);
    assert.deepEqual([p.count('글 가.'), p.wrong(), p.draft().snapshot().outbox.length, p.fromEnd()], [1, '', 0, 0]);
    await p.link(); assert.equal(p.server.posts.length, 3, '다시 이어져도 또 가지 않음');
    assert.deepEqual(await look(), ['보내기', false]);
  });
}

test('답장·붙인 파일: 끊긴 동안 보내도 답장 대상과 파일이 그대로 가고, 차례도 그대로', async (t) => {
  const p = await room5(t);
  await p.cut();
  p.draft().edit({ text: '글 답장.', replyTo: { id: 2, body: '글 2.' } });
  await p.send('글 답장.');
  await p.s.run(() => p.draft().edit({ files: [{ key: 'k1', name: '표.txt', mime: 'text/plain', size: 3, image: false, blob: new File(['abc'], '표.txt', { type: 'text/plain' }), preview: null }] }));
  await p.send('글 파일.');
  await p.send('글 뒤.');
  assert.deepEqual(p.tail(3).map(([, x]) => x), ['시계', '시계', '시계']);
  await p.link();
  assert.deepEqual(p.server.posts.map((b) => [b.body, b.meta?.replyTo, b.files]), [['글 답장.', 2, undefined], ['글 파일.', undefined, ['f1']], ['글 뒤.', undefined, undefined]], '파일이 다 오른 뒤에 뒤의 글이 감');
  assert.deepEqual([p.server.ups.map((f) => f.name), p.draft().snapshot().outbox.length], [['표.txt'], 0]);
});

test('사진 판에서 고른 사진도 끊긴 동안 줄을 서고, 이어지면 감', async (t) => {
  const p = await room5(t);
  await p.cut();
  const { photoItem } = await load('ui/photoPost.js');
  const item = await photoItem({ files: [new File(['abc'], 'a.txt', { type: 'text/plain' })], roomId: 7, threadId: null, me: { id: 1, name: '나' }, request: (f) => ({ kind: 'chat', body: '', clientId: f.clientId }) });
  await p.s.run(() => { void p.draft().push(item, () => assert.fail('끊긴 동안 보내지 않음')); });
  await p.rest();
  assert.equal(p.draft().snapshot().outbox[0].state, 'queued');
  await p.link();
  assert.deepEqual(p.server.posts.map((b) => b.files), [['f1']]);
});

test('채널에도 보내기: 줄을 섰던 답글이 닿은 뒤 사본이 한 번 감', async (t) => {
  const p = await room5(t, { threadId: 3, base: 10 });
  await p.cut();
  await p.s.run(() => p.draft().update({ also: true }));
  await p.send('글 답.');
  await p.link();
  const [reply, copy] = p.server.posts;
  assert.deepEqual([reply.threadId, copy.threadId, copy.meta, copy.clientId, p.server.posts.length], [3, undefined, { fromThread: 3 }, `${reply.clientId}-ch`, 2]);
});

test('답만 잃은 글: 이어지면 같은 번호로 확인돼 한 번만 만들어지고 화면에도 하나', async (t) => {
  const p = await room5(t);
  p.server.lose = true;
  let open; p.server.gate = new Promise((ok) => { open = ok; });
  await p.send('글 가.');
  assert.deepEqual(p.tail(1), [['글 가.', '돎']], '보내는 중');
  await p.cut(); open(); await p.rest();
  await p.send('글 나.');
  assert.deepEqual(p.tail(2), [['글 가.', '시계'], ['글 나.', '시계']]);
  p.server.lose = false; p.server.gate = null;
  await p.link();
  assert.deepEqual([p.server.list.filter((m) => /글 [가나]/.test(m.body)).map((m) => m.body), p.count('글 가.'), p.count('글 나.'), p.wrong()], [['글 가.', '글 나.'], 1, 1, '']);
});

test('연결된 채 요청만 닿지 못함: 시계로 기다렸다 2초 뒤 저절로 가고, 뒤에 쓴 글은 앞의 글을 앞지르지 않음', async (t) => {
  const p = await room5(t);
  p.server.drop = 1;
  await p.send('글 가.');
  assert.deepEqual([p.tail(1), bodies(p)], [[['글 가.', '시계']], []]);
  await wait(p, 2100);
  assert.deepEqual([p.tail(1), bodies(p)], [[['글 가.', '']], ['글 가.']]);
  p.server.drop = 2; // 뒤의 글을 쓰면 앞의 글을 바로 한 번 더 보내 봐요(auto-resend-hiccup.test.mjs). 그것도 닿지 못함
  await p.send('글 나.'); await p.send('글 다.');
  assert.deepEqual([p.tail(2), bodies(p)], [[['글 나.', '시계'], ['글 다.', '시계']], ['글 가.']]);
  await wait(p, 5100);
  assert.deepEqual(bodies(p), ['글 가.', '글 나.', '글 다.']);
  assert.deepEqual(p.tail(3), [['글 가.', ''], ['글 나.', ''], ['글 다.', '']]);
});

test('앞의 글이 아직 가는 중이면 뒤의 글은 끝나기를 기다림(차례)', async (t) => {
  const p = await room5(t);
  let open; p.server.gate = new Promise((ok) => { open = ok; });
  await p.send('글 가.'); await p.send('글 나.');
  assert.deepEqual([bodies(p), p.tail(2)], [['글 가.'], [['글 가.', '돎'], ['글 나.', '돎']]]);
  p.server.gate = null; open(); await p.rest();
  assert.deepEqual([bodies(p), p.wrong()], [['글 가.', '글 나.'], '']);
});

for (const [what, code, message, why] of [['지워진 답장 대상', 'reply_unavailable', '원문이 없어요.', /원문/], ['나간 채널', 'not_member', '이 대화에 참여하고 있지 않아요.', /참여하고 있지 않아요/], ['보관된 채널', 'archived', '보관된 채널이에요.', /보관된 채널이에요/]]) {
  test(`서버가 거절한 글만 까닭과 함께 ↻ | ✕ 가 되고, 뒤의 글은 그대로 감: ${what}`, async (t) => {
    const p = await room5(t);
    await p.cut();
    await p.send('글 가.'); await p.send('글 나.');
    p.server.refuse = (b) => (b.body === '글 가.' ? { code, message } : null);
    await p.link();
    assert.deepEqual(p.tail(2), [['글 나.', ''], ['글 가.', '↻']], code);
    assert.match(p.s.all('.send-note')[0].textContent, why, code);
    assert.equal(unsentIn(7).n, 1, '목록도 알림');
    p.server.refuse = () => null;
    await p.link(); await wait(p, 50);
    assert.equal(bodies(p).filter((x) => x === '글 가.').length, 1, '거절된 글은 저절로 다시 보내지 않음');
  });
}

test('줄 선 글은 ✕ 로 그만둘 수 있고, 되돌리면 다시 줄을 섬', async (t) => {
  const p = await room5(t);
  await p.cut();
  await p.send('글 가.'); await p.send('글 나.');
  await press(p, DROP);
  assert.deepEqual(p.tail(1), [['글 나.', '시계']]);
  await p.s.run(() => p.toasts.at(-1)[2].action.onClick());
  assert.deepEqual(p.tail(2), [['글 가.', '시계'], ['글 나.', '시계']], '있던 자리에');
  await press(p, DROP);
  await p.link();
  assert.deepEqual(bodies(p), ['글 나.']);
  await p.s.run(() => p.toasts.at(-1)[2].action.onClick()); await p.rest();
  assert.deepEqual(bodies(p), ['글 나.', '글 가.'], '이어진 뒤에 되돌리면 바로 감');
});

for (const [when, pause] of [['멈춰 읽는', 600], ['막 넘긴', 0]]) {
  test(`지난 글을 ${when} 중에 저절로 가면 읽던 자리가 그대로이고, 내려가면 보임`, async (t) => {
    const p = await openRoom(t, { total: 400, net: true });
    await p.cut();
    await p.send('글 가.');
    await p.scroll(1200);
    await p.rest(pause);
    const at = p.at();
    await p.link();
    assert.deepEqual([bodies(p), p.at()], [['글 가.'], at]);
    await p.rest(600); // 막 넘긴 때 받은 답은 놓지 않고, 멈춘 뒤에 다시 받아요
    assert.equal(p.at(), at, '다시 받은 뒤에도');
    await p.scroll(1e9); await p.rest(600);
    assert.deepEqual([p.count('글 가.'), p.wrong()], [1, '']);
  });
}

test('옛 글 사이로 와 있을 때 끊긴 채 보내도 줄이 보이고, 이어지면 최신 쪽에 하나', async (t) => {
  const p = await openRoom(t, { total: 400, net: true, start: 100 });
  await p.cut();
  await p.send('글 가.');
  assert.deepEqual(p.tail(1), [['글 가.', '시계']]);
  await p.link();
  assert.deepEqual([bodies(p), p.count('글 가.'), p.wrong(), p.ids().at(-1) > 400], [['글 가.'], 1, '', true]);
});

/** 앱을 껐다 켜도 남는 기기 보관(잠금은 진짜 것) */
const disk = () => {
  const rows = new Map();
  const backend = { entries: async () => [...rows], set: async (k, v) => { rows.set(k, v); }, delete: async (k) => { rows.delete(k); } };
  return { rows, open: async () => { const d = new DraftStore({ backend, key: new Uint8Array(32).fill(7), userId: 1 }); await d.open(); return d; } };
};

test('앱을 껐다 켠 뒤 이어지면 쓴 차례대로 저절로 감: 줄 선 글과 답을 기다리던 글. 거절됐던 글은 그대로 ↻', async (t) => {
  const d = disk();
  let first;
  await t.test('끄기 전', async (t1) => {
    const one = await room5(t1, { drafts: await d.open() });
    one.server.refuse = () => ({ code: 'archived', message: '보관된 채널이에요.' });
    await one.send('글 거절.');
    one.server.refuse = () => null;
    one.server.gate = new Promise(() => {});
    await one.send('글 가.'); // 답을 기다리는 채 꺼짐
    await one.cut();
    await one.send('글 나.');
    await one.room.drafts.writing;
    first = one.server.posts.at(-1).clientId;
  });
  await t.test('완전히 껐다 켬', async (t2) => {
    const store = await d.open();
    const two = await room5(t2, { drafts: store });
    two.server.cut = true;
    backUnsent(two.room, 1); await two.rest();
    assert.deepEqual(two.tail(3), [['글 거절.', '↻'], ['글 가.', '시계'], ['글 나.', '시계']]);
    await two.link();
    assert.deepEqual([bodies(two), two.server.posts[0].clientId], [['글 가.', '글 나.'], first], '처음 번호로');
    await store.writing;
    const three = await d.open();
    assert.equal(three.kept((s) => s.startsWith('unsent:')).length, 1, '거절된 글만 남음');
  });
});

test('화면을 열지 않은 대화의 줄도 이어지면 감(껐다 켠 뒤에도)', async (t) => {
  const d = disk();
  const p = await room5(t, { drafts: await d.open() });
  await p.cut();
  await p.send('글 가.'); await p.send('글 나.');
  await p.room.drafts.writing;
  const store = await d.open(), sent = [];
  let on = false;
  const room = { epoch: 3, drafts: store, get connected() { return on; }, api: async (m, path, body) => { sent.push([path, body?.body]); return { messages: [{ id: 90 + sent.length }] }; } };
  await settleUnsent(room, 1); assert.deepEqual(sent, [], '끊겨 있으면 그대로');
  on = true;
  await settleUnsent(room, 1); await wait(p, 10);
  assert.deepEqual(sent, [['/api/rooms/7/messages', '글 가.'], ['/api/rooms/7/messages', '글 나.']]);
  assert.equal(roomDraft(room, 1, 7, null).snapshot().outbox.length, 0);
});

test('워크스페이스에서 빠지면 줄 선 글은 저절로 가지 않고 ↻ 로 남음', async (t) => {
  const p = await room5(t);
  await p.cut();
  await p.send('글 가.');
  await p.s.run(() => pauseRooms(p.room, [7])); await p.rest();
  assert.deepEqual(p.tail(1), [['글 가.', '↻']]);
  await p.link();
  assert.deepEqual(bodies(p), []);
});

for (const [minutes, sent] of [[4, 1], [5, 0]]) {
  test(`봇을 부른 글: 끊긴 지 ${minutes}분 뒤에 이어지면 ${sent ? '묻는 창 없이 감' : '저절로 가지 않고, 갔는지 물은 뒤 ↻'}`, async (t) => {
    const p = await room5(t);
    const asked = [];
    p.room.authorizeBotCalls = async (o) => { asked.push(o.quiet); return o.meta; };
    p.server.drop = 1;
    await p.s.run(() => { void p.draft().push({ cid: 'cid-bot-0001', roomId: 7, threadId: null, state: 'sending', text: '글 봇.', files: [], tries: 0, createdAt: Date.now(), authorId: 1, authorName: '나', body: { kind: 'chat', body: '글 봇.', clientId: 'cid-bot-0001', meta: { aiMentions: [5] } } }, async () => { throw Object.assign(new Error('끊김'), { code: 'offline' }); }); });
    await p.cut();
    assert.deepEqual(p.tail(1), [['글 봇.', '시계']]);
    p.server.drop = 0;
    const now = Date.now;
    Date.now = () => now() + minutes * 60e3 + 100;
    try { await p.link(); } finally { Date.now = now; }
    await wait(p, 20);
    assert.deepEqual([p.server.posts.length, asked, p.tail(1)[0][1]], [sent, sent ? [true] : [], sent ? '' : '돎'], `${minutes}분`); // 한 번 보냈던 글이라 갔는지 묻는 동안은 도는 표시
  });
}
