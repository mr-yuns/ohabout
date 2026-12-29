// 서비스 봇 알림을 눌러 연 봇 화면(D-50): 확인을 들고 있는 Mac 으로 바꾸고, 알린 그 확인을 앞에 두고, 멈춘 되풀이면 자동 실행을 펴요.
//   저절로 바뀌는 것은 Mac 목록이 온 뒤 10초까지(늦어도 연 뒤 1분까지), 사람이 Mac 을 직접 고르거나 다른 일을 열기 전까지만이에요.
//   화면을 보고 있거나 확인에 모두 답하면 알림 센터에 남은 그 봇의 알림도 지우고, 보고 있는 동안은 서버에 알려 배너가 겹쳐 오지 않게 해요. 어디로 갈지는 test/svc-phone-none.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { load, phone, quietRoom } from './support/screen.mjs';

const h = React.createElement;
const { SvcBotChat } = await load('ui/SvcBots.jsx');
const { ApprovalContext } = await load('ui/Approvals.jsx');
const { ApprovalQueue } = await load('ui/aiFeed.js');
const BOT = { id: 1, name: '말벗', state: 'on', thisMac: true, hasHost: true, host: 'MacBook', live: [], last: null };
const M1 = { sid: 'a'.repeat(24), device: 'MacBook', online: true };
const M2 = { sid: 'b'.repeat(24), device: 'Mac mini', online: true };
const ask = (id, runId, command, botId = 1) => ({ id, kind: 'tool', tool: 'Bash', act: 'command', detail: command, command, canRespond: true, ai: 'claude', scope: null, svcBot: { botId, botName: '말벗', runId } });
const BROKEN = [{ id: 5, kind: 'schedule', state: 'paused', schedule: { tz: 'Asia/Seoul', every: 'day', time: '09:00' }, broken: true, text: '아침 점검' }];

/** Mac 둘을 아는 가짜 다리: pickMac 이 바꾸면 'macs' 로 알려요 */
const remoteOf = (macs = [M1, M2], { triggers = [] } = {}) => {
  const on = {};
  const remote = {
    macs, mac: macs[0] || null, picked: [], picks: 0,
    on: (ev, fn) => { (on[ev] ||= new Set()).add(fn); }, off: (ev, fn) => { on[ev]?.delete(fn); }, tell: (ev, d) => { for (const fn of [...(on[ev] || [])]) fn(d); },
    sameMac: (sid) => sid,
    pickMac(sid, o) { remote.picked.push([sid, o?.keep !== false]); if (o?.keep !== false) remote.picks += 1; remote.mac = remote.macs.find((m) => m.sid === sid) || null; remote.tell('macs'); },
    svcBots: { newId: () => 'n1', open: async () => ({ bot: BOT, runs: [], active: [], triggers, more: false }) },
  };
  return remote;
};
const draw = async (t, { remote = remoteOf(), list = [], from = null, active = true, room: more = {}, toast = () => {} } = {}) => {
  const on = {};
  const cleared = [];
  const room = quietRoom({ remote, connected: true, on: (ev, fn) => { on[ev] = fn; }, serverUrl: 'https://a.example', user: { id: 7 }, badge: { clearBot: (id) => cleared.push(id) }, ...more });
  const page = await phone(t);
  const heard = {}; // 작은 문서는 문서 전체의 누름을 듣지 않아, 화면이 건 것을 모아 두고 touch 로 불러요
  Object.assign(page.doc, { addEventListener: (type, fn) => { (heard[type] ||= new Set()).add(fn); }, removeEventListener: (type, fn) => { heard[type]?.delete(fn); } });
  const asks = { list, open() {}, respond: async () => true };
  const View = (o) => h(ApprovalContext.Provider, { value: asks }, h(SvcBotChat, { room, botId: 1, from, active, me: { id: 7 }, toast, onBack() {}, ...o }));
  const show = (o = {}) => page.open(View, o); // 다시 그리기(같은 화면 그대로)
  await show();
  await page.settle();
  return { page, remote, room, on, cleared, show, touch: (type) => page.run(() => { for (const fn of heard[type] || []) fn({ type, target: page.doc.body }); }) };
};

test('확인을 들고 있는 Mac 이 지금 고른 Mac 과 다르면 잠깐 바꿔요(고른 것으로 남기지 않음). 같거나 꺼져 있으면 그대로', async (t) => {
  const cases = [
    ['다른 켜진 Mac', { from: { mac: M2.sid, runId: 9 } }, [[M2.sid, false]]],
    ['지금 고른 Mac', { from: { mac: M1.sid, runId: 9 } }, []],
    ['꺼진 Mac', { remote: remoteOf([M1, { ...M2, online: false }]), from: { mac: M2.sid, runId: 9 } }, []],
    ['알림으로 연 것이 아님', {}, []],
  ];
  for (const [name, o, picked] of cases) await t.test(name, async (one) => assert.deepEqual((await draw(one, o)).remote.picked, picked));
});

// 알림으로 연 화면이 저절로 바뀌는 때. wait: 연 뒤 n초 · list: Mac 목록이 옴(남긴 것이 끊겨 있었으면 이어짐) · off: 서버와 끊김
const OPENED = /저장된 시각을 읽을 수 없어 멈췄어요/;
const lateOpen = async (t, { macs = [], connected = false } = {}) => {
  const at = Date.now(); let now = at; const real = Date.now;
  Date.now = () => now;
  t.after(() => { Date.now = real; });
  const d = await draw(t, { remote: Object.assign(remoteOf(macs, { triggers: BROKEN }), { mac: macs.find((m) => m.online) || null }), from: { mac: M2.sid, runId: 9, autos: true }, room: { connected } });
  assert.deepEqual([d.remote.picked, OPENED.test(d.page.text())], [[], !!d.remote.mac], '목록이 오기 전에는 아무것도 바꾸지 않음');
  const list = async (next = [M1, M2], on = true) => {
    await d.page.run(() => { d.room.connected = on; d.remote.macs = next; d.remote.mac = next.find((m) => m.online) || null; d.remote.tell('macs'); });
    await d.page.settle();
  };
  return { ...d, wait: (sec) => { now = at + sec * 1e3; }, list, off: () => list(d.remote.macs.map((m) => ({ ...m, online: false })), false), moved: () => [d.remote.picked.filter(([, keep]) => !keep).map(([sid]) => sid), OPENED.test(d.page.text())] };
};
const MOVED = [[M2.sid], true];
const STAYED = [[], false];
const OFF = [{ ...M1, online: false }, { ...M2, online: false }];

test('꺼져 있던 앱이 알림으로 켜져 Mac 목록이 늦게 와도 그 Mac 으로 바꾸고 자동 실행을 펴요. 시간은 목록이 온 때부터 세고, 연 지 1분이 지나면 바꾸지 않아요', async (t) => {
  for (const sec of [2, 12, 55]) await t.test(`${sec}초 뒤`, async (one) => {
    const s = await lateOpen(one);
    s.wait(sec); await s.list();
    assert.deepEqual(s.moved(), MOVED);
  });
  await t.test('1분이 지남', async (one) => {
    const s = await lateOpen(one);
    s.wait(61); await s.list();
    assert.deepEqual(s.moved(), STAYED);
  });
  for (const [sec, want] of [[29, MOVED], [31, STAYED]]) await t.test(`목록이 20초에 오고 그 Mac 은 ${sec}초에 켜짐`, async (one) => {
    const s = await lateOpen(one);
    s.wait(20); await s.list(OFF);
    s.wait(sec); await s.list();
    assert.deepEqual(s.moved(), want);
  });
  await t.test('이어져 있고 그 Mac 만 꺼져 있었음: 연 때부터 10초', async (one) => {
    const s = await lateOpen(one, { macs: OFF, connected: true });
    s.wait(11); await s.list();
    assert.deepEqual(s.moved(), STAYED);
  });
  await t.test('앞서 받은 목록이 있어도 끊겨 있던 동안은 세지 않음', async (one) => {
    const s = await lateOpen(one, { macs: OFF });
    s.wait(12); await s.list();
    assert.deepEqual(s.moved(), MOVED);
  });
  await t.test('목록이 온 뒤 끊겼다 다시 이어짐', async (one) => {
    const s = await lateOpen(one);
    s.wait(2); await s.list(OFF);
    s.wait(5); await s.off();
    s.wait(17); await s.list();
    assert.deepEqual(s.moved(), MOVED);
  });
});

test('올려 읽거나 빈 곳을 만진 것으로는 멈추지 않고, Mac 을 직접 고르거나 다른 화면을 열거나 이 화면에서 일을 시작했으면 바꾸지 않아요', async (t) => {
  await t.test('누름·글쇠·올려 읽기', async (one) => {
    const s = await lateOpen(one);
    await s.touch('pointerdown'); await s.touch('keydown');
    await s.page.on('.scroll', 'onScroll');
    s.wait(12); await s.list();
    assert.deepEqual(s.moved(), MOVED);
  });
  await t.test('Mac 을 직접 고름', async (one) => {
    const s = await lateOpen(one, { macs: OFF });
    await s.page.run(() => s.remote.pickMac(M1.sid));
    s.wait(3); await s.list();
    assert.deepEqual(s.moved(), STAYED);
  });
  await t.test('다른 화면을 열었다 돌아옴', async (one) => {
    const s = await lateOpen(one);
    await s.show({ active: false }); await s.show();
    s.wait(3); await s.list();
    assert.deepEqual(s.moved(), STAYED);
  });
  // 목록이 온 뒤 다른 Mac 으로 이어진 화면에서 [지금 하기]·보내기. 그 Mac 은 조금 뒤에 켜져요
  const did = {
    '[지금 하기]': async (s) => { await s.page.press('더 보기'); await s.page.press('지금 하기'); },
    보내기: async (s) => { await s.page.type('textarea', '지금 어디까지 했어?'); await s.page.press('보내기'); },
  };
  for (const [name, go] of Object.entries(did)) await t.test(name, async (one) => {
    const s = await lateOpen(one);
    const asked = [];
    Object.assign(s.remote.svcBots, { ask: async () => { asked.push('ask'); return { runId: 4 }; }, runNow: async () => { asked.push('now'); return { runId: 4 }; } });
    s.wait(1); await s.list([M1, { ...M2, online: false }]);
    await go(s);
    assert.equal(asked.length, 1);
    s.wait(3); await s.list();
    assert.deepEqual(s.moved()[0], []);
  });
  await t.test('시트가 열려 있는 동안에는 그 아래를 바꾸지 않고, 닫으면 바꿔요', async (one) => {
    const s = await lateOpen(one, { macs: OFF });
    const sheet = s.page.doc.createElement('div');
    sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true');
    s.page.doc.body.appendChild(sheet);
    s.wait(2); await s.list();
    assert.deepEqual(s.moved(), STAYED);
    s.page.doc.body.removeChild(sheet);
    s.wait(4); await s.list();
    assert.deepEqual(s.moved(), MOVED);
  });
  // [더 보기] 시트의 열림은 그 단추만 알아서, 닫아도 봇 화면은 다시 그려지지 않아요. 닫은 뒤 아무 소식이 없어도 바꿔야 해요
  for (const [sec, want] of [[4, [M2.sid]], [13, []]]) await t.test(`[더 보기]를 연 사이 그 Mac 이 켜지고 ${sec}초에 닫음(다른 소식 없음)`, async (one) => {
    const s = await lateOpen(one, { macs: OFF, connected: true });
    await s.page.press('더 보기');
    s.wait(2); await s.list();
    assert.deepEqual(s.moved()[0], []);
    s.wait(sec); await s.page.press('닫기');
    await new Promise((r) => setTimeout(r, 700));
    await s.page.settle();
    assert.deepEqual(s.moved()[0], want);
  });
});

test('봇 화면을 보고 있는 동안 어느 Mac 의 어느 봇인지 서버에 알려요. 뒤에 있거나 Mac 이 꺼졌거나 받지 못했으면 알리지 않아요', async (t) => {
  const see = () => { const now = { on: null, seen: [] }; return { now, room: { see: (x) => { now.on = x; now.seen.push(x); return () => { if (now.on === x) now.on = null; }; } } }; };
  await t.test('Mac 을 바꾸거나 꺼지면 따라가고, 나가면 거둬요', async (one) => {
    const { now, room } = see();
    const { page, remote } = await draw(one, { room });
    assert.deepEqual(now.on, { mac: M1.sid, botId: 1 });
    await page.run(() => remote.pickMac(M2.sid));
    await page.settle();
    assert.deepEqual(now.on, { mac: M2.sid, botId: 1 });
    await page.run(() => { remote.mac = null; remote.tell('macs'); });
    assert.equal(now.on, null, '연결이 끊긴 동안에는 확인이 화면에 오지 않아요');
    await page.run(() => remote.pickMac(M2.sid));
    await page.settle();
    assert.deepEqual(now.on, { mac: M2.sid, botId: 1 });
    await page.open(() => null, {});
    assert.equal(now.on, null);
  });
  const refuse = async () => { throw Object.assign(new Error('x'), { code: 'bad_op' }); };
  const failing = () => Object.assign(remoteOf(), { svcBots: { newId: () => 'n', open: refuse } });
  // epoch: 앞서 받아 둔 봇이 없는 새 자리(로그인마다 하나)
  const quiet = [['뒤에 있는 화면', { active: false }], ['처음 여는데 봇을 받지 못함(옛 Mac)', { remote: failing(), epoch: 1 }], ['이 폰에서 쓰지 않게 한 Mac', { remote: Object.assign(remoteOf(), { phoneUseOff: true }) }]];
  for (const [name, { epoch, ...o }] of quiet) await t.test(name, async (one) => {
    const { now, room } = see();
    await draw(one, { ...o, room: { ...room, epoch } });
    assert.deepEqual(now.seen, []);
  });
  await t.test('보이던 봇을 다시 받지 못하면 거둬요', async (one) => {
    const { now, room } = see();
    const { page, remote } = await draw(one, { room });
    assert.deepEqual(now.on, { mac: M1.sid, botId: 1 });
    remote.svcBots.open = refuse;
    await page.run(() => remote.tell('svcBots', { changed: true }));
    assert.equal(now.on, null);
  });
});

test('같은 봇의 확인이 여럿이면 알린 그 일의 확인이 앞에 와요', async (t) => {
  const list = [ask(3, 8, 'npm test'), ask(4, 9, 'git push')];
  for (const [name, from, first] of [['알림으로 열면', { runId: 9 }, /git push/], ['그냥 열면 온 차례대로', null, /npm test/]]) await t.test(name, async (one) => {
    const { page } = await draw(one, { list, from });
    assert.match(page.text(), first);
    await page.run(() => new Promise((r) => { setTimeout(r, 700); })); // 갓 뜬 승인의 누름 보호(pressGuard.js 600ms)가 시험 뒤로 넘어가지 않게
  });
});

test('되풀이가 멈췄다는 알림이면 자동 실행이 펴져 까닭이 보여요', async (t) => {
  for (const from of [{ autos: true }, null]) await t.test(from ? '알림으로 열면' : '그냥 열면 접혀 있음', async (one) => {
    const { page } = await draw(one, { remote: remoteOf([M1], { triggers: BROKEN }), from });
    assert.equal(/저장된 시각을 읽을 수 없어 멈췄어요/.test(page.text()), !!from);
  });
});

test('봇 화면을 보고 있으면 그 봇의 알림을 지우고, 앱이 앞에 올 때 다시 지워요. 앱이 뒤에 있는 동안은 그대로', async (t) => {
  const { cleared, on, room, page } = await draw(t);
  assert.deepEqual(cleared, [1]);
  await page.run(() => on.foreground());
  assert.deepEqual(cleared, [1, 1]);
  room.backgrounded = true;
  await page.run(() => on.foreground());
  assert.deepEqual(cleared, [1, 1]);
});

test('어디서 답했든 그 봇의 확인이 더 없을 때 알림을 지워요(Mac 에서 답함·이 폰에서 답함·앱이 뒤에 있는 동안 답함)', async () => {
  const cleared = [];
  const remote = remoteOf([M1]);
  let items = [ask(3, 8, 'a'), ask(4, 9, 'b'), ask(5, 7, 'c', 2)];
  remote.approvals = { list: async () => items, respond: async () => ({}) };
  const queue = new ApprovalQueue({ remote, room: { badge: { clearBot: (id) => cleared.push(id) } } });
  queue.start();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(queue.state.list.length, 3);
  remote.tell('approval_closed', { id: 3, reason: 'answered' });
  assert.deepEqual(cleared, [], '같은 봇의 확인이 하나 더 남음');
  await queue.respond(queue.state.list.find((a) => a.id === 4), { decision: 'allow' });
  assert.deepEqual(cleared, [1]);
  items = [];
  await queue.refresh();
  assert.deepEqual(cleared, [1, 2]);
  queue.stop();
  assert.deepEqual(cleared, [1, 2], 'Mac 이 꺼지거나 로그아웃해 목록을 비운 것은 답한 것이 아니에요');
});
