// 원격 내 AI의 폰 다리(src/bridge/remote.js): 가짜 소켓과 가짜 Mac으로 요청 → 결과, 스트림·승인 이벤트, Mac 고르기, 재전송·방향, 끊김·시간 초과.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { e2ee, openSigned as openFromSelf, sealSigned as sealToSelf, sealToSelf as sealUnsigned } from '@core/index.mjs';
import { RemoteAi, StreamView } from '../src/bridge/remote.js';
import { MobileRoom } from '../src/bridge/session.js';
import { withoutWaiting } from '../../app/test/support/heldTimers.mjs';
import { N, fakeServer, fakeSockets, memoryBackends, memoryPrefs, memorySecure, tick } from './support/fakes.mjs';

const pair = e2ee.generateKeyPair();
const ME = { userId: 4, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
const MAC1 = '1'.repeat(24);
const MAC2 = '2'.repeat(24);

// 가짜 Mac: 폰이 보낸 요청을 풀어 보고(op·args), 정한 답을 잠가 돌려줍니다.
function setup({ timeoutMs = 2000, authorizeAi = () => true } = {}) {
  const sent = [];
  const remote = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, timeoutMs, authorizeAi });
  const opened = (m) => openFromSelf(m.body, ME, { id: m.id, dir: 'p2m' }).value;
  const fromMac = (value, macSid = MAC1) => { const s = sealToSelf(value, ME, { dir: 'm2p', from: 'mac-dev' }); const msg = { type: 'remote', id: s.id, fromSid: macSid, body: s.body }; remote.onMessage(msg); return msg; };
  const answer = (m, value, ok = true) => fromMac(ok ? { t: 'result', re: m.id, ok: true, value } : { t: 'result', re: m.id, ok: false, error: value });
  remote.onMessage({ type: 'mac_status', macs: [{ sid: MAC1, device: 'MacBook', online: true, lastSeen: '2026-11-22T01:00:00Z', activeAt: 10 }, { sid: MAC2, device: 'iMac', online: true, lastSeen: '2026-11-22T00:00:00Z' }] });
  return { remote, sent, opened, fromMac, answer };
}

test('Mac 목록: mac_status 로 채우고, 보낼 Mac은 고른 Mac이나 가장 최근에 쓴 켜진 Mac. 켜진 Mac이 없으면 offline', async () => {
  const seen = [];
  const remote = new RemoteAi({ send: () => {}, me: () => ME });
  remote.on('macs', (m) => seen.push(m.length));
  await assert.rejects(remote.info(), (e) => e.code === 'offline');
  assert.equal(remote.onMessage({ type: 'mac_status', macs: [{ sid: MAC1, device: 'MacBook', online: false, lastSeen: '2026-11-22T05:00:00Z' }, { sid: MAC2, device: 'iMac', online: true, lastSeen: '2026-11-22T00:00:00Z' }, { sid: 'token-hash', online: true }] }), true);
  assert.deepEqual(remote.macs.map((m) => m.sid), [MAC1, MAC2], '모양이 틀린 줄은 버림');
  assert.equal(remote.mac.sid, MAC2, '꺼진 Mac은 고르지 않음');
  remote.pickMac(MAC1);
  assert.equal(remote.mac, null, '고른 Mac이 꺼져 있으면 보내지 않음');
  remote.pickMac(null);
  assert.equal(remote.mac.sid, MAC2);
  assert.deepEqual(seen, [2, 2, 2]);
});

// 최종 검토 B3: Mac 앱이 다시 시작되면 세션(sid)은 같고 꺼짐 → 켜짐만 와요. 화면이 그 사이 바뀐 Mac 상태를 다시 받도록 세대(macGen)가 올라요.
test('Mac 세대: 같은 Mac 이 꺼졌다 켜지거나 보낼 Mac 이 바뀌면 macGen 이 오르고, 켜져 있는 동안 온 같은 목록에는 그대로', () => {
  const remote = new RemoteAi({ send: () => {}, me: () => ME });
  const status = (online, extra = []) => remote.onMessage({ type: 'mac_status', macs: [{ sid: MAC1, device: 'MacBook', online, lastSeen: '2026-11-22T01:00:00Z' }, ...extra] });
  assert.equal(remote.macGen, 0);
  status(true);
  assert.equal(remote.macGen, 1, '처음 켜짐');
  status(true);
  assert.equal(remote.macGen, 1, '켜져 있는 동안 다시 온 목록은 세지 않음');
  status(false);
  assert.equal(remote.mac, null);
  assert.equal(remote.macGen, 1, '꺼짐은 세지 않음');
  status(true);
  assert.equal(remote.macGen, 2, '같은 sid 로 다시 켜짐(Mac 앱 다시 시작)');
  remote.disconnected();
  status(true);
  assert.equal(remote.macGen, 3, '폰이 다시 붙은 뒤 켜진 Mac');
  status(true, [{ sid: MAC2, device: 'iMac', online: true, lastSeen: '2026-11-22T00:00:00Z' }]);
  remote.pickMac(MAC2);
  assert.equal(remote.macGen, 4, '보낼 Mac 을 바꿈');
});

// 전체 QA PA5-08: 고른 Mac 은 앱을 다시 켜도 그대로예요(계정마다 따로). 사라진 Mac 을 붙들고 막혀 있지도 않아요.
test('고른 Mac 은 다시 켠 앱에서도 이어지고, 자동으로 되돌리면 지워짐', () => {
  let kept = null;
  const pickStore = { get: () => kept, set: (v) => { kept = v; } };
  const macs = [{ sid: MAC1, device: 'MacBook', online: true, activeAt: 10 }, { sid: MAC2, device: 'iMac', online: true, activeAt: 5 }];
  const start = (list = macs) => { const r = new RemoteAi({ send: () => {}, me: () => ME, pickStore }); r.onMessage({ type: 'mac_status', macs: list }); return r; };
  const first = start();
  assert.equal(first.mac.sid, MAC1, '고르기 전에는 최근 Mac');
  first.pickMac(MAC2);
  assert.deepEqual(kept, { sid: MAC2, device: 'iMac' });
  const again = start();
  assert.equal(again.mac.sid, MAC2);
  assert.equal(again.macGen, 1, '이어서 고른 것은 바꾼 것이 아님');
  const off = start([macs[0], { ...macs[1], online: false }]);
  assert.equal(off.picked, MAC2, '꺼져 있을 뿐이면 고른 채로');
  assert.equal(off.mac, null);
  again.pickMac(MAC1, { keep: false });
  assert.equal(again.mac.sid, MAC1);
  assert.equal(start().mac.sid, MAC2, '알림이 잠깐 바꾼 Mac 은 남기지 않음');
  again.pickMac(null);
  assert.equal(kept, null);
  assert.equal(start().picked, null);
});

test('고른 Mac 이 목록에서 사라지면 다시 로그인한 같은 이름의 Mac 으로, 알 수 없으면 자동으로', () => {
  const MAC3 = '3'.repeat(24);
  let kept = { sid: MAC2, device: 'iMac' };
  const pickStore = { get: () => kept, set: (v) => { kept = v; } };
  const start = (list) => { const r = new RemoteAi({ send: () => {}, me: () => ME, pickStore }); r.onMessage({ type: 'mac_status', macs: list }); return r; };
  const book = { sid: MAC1, device: 'MacBook', online: true, activeAt: 10 };
  const r = start([book, { sid: MAC3, device: 'iMac', online: true, activeAt: 1 }]);
  assert.equal(r.mac.sid, MAC3);
  assert.deepEqual(kept, { sid: MAC3, device: 'iMac' });
  r.onMessage({ type: 'mac_status', macs: [] });
  assert.equal(r.picked, MAC3, '빈 목록만으로는 버리지 않음');
  r.onMessage({ type: 'mac_status', macs: [book] });
  assert.equal(r.mac.sid, MAC1);
  assert.equal(kept, null);
  kept = { sid: MAC2, device: 'iMac' };
  assert.equal(start([book, { sid: MAC3, device: 'iMac', online: true }, { sid: '4'.repeat(24), device: 'iMac', online: true }]).picked, null, '같은 이름이 둘이면 넘겨짚지 않음');
  for (const wrong of [{ sid: 'x' }, 'x', 3]) { kept = wrong; assert.equal(start([book]).mac.sid, MAC1); }
  const broken = new RemoteAi({ send: () => {}, me: () => ME, pickStore: { get() { throw new Error('x'); }, set() { throw new Error('x'); } } });
  broken.onMessage({ type: 'mac_status', macs: [book] });
  broken.pickMac(MAC1);
  assert.equal(broken.mac.sid, MAC1, '보관소가 고장 나도 이번 실행에서는 됨');
});

test('알림이 잠깐 바꾼 Mac 은 작업을 나오면 앞서 고른 Mac 으로 돌아가고, 그사이 직접 골랐으면 그대로', () => {
  const macs = [{ sid: MAC1, device: 'MacBook', online: true, activeAt: 10 }, { sid: MAC2, device: 'iMac', online: true, activeAt: 5 }];
  const r = new RemoteAi({ send: () => {}, me: () => ME });
  r.onMessage({ type: 'mac_status', macs });
  r.returnMac();
  assert.equal(r.picked, null);
  r.pickMac(MAC2, { keep: false }); r.returnMac();
  assert.deepEqual([r.picked, r.mac.sid], [null, MAC1], '자동이었으면 자동으로');
  r.pickMac(MAC1); const gen = r.macGen;
  r.pickMac(MAC2, { keep: false }); r.pickMac(MAC2, { keep: false }); r.returnMac(); r.returnMac();
  assert.deepEqual([r.mac.sid, r.macGen], [MAC1, gen + 2]);
  r.pickMac(MAC2, { keep: false }); r.pickMac(MAC2); r.returnMac();
  assert.equal(r.mac.sid, MAC2, '직접 고른 Mac');
  // 보이는 묶음의 작업만 봐요: 다른 탭에 둔 작업은 그 Mac 을 붙들지 않고, 돌아오면 다시 그 Mac 으로
  const app = readFileSync(new URL('../src/ui/MobileApp.jsx', import.meta.url), 'utf8');
  assert.match(app, /if \(!taskMac\) \{ if \(!inTask \|\| was\) remote\?\.returnMac\?\.\(\); return undefined; \}/);
  assert.match(app, /lend\.enter\(remote, taskKey, taskMac\);/);
  assert.match(app, /if \(inBot\) lend\.leave\(remote, taskKey, taskMac\);/);
});

test('알림의 Mac 은 다른 탭에 다녀와도 이어 보고, 다른 Mac 으로 쓰던 봇은 나중에 그 Mac 이 켜져도 바꾸지 않아요', async () => {
  const { lentMacs } = await import('../src/ui/lentMac.js');
  const start = (second) => {
    const r = new RemoteAi({ send: () => {}, me: () => ME });
    const say = (online) => r.onMessage({ type: 'mac_status', macs: [{ sid: MAC1, device: '맥 하나', online: true, activeAt: 9 }, { sid: MAC2, device: '맥 둘', online, activeAt: 1 }] });
    say(second);
    return { r, say, lend: lentMacs() };
  };
  const a = start(true);
  a.lend.enter(a.r, 'bot', MAC2); assert.equal(a.r.mac.sid, MAC2);
  a.lend.leave(a.r, 'bot', MAC2); a.r.returnMac(); assert.equal(a.r.mac.sid, MAC1, '다른 탭');
  a.lend.enter(a.r, 'bot', MAC2); assert.equal(a.r.mac.sid, MAC2, '돌아오면 다시');
  a.lend.leave(a.r, 'bot', MAC2); a.r.returnMac(); a.r.pickMac(MAC1);
  a.lend.enter(a.r, 'bot', MAC2); assert.equal(a.r.mac.sid, MAC1, '직접 고른 뒤');
  const b = start(false);
  b.lend.enter(b.r, 'bot', MAC2); assert.equal(b.r.mac.sid, MAC1, '꺼져 있어 고른 Mac 으로');
  b.lend.leave(b.r, 'bot', MAC2); b.say(true);
  b.lend.enter(b.r, 'bot', MAC2); assert.equal(b.r.mac.sid, MAC1, '쓰던 Mac 그대로');
  for (const [name, cut, on] of [['떠날 때 꺼져 있었음', [1, 0], true], ['돌아올 때 꺼져 있음', [0, 1], false]]) {
    const c = start(true);
    c.lend.enter(c.r, 'bot', MAC2);
    if (cut[0]) c.say(false);
    c.lend.leave(c.r, 'bot', MAC2); c.r.returnMac();
    c.say(on);
    c.lend.enter(c.r, 'bot', MAC2); c.say(true);
    assert.equal(c.r.mac.sid, MAC2, name);
  }
});

test('이름이 같은 다른 Mac(함께 켜져 있던 것)으로는 말없이 바꾸지 않음', () => {
  let kept = null;
  const pickStore = { get: () => kept, set: (v) => { kept = v; } };
  const a = { sid: MAC1, device: 'MacBook', online: true, activeAt: 1 }; const b = { sid: MAC2, device: 'MacBook', online: true, activeAt: 5 };
  const start = (list) => { const r = new RemoteAi({ send: () => {}, me: () => ME, pickStore }); r.onMessage({ type: 'mac_status', macs: list }); return r; };
  const r = start([a, b]);
  r.pickMac(MAC1);
  r.onMessage({ type: 'mac_status', macs: [a, b] });
  assert.deepEqual(kept, { sid: MAC1, device: 'MacBook', seen: [MAC2] });
  assert.equal(start([b]).picked, null, '앱을 다시 켜도');
  kept = { sid: MAC1, device: 'MacBook', seen: [MAC2] };
  assert.equal(start([b, { ...a, sid: '3'.repeat(24) }]).picked, '3'.repeat(24), '다시 로그인한 그 Mac 은 이어 씀');
});

test('고른 Mac 은 계정마다 따로이고, 로그아웃하면 기기에서 지움', async () => {
  const server = fakeServer();
  await server.addUser('a@example.com', 'correct-horse-1');
  await server.addUser('b@example.com', 'correct-horse-1');
  const prefs = memoryPrefs();
  const backends = memoryBackends();
  const room = new MobileRoom({ secure: memorySecure(), prefs, openBackend: (n) => backends.open(n), dropBackend: (n) => backends.drop(n), fetch: server.fetch, WebSocket: fakeSockets().FakeSocket, kdf: { N, minN: N } });
  const macs = [{ sid: MAC1, device: 'MacBook', online: true, activeAt: 10 }, { sid: MAC2, device: 'iMac', online: true, activeAt: 5 }];
  const saved = () => [...prefs.map.keys()].filter((k) => k.startsWith('remoteMac:'));
  const twins = () => [...prefs.map].filter(([k, v]) => k.startsWith('remoteTwins:') && v).length;
  await room.login('a@example.com', 'correct-horse-1');
  room.remote.onMessage({ type: 'mac_status', macs });
  room.remote.pickMac(MAC2);
  room.remote.twinStore.set(['dev-a']);
  assert.deepEqual([saved().length, twins(), room.remote.twinStore.get()], [1, 1, ['dev-a']]);
  await room.logout();
  assert.equal(room.remote.picked, null);
  assert.deepEqual([saved(), twins()], [[], 0]);
  await room.login('b@example.com', 'correct-horse-1');
  room.remote.onMessage({ type: 'mac_status', macs });
  assert.equal(room.remote.mac.sid, MAC1, '앞 사람이 고른 것을 쓰지 않음');
  // 계정을 바꿨다 돌아오면 그 계정이 고른 Mac 그대로
  room.remote.pickMac(MAC2);
  await room.park();
  const { id: a } = await room.login('a@example.com', 'correct-horse-1');
  room.remote.onMessage({ type: 'mac_status', macs });
  assert.equal(room.remote.mac.sid, MAC1);
  await room.switchTo((await room.accounts()).find((x) => x.userId !== a).key);
  room.remote.onMessage({ type: 'mac_status', macs });
  assert.equal(room.remote.mac.sid, MAC2);
});

test('요청: 고른 Mac으로 잠가 보내고(서버가 보는 body 에 평문 없음), Mac의 결과로 풀림. 실패는 code 가 붙은 오류', async () => {
  const t = setup();
  assert.equal(t.remote.mac.sid, MAC1, '마지막 입력이 더 최근인 Mac');
  const p = t.remote.solo.send('claude:k1', '비밀 질문', { image: { name: 'a.png', bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]) } });
  assert.deepEqual(t.opened(t.sent[0]), { op: 'consent.preflight', args: { op: 'solo.send', key: 'claude:k1' } });
  t.answer(t.sent[0], { provider: 'claude' });
  await tick();
  const m = t.sent[1];
  assert.deepEqual(Object.keys(m).sort(), ['body', 'id', 'toSid', 'type']);
  assert.equal(m.toSid, MAC1);
  assert.ok(!m.body.includes('비밀') && !m.body.includes('solo.send'));
  assert.deepEqual(t.opened(m), { op: 'solo.send', args: { consentProvider: 'claude', key: 'claude:k1', text: '비밀 질문', image: { name: 'a.png', data: e2ee.toBase64url(new Uint8Array([0x89, 0x50, 0x4e, 0x47])) } } });
  t.answer(m, { queued: true });
  assert.deepEqual(await p, { queued: true });
  // 여러 요청의 모양
  const calls = [
    [() => t.remote.info(), 'info', {}],
    [() => t.remote.solo.list(), 'solo.list', { channels: true }],
    [() => t.remote.solo.list(true), 'solo.list', { channels: true, again: true }],
    [() => t.remote.solo.history('claude:k1', 'c1'), 'solo.history', { key: 'claude:k1', cursor: 'c1' }],
    [() => t.remote.solo.start('codex', '/work/shop'), 'solo.start', { ai: 'codex', folder: '/work/shop' }],
    [() => t.remote.solo.stop('claude:k1'), 'solo.stop', { key: 'claude:k1' }],
    [() => t.remote.solo.watch('claude:k1'), 'solo.watch', { key: 'claude:k1' }],
    [() => t.remote.room.ask(12, '요약해 줘'), 'room.ask', { roomId: 12, text: '요약해 줘' }],
    [() => t.remote.room.log(12, 15), 'room.log', { roomId: 12, cursor: 15 }],
    [() => t.remote.room.stop(12), 'room.stop', { roomId: 12 }],
    [() => t.remote.room.unwatch(12), 'unwatch', { scope: { kind: 'room', roomId: 12 } }],
    [() => t.remote.approvals.list(), 'approval.list', {}],
    [() => t.remote.approvals.respond(7, 'once'), 'approval.respond', { id: 7, answer: 'once', shows: 'parts' }], // 이 폰은 칸을 모두 그려요(옛 폰과 가름)
  ];
  for (const [fn, op, args] of calls) {
    const done = fn();
    if (op === 'room.ask') {
      t.answer(t.sent.at(-1), { provider: 'claude' });
      await tick();
      args.consentProvider = 'claude';
    }
    const sent = t.sent.at(-1);
    assert.deepEqual(t.opened(sent), { op, args }, op);
    t.answer(sent, op === 'solo.list' ? { rows: [{ key: 'claude:k1' }] } : op === 'solo.start' ? { key: 'codex:new' } : op === 'approval.list' ? { items: [] } : { ok: 1 });
    await done;
  }
  const part = t.remote.solo.list(); // Mac 이 아직 읽지 못한 플랫폼은 줄 목록에 붙어 와요
  t.answer(t.sent.at(-1), { rows: [{ key: 'claude:k1' }], failed: ['codex'] });
  const got = await part;
  assert.deepEqual([got.map((r) => r.key), got.failed, got.waiting], [['claude:k1'], ['codex'], undefined]);
  const fail = t.remote.approvals.respond(7, 'room');
  t.answer(t.sent.at(-1), { code: 'mac_only', message: 'Mac에서 답해야 하는 요청이에요.' }, false);
  await assert.rejects(fail, (e) => e.code === 'mac_only' && /Mac/.test(e.message));
});

test('에이전트 세션 시작은 선택한 모델을 전달하고 기본 선택은 구형 Mac과 호환된다', async () => {
  const t = setup();
  // 예전에는 연결한 모델(llm)로 시험했어요. 그 모델을 없애 Codex 로 바꿨습니다.
  const withModel = t.remote.solo.start('codex', '', 'gpt-5');
  let sent = t.sent.at(-1);
  assert.deepEqual(t.opened(sent), { op: 'solo.start', args: { ai: 'codex', folder: '', model: 'gpt-5' } });
  t.answer(sent, { key: 'codex:new' });
  assert.equal(await withModel, 'codex:new');
  const legacy = t.remote.solo.start('claude', '/work/shop');
  sent = t.sent.at(-1);
  assert.deepEqual(t.opened(sent), { op: 'solo.start', args: { ai: 'claude', folder: '/work/shop' } });
  t.answer(sent, { key: 'claude:new' });
  assert.equal(await legacy, 'claude:new');
  // 새 작업 시트에서 승인 방식을 바꿨으면(PH-018) mode 도 함께, 바꾸지 않았으면(undefined) 보내지 않아요
  const withMode = t.remote.solo.start('claude', '', 'opus', 'high', 'acceptEdits');
  sent = t.sent.at(-1);
  assert.deepEqual(t.opened(sent), { op: 'solo.start', args: { ai: 'claude', folder: '', model: 'opus', effort: 'high', mode: 'acceptEdits' } });
  t.answer(sent, { key: 'claude:m' });
  assert.equal(await withMode, 'claude:m');
  const noMode = t.remote.solo.start('claude', '', 'opus', 'high', undefined);
  sent = t.sent.at(-1);
  assert.deepEqual(t.opened(sent), { op: 'solo.start', args: { ai: 'claude', folder: '', model: 'opus', effort: 'high' } });
  t.answer(sent, { key: 'claude:n' });
  await noMode;
});

test('말 보내기는 보내기 전과 끝난 뒤를 알려요: 작업·채널·끼워 넣기(승인 대기 목록이 들어요, S2A-51)', async () => {
  const t = setup();
  const said = [];
  t.remote.on('saying', (x) => said.push(x));
  const solo = { kind: 'solo', key: 'claude:k1' }, room = { kind: 'room', roomId: 12 };
  for (const [go, scope] of [[() => t.remote.solo.send('claude:k1', '고쳐 줘'), solo], [() => t.remote.room.ask(12, '고쳐 줘'), room], [() => t.remote.queue.steer(solo), solo]]) {
    for (const ok of [true, false]) {
      const p = go();
      assert.deepEqual([said.length, said[0].scope, said[0].on], [1, scope, true], '보내기 전에');
      if (t.opened(t.sent.at(-1)).op === 'consent.preflight') { t.answer(t.sent.at(-1), { provider: 'claude' }); await tick(); }
      t.answer(t.sent.at(-1), ok ? { queued: true } : { code: 'timeout', message: '' }, ok);
      if (ok) await p; else await assert.rejects(p);
      const [first, last] = said.splice(0);
      assert.deepEqual([last.scope, last.on, last.ok, last.send === first.send], [scope, false, ok, true]);
    }
  }
});

test('멈추기는 보내기 전에 무엇을 멈추는지, 끝나면 정말 멈췄는지 알려요. 셋 다 답은 불리언(승인 대기 목록이 들어요, S2M-06)', async () => {
  const t = setup();
  const said = [];
  t.remote.on('stopping', ({ scope, on, stopped }) => said.push([scope, on, on ? t.sent.length : stopped]));
  const solo = { kind: 'solo', key: 'claude:k1' };
  const ok = t.remote.solo.stop('claude:k1');
  t.answer(t.sent.at(-1), { stopped: true });
  assert.equal(await ok, true);
  assert.deepEqual(said.splice(0), [[solo, true, 0], [solo, false, true]]);
  for (const go of [() => t.remote.solo.stop('claude:k1'), () => t.remote.room.stop(12)]) { // 멈출 것이 없었음
    const none = go();
    t.answer(t.sent.at(-1), { stopped: false });
    assert.equal(await none, false);
    assert.deepEqual(said.splice(0).map((x) => x.slice(1)).at(-1), [false, false]);
  }
  const no = t.remote.room.stop(12);
  t.answer(t.sent.at(-1), { code: 'timeout', message: '' }, false);
  await assert.rejects(no);
  assert.deepEqual(said.splice(0).map((x) => [x[0], x[1], x[1] || x[2]]), [[{ kind: 'room', roomId: 12 }, true, true], [{ kind: 'room', roomId: 12 }, false, false]]);
  const done = t.remote.svcBots.cancel(7, 9); // 이미 끝난 일
  t.answer(t.sent.at(-1), { stopped: false });
  assert.equal(await done, false);
  assert.deepEqual(said.map((x) => x[1] || x[2]), [true, false]);
  assert.deepEqual(said[0][0], { kind: 'svc', botId: 7, runId: 9 });
});

test('서버가 넘기지 못함(remote_error)·답 없음·연결 끊김·로그아웃은 기다리던 요청을 끝냄', async () => {
  const t = setup({ timeoutMs: 30 });
  const a = t.remote.info();
  t.remote.onMessage({ type: 'remote_error', id: t.sent.at(-1).id, code: 'offline' });
  await assert.rejects(a, (e) => e.code === 'offline');
  await assert.rejects(t.remote.info(), (e) => e.code === 'timeout');
  const t2 = setup();
  const b = t2.remote.info();
  t2.remote.disconnected();
  await assert.rejects(b, (e) => e.code === 'offline');
  assert.equal(t2.remote.mac, null, '끊기면 Mac을 꺼진 것으로 봄');
  const t3 = setup();
  const c = t3.remote.info();
  t3.remote.reset();
  await assert.rejects(c, (e) => e.code === 'locked');
  assert.deepEqual(t3.remote.macs, []);
});

// 최종 검토 B3: 폰 소켓이 다시 붙는 사이(열려 있지 않음)에 보낸 요청은 conn.send 가 소리 없이 버려, Mac 에는 오지 않는데 30초를 기다렸어요.
test('보내지 못한 요청(보내는 쪽이 false)은 기다리지 않고 바로 offline 으로 끝나고 "다시 연결하고 있어요"라고 알림', async (t0) => {
  const remote = new RemoteAi({ send: () => false, me: () => ME, timeoutMs: 60e3 });
  remote.onMessage({ type: 'mac_status', macs: [{ sid: MAC1, device: 'MacBook', online: true, lastSeen: '2026-11-22T01:00:00Z' }] });
  // 시간 제한(60초)까지 기다리지 않음
  await withoutWaiting(t0, 60e3, () => assert.rejects(remote.solo.list(), (e) => e.code === 'offline' && e.message === 'Mac과 다시 연결하고 있어요.'));
  assert.equal(remote.waiting.size, 0, '기다리는 요청을 남기지 않음');
  // 예전처럼 아무것도 돌려주지 않는 send 는 보낸 것으로 봄(시험·다른 다리 호환)
  const t = setup({ timeoutMs: 30 });
  await assert.rejects(t.remote.info(), (e) => e.code === 'timeout');
});

test('승인 이벤트는 선택한 Mac에서만 받아 현재 대기 화면에 전달한다', () => {
  const t = setup();
  const seen = [];
  t.remote.approvals.on('request', a => seen.push(a.id));
  t.remote.approvals.on('closed', a => seen.push(-a.id));
  t.fromMac({ t: 'event', ev: 'approval', approval: { id: 1 } }, MAC1);
  t.remote.pickMac(MAC2);
  t.fromMac({ t: 'event', ev: 'approval_closed', id: 1, reason: 'answered' }, MAC1);
  t.fromMac({ t: 'event', ev: 'approval', approval: { id: 2 } }, MAC1);
  t.fromMac({ t: 'event', ev: 'approval', approval: { id: 1 } }, MAC2);
  t.fromMac({ t: 'event', ev: 'approval_closed', id: 1, reason: 'answered' }, MAC2);
  assert.deepEqual(seen, [1, 1, -1]);
});

test('서비스 봇의 바뀜 이벤트도 고른 Mac 의 것만 받아요(다른 Mac 의 도는 일이 화면을 덮지 않게)', () => {
  const t = setup();
  const seen = [];
  t.remote.on('svcBots', (x) => seen.push(x.active.length));
  t.remote.pickMac(MAC2);
  t.fromMac({ t: 'event', ev: 'svcBots', active: [{ runId: 1, botId: 1 }], changed: true }, MAC1);
  t.fromMac({ t: 'event', ev: 'svcBots', active: [], changed: true }, MAC2);
  assert.deepEqual(seen, [0]);
});

test('승인 응답의 대상은 바뀔 수 없고 선택 당시 보내기로 한 Mac의 결과만 받는다', async () => {
  const t = setup();
  const pending = t.remote.approvals.respond(1, 'once', MAC1);
  const request = t.sent[0];
  assert.equal(request.toSid, MAC1);
  t.remote.pickMac(MAC2);
  await assert.rejects(t.remote.approvals.respond(1, 'deny', MAC1), e => e.code === 'mac_changed');
  assert.equal(t.sent.length, 1);
  t.answer(request, { answered: true });
  assert.deepEqual(await pending, { answered: true });
});

test('이벤트: 스트림·활동·기록 줄·승인을 범위별로 받고, 같은 번호의 재전송과 되돌아온 내 요청·다른 열쇠의 것은 버림', async () => {
  const t = setup();
  const solo = [];
  const room = [];
  const all = [];
  const asks = [];
  const closed = [];
  t.remote.solo.on('stream', (e) => solo.push(e));
  t.remote.room.on('entry', (e) => room.push(e));
  t.remote.on('stream', (e) => all.push(e));
  t.remote.approvals.on('request', (a) => asks.push(a));
  t.remote.approvals.on('closed', (e) => closed.push(e));
  const ev = t.fromMac({ t: 'event', ev: 'stream', scope: { kind: 'solo', key: 'claude:k1' }, items: [{ streamId: 's1', begin: true }] });
  t.remote.onMessage(ev); // 같은 메시지 다시
  t.fromMac({ t: 'event', ev: 'stream', scope: { kind: 'room', roomId: 3 }, items: [] });
  t.fromMac({ t: 'event', ev: 'entry', scope: { kind: 'room', roomId: 3 }, entry: { id: 'e', type: 'ai', text: '답' } });
  t.fromMac({ t: 'event', ev: 'approval', approval: { id: 9, tool: 'Bash', detail: 'npm test', canRespond: true } });
  t.fromMac({ t: 'event', ev: 'approval_closed', id: 9, reason: 'answered' });
  t.fromMac({ t: 'event', ev: 'unknown-kind', x: 1 });
  // 내가 보낸 요청이 되돌아옴(방향 p2m) · 다른 열쇠
  const mine = sealToSelf({ t: 'event', ev: 'stream', scope: { kind: 'solo', key: 'x' } }, ME, { dir: 'p2m' });
  t.remote.onMessage({ type: 'remote', id: mine.id, body: mine.body });
  const other = e2ee.generateKeyPair();
  const foreign = sealToSelf({ t: 'event', ev: 'stream', scope: { kind: 'solo', key: 'y' } }, { userId: 4, publicKey: other.publicKey, ...e2ee.generateSignKeyPair() }, { dir: 'm2p' });
  t.remote.onMessage({ type: 'remote', id: foreign.id, body: foreign.body });
  assert.equal(solo.length, 1);
  assert.deepEqual(solo[0], { scope: { kind: 'solo', key: 'claude:k1' }, items: [{ streamId: 's1', begin: true }], mac: MAC1 }, '어느 Mac 의 소식인지 함께');
  assert.equal(all.length, 2);
  assert.deepEqual(room.map((e) => e.entry.text), ['답']);
  assert.deepEqual(asks, [{ id: 9, tool: 'Bash', detail: 'npm test', canRespond: true }]);
  assert.deepEqual(closed, [{ id: 9, reason: 'answered', mac: MAC1 }]);
  assert.equal(t.remote.onMessage({ type: 'event', event: 'message.new' }), false, '방 이벤트는 넘김');
});

test('StreamView: 보기 시작한 조각에 이어 붙이고, 놓친 조각이 있으면 stale, 새 진행·끝을 따름', () => {
  const v = new StreamView({ live: { streamId: 's1', parts: [{ id: 'p', kind: 'text', text: '안녕' }] } });
  assert.equal(v.apply([{ streamId: 's1', changes: [{ id: 'p', kind: 'text', from: 2, add: '하세요' }, { id: 't', kind: 'tool', tool: 'Bash', status: 'running' }] }]), 'ok');
  assert.deepEqual(v.parts, [{ id: 'p', kind: 'text', text: '안녕하세요' }, { id: 't', kind: 'tool', tool: 'Bash', status: 'running' }]);
  assert.equal(v.apply([{ streamId: 's1', changes: [{ id: 't', kind: 'tool', tool: 'Bash', status: 'done' }] }]), 'ok');
  assert.equal(v.parts[1].status, 'done');
  assert.equal(v.apply([{ streamId: 's1', changes: [{ id: 'p', kind: 'text', from: 99, add: 'x' }] }]), 'stale');
  assert.equal(v.apply([{ streamId: 's1', end: true }]), 'ok');
  assert.equal(v.live, false);
  assert.equal(v.apply([{ streamId: 's2', begin: true }, { streamId: 's2', changes: [{ id: 'a', kind: 'text', from: 0, add: '새' }] }]), 'ok');
  assert.deepEqual([v.live, v.parts], [true, [{ id: 'a', kind: 'text', text: '새' }]]);
  assert.equal(new StreamView(null).apply([{ streamId: 'zz', changes: [] }]), 'stale');
});

test('폰 세션(MobileRoom): room.remote 가 방 서버 소켓으로 오가고, mac_status·원격 메시지는 화면의 방 이벤트에 섞이지 않음', async () => {
  const server = fakeServer();
  await server.addUser('a@example.com', 'correct-horse-1');
  const sockets = fakeSockets();
  const backends = memoryBackends();
  const room = new MobileRoom({
    secure: memorySecure(), prefs: memoryPrefs(), openBackend: (n) => backends.open(n), dropBackend: (n) => backends.drop(n),
    deviceName: () => '시험 iPhone', fetch: server.fetch, WebSocket: sockets.FakeSocket, kdf: { N, minN: N },
  });
  await room.login('a@example.com', 'correct-horse-1');
  for (let i = 0; i < 3; i += 1) await tick();
  const ws = sockets.list.at(-1);
  ws.open();
  await tick();
  const events = [];
  room.on('event', (e) => events.push(e));
  const me = room.vault.me;
  ws.fire('message', { data: JSON.stringify({ type: 'mac_status', macs: [{ sid: MAC1, device: 'MacBook', online: true, lastSeen: '2026-11-22T00:00:00Z' }] }) });
  assert.equal(room.remote.mac.device, 'MacBook');
  const p = room.remote.info();
  const req = ws.sent.at(-1);
  assert.equal(req.type, 'remote');
  assert.equal(req.toSid, MAC1);
  assert.deepEqual(openFromSelf(req.body, me, { id: req.id, dir: 'p2m' }).value, { op: 'info', args: {} });
  const res = sealToSelf({ t: 'result', re: req.id, ok: true, value: { device: 'MacBook', ais: [], folders: [], approvals: true } }, me, { dir: 'm2p' });
  ws.fire('message', { data: JSON.stringify({ type: 'remote', id: res.id, fromSid: MAC1, body: res.body }) });
  assert.equal((await p).device, 'MacBook');
  assert.deepEqual(events, [], '원격 메시지는 방 이벤트로 넘기지 않음');
  const grant = { provider: 'codex', scope: 'ask', roomId: null };
  assert.equal(await room.remote.authorizeAi(grant), undefined, '물어볼 화면이 없으면 허락도 거절도 아니에요');
  const requested = [];
  room.requestAiConsent = async grants => { requested.push(grants); return false; };
  const denied = room.remote.ask.start({ question: 'private', expectedProvider: 'codex' });
  const check = ws.sent.at(-1);
  const preflight = sealToSelf({ t: 'result', re: check.id, ok: true, value: { provider: 'codex' } }, me, { dir: 'm2p', from: 'mac-test' });
  ws.fire('message', { data: JSON.stringify({ type: 'remote', id: preflight.id, fromSid: MAC1, body: preflight.body }) });
  await assert.rejects(denied, { code: 'consent_declined' });
  assert.deepEqual(requested, [[grant]]);
  assert.equal(ws.sent.at(-1), check);
  // 소켓이 닫혔는데 닫힘 알림이 아직 오지 않은 사이(Mac 은 켜짐으로 보임): 버려질 요청을 보내지 않고 바로 알림(최종 검토 B3)
  const before = ws.sent.length;
  ws.readyState = 3;
  await assert.rejects(room.remote.solo.list(), (e) => e.code === 'offline' && /다시 연결하고 있어요/.test(e.message));
  assert.equal(ws.sent.length, before, '닫힌 소켓으로는 보내지 않음');
  ws.readyState = 1;
  // 로그아웃하면 Mac 목록을 비움
  await room.logout();
  assert.deepEqual(room.remote.macs, []);
});

// 예전 Mac 은 없앤 에이전트(연결한 모델 'llm')와 그 모델 페이지(next)를 알려 줄 수 있어요. 이제 폰은 Claude·Codex 에 더해
// Mac 이 연결한 ACP 에이전트(Cursor·Gemini CLI 등)도 남기고, 'llm'·'internal'·id 모양이 맞지 않는 항목만 버립니다(예전 시험은 claude·codex 만 남는지 봤음).
test('Mac 정보는 Claude·Codex·ACP 에이전트를 남기고 llm·internal 은 버린다', async () => {
  const calls = [];
  const remote = { mac: { sid: 'first' }, request: async (op, args) => {
    calls.push([op, args]);
    return { device: 'MacBook', ais: [
      { id: 'claude', ok: true }, { id: 'llm', ok: true, choices: [{ id: 'p/m' }] }, { id: 'codex', ok: false },
      { id: 'cursor', name: 'Cursor', connected: true, ok: true, choices: [] },
      { id: 'qwen-code', name: 'Qwen Code', connected: true, ok: false, choices: [] },
      { id: 'internal', ok: true }, { id: 'Bad Id', ok: true }, { id: 7 }, null,
    ], next: 50 };
  } };
  const result = await RemoteAi.prototype.info.call(remote);
  assert.deepEqual(calls, [['info', undefined]]);
  assert.deepEqual(result.ais.map((ai) => ai.id), ['claude', 'codex', 'cursor', 'qwen-code']);
  assert.equal(result.ais[2].name, 'Cursor');
  remote.request = async () => ({ device: 'MacBook' });
  assert.deepEqual((await RemoteAi.prototype.info.call(remote)).ais, []);
});

// AI에게 묻기(ask.*): 폰은 질문·워크스페이스·앞선 쌍만 보내고, 답은 요청을 받은 Mac 의 ask 이벤트로만 받아요.
test('ask: status·start·stop·find 가 정해진 요청으로 나가고, ask 이벤트는 보낼 Mac 이 보낸 것만 받음', async () => {
  const t = setup();
  const seen = [];
  t.remote.ask.on((e) => seen.push(e));
  const s = t.remote.ask.status();
  t.answer(t.opened(t.sent[0]) && t.sent[0], { enabled: true, noticed: true, agent: { id: 'codex', name: 'Codex' }, ready: 'ok' });
  assert.equal((await s).agent.name, 'Codex');
  assert.deepEqual(t.opened(t.sent[0]), { op: 'ask.status', args: {} });
  const st = t.remote.ask.start({ question: '배포 일정', spaceId: 4, turns: [{ q: 'a', a: 'b' }], roomIds: [1], context: { roomId: 3, threadId: null } });
  assert.deepEqual(t.opened(t.sent[1]), { op: 'consent.preflight', args: { op: 'ask.start' } });
  t.answer(t.sent.pop(), { provider: 'codex' });
  await tick();
  t.answer(t.sent[1], { id: 'run1', agent: { id: 'codex', name: 'Codex' } });
  assert.deepEqual((await st).id, 'run1');
  assert.deepEqual(t.opened(t.sent[1]), { op: 'ask.start', args: { consentProvider: 'codex', question: '배포 일정', spaceId: 4, turns: [{ q: 'a', a: 'b' }], context: { roomId: 3, threadId: null } } }, '보는 채널 말고 그 밖의 값은 실리지 않음');
  const f = t.remote.ask.find('배포', null);
  t.answer(t.sent[2], { hits: [{ id: 1, roomId: 2, roomTitle: '배포 준비', authorName: '가온', createdAt: 'c', preview: '배포', threadId: null }] });
  assert.equal((await f).length, 1);
  assert.deepEqual(t.opened(t.sent[2]), { op: 'ask.find', args: { query: '배포', spaceId: null } });
  assert.equal('filter' in t.opened(t.sent[2]).args, false, '거르기를 고르지 않으면 filter 칸을 싣지 않음(예전 Mac 과도 같은 요청)');
  const stop = t.remote.ask.stop('run1');
  t.answer(t.sent[3], { stopped: true });
  assert.deepEqual(await stop, { stopped: true });
  t.fromMac({ t: 'event', ev: 'ask', id: 'run1', state: 'answer', text: '답', refs: [], sent: 0, scope: 'space' });
  t.fromMac({ t: 'event', ev: 'ask', id: 'run1', state: 'answer', text: '엉뚱한 Mac', refs: [] }, MAC2);
  assert.deepEqual(seen.map((e) => e.text), ['답'], '보낼 Mac 이 아닌 곳의 ask 이벤트는 버림');
});

// ---------- 출처 확인(보낸 기기의 서명)
function pairSetup(opts = {}) {
  const sent = [];
  const remote = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, timeoutMs: 2000, ...opts });
  remote.onMessage({ type: 'mac_status', macs: [{ sid: MAC1, device: 'MacBook', online: true, lastSeen: '2026-11-22T01:00:00Z' }] });
  const deliver = (s, macSid = MAC1) => remote.onMessage({ type: 'remote', id: s.id, fromSid: macSid, body: s.body });
  return { remote, sent, deliver };
}
const open = (m) => openFromSelf(m.body, ME, { id: m.id, dir: 'p2m' });

test('요청마다 이 계정의 서명이 붙고, Mac 이 서명하며 알려 준 기기 번호는 다음 요청의 받는 기기로 실림', async () => {
  const t = pairSetup();
  const p = t.remote.info();
  const first = open(t.sent[0]);
  assert.equal(first.signed, true);
  assert.equal(first.to, '', '처음에는 Mac 의 기기 번호를 모름');
  assert.deepEqual(first.value, { op: 'info', args: {} });
  t.deliver(sealToSelf({ t: 'result', re: t.sent[0].id, ok: true, value: { device: 'MacBook', ais: [] } }, ME, { dir: 'm2p', from: 'mac-dev-1' }));
  await p;
  t.remote.solo.list().catch(() => {});
  assert.equal(open(t.sent[1]).to, 'mac-dev-1');
});

test('받은 것의 서명이 맞지 않으면(서버가 만든 가짜·다른 서명 열쇠) 버림', async () => {
  const t = pairSetup({ timeoutMs: 80 });
  const p = t.remote.info();
  const id = t.sent[0].id;
  t.deliver(sealToSelf({ t: 'result', re: id, ok: true, value: { device: 'FAKE', ais: [] } }, { ...ME, ...e2ee.generateSignKeyPair() }, { dir: 'm2p' }));
  t.deliver(sealUnsigned({ t: 'result', re: id, ok: true, value: { device: 'FAKE', ais: [] }, s: { v: 1, from: '', to: '', sig: 'A'.repeat(86) } }, ME, { dir: 'm2p' }));
  await assert.rejects(p, (e) => e.code === 'timeout');
});

test('옛 Mac(서명 없음)의 답은 받고, 서명한 적 있는 Mac 의 서명 없는 것은 버림(옛 모양으로 되돌려 끼우기 막기)', async () => {
  const t = pairSetup();
  const p = t.remote.info();
  t.deliver(sealUnsigned({ t: 'result', re: t.sent[0].id, ok: true, value: { device: 'Old', ais: [] } }, ME, { dir: 'm2p' }));
  assert.equal((await p).device, 'Old');
  const q = t.remote.info();
  t.deliver(sealToSelf({ t: 'result', re: t.sent[1].id, ok: true, value: { device: 'New', ais: [] } }, ME, { dir: 'm2p', from: 'mac-dev-1' }));
  assert.equal((await q).device, 'New');
  const r = t.remote.info();
  t.deliver(sealUnsigned({ t: 'result', re: t.sent[2].id, ok: true, value: { device: 'DOWNGRADED', ais: [] } }, ME, { dir: 'm2p' }));
  t.deliver(sealToSelf({ t: 'result', re: t.sent[2].id, ok: true, value: { device: 'Real', ais: [] } }, ME, { dir: 'm2p', from: 'mac-dev-1' }));
  assert.equal((await r).device, 'Real', '서명 없는 가짜는 버려지고 진짜 답을 받음');
});

test('requireSigned: 서명 없는 Mac 의 답은 처음부터 버림', async () => {
  const t = pairSetup({ requireSigned: true, timeoutMs: 80 });
  const p = t.remote.info();
  t.deliver(sealUnsigned({ t: 'result', re: t.sent[0].id, ok: true, value: { device: 'Old', ais: [] } }, ME, { dir: 'm2p' }));
  await assert.rejects(p, (e) => e.code === 'timeout');
});

test('거절에 기기 번호가 없으면 info 를 Mac 마다 한 번만 물어 알아낸 뒤 다시 보냄', async () => {
  const t = pairSetup();
  const a = t.remote.solo.list();
  const b = t.remote.limits();
  for (const i of [0, 1]) t.deliver(sealToSelf({ t: 'result', re: t.sent[i].id, ok: false, error: { code: 'mac_changed', message: 'x' } }, ME, { dir: 'm2p' }));
  await tick();
  const infos = t.sent.slice(2).filter((m) => open(m).value.op === 'info');
  assert.equal(infos.length, 1, 'info 는 한 번만');
  t.deliver(sealToSelf({ t: 'result', re: infos[0].id, ok: true, value: {} }, ME, { dir: 'm2p', from: 'mac-dev-1' }));
  await tick();
  const retried = t.sent.slice(3).map(open);
  assert.deepEqual(retried.map((o) => [o.value.op, o.to]).sort(), [['limits', 'mac-dev-1'], ['solo.list', 'mac-dev-1']]);
  for (const m of t.sent.slice(3)) t.deliver(sealToSelf({ t: 'result', re: m.id, ok: true, value: { rows: [] } }, ME, { dir: 'm2p', from: 'mac-dev-1' }));
  assert.deepEqual(await a, []);
  assert.ok(await b);
});

test('info 로 기기 번호를 알아낸 뒤 늦게 온, 빈 받는 기기 요청의 거절은 그 번호를 지우지 않고 info 없이 바로 다시 보냄', async () => {
  const t = pairSetup();
  const list = t.remote.solo.list();
  const info = t.remote.info();
  t.deliver(sealToSelf({ t: 'result', re: t.sent[1].id, ok: true, value: { ais: [] } }, ME, { dir: 'm2p', from: 'mac-dev-1' }));
  await info;
  assert.equal(t.remote.deviceOf.get(MAC1), 'mac-dev-1');
  t.deliver(sealToSelf({ t: 'result', re: t.sent[0].id, ok: false, error: { code: 'mac_changed', message: 'x' } }, ME, { dir: 'm2p', from: 'mac-dev-1' }));
  await tick();
  assert.equal(t.remote.deviceOf.get(MAC1), 'mac-dev-1', '늦게 온 거절이 번호를 지우지 않음');
  assert.equal(t.sent.length, 3);
  assert.deepEqual([open(t.sent[2]).value.op, open(t.sent[2]).to], ['solo.list', 'mac-dev-1']);
  t.deliver(sealToSelf({ t: 'result', re: t.sent[2].id, ok: true, value: { rows: [] } }, ME, { dir: 'm2p', from: 'mac-dev-1' }));
  assert.deepEqual(await list, []);
});

test('새 Mac 이 서명 없는 요청을 거절하면 phone_update 코드로 오고, 다른 Mac 용이라는 mac_changed 를 받으면 기기 번호를 잊음', async () => {
  const t = pairSetup();
  const p = t.remote.info();
  t.deliver(sealToSelf({ t: 'result', re: t.sent[0].id, ok: false, error: { code: 'phone_update', message: '폰 앱을 업데이트해 주세요.' } }, ME, { dir: 'm2p', from: 'mac-dev-1' }));
  await assert.rejects(p, (e) => e.code === 'phone_update' && /업데이트/.test(e.message));
  assert.equal(t.remote.deviceOf.get(MAC1), 'mac-dev-1');
  const q = t.remote.info();
  t.deliver(sealToSelf({ t: 'result', re: t.sent[1].id, ok: false, error: { code: 'mac_changed', message: '다른 Mac' } }, ME, { dir: 'm2p', from: 'mac-dev-2' }));
  await assert.rejects(q, (e) => e.code === 'mac_changed');
  assert.equal(t.remote.deviceOf.has(MAC1), false);
});

// 앱을 새로 켠 직후 에이전트 탭: 기기 번호를 모르는 첫 요청을 Mac 이 mac_changed 로 거절하면, 그 서명된 거절(또는 info)로 기기 번호를 알아내 한 번만 다시 보내요.
test('기기 번호를 모르는 첫 요청이 mac_changed 로 거절되면 기기 번호를 알아낸 뒤 같은 요청을 한 번 다시 보냄(묶인 요청은 다시 보내지 않음)', async () => {
  const t = pairSetup();
  const reject = (i, from = 'mac-dev-1') => t.deliver(sealToSelf({ t: 'result', re: t.sent[i].id, ok: false, error: { code: 'mac_changed', message: '다른 Mac으로 보낸 요청이에요.' } }, ME, { dir: 'm2p', from }));
  const list = t.remote.solo.list();
  const limits = t.remote.limits();
  assert.deepEqual(t.sent.map((m) => [open(m).value.op, open(m).to]), [['solo.list', ''], ['limits', '']]);
  reject(0);
  reject(1);
  await tick();
  const again = t.sent.slice(2).map(open);
  assert.deepEqual(again.map((o) => [o.value.op, o.to]).sort(), [['limits', 'mac-dev-1'], ['solo.list', 'mac-dev-1']], '서명된 거절로 알게 된 번호로 바로 다시 보냄');
  for (const m of t.sent.slice(2)) {
    const op = open(m).value.op;
    t.deliver(sealToSelf({ t: 'result', re: m.id, ok: true, value: op === 'solo.list' ? { rows: [{ key: 'a' }] } : { ok: 1 } }, ME, { dir: 'm2p', from: 'mac-dev-1' }));
  }
  assert.deepEqual(await list, [{ key: 'a', mac: MAC1 }]);
  assert.deepEqual(await limits, { ok: 1 });
  // 이미 기기 번호를 실어 보낸 요청이 거절되면(서버가 다른 Mac 으로 돌렸을 수 있음) 다시 묶지 않고 바로 오류로 알려요.
  const third = t.remote.solo.list();
  const n = t.sent.length - 1;
  assert.equal(open(t.sent[n]).to, 'mac-dev-1');
  t.deliver(sealToSelf({ t: 'result', re: t.sent[n].id, ok: false, error: { code: 'mac_changed', message: 'x' } }, ME, { dir: 'm2p', from: 'mac-dev-2' }));
  await assert.rejects(third, (e) => e.code === 'mac_changed');
  await tick();
  assert.equal(t.sent.length, n + 1, 'info 를 묻지도, 다시 보내지도 않음');
  assert.equal(t.remote.deviceOf.has(MAC1), false, '기기 번호는 잊음(다음 요청은 info 부터)');
});

test('서명을 받은 계정은 서명 없는 것을 모두 버림: 서버가 새 세션 번호로 넣은 가짜 이벤트도, 앱을 다시 켠 뒤에도', async () => {
  const marks = new Set();
  const signedStore = { get: (u) => marks.has(u), set: (u) => marks.add(u) };
  const t = pairSetup({ signedStore });
  const seen = [];
  t.remote.on('entry', (e) => seen.push(e.entry.text));
  const entry = (text) => ({ t: 'event', ev: 'entry', scope: { kind: 'room', roomId: 1 }, entry: { id: text, type: 'ai', text } });
  const NEW_SID = '9'.repeat(24);
  t.deliver(sealUnsigned(entry('옛 Mac 의 것'), ME, { dir: 'm2p' }), NEW_SID);
  t.deliver(sealToSelf(entry('서명됨'), ME, { dir: 'm2p', from: 'mac-dev-1' }));
  t.deliver(sealUnsigned(entry('가짜 1'), ME, { dir: 'm2p' }), NEW_SID);
  t.deliver(sealUnsigned(entry('가짜 2'), ME, { dir: 'm2p' }));
  assert.deepEqual(seen, ['옛 Mac 의 것', '서명됨']);
  assert.ok(marks.has(ME.userId), '기기 저장소에 남김');
  // 앱을 다시 켬: 메모리는 비었고 저장소만 남음. 종류와 상관없이(승인 카드 포함) 서명 없는 것은 버림
  const again = pairSetup({ signedStore });
  const got = [];
  for (const ev of ['entry', 'approval', 'stream', 'activity', 'error', 'settings', 'ws', 'solo']) again.remote.on(ev, () => got.push(ev));
  for (const ev of ['entry', 'approval', 'stream', 'activity', 'error', 'settings', 'ws', 'solo']) again.deliver(sealUnsigned({ t: 'event', ev, scope: { kind: 'room', roomId: 1 }, approval: { id: 1 }, entry: { id: 'x', type: 'ai', text: 'x' } }, ME, { dir: 'm2p' }), NEW_SID);
  assert.deepEqual(got, []);
});

test('PA7-15 폰 사용을 꺼 둔 Mac 은 알린 설정이나 마지막 답으로 기억해, 나중에 연 화면도 안다', async () => {
  const t = pairSetup();
  assert.equal(t.remote.phoneUseOff, false);
  t.deliver(sealToSelf({ t: 'event', ev: 'settings', remoteAi: false, remoteApprovals: true }, ME, { dir: 'm2p', from: 'mac-dev-1' }));
  assert.equal(t.remote.phoneUseOff, true);
  t.deliver(sealToSelf({ t: 'event', ev: 'settings', remoteAi: true, remoteApprovals: true }, ME, { dir: 'm2p', from: 'mac-dev-1' }));
  assert.equal(t.remote.phoneUseOff, false);
  // 꺼 둔 채로 앱을 켜면 알림은 오지 않지만, 답이 '꺼 둠'이에요
  const p = t.remote.info();
  t.deliver(sealToSelf({ t: 'result', re: t.sent.at(-1).id, ok: false, error: { code: 'remote_off', message: 'x' } }, ME, { dir: 'm2p', from: 'mac-dev-1' }));
  await assert.rejects(p);
  assert.equal(t.remote.phoneUseOff, true);
  t.remote.reset();
  assert.equal(t.remote.phoneUseOff, false);
});

test('응답은 요청의 받는 기기와 같은 Mac 의 것이어야 하고, 기기 번호는 그 요청의 응답에서만 기억', async () => {
  const t = pairSetup({ timeoutMs: 80 });
  const p = t.remote.info();
  t.deliver(sealToSelf({ t: 'event', ev: 'settings' }, ME, { dir: 'm2p', from: 'poison-mac' }));
  assert.equal(t.remote.deviceOf.has(MAC1), false, '이벤트로는 기기 번호를 기억하지 않음');
  t.deliver(sealToSelf({ t: 'result', re: t.sent[0].id, ok: true, value: { device: 'A', ais: [] } }, ME, { dir: 'm2p', from: 'mac-dev-1' }));
  await p;
  const q = t.remote.info();
  assert.equal(open(t.sent[1]).to, 'mac-dev-1');
  t.deliver(sealToSelf({ t: 'result', re: t.sent[1].id, ok: true, value: { device: 'B', ais: [] } }, ME, { dir: 'm2p', from: 'other-mac' }));
  await assert.rejects(q, (e) => e.code === 'timeout', '받는 기기와 다른 Mac 의 응답은 버림');
  assert.equal(t.remote.deviceOf.get(MAC1), 'mac-dev-1');
});

test('원격 AI 동의 거절 시 사전 조회에 본문·폴더·이미지를 보내지 않고 최종 요청도 보내지 않는다', async () => {
  for (const [op, scope, target] of [
    ['ask.start', 'ask', {}], ['solo.send', 'private', { key: 'claude:k1' }],
    ['room.rewrite', 'rewrite', { roomId: 12 }], ['svcBots.ask', 'service', { botId: 4 }], ['svcBots.runNow', 'service', { botId: 4 }],
    ...['room.ask', 'ws.open', 'ws.flowStart', 'ws.flowNote', 'ws.reviewDecision', 'ws.handoff', 'ws.handoffRetry', 'wait.now', 'wait.accept']
      .map((op) => [op, 'workspace', { roomId: 12 }]),
  ]) {
    const seen = [];
    const t = setup({ authorizeAi: async (grant) => { seen.push(grant); return false; } });
    const request = t.remote.request(op, { ...target, question: 'private', text: 'private', folder: '/private', image: { data: 'AA==' } });
    assert.deepEqual(t.opened(t.sent[0]), { op: 'consent.preflight', args: { op, ...target } });
    t.answer(t.sent[0], { provider: 'claude' });
    await assert.rejects(request, { code: 'consent_declined', message: '보내지 않았어요.' }); // 내가 취소한 것을 연결 문제처럼 말하지 않아요(PA5-41)
    assert.deepEqual(seen, [{ provider: 'claude', scope, roomId: scope === 'workspace' ? 12 : null }]);
    assert.equal(t.sent.length, 1);
  }
});

test('그림 거절·구버전 Mac·제공자 변경 시 원격 AI 요청 차단', async () => {
  const seen = [];
  const t = setup({ authorizeAi: async (grant) => { seen.push(grant); return grant.scope !== 'images'; } });
  const image = t.remote.room.ask(2, 'private', { image: { bytes: new Uint8Array([1]) } });
  t.answer(t.sent[0], { provider: 'codex' });
  await assert.rejects(image, { code: 'consent_declined' });
  assert.deepEqual(seen, [{ provider: 'codex', scope: 'workspace', roomId: 2 }, { provider: 'codex', scope: 'images', roomId: null }]);
  const old = t.remote.ask.start({ question: 'private' });
  t.answer(t.sent[1], { code: 'bad_op' }, false);
  await assert.rejects(old, { code: 'bad_op' });
  const changed = t.remote.ask.start({ question: 'private', expectedProvider: 'codex' });
  t.answer(t.sent[2], { provider: 'claude' });
  await assert.rejects(changed, { code: 'consent_changed' });
  assert.equal(t.sent.length, 3);
  assert.equal(seen.length, 2);
});

test('"내 에이전트가 할 일 제안"(ws.flowAuto): 채널과 참·거짓만 보내고 바뀐 작업 공간을 돌려받으며, 모르는 옛 Mac 이면 bad_op 로 실패해요', async () => {
  const t = setup();
  const on = t.remote.ws.flowAuto(12, true);
  assert.deepEqual(t.opened(t.sent[0]), { op: 'ws.flowAuto', args: { roomId: 12, on: true } });
  t.answer(t.sent[0], { workspace: { has: true, flow: { auto: true, autoEdit: true } } });
  assert.deepEqual(await on, { has: true, flow: { auto: true, autoEdit: true } });
  const off = t.remote.ws.flowAuto(12, undefined);
  assert.equal(t.opened(t.sent[1]).args.on, false);
  t.answer(t.sent[1], { code: 'bad_op' }, false);
  await assert.rejects(off, { code: 'bad_op' });
});

test('동의를 받는 동안 다른 Mac을 선택하면 어느 Mac에도 본문을 보내지 않는다', async () => {
  const t = setup({ authorizeAi: async () => { t.remote.pickMac(MAC2); return true; } });
  const request = t.remote.ask.start({ question: 'private' });
  t.answer(t.sent[0], { provider: 'claude' });
  await assert.rejects(request, { code: 'consent_changed' });
  assert.equal(t.sent.length, 1);
});

test('동의창에서 이미 닫힌 묻기 화면의 요청은 재개하지 않는다', async () => {
  let active = true;
  const t = setup({ authorizeAi: async () => { active = false; return true; } });
  const request = t.remote.ask.start({ question: 'private', active: () => active });
  t.answer(t.sent[0], { provider: 'claude' });
  await assert.rejects(request, { code: 'consent_changed' });
  assert.equal(t.sent.length, 1);
});

test('동의 응답이 누락되면 요청 본문을 보내지 않는다', async () => {
  const t = setup({ authorizeAi: async () => undefined });
  const request = t.remote.ask.start({ question: 'private' });
  t.answer(t.sent[0], { provider: 'claude' });
  await assert.rejects(request, { code: 'consent_required' });
  assert.equal(t.sent.length, 1);
});

test('follow-up answers use the original task grant before sending any text', async () => {
  for (const [scope, op, target, kind] of [
    [{ kind: 'solo', key: 'solo:codex:work' }, 'solo.send', { key: 'solo:codex:work' }, 'private'],
    [{ kind: 'room', roomId: 5 }, 'room.ask', { roomId: 5 }, 'workspace'],
  ]) {
    for (const approved of [false, true]) {
      const grants = [];
      const t = setup({ authorizeAi: (g) => { grants.push(g); return approved; } });
      const answer = { q: 'confidential reply' };
      const request = t.remote.approvals.respond(7, answer, MAC1, { scope, ai: 'codex' });
      assert.deepEqual(t.opened(t.sent[0]), { op: 'consent.preflight', args: { op, ...target } });
      t.answer(t.sent[0], { provider: 'codex' });
      if (approved) {
        await tick();
        assert.deepEqual(t.opened(t.sent[1]), { op: 'approval.respond', args: { id: 7, answer, shows: 'parts', consentProvider: 'codex' } });
        t.answer(t.sent[1], { answered: true });
        await request;
      } else {
        await assert.rejects(request, { code: 'consent_declined' });
        assert.equal(t.sent.length, 1);
      }
      assert.deepEqual(grants, [{ provider: 'codex', scope: kind, roomId: target.roomId ?? null }]);
    }
  }
});

test('보류된 요청 보내기: Mac 이 알려 준, 그 요청에 붙인 것의 동의까지 받은 뒤에만 보냄', async () => {
  for (const no of ['', 'images', 'files']) {
    const grants = [];
    const t = setup({ authorizeAi: (g) => { grants.push(g); return g.scope !== no; } });
    const sent = t.remote.queue.send({ kind: 'room', roomId: 5 }, 'h1');
    assert.deepEqual(t.opened(t.sent[0]), { op: 'consent.preflight', args: { op: 'queue.send', roomId: 5, id: 'h1' } });
    t.answer(t.sent[0], { provider: 'codex', kinds: ['images', 'files', '모르는 것'] });
    if (no) {
      await assert.rejects(sent, { code: 'consent_declined' });
      assert.equal(t.sent.length, 1);
      continue;
    }
    await tick();
    assert.deepEqual(t.opened(t.sent[1]), { op: 'queue.send', args: { roomId: 5, id: 'h1', consentProvider: 'codex' } });
    t.answer(t.sent[1], { sent: true });
    assert.deepEqual(await sent, { sent: true });
    assert.deepEqual(grants, [{ provider: 'codex', scope: 'workspace', roomId: 5 }, { provider: 'codex', scope: 'images', roomId: null }, { provider: 'codex', scope: 'files', roomId: null }]);
  }
});

// PH-018 후속: 새 작업의 여러 파일. 동의를 받은 뒤에만 조각(solo.file)으로 올리고, 받은 첨부 번호를 solo.send 에 실어요.
test('여러 파일: 동의(개인 요청·이미지·파일) 뒤 조각을 차례로 올리고 진행을 알리며, 마지막 조각의 SHA-256 이 내용과 같아요', async () => {
  const { REMOTE_FILE_PART, REMOTE_BODY_MAX } = await import('@core/remote.mjs');
  const { createHash } = await import('node:crypto');
  const seen = [];
  const sent = [];
  const remote = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, filePaceMs: 0, authorizeAi: async (g) => { seen.push(g.scope); return true; } });
  remote.onMessage({ type: 'mac_status', macs: [{ sid: MAC1, device: 'MacBook', online: true, lastSeen: '2026-11-22T01:00:00Z' }] });
  const opened = (m) => openFromSelf(m.body, ME, { id: m.id, dir: 'p2m' }).value;
  const answer = (m, value) => { const s = sealToSelf({ t: 'result', re: m.id, ok: true, value }, ME, { dir: 'm2p', from: 'mac-dev' }); remote.onMessage({ type: 'remote', id: s.id, fromSid: MAC1, body: s.body }); };
  const doc = new Uint8Array(REMOTE_FILE_PART + 3).fill(9);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1]);
  const progress = [];
  const p = remote.solo.send('claude:k1', '정리해 줘', { files: [{ name: '보고서.pdf', blob: new Blob([doc]), image: false }, { name: 'a.png', blob: new Blob([png]), image: true }], onProgress: (x) => progress.push(`${x.file}:${x.sent}/${x.total}`) });
  const files = [];
  const uploads = new Map();
  for (let i = 0; i < 30 && files.length < 3; i += 1) {
    await tick();
    const m = sent[sent.length - 1];
    if (!m || m.answered) continue;
    m.answered = true;
    const { op, args } = opened(m);
    assert.ok(m.body.length <= REMOTE_BODY_MAX, '조각 하나가 잠근 body 상한 안');
    if (op === 'consent.preflight') { answer(m, { provider: 'claude' }); continue; }
    if (op === 'solo.file') {
      const u = uploads.get(args.upload) || { chunks: [], name: args.name };
      u.chunks.push(Buffer.from(args.data, 'base64url'));
      uploads.set(args.upload, u);
      if (args.part < args.parts - 1) { assert.equal(args.hash, undefined); answer(m, { received: args.part + 1 }); continue; }
      const all = Buffer.concat(u.chunks);
      assert.equal(args.hash, createHash('sha256').update(all).digest('hex'));
      files.push([u.name, all.length]);
      answer(m, { id: `id-${files.length}`, name: u.name, size: all.length, image: false });
      continue;
    }
    assert.equal(op, 'solo.send');
    assert.deepEqual(args, { key: 'claude:k1', text: '정리해 줘', files: ['id-1', 'id-2'], consentProvider: 'claude' }, '파일 내용·진행 함수는 보내기 요청에 싣지 않음');
    answer(m, { queued: true });
    break;
  }
  assert.deepEqual(await p, { queued: true });
  assert.deepEqual(seen, ['private', 'images', 'files'], '그림은 이미지 동의, 그 밖은 파일 동의');
  assert.deepEqual(files, [['보고서.pdf', doc.length], ['a.png', png.length]]);
  assert.equal(progress.at(-1), `1:${doc.length + png.length}/${doc.length + png.length}`);
  assert.equal(sent.filter((m) => opened(m).op === 'solo.file').length, 3, '128KB 조각: 문서 2조각 + 그림 1조각');
});

test('여러 파일: 조각을 차례와 상관없이 받는 Mac(info.attach.window)에는 0번 조각 뒤 그 수만큼 답을 기다리지 않고 쉬지 않고 보내고, 서버가 잦다고 거절하면 하나씩 쉬며 보내요', async () => {
  const { REMOTE_FILE_PART } = await import('@core/remote.mjs');
  const { createHash } = await import('node:crypto');
  const sent = [];
  const remote = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, filePaceMs: 400, retryMs: 1, authorizeAi: async () => true });
  remote.onMessage({ type: 'mac_status', macs: [{ sid: MAC1, device: 'MacBook', online: true, lastSeen: '2026-11-22T01:00:00Z' }] });
  const opened = (m) => openFromSelf(m.body, ME, { id: m.id, dir: 'p2m' }).value;
  const reply = (m, body) => { m.answered = true; const s = sealToSelf({ t: 'result', re: m.id, ...body }, ME, { dir: 'm2p', from: 'mac-dev' }); remote.onMessage({ type: 'remote', id: s.id, fromSid: MAC1, body: s.body }); };
  const info = remote.request('info');
  await tick();
  reply(sent[0], { ok: true, value: { attach: { size: 20e6, count: 100, part: REMOTE_FILE_PART, window: 9 } } });
  await info;
  const doc = new Uint8Array(REMOTE_FILE_PART * 6 + 5);
  for (let i = 0; i < doc.length; i += 1) doc[i] = i % 253;
  const p = remote.solo.send('claude:k1', '봐 줘', { files: [{ name: 'a.bin', blob: new Blob([doc]), image: false }] });
  const open = () => sent.filter((m) => !m.answered);
  const files = () => open().filter((m) => opened(m).op === 'solo.file');
  for (let i = 0; i < 30 && !files().length; i += 1) { await tick(); const c = open().find((m) => opened(m).op === 'consent.preflight'); if (c) reply(c, { ok: true, value: { provider: 'claude' } }); }
  assert.deepEqual(files().map((m) => opened(m).args.part), [0], '0번 조각은 따로');
  const chunks = new Map();
  const take = (m) => { const { args } = opened(m); chunks.set(args.part, Buffer.from(args.data, 'base64url')); return args; };
  take(files()[0]); reply(files()[0], { ok: true, value: { received: 1 } });
  for (let i = 0; i < 20 && files().length < 4; i += 1) await tick();
  assert.deepEqual(files().map((m) => opened(m).args.part), [1, 2, 3, 4], 'Mac 이 받는 수와 상한(4) 가운데 작은 만큼, 쉬는 시간(0.4초) 없이');
  // 답이 차례와 다르게 와요: 3번이 먼저 → 5번이 나감
  const three = files().find((m) => opened(m).args.part === 3);
  take(three); reply(three, { ok: true, value: { received: 3 } });
  for (let i = 0; i < 20 && !files().some((m) => opened(m).args.part === 5); i += 1) await tick();
  assert.deepEqual(files().map((m) => opened(m).args.part).sort(), [1, 2, 4, 5]);
  // 서버가 잦다고 거절(옛 서버의 한도): 남은 조각은 하나씩, 쉬는 시간을 두고
  const one = files().find((m) => opened(m).args.part === 1);
  reply(one, { ok: false, error: { code: 'rate_limited', message: '잦아요' } });
  for (const m of files()) if (opened(m).args.part !== 1) { take(m); reply(m, { ok: true, value: { received: 0 } }); }
  for (let i = 0; i < 100 && !files().length; i += 1) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(files().map((m) => opened(m).args.part), [1], '거절된 조각을 다시(이제부터 쉬는 시간을 두고)');
  take(files()[0]); reply(files()[0], { ok: true, value: { received: 6 } });
  for (let i = 0; i < 20; i += 1) await tick();
  assert.equal(files().length, 0, '남은 6번 조각은 쉬는 시간(0.4초)을 기다려요');
  for (let i = 0; i < 100 && !files().length; i += 1) await new Promise((r) => setTimeout(r, 20));
  const last = take(files()[0]);
  assert.equal(last.part, 6);
  assert.equal(last.hash, createHash('sha256').update(doc).digest('hex'), '답이 오는 차례가 바뀌어도 해시는 내용 차례로');
  assert.deepEqual(Buffer.concat([...chunks.keys()].sort((a, b) => a - b).map((k) => chunks.get(k))), Buffer.from(doc));
  reply(files()[0], { ok: true, value: { id: 'id-1', name: 'a.bin', size: doc.length, image: false } });
  for (let i = 0; i < 20 && !open().some((m) => opened(m).op === 'solo.send'); i += 1) await tick();
  reply(open().find((m) => opened(m).op === 'solo.send'), { ok: true, value: { queued: true } });
  assert.deepEqual(await p, { queued: true });
});

// 카톡처럼: 서버로 받는 Mac(info.attach.drop)에는 파일을 잠가 서버에 한 번에 올리고 번호·열쇠만 보내요
async function dropKit({ put, attach = {}, ready = () => true } = {}) {
  const { REMOTE_FILE_PART } = await import('@core/remote.mjs');
  const sent = [];
  const puts = [];
  const removed = [];
  const drop = {
    ready,
    put: async (sealed, onSent, stopped) => { puts.push(sealed); return put ? put(sealed, onSent, stopped) : (onSent(sealed.length / 2), onSent(sealed.length), { drop: { id: String(puts.length).padStart(32, '0'), size: sealed.length } }); },
    remove: async (id) => { removed.push(id); },
  };
  const remote = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, filePaceMs: 1, retryMs: 1, authorizeAi: async () => true, drop });
  remote.onMessage({ type: 'mac_status', macs: [{ sid: MAC1, device: 'MacBook', online: true, lastSeen: '2026-11-22T01:00:00Z' }] });
  const opened = (m) => openFromSelf(m.body, ME, { id: m.id, dir: 'p2m' }).value;
  const reply = (m, body) => { m.answered = true; const s = sealToSelf({ t: 'result', re: m.id, ...body }, ME, { dir: 'm2p', from: 'mac-dev' }); remote.onMessage({ type: 'remote', id: s.id, fromSid: MAC1, body: s.body }); };
  const info = remote.request('info');
  await tick();
  reply(sent[0], { ok: true, value: { attach: { size: 20e6, count: 100, part: REMOTE_FILE_PART, window: 3, drop: true, ...attach } } });
  await info;
  const open = () => sent.filter((m) => !m.answered);
  const files = () => open().filter((m) => opened(m).op === 'solo.file');
  const start = async (list, opts = {}) => {
    const p = remote.solo.send('claude:k1', '봐 줘', { files: list, ...opts });
    p.catch(() => {}); // 실패를 보는 시험은 아래에서 따로 받아요
    for (let i = 0; i < 60 && !files().length; i += 1) { await tick(); const c = open().find((m) => opened(m).op === 'consent.preflight'); if (c) reply(c, { ok: true, value: { provider: 'claude' } }); }
    return [p]; // 약속을 그대로 돌려주면 async 가 끝날 때까지 기다려요
  };
  const finish = async (p) => {
    for (let i = 0; i < 40 && !open().some((m) => opened(m).op === 'solo.send'); i += 1) await tick();
    reply(open().find((m) => opened(m).op === 'solo.send'), { ok: true, value: { queued: true } });
    return p;
  };
  return { remote, sent, puts, removed, opened, reply, open, files, start, finish, REMOTE_FILE_PART };
}

test('서버로 받는 Mac: 파일을 새 열쇠로 잠가 서버에 한 번에 올리고, Mac 에는 번호·열쇠·SHA-256 만 보내요(조각 없음). 진행은 올라간 만큼', async () => {
  const { openDrop } = await import('@core/remote.mjs');
  const k = await dropKit();
  const doc = new Uint8Array(k.REMOTE_FILE_PART * 5 + 9).map((_, i) => (i * 3) % 256);
  const seen = [];
  const [p] = await k.start([{ name: '영상.mov', blob: new Blob([doc]), image: false }], { batch: 'b'.repeat(20), onProgress: (x) => seen.push(x.sent) });
  assert.equal(k.files().length, 1, '원격 메시지는 하나');
  const { args } = k.opened(k.files()[0]);
  assert.equal(args.part, undefined);
  assert.equal(args.data, undefined, '내용은 원격으로 보내지 않음');
  assert.equal(args.name, '영상.mov');
  assert.equal(args.size, doc.length);
  assert.equal(args.batch, 'b'.repeat(20));
  assert.equal(args.hash, createHash('sha256').update(doc).digest('hex'));
  assert.equal(args.drop.id, '0'.repeat(31) + '1');
  assert.deepEqual(await openDrop(args.drop.key, k.puts[0]), doc, '서버에 올린 것은 그 열쇠로만 풀림');
  assert.ok(!Buffer.from(k.puts[0]).includes(Buffer.from(doc.subarray(0, 64))), '서버에는 잠긴 바이트만');
  assert.ok(seen.some((n) => n > 0 && n < doc.length), '올라가는 동안 진행을 알림');
  assert.ok(Math.max(...seen) < doc.length, 'Mac 이 받아 두기 전에는 끝까지 채우지 않음');
  k.reply(k.files()[0], { ok: true, value: { id: 'id-1', name: '영상.mov', size: doc.length, image: false } });
  assert.deepEqual(await k.finish(p), { queued: true });
  assert.equal(seen.at(-1), doc.length);
  const send = k.sent.map(k.opened).find((v) => v.op === 'solo.send');
  assert.deepEqual(send.args.files, ['id-1']);
  assert.deepEqual(k.removed, [], '다 받은 것은 Mac 이 지움');
});

test('서버로 받는 Mac: 서버에 못 올리거나(옛 서버 404·한도·연결) Mac 이 서버에서 못 받으면(drop_failed) 그 파일은 조각으로 다시 보내요. 옛 서버면 한동안 서버 길을 쓰지 않아요', async () => {
  let mode = 'old';
  const k = await dropKit({ put: async () => { if (mode === 'old') throw Object.assign(new Error('not found'), { status: 404 }); if (mode === 'limit') throw Object.assign(new Error('x'), { status: 429 }); return { drop: { id: 'f'.repeat(32) } }; } });
  const small = new Uint8Array(100).fill(9);
  const relayOne = async (p, id) => {
    for (let i = 0; i < 40 && !k.files().length; i += 1) await tick();
    const m = k.files()[0];
    const { args } = k.opened(m);
    assert.equal(args.part, 0, '조각으로');
    assert.equal(args.drop, undefined);
    k.reply(m, { ok: true, value: { id, name: 'a', size: 100, image: false } });
    return k.finish(p);
  };
  assert.deepEqual(await relayOne((await k.start([{ name: 'a', blob: new Blob([small]), image: false }]))[0], 'id-a'), { queued: true });
  assert.equal(k.puts.length, 1);
  mode = 'ok';
  await relayOne((await k.start([{ name: 'a', blob: new Blob([small]), image: false }]))[0], 'id-b');
  assert.equal(k.puts.length, 1, '옛 서버라고 안 뒤에는 한동안 올려 보지도 않음');
  // 한도(429)는 그 파일만 조각으로(서버 길은 그대로)
  const k2 = await dropKit({ put: async () => { throw Object.assign(new Error('x'), { status: 429 }); } });
  const [p2] = await k2.start([{ name: 'a', blob: new Blob([small]), image: false }]);
  for (let i = 0; i < 40 && !k2.files().length; i += 1) await tick();
  assert.equal(k2.opened(k2.files()[0]).args.part, 0);
  k2.reply(k2.files()[0], { ok: true, value: { id: 'id-c', name: 'a', size: 100, image: false } });
  await k2.finish(p2);
  // Mac 이 서버에서 받지 못함 → 서버의 것을 지우고 같은 파일을 조각으로
  const k3 = await dropKit();
  const [p3] = await k3.start([{ name: 'a', blob: new Blob([small]), image: false }]);
  const first = k3.files()[0];
  assert.ok(k3.opened(first).args.drop);
  k3.reply(first, { ok: false, error: { code: 'drop_failed', message: '손상' } });
  for (let i = 0; i < 40 && !k3.files().length; i += 1) await tick();
  const again = k3.opened(k3.files()[0]).args;
  assert.equal(again.part, 0);
  assert.equal(again.upload, k3.opened(first).args.upload, '같은 올리기 번호로');
  assert.deepEqual(k3.removed, ['0'.repeat(31) + '1']);
  k3.reply(k3.files()[0], { ok: true, value: { id: 'id-d', name: 'a', size: 100, image: false } });
  assert.deepEqual(await k3.finish(p3), { queued: true });
});

test('서버로 받는 Mac: 답을 못 받거나 바쁘면 같은 것을 다시 보내고(Mac 은 한 번만 받음), 한도 거절은 어느 파일인지 알리고 서버의 것을 지워요', async () => {
  const k = await dropKit();
  const small = new Uint8Array(100).fill(1);
  const [p] = await k.start([{ name: 'a', blob: new Blob([small]), image: false }]);
  const first = k.files()[0];
  k.reply(first, { ok: false, error: { code: 'busy', message: '바빠요' } });
  for (let i = 0; i < 40 && !k.files().length; i += 1) await tick();
  assert.deepEqual(k.opened(k.files()[0]).args, k.opened(first).args, '같은 내용(같은 upload·drop)으로 다시');
  assert.equal(k.puts.length, 1, '서버에 다시 올리지 않음');
  k.reply(k.files()[0], { ok: true, value: { id: 'id-1', name: 'a', size: 100, image: false } });
  assert.deepEqual(await k.finish(p), { queued: true });
  const k2 = await dropKit();
  const [p2b] = await k2.start([{ name: '큰.mov', blob: new Blob([small]), image: false }]);
  k2.reply(k2.files()[0], { ok: false, error: { code: 'too_big', message: '커요' } });
  const e = await p2b.catch((x) => x);
  assert.equal(e.code, 'too_big');
  assert.equal(e.file, '큰.mov');
  assert.deepEqual(k2.removed, ['0'.repeat(31) + '1']);
});

test('서버로 받지 않는 Mac(옛 Mac)·이 길을 알리지 않은 서버(/api/health 의 drops 없음)에는 예전처럼 조각으로만 보내요', async () => {
  for (const opts of [{ attach: { drop: undefined } }, { ready: () => false }]) {
    const k = await dropKit(opts);
    const [p] = await k.start([{ name: 'a', blob: new Blob([new Uint8Array(10)]), image: false }]);
    assert.equal(k.opened(k.files()[0]).args.part, 0);
    assert.equal(k.puts.length, 0, '서버에 올려 보지도 않음');
    k.reply(k.files()[0], { ok: true, value: { id: 'id-1', name: 'a', size: 10, image: false } });
    await k.finish(p);
  }
});

test('서버로 받는 Mac: 1MB 넘는 파일은 올리기 전에 Mac 에 받을 수 있는지 먼저 묻고, 거절되면 올리지 않고 어느 파일인지 알려요', async () => {
  const big = new Uint8Array(1024 * 1024 + 1).fill(3);
  const k = await dropKit();
  const [p] = await k.start([{ name: '큰.mov', blob: new Blob([big]), image: false }], { batch: 'c'.repeat(20) });
  const ask = k.opened(k.files()[0]).args;
  assert.deepEqual(ask.drop, { check: true });
  assert.equal(ask.size, big.length);
  assert.equal(ask.batch, 'c'.repeat(20));
  assert.equal(ask.hash, undefined);
  assert.equal(k.puts.length, 0, '묻는 동안은 올리지 않음');
  k.reply(k.files()[0], { ok: true, value: { ready: true } });
  for (let i = 0; i < 40 && !k.files().length; i += 1) await tick();
  assert.equal(k.puts.length, 1);
  assert.equal(k.opened(k.files()[0]).args.drop.id.length, 32);
  k.reply(k.files()[0], { ok: true, value: { id: 'id-1', name: '큰.mov', size: big.length, image: false } });
  assert.deepEqual(await k.finish(p), { queued: true });
  const k2 = await dropKit();
  const [p2] = await k2.start([{ name: '큰.mov', blob: new Blob([big]), image: false }]);
  k2.reply(k2.files()[0], { ok: false, error: { code: 'bad_request', message: '작업이 없어요' } });
  const e = await p2.catch((x) => x);
  assert.equal(e.code, 'bad_request');
  assert.equal(e.file, '큰.mov');
  assert.equal(k2.puts.length, 0, '거절되면 헛되이 올리지 않음');
});

test('서버로 받는 Mac: 올리는 중에 Mac 이 꺼지는 등 그만두면 올리기를 끊고(stopped) 조각으로 가지 않고 끝나요', async () => {
  let stopFn = null;
  let hang;
  const k = await dropKit({ put: (sealed, onSent, stopped) => { stopFn = stopped; return new Promise((_, rej) => { hang = rej; }); } });
  const [p] = await k.start([{ name: 'a', blob: new Blob([new Uint8Array(100)]), image: false }]);
  for (let i = 0; i < 40 && !stopFn; i += 1) await tick();
  assert.equal(stopFn(), false);
  k.remote.onMessage({ type: 'mac_status', macs: [{ sid: MAC1, device: 'MacBook', online: false, lastSeen: '2026-11-22T01:00:00Z' }] });
  assert.equal(stopFn(), true, '올리는 쪽이 살펴 끊을 수 있음');
  hang(Object.assign(new Error('cancelled'), { status: 0, code: 'cancelled' }));
  const e = await p.catch((x) => x);
  assert.equal(e.code, 'consent_changed');
  assert.equal(k.files().length, 0, '조각으로 보내지 않음');
});

test('여러 파일: 한꺼번에 보낸 조각 가운데 마지막 조각이 아닌 것으로 다 채워져 그 답을 놓치면, 마지막 조각을 다시 보내 결과를 받아요', async () => {
  const { REMOTE_FILE_PART } = await import('@core/remote.mjs');
  const { createHash } = await import('node:crypto');
  const sent = [];
  const remote = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, filePaceMs: 60e3, retryMs: 1, authorizeAi: async () => true }); // 한꺼번에 보내는 Mac 에는 쉬는 시간을 두지 않아요
  remote.onMessage({ type: 'mac_status', macs: [{ sid: MAC1, device: 'MacBook', online: true, lastSeen: '2026-11-22T01:00:00Z' }] });
  const opened = (m) => openFromSelf(m.body, ME, { id: m.id, dir: 'p2m' }).value;
  const reply = (m, body) => { m.answered = true; const s = sealToSelf({ t: 'result', re: m.id, ...body }, ME, { dir: 'm2p', from: 'mac-dev' }); remote.onMessage({ type: 'remote', id: s.id, fromSid: MAC1, body: s.body }); };
  const info = remote.request('info');
  await tick();
  reply(sent[0], { ok: true, value: { attach: { size: 20e6, count: 100, part: REMOTE_FILE_PART, window: 4 } } });
  await info;
  const doc = new Uint8Array(REMOTE_FILE_PART * 2 + 1).fill(7);
  const want = createHash('sha256').update(doc).digest('hex');
  const p = remote.solo.send('claude:k1', '봐 줘', { files: [{ name: 'a.bin', blob: new Blob([doc]), image: false }] });
  const open = () => sent.filter((m) => !m.answered);
  const lastParts = [];
  for (let i = 0; i < 80; i += 1) {
    await tick();
    for (const m of open()) {
      const { op, args } = opened(m);
      if (op === 'consent.preflight') reply(m, { ok: true, value: { provider: 'claude' } });
      else if (op === 'solo.file' && args.part === 0) reply(m, { ok: true, value: { received: 1 } });
      else if (op === 'solo.file' && args.part === 2) { lastParts.push(args.hash); reply(m, lastParts.length === 1 ? { ok: true, value: { received: 2 } } : { ok: true, value: { id: 'id-1', name: 'a.bin', size: doc.length, image: false } }); }
      else if (op === 'solo.file' && args.part === 1 && lastParts.length) reply(m, { ok: true, value: { received: 3 } }); // 이 조각으로 다 찼지만 결과 대신 받았다고만(답을 놓친 셈)
      else if (op === 'solo.send') { assert.deepEqual(args.files, ['id-1']); reply(m, { ok: true, value: { queued: true } }); }
    }
  }
  assert.deepEqual(await p, { queued: true });
  assert.deepEqual(lastParts, [want, want], '다시 보낸 마지막 조각도 같은 해시');
});

test('여러 파일: 파일 동의를 거절하면 내용을 하나도 보내지 않고, Mac 이 조각을 거절하면 어느 파일인지 알려요', async () => {
  const sent = [];
  const remote = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, filePaceMs: 0, authorizeAi: async (g) => g.scope !== 'files' });
  remote.onMessage({ type: 'mac_status', macs: [{ sid: MAC1, device: 'MacBook', online: true, lastSeen: '2026-11-22T01:00:00Z' }] });
  const opened = (m) => openFromSelf(m.body, ME, { id: m.id, dir: 'p2m' }).value;
  const reply = (m, body, to = remote) => { const s = sealToSelf({ t: 'result', re: m.id, ...body }, ME, { dir: 'm2p', from: 'mac-dev' }); to.onMessage({ type: 'remote', id: s.id, fromSid: MAC1, body: s.body }); };
  const doc = { name: 'a.zip', blob: new Blob([new Uint8Array([1, 2, 3])]), image: false };
  const denied = remote.solo.send('claude:k1', '비밀', { files: [doc] });
  reply(sent[0], { ok: true, value: { provider: 'claude' } });
  await assert.rejects(denied, { code: 'consent_declined' });
  assert.equal(sent.length, 1, '동의 확인만 오가고 파일 조각은 없음');
  const allowed = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, filePaceMs: 0, authorizeAi: async () => true });
  allowed.onMessage({ type: 'mac_status', macs: [{ sid: MAC1, device: 'MacBook', online: true, lastSeen: '2026-11-22T01:00:00Z' }] });
  const broken = allowed.solo.send('claude:k1', '비밀', { files: [doc] });
  reply(sent[1], { ok: true, value: { provider: 'claude' } }, allowed);
  for (let i = 0; i < 20 && sent.length < 3; i += 1) await tick();
  assert.equal(opened(sent[2]).op, 'solo.file');
  reply(sent[2], { ok: false, error: { code: 'bad_request', message: '파일이 중간에 손상되어 Mac에서 받지 못했어요.' } }, allowed);
  await assert.rejects(broken, (e) => e.code === 'bad_request' && e.file === 'a.zip');
  assert.equal(sent.length, 3, '실패하면 보내기 요청을 하지 않음');
});

// 감사 P2-4: 다시 시도는 Mac 이 이미 받은 파일을 다시 올리지 않고(id), 보내기 한 묶음 번호(batch)를 첫 조각에 실으며, Mac 이 바쁘면(busy) 쉬었다가 같은 조각을 다시 보내요
test('여러 파일 다시 시도: 받은 번호는 다시 올리지 않고 묶음 번호를 첫 조각에 실으며, busy 면 같은 조각을 다시 보내요', async () => {
  const sent = [];
  const remote = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, filePaceMs: 0, retryMs: 1, authorizeAi: async () => true });
  remote.onMessage({ type: 'mac_status', macs: [{ sid: MAC1, device: 'MacBook', online: true, lastSeen: '2026-11-22T01:00:00Z' }] });
  const opened = (m) => openFromSelf(m.body, ME, { id: m.id, dir: 'p2m' }).value;
  const reply = (m, body) => { const s = sealToSelf({ t: 'result', re: m.id, ...body }, ME, { dir: 'm2p', from: 'mac-dev' }); remote.onMessage({ type: 'remote', id: s.id, fromSid: MAC1, body: s.body }); };
  const batch = 'batch-0123456789abcdef';
  const uploaded = [];
  const files = [
    { name: 'old.txt', blob: new Blob([new Uint8Array([1])]), image: false, id: '00000000-0000-4000-8000-000000000001' },
    { name: 'new.txt', blob: new Blob([new Uint8Array([2, 3])]), image: false },
  ];
  const p = remote.solo.send('claude:k1', '다시', { files, batch, onUploaded: (i, id) => uploaded.push([i, id]) });
  const ops = [];
  let busyOnce = true;
  for (let i = 0; i < 60; i += 1) {
    await tick();
    const m = sent[sent.length - 1];
    if (!m || m.answered) continue;
    m.answered = true;
    const { op, args } = opened(m);
    ops.push(op);
    if (op === 'consent.preflight') { reply(m, { ok: true, value: { provider: 'claude' } }); continue; }
    if (op === 'solo.file') {
      assert.equal(args.name, 'new.txt', '이미 받은 파일은 다시 올리지 않음');
      assert.equal(args.batch, batch, '첫 조각에 묶음 번호');
      if (busyOnce) { busyOnce = false; reply(m, { ok: false, error: { code: 'busy', message: 'Mac이 다른 파일을 받는 중이에요.' } }); continue; }
      reply(m, { ok: true, value: { id: '00000000-0000-4000-8000-000000000002', name: 'new.txt', size: 2, image: false } });
      continue;
    }
    assert.equal(op, 'solo.send');
    assert.deepEqual(args.files, ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002']);
    assert.equal(args.batch, undefined, '묶음 번호는 보내기 요청에 싣지 않음');
    reply(m, { ok: true, value: { queued: true } });
    break;
  }
  assert.deepEqual(await p, { queued: true });
  assert.deepEqual(ops.filter((o) => o === 'solo.file').length, 2, 'busy 뒤 같은 조각을 한 번 더');
  assert.deepEqual(uploaded, [[1, '00000000-0000-4000-8000-000000000002']], '새로 받은 번호를 화면에 알림');
});

test('줄에서 취소하고 Mac 에서 돌려받은 파일은 내용 없이 번호로 보내고, Mac 이 그 번호를 잊었으면 다시 올리는 대신 어느 파일인지 알려요', async () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const go = async (last) => {
    const ops = []; const sent = [];
    const remote = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, filePaceMs: 0, authorizeAi: async () => true });
    remote.onMessage({ type: 'mac_status', macs: [{ sid: MAC1, device: 'MacBook', online: true, lastSeen: '2026-11-22T01:00:00Z' }] });
    let done = null; void remote.solo.send('claude:k1', '봐 줘', { files: [{ name: '회의록.txt', blob: null, size: 3, image: false, id }] }).then((v) => { done = v; }, (e) => { done = e; });
    for (let i = 0; i < 40 && !done; i += 1) {
      await tick();
      const m = sent.shift(); if (!m) continue;
      const { op, args } = openFromSelf(m.body, ME, { id: m.id, dir: 'p2m' }).value; ops.push([op, args.files]);
      const s = sealToSelf({ t: 'result', re: m.id, ...(op === 'solo.send' ? last : { ok: true, value: { provider: 'claude' } }) }, ME, { dir: 'm2p', from: 'mac-dev' });
      remote.onMessage({ type: 'remote', id: s.id, fromSid: MAC1, body: s.body });
    }
    return [done, ops.slice(1)];
  };
  assert.deepEqual(await go({ ok: true, value: { queued: true } }), [{ queued: true }, [['solo.send', [id]]]]);
  const [e, ops] = await go({ ok: false, error: { code: 'bad_request', message: '없음' } });
  assert.deepEqual([e.code, e.message, e.file, ops.length], ['bad_file', '회의록.txt 파일을 읽을 수 없어요.', undefined, 1]);
});

test('찍은 위치가 남은 파일: 붙일 때 물은 것이면 그 표시를 Mac 에 함께 알리고, 물은 적이 없으면 보내기 전에 묻고, 아니라고 하면 한 조각도 보내지 않아요', async () => {
  const bytes = Buffer.concat([Buffer.from('II+\0', 'latin1'), Buffer.from([8, 0, 0, 0, 16, 0, 0, 0, 0, 0, 0, 0]), Buffer.from([1, 0, 2, 0, 2, 0, 0, 0, 78, 0, 0, 0]), Buffer.from([2, 0, 5, 0, 3, 0, 0, 0, 0, 0, 0, 0, 88, 0, 0, 0, 0, 0, 0, 0]), Buffer.alloc(24, 1)]); // 좌표를 뺄 줄 모르는 사진(BigTIFF)
  const mark = createHash('sha256').update(bytes).digest('hex');
  const seen = [];
  const go = async (file, checkPlace) => {
    const sent = [];
    const remote = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, filePaceMs: 0, authorizeAi: async () => true, ...(checkPlace ? { checkPlace } : {}) });
    remote.onMessage({ type: 'mac_status', macs: [{ sid: MAC1, device: 'MacBook', online: true, lastSeen: '2026-11-22T01:00:00Z' }] });
    const opened = (m) => openFromSelf(m.body, ME, { id: m.id, dir: 'p2m' }).value;
    const reply = (m, value) => { const s = sealToSelf({ t: 'result', re: m.id, ok: true, value }, ME, { dir: 'm2p', from: 'mac-dev' }); remote.onMessage({ type: 'remote', id: s.id, fromSid: MAC1, body: s.body }); };
    const out = remote.solo.send('claude:k1', '봐 주세요', { files: [{ name: 'b.tif', blob: new Blob([bytes]), image: false, ...file }] }).then(() => 'sent', (e) => e);
    let done = null; void out.then((v) => { done = v; });
    const parts = [];
    for (let i = 0, n = 0; i < 60 && !done; i += 1) {
      await tick();
      if (n >= sent.length) continue;
      const { op, args } = opened(sent[n]);
      if (op === 'solo.file') parts.push(args);
      reply(sent[n], op === 'solo.file' ? { id: '00000000-0000-4000-8000-000000000001', name: 'b.tif', size: bytes.length, image: false } : { provider: 'claude' });
      n += 1;
    }
    return [await out, parts];
  };
  const [ok, [part]] = await go({ placeOk: mark }, async (b, o) => { seen.push(o); return { bytes: new Uint8Array(b), placeOk: o.placeOk }; });
  assert.deepEqual([ok, part.placeOk, seen], ['sent', mark, [{ name: 'b.tif', placeOk: mark }]]);
  const [no, none] = await go({}, async () => { throw Object.assign(new Error('취소'), { code: 'cancelled', place: true }); });
  assert.deepEqual([no.place, none], [true, []]);
  const [closed, nothing] = await go({}); // 물을 곳을 잇지 않았으면 보내지 않음
  assert.deepEqual([closed.place, nothing], [true, []]);
});

test('에이전트에 보내는 사진: 찍은 자리를 뺀 것을 조각내고, 크기·진행·SHA-256 도 그것에 맞아요(옛 Mac 은 스스로 빼지 못함)', async () => {
  const sent = [];
  const remote = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, filePaceMs: 0, authorizeAi: async () => true });
  remote.onMessage({ type: 'mac_status', macs: [{ sid: MAC1, device: 'MacBook', online: true, lastSeen: '2026-11-22T01:00:00Z' }] });
  const part = (kind, text) => { const b = Buffer.alloc(12 + text.length); b.writeUInt32BE(text.length, 0); b.write(kind + text, 4, 'latin1'); return b; };
  const png = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), part('tEXt', 'GPSPosition\0' + '37.5666 126.9778'), part('IEND', '')];
  const clean = Buffer.concat([png[0], png[2]]);
  const progress = [];
  const p = remote.solo.send('claude:k1', '여기 어때', { files: [{ name: 'a.png', blob: new Blob(png), image: true }], onProgress: (x) => progress.push(x) });
  for (let i = 0; i < 40; i += 1) {
    await tick();
    const m = sent[sent.length - 1];
    if (!m || m.answered) continue;
    m.answered = true;
    const { op, args } = openFromSelf(m.body, ME, { id: m.id, dir: 'p2m' }).value;
    if (op === 'solo.file') {
      assert.equal(args.size, clean.length);
      assert.ok(Buffer.from(args.data, 'base64url').equals(clean));
      assert.equal(args.hash, createHash('sha256').update(clean).digest('hex'));
    }
    const s = sealToSelf({ t: 'result', re: m.id, ok: true, value: { 'consent.preflight': { provider: 'claude' }, 'solo.file': { id: 'id-1' } }[op] || { queued: true } }, ME, { dir: 'm2p', from: 'mac-dev' });
    remote.onMessage({ type: 'remote', id: s.id, fromSid: MAC1, body: s.body });
    if (op === 'solo.send') break;
  }
  assert.deepEqual(await p, { queued: true });
  assert.deepEqual([progress.at(-1).sent, progress.at(-1).total], [clean.length, clean.length], '진행이 끝까지 참');
});

test('서비스 봇 열기: 확인할 것이 한 번에 다 오지 않으면 이어서 받아 한 묶음으로 돌려줘요', async () => {
  const t = setup();
  const got = t.remote.svcBots.open(4);
  await tick();
  assert.deepEqual([t.opened(t.sent.at(-1)).op, t.opened(t.sent.at(-1)).args], ['svcBots.open', { botId: 4 }]);
  t.answer(t.sent.at(-1), { runs: [], todo: { asks: [{ id: 'a' }], missed: [], memory: null, answers: false, rest: 1 } });
  await tick();
  assert.deepEqual([t.opened(t.sent.at(-1)).op, t.opened(t.sent.at(-1)).args], ['svcBots.todo', { botId: 4, from: 1 }]);
  t.answer(t.sent.at(-1), { todo: { asks: [{ id: 'b' }], missed: [{ id: 'i' }], memory: null, answers: false, rest: 3 } });
  await tick();
  t.answer(t.sent.at(-1), { todo: { asks: [], missed: [], memory: { lines: [], mark: 'm' }, answers: false } });
  assert.deepEqual((await got).todo, { asks: [{ id: 'a' }, { id: 'b' }], missed: [{ id: 'i' }], memory: { lines: [], mark: 'm' }, answers: false });
  assert.equal(t.sent.length, 3);
});

test('서비스 봇 [다시 하기]: Mac 이 그 실행마다 정한 허용으로 물어요(Mac approveRetry 와 같음). 그대로 올리는 자동 실행이면 묻지 않고 보내요', async () => {
  const seen = [];
  const t = setup({ authorizeAi: async (grant) => { seen.push(grant); return true; } });
  const flush = () => new Promise((r) => { setTimeout(r, 0); });
  // 채널의 자동 실행: 그 채널 것 + 자동 실행 표시
  const auto = t.remote.svcBots.retryRun(4, 7);
  assert.deepEqual(t.opened(t.sent[0]), { op: 'consent.preflight', args: { op: 'svcBots.retryRun', botId: 4, runId: 7 } });
  t.answer(t.sent[0], { provider: 'claude', roomId: 7, auto: true });
  await flush();
  assert.deepEqual(seen, [{ provider: 'claude', scope: 'service', roomId: 7, auto: true }]);
  assert.deepEqual(t.opened(t.sent[1]), { op: 'svcBots.retryRun', args: { botId: 4, runId: 7, consentProvider: 'claude' } });
  t.answer(t.sent[1], { runId: 20 });
  assert.deepEqual(await auto, { runId: 20 });
  // 그대로 올리는 자동 실행: 묻지 않고 동의 없이
  const raw = t.remote.svcBots.retryRun(4, 8);
  t.answer(t.sent[2], { none: true });
  await flush();
  assert.deepEqual(t.opened(t.sent[3]), { op: 'svcBots.retryRun', args: { botId: 4, runId: 8 } });
  t.answer(t.sent[3], { runId: 21 });
  assert.deepEqual(await raw, { runId: 21 });
  assert.equal(seen.length, 1);
});
