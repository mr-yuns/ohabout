// 작업 화면(HomeAi.jsx SoloChat)을 진짜로 그려, 고른 Mac 이 바뀌는 동안 무엇이 보이고 어느 Mac 에 묻는지 봐요.
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { load, phone, quietRoom } from './support/screen.mjs';
import { join, line, mac } from './support/twoMacs.mjs';

const { createI18n } = await import('../../app/core/i18n/index.mjs');
const { SoloChat } = await load('ui/HomeAi.jsx');
const { useTasks } = await load('ui/Home.jsx');
const { RemoteAi } = await load('bridge/remote.js');
const KEY = 'solo:claude:k1';

async function open(t, locale, { made = true, before = null, see, listed = false } = {}) {
  const s = await phone(t, locale); const [a, b] = [mac('a', { device: 'MacBook', key: KEY, log: [line('a0', '첫 요청', 'me'), line('a1', 'A의 답')] }), mac('b', { device: 'iMac' })];
  const make = s.doc.createElement.bind(s.doc); // 칩의 글자 폭을 재는 캔버스
  s.doc.createElement = (tag, ...x) => Object.assign(make(tag, ...x), tag === 'canvas' ? { getContext: () => ({ measureText: (v) => ({ width: v.length * 8 }) }) } : {});
  const p = join(RemoteAi, [a, b]); before?.(p); const room = quietRoom({ remote: p.remote, epoch: 1, user: { id: 7 }, rooms: [], aiDrafts: null, see });
  const settle = async () => { for (let i = 0; i < 6; i += 1) await s.settle(); };
  const Screen = (props) => React.createElement(SoloChat, { ...props, tasks: useTasks(room, listed) }); // MobileApp 처럼 고른 Mac 의 작업 목록을 받아 넘겨요
  await s.open(Screen, { room, sKey: KEY, ai: 'claude', name: '장바구니', cwd: '/w', mac: made ? a.sid : '', me: { id: 7 }, toast() {}, onBack() {} }); await settle();
  const { t: say } = createI18n(locale);
  // Mac 이 여럿이면 ⋯ 정보 시트의 "실행할 Mac" 줄. 시트는 연 채로 두고 값을 읽어요
  const info = async () => { await s.run(() => s.propsOf(s.button(say('session.info.title'))).onClick({})); await settle(); };
  const macRow = () => s.all('.nav-row').find((x) => x.querySelector('.nav-title')?.textContent === say('mobile.aiParts.runMac'));
  return {
    info, macName: () => macRow().querySelector('.nav-value').textContent,
    s, a, b, p, rows: () => s.all('.ai-row').map((x) => x.textContent).join('|'), box: () => s.all('textarea').at(-1), chip: () => s.all('.ai-meter').at(-1),
    act: async (fn) => { await s.run(fn); await settle(); }, waits: () => s.all('.sk-row').length > 0, fails: () => s.all('.load-fail').length, settle,
  };
}

test('만든 Mac 이 꺼지면 보던 대화는 그대로이고 고른 Mac 이 꺼진 때와 같은 모양, 켜지면 쌓인 말까지. 다른 Mac 에는 묻지 않음(한국어·영어)', async (t) => {
  for (const locale of ['ko', 'en']) for (const made of [true, false]) await t.test(`${locale} ${made}`, async (t2) => {
    const v = await open(t2, locale, { made }); assert.match(v.rows(), /A의 답/); v.b.asked.length = 0; const on = v.chip().className;
    const others = () => v.b.asked.filter(([op, x]) => x.key === KEY || (op !== 'limits' && op !== 'approval.list')); // 사용 한도와 앱 전체의 승인 목록은 고른 Mac 의 것
    const look = () => [v.rows(), v.box().getAttribute('placeholder'), v.chip()?.className, v.chip()?.hasAttribute('disabled'), v.waits(), v.fails()];
    await v.act(() => v.p.power(v.a, false)); assert.match(v.rows(), /A의 답/); assert.deepEqual(others(), []);
    await v.info(); const row = v.macName; const off = row();
    await new Promise((r) => { setTimeout(r, 4600); }); await v.settle(); assert.deepEqual([off, row()], ['MacBook', 'MacBook'], '잠깐은 그대로 보이다가, 꺼진 뒤에도 어느 Mac 인지으로(다른 Mac 이 켜져 있으니 "켜진 Mac 없음"이 아님)');
    const auto = look(); await v.act(() => { v.b.on = false; v.p.status(); }); assert.deepEqual(look(), auto, '모든 Mac 이 꺼진 때와 같음');
    v.a.log.push(line('a2', '쌓인 말')); v.a.on = true; v.b.on = true; await v.act(() => v.p.status([v.b, v.a]));
    assert.equal(v.p.remote.mac.sid, v.b.sid); assert.match(v.rows(), /쌓인 말/); assert.equal(v.chip().className, on);
    assert.deepEqual(others(), []);
  });
});

test('다른 Mac 을 직접 고르면 앞 대화를 가리고 그 Mac 의 결과(없으면 실패 모양), 자동으로 되돌리면 만든 Mac 의 대화', async (t) => {
  for (const off of [false, true]) await t.test(`꺼진 뒤 ${off}`, async (t2) => {
    const v = await open(t2, 'ko'); if (off) await v.act(() => v.p.power(v.a, false));
    await v.act(() => v.p.remote.pickMac(v.b.sid)); assert.equal(v.rows(), ''); assert.equal(v.fails(), 1);
    v.a.on = true; await v.act(() => { v.p.status(); v.p.remote.pickMac(null); }); assert.match(v.rows(), /A의 답/); assert.equal(v.fails(), 0);
  });
});

test('고른 Mac 이 다른 Mac 이 된 뒤에도 보내기와 이 작업의 승인이 만든 Mac 으로 가고, 다른 작업의 승인은 보이지 않음', async (t) => {
  const v = await open(t, 'ko'); await v.act(() => v.p.status([v.b, v.a])); assert.equal(v.p.remote.mac.sid, v.b.sid);
  await v.act(() => { v.s.propsOf(v.box()).onChange({ target: { value: '이어서' }, currentTarget: { value: '이어서' } }); }); await v.act(() => { void v.s.propsOf(v.s.all('.composer-send').at(-1)).onClick({ preventDefault() {} }); });
  assert.equal(v.a.log.at(-1).text, '이어서'); assert.match(v.rows(), /이어서/);
  const ask = (id, key) => ({ approval: { id, ai: 'claude', kind: 'tool', tool: 'Bash', title: `명령 ${id}`, detail: `rm ${id}`, scope: { kind: 'solo', key }, canRespond: true, at: Date.now() } });
  await v.act(() => { v.p.event(v.a, 'approval', ask(3, KEY)); v.p.event(v.a, 'approval', ask(4, 'solo:claude:other')); v.p.event(v.b, 'approval', ask(5, KEY)); });
  const text = v.s.doc.body.textContent; assert.match(text, /명령 3|rm 3/); assert.doesNotMatch(text, /명령 [45]|rm [45]/);
  await new Promise((r) => { setTimeout(r, 700); }); await v.settle(); // 갓 뜬 승인의 누름 보호(pressGuard.js 600ms)가 풀릴 때까지
});

test('전에 고른 iMac 이 아니라 이 작업의 Mac 이 꺼졌다고 하고, Mac 시트도 그 Mac 에 표시(자동은 없음: 이 작업의 Mac 으로 가요). 다른 Mac 을 고르면 줄·띠·시트가 함께 바뀜(한국어·영어)', async (t) => {
  for (const [locale, off, other] of [['ko', 'Mac 꺼짐', '다른 Mac'], ['en', 'Mac is off', 'Another Mac']]) await t.test(locale, async (t2) => {
    const c = mac('c', { device: 'mini' }); const v = await open(t2, locale, { before: (p) => { p.status([...p.macs, c]); p.remote.pickMac(p.macs[1].sid); } });
    await v.info(); const see = () => [v.macName(), v.s.all('.mac-banner-text').map((x) => x.textContent).join()]; assert.deepEqual(see(), ['MacBook', '']);
    // 머리에서 뺀 에이전트·폴더는 같은 시트 위쪽에
    const titles = v.s.all('.nav-title').map((x) => x.textContent); assert.ok(titles.some((x) => x.startsWith('Claude Code')) && titles.includes('w'), titles.join('|'));
    v.b.on = false; await v.act(() => v.p.power(v.a, false)); await new Promise((r) => { setTimeout(r, 4600); }); await v.settle(); assert.deepEqual(see(), ['MacBook', off]);
    await v.act(() => { v.s.propsOf(v.s.button(other)).onClick({}); }); const rows = () => v.s.all('.switch-row').map((x) => x.textContent); const on = () => v.s.all('.choice').map((x) => !!v.s.propsOf(x).checked);
    assert.deepEqual([rows().length, on()], [3, [true, false, false]], rows().join('|')); await v.act(() => { v.s.propsOf(v.s.all('.choice')[2]).onChange(); });
    assert.deepEqual([see(), v.p.remote.picked], [['mini', ''], c.sid]);
    await v.act(() => v.p.power(c, false)); v.b.on = true; await v.act(() => v.p.status()); await new Promise((r) => { setTimeout(r, 4600); }); await v.settle(); assert.deepEqual(see(), ['mini', off]);
  });
});

test('작업 화면의 [삭제]는 화면을 연 뒤에 시작한 일과 줄 선 말까지 말해요. 묻는 사이 줄에 선 말로 거절되면 다음에는 그것도 말하고 지워요', async (t) => {
  const v = await open(t, 'ko');
  const ask = async () => { await v.act(() => v.s.propsOf(v.s.button('작업 정보')).onClick({})); await v.act(() => v.s.propsOf(v.s.all('.sheet-item').find((x) => x.textContent === '삭제')).onClick({})); return v.s.all('.confirm-note').map((x) => x.textContent).join(' '); };
  const press = () => v.act(() => v.s.propsOf(v.s.all('.danger-solid').at(-1)).onClick({}));
  v.a.row = { busy: true };
  assert.equal(await ask(), '되돌릴 수 없어요. 하던 일이 멈춰요.');
  v.a.row = { busy: true, held: 1 }; v.p.ops(v.a);
  await press();
  assert.deepEqual(v.p.ops(v.a).filter((op) => /manage|list/.test(op)), ['solo.manage', 'solo.list'], '거절되면 줄을 새로 받음');
  assert.equal(await ask(), '되돌릴 수 없어요. 하던 일이 멈춰요. 대기 중인 요청이 있어요.');
  await press();
  assert.deepEqual(v.a.asked.filter(([op]) => op === 'solo.manage').map(([, a]) => [a.action, a.busy, a.held]), [['delete', true, true]]);
});

test('보고 있는 작업과 그 작업의 Mac 을 서버에 알려 배너가 겹쳐 오지 않게 해요. Mac 이 꺼진 동안과 나간 뒤에는 거둬요', async (t) => {
  let on = null; const see = (x) => { on = x; return () => { if (on === x) on = null; }; };
  const v = await open(t, 'ko', { see }); assert.deepEqual(on, { mac: v.a.sid, solo: KEY });
  await v.act(() => v.p.status([v.b, v.a])); assert.deepEqual(on, { mac: v.a.sid, solo: KEY }, '고른 Mac 이 아니라 이 작업의 Mac');
  await v.act(() => v.p.power(v.a, false)); assert.equal(on, null);
  await v.act(() => v.p.power(v.a, true)); assert.deepEqual(on, { mac: v.a.sid, solo: KEY });
  await v.s.open(() => null, {}); assert.equal(on, null);
});

test('다른 Mac 의 작업 화면을 열고 닫아도, 승인 띠가 이미 보여 준 승인을 새것으로 여기지 않아요', async (t) => {
  const kb = await load('ui/kbRoom.js'); const v = await open(t, 'ko');
  /** 키보드가 뜬 다른 대화 화면(승인 띠를 두면 대화가 48, 접으면 100)에 이 승인이 그려진 뒤 띠의 단계: 3 접힌 채, 2 새 승인이라 폄 */
  const fold = (mark) => {
    const screen = { dataset: {}, clientHeight: 244 }; const up = () => (Number(screen.dataset.kbFold) >= 3 ? 0 : 52);
    const strip = { get offsetHeight() { return up(); } }; const area = { offsetTop: 100, get offsetHeight() { return 100 - up(); } };
    Object.assign(screen, { querySelector: (q) => (q.includes('ap-strip') ? strip : null), querySelectorAll: () => [] });
    const list = { isConnected: true, parentNode: area, scrollTop: 0, scrollHeight: 0, querySelectorAll: () => [], dispatchEvent() {}, get clientHeight() { return area.offsetHeight; }, get offsetHeight() { return area.offsetHeight; } };
    kb.openRoom(screen, { area, list, dock: { offsetTop: 200, offsetHeight: 44, contains: () => false, querySelector: () => null } }); kb.makeRoom();
    assert.equal(screen.dataset.kbFold, 3); kb.seeAsks([mark]); const now = screen.dataset.kbFold; kb.closeRoom(); return now;
  };
  kb.askFrom(v.b.sid); kb.seeAsks(['이미 본 것']); // 앱의 승인 목록은 고른 Mac 의 것(MobileApp.jsx)
  await v.act(() => v.p.status([v.b, v.a])); assert.equal(v.p.remote.mac.sid, v.b.sid); assert.ok(v.a.asked.some(([op]) => op === 'approval.list'), '이 작업의 승인은 만든 Mac 에서 따로 받아요');
  assert.equal(fold('이미 본 것'), 3); assert.equal(fold('처음 온 것'), 2);
  await v.s.open(() => null, {}); assert.equal(fold('이미 본 것'), 3);
});

test('화면을 연 채로 에이전트가 작업 이름을 새로 붙이면 머리 제목도 바뀜(고른 Mac 이든 다른 Mac 이든, S2A-87)', async (t) => {
  for (const far of [false, true]) await t.test(`다른 Mac ${far}`, async (t2) => {
    const v = await open(t2, 'ko', { listed: true }); if (far) await v.act(() => v.p.status([v.b, v.a]));
    const head = () => v.s.all('header')[0].textContent;
    assert.match(head(), /^장바구니/);
    v.a.name = '사진 속 글 읽기 요청'; await v.act(() => v.p.event(v.a, 'solo', {}));
    assert.match(head(), /^사진 속 글 읽기 요청/);
  });
});
