// 이미 있던 대화를 아직 읽지 못한 채 열었을 때: 새 작업 안내가 나오면 하던 대화가 사라진 것처럼 보여요(S5P-58).
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, phone, quietRoom } from './support/screen.mjs';
import { join, line, mac } from './support/twoMacs.mjs';
import { until } from '../../server/test/support/until.mjs';

const { SoloChat } = await load('ui/HomeAi.jsx');
const { WorkspaceScreen } = await load('ui/WorkspaceScreen.jsx');
const { SvcBotChat } = await load('ui/SvcBots.jsx');
const { ScopeFeed } = await load('ui/aiFeed.js');
const { RemoteAi } = await load('bridge/remote.js');
const KEY = 'solo:claude:k1';
const old = () => mac('a', { device: 'MacBook', key: KEY, log: [line('a0', '첫 요청', 'me'), line('a1', 'A의 답')] });

const said = (x) => /A의 답/.test(x.rows);
const greets = (x) => x.intro > 0;

/** macs: 이 폰이 화면을 열 때 이미 아는 Mac 목록(null: 아직 목록을 받지 못함) */
async function open(t, locale, { a, macs, room: inRoom = false, want }) {
  const s = await phone(t, locale);
  const make = s.doc.createElement.bind(s.doc); // 칩의 글자 폭을 재는 캔버스
  s.doc.createElement = (tag, ...x) => Object.assign(make(tag, ...x), tag === 'canvas' ? { getContext: () => ({ measureText: (v) => ({ width: v.length * 8 }) }) } : {});
  const p = join(RemoteAi, macs || [], { timeoutMs: 30000 });
  const late = []; const tell = p.tell; let slow = false;
  p.tell = (...x) => (slow ? late.push(x) : tell(...x)); // Mac 의 답을 붙들어 두고 읽는 동안을 봐요
  if (!macs) p.remote.reset(); // 목록을 받기 전
  const room = quietRoom({ remote: p.remote, epoch: 1, user: { id: 7 }, rooms: [], aiDrafts: null });
  const looks = []; // 그릴 때마다의 본문
  const look = () => ({ rows: s.all('.ai-row').map((x) => x.textContent).join('|'), intro: s.all('.ai-intro').length, waits: s.all('.sk-bubble').length > 0, fails: s.all('.load-fail').length });
  const draw = async () => { await s.settle(); looks.push(look()); return look(); };
  const settle = async (want) => { // 바라는 모습이 될 때까지 그리고, 그 뒤 조금 더 그려 되돌아가지 않는지 봐요
    if (want) await until(async () => want(await draw()), '바라는 모습', 10e3);
    for (let i = 0; i < 4; i += 1) await draw();
  };
  const shared = { room, me: { id: 7 }, toast() {}, onBack() {} };
  if (inRoom) await s.open(WorkspaceScreen, { ...shared, roomId: 5, roomTitle: '점심방', onViewMessage() {} });
  else await s.open(SoloChat, { ...shared, sKey: KEY, ai: 'claude', name: '장바구니', cwd: '/w', mac: a.sid });
  looks.push(look());
  await settle(want);
  const hold = (on) => { slow = on; if (!on) late.splice(0).forEach((x) => tell(...x)); };
  return { s, p, look, looks, hold, act: async (fn, want) => { await s.run(fn); looks.push(look()); await settle(want); } };
}

for (const locale of ['ko', 'en']) {
  test(`꺼진 앱을 알림으로 열어 Mac 소식이 늦게 와도 새 작업 안내 없이 뼈대 다음에 대화가 나와요(${locale})`, async (t) => {
    const a = old();
    const v = await open(t, locale, { a, macs: null });
    assert.deepEqual([v.look().waits, v.s.all('.mac-banner').length], [true, 0], '아직 모르는 동안은 읽는 중: Mac 이 없다고 하지 않아요');
    v.hold(true);
    await v.act(() => v.p.status([a]));
    assert.deepEqual(v.look(), { rows: '', intro: 0, waits: true, fails: 0 }, '읽는 동안은 뼈대');
    await v.act(() => v.hold(false), said);
    assert.match(v.look().rows, /A의 답/);
    assert.equal(v.look().waits, false);
    assert.equal(v.looks.filter((x) => x.intro).length, 0, '한 번도 나오지 않음');
  });

  test(`Mac 이 꺼진 채 열면 본문을 비워 두고, 켜지면 뼈대 다음에 대화가 나와요(${locale})`, async (t) => {
    const a = old(); a.on = false;
    const v = await open(t, locale, { a, macs: [a] });
    assert.deepEqual(v.look(), { rows: '', intro: 0, waits: false, fails: 0 });
    assert.equal(v.s.all('.mac-banner').length, 1, '까닭은 위 띠 하나');
    a.on = true; v.hold(true);
    await v.act(() => v.p.status());
    assert.deepEqual(v.look(), { rows: '', intro: 0, waits: true, fails: 0 }, '켜진 뒤의 첫 읽기도 처음 여는 것처럼');
    await v.act(() => v.hold(false), said);
    assert.match(v.look().rows, /A의 답/);
    assert.equal(v.looks.filter((x) => x.intro).length, 0);
  });
}

test('목록을 받았더니 Mac 이 꺼져 있으면 뼈대를 거두고 본문을 비워 둬요', async (t) => {
  const a = old(); a.on = false;
  const v = await open(t, 'ko', { a, macs: null });
  assert.equal(v.look().waits, true);
  await v.act(() => v.p.status([a]), (x) => !x.waits);
  assert.deepEqual([v.look(), v.s.all('.mac-banner').length], [{ rows: '', intro: 0, waits: false, fails: 0 }, 1]);
});

for (const locale of ['ko', 'en']) test(`목록이 오지 않을 연결이면 뼈대를 거두고, 다시 이어져 목록이 오면 뼈대 다음에 대화가 나와요(${locale})`, async (t) => {
  const a = old();
  const v = await open(t, locale, { a, macs: null });
  assert.equal(v.look().waits, true);
  await v.act(() => v.p.remote.setStuck(true), (x) => !x.waits); // 서버와 오래 끊겼거나 실시간 연결만 막힘(까닭은 앱 맨 위 띠)
  assert.deepEqual([v.look(), v.s.all('.mac-banner').length], [{ rows: '', intro: 0, waits: false, fails: 0 }, 0], 'Mac 이 없다고도, 새 작업이라고도 하지 않아요');
  await v.act(() => v.p.remote.setStuck(false), (x) => x.waits);
  await v.act(() => v.p.remote.setStuck(true), (x) => !x.waits);
  v.hold(true);
  await v.act(() => v.p.status([a]), (x) => x.waits);
  await v.act(() => v.hold(false), said);
  assert.equal(v.looks.filter((x) => x.intro).length, 0);
});

test('서비스 봇 대화도 목록이 오지 않을 연결이면 뼈대를 거둬요', async (t) => {
  const s = await phone(t); const p = join(RemoteAi, [], { timeoutMs: 30000 }); p.remote.reset();
  await s.open(SvcBotChat, { room: quietRoom({ remote: p.remote, epoch: 1, serverUrl: 'https://a.example', user: { id: 7 } }), botId: 1, active: true, me: { id: 7 }, toast() {}, onBack() {} });
  const waits = () => s.all('.sk-bubble').length > 0;
  const till = (want) => until(async () => { await s.settle(); return waits() === want; }, `뼈대 ${want}`, 10e3);
  await till(true);
  await s.run(async () => p.remote.setStuck(true)); await till(false);
  assert.deepEqual([s.all('.mac-banner').length, s.all('.load-fail').length], [0, 0]);
  await s.run(async () => p.remote.setStuck(false)); await till(true);
});

test('읽었더니 정말 비어 있으면 새 작업 안내가 나오고, 그 뒤 Mac 이 꺼져도 그대로예요', async (t) => {
  const a = mac('a', { device: 'MacBook', key: KEY });
  const v = await open(t, 'ko', { a, macs: [a], want: greets });
  assert.deepEqual(v.look(), { rows: '', intro: 1, waits: false, fails: 0 });
  await v.act(() => v.p.power(a, false));
  assert.equal(v.look().intro, 1);
});

test('채널의 작업 공간도 같아요: Mac 이 꺼졌으면 비워 두고, 읽었더니 비었을 때만 안내', async (t) => {
  const a = mac('a', { device: 'MacBook' }); a.on = false;
  const v = await open(t, 'ko', { a, macs: [a], room: true });
  assert.equal(v.look().intro, 0);
  a.on = true;
  await v.act(() => v.p.status(), greets);
  assert.deepEqual(v.look(), { rows: '', intro: 1, waits: false, fails: 0 });
});

test('첫 읽기가 실패한 뒤 Mac 이 다시 켜지면 실패 글 대신 뼈대부터, 한 번 읽은 대화는 다시 이어져도 뼈대로 돌아가지 않아요', async (t) => {
  const a = old(); const p = join(RemoteAi, [a], { timeoutMs: 30000 });
  let fail = true; let reads = 0; // reads: 끝난 읽기의 수
  const feed = new ScopeFeed({ remote: p.remote, scope: { kind: 'solo', key: KEY } });
  const read = feed.api.history;
  feed.api = { ...feed.api, history: async (...x) => { try { if (fail) throw new Error('읽지 못함'); return await read(...x); } finally { reads += 1; } } };
  const seen = []; feed.subscribe(() => { const { loading, problem, read, entries } = feed.state; seen.push([loading, !!problem, read, entries.length]); });
  const done = async (n) => { await until(() => reads === n && !feed.state.loading && !feed.reading); };
  t.after(() => feed.stop());
  feed.start(); await done(1);
  assert.deepEqual(seen.at(-1), [false, true, false, 0]);
  p.power(a, false);
  fail = false; seen.length = 0;
  p.power(a, true); await done(2);
  assert.deepEqual(seen.find((x) => x[0]), [true, false, false, 0]);
  assert.deepEqual(seen.at(-1), [false, false, true, 2]);
  p.power(a, false); seen.length = 0;
  p.power(a, true); await done(3);
  assert.equal(seen.some((x) => x[0]), false);
});
