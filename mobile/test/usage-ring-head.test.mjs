// 머리 오른쪽의 사용 한도 고리와 ⋯(D-38 검토): 1분마다 한 번 받기, 보고 있을 때만, 폰에서 쓰기를 끈 Mac 의 값, 지난 값의 이름, ⋯ 시트가 저절로 닫히고 열리지 않음,
// Mac 에 묻지 못하는 까닭의 짧은 말(macWhy.js), 흐린 작업 시트, 머리 줄이 겹치지 않는 CSS 규칙.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { createI18n } from '../../app/core/i18n/index.mjs';
import { lastUsageKey, saveLastUsage } from '../../app/core/accountUsage.mjs';
import { load, phone, memoryPrefs } from './support/screen.mjs';

const { UsageRing, useLimitsRefresh } = await load('ui/AiLimits.jsx');
const { HeadMenu, TabUsage } = await load('ui/TabUsage.jsx');
const { DimTaskSheet } = await load('ui/HomeAi.jsx');
const { MacBanner, MacLine, useMacs } = await load('ui/AiParts.jsx');
const { AgentConnections } = await load('ui/AgentConnections.jsx');
const { ModelPane } = await load('ui/AiChip.jsx');
const { Tray } = await load('ui/Review.jsx');
const { macGone, macWhy } = await load('ui/macWhy.js');
const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
const T = { ko: createI18n('ko').t, en: createI18n('en').t };
const h = React.createElement;
const values = (used, over = {}) => ({ warnAt: 80, platform: 'claude', platforms: [{ id: 'claude', name: 'Claude Code', source: true, limits: [{ label: '5시간', win: { key: 'fiveHour' }, used, resetsAt: null }] }], ...over });

let turn = 0;
/** 켜진 Mac 하나와 폰(한도 요청 수를 셈) */
function world({ limits = async () => values(42), off = false, mac = true, macs = true } = {}) {
  const on = new Map();
  const bus = () => ({ on: (k, f) => { on.set(k, [...(on.get(k) || []), f]); }, off: (k, f) => { on.set(k, (on.get(k) || []).filter((x) => x !== f)); } });
  const row = { sid: 'mac-one', device: 'MacBook Pro', online: mac };
  const s = { asked: 0, forced: 0 };
  const remote = { ...bus(), macs: macs ? [row] : [], picked: null, macGen: 0, phoneOff: new Set(off ? [row.sid] : []), deviceOf: new Map([[row.sid, 'dev-1']]),
    get mac() { return remote.macs.find((m) => m.online) || null; }, get phoneUseOff() { return !!remote.mac && remote.phoneOff.has(remote.mac.sid); },
    limits: (force) => { s.asked += 1; if (force) s.forced += 1; return limits(); }, info: async () => { throw Object.assign(new Error('x'), { code: 'timeout' }); } };
  const room = { ...bus(), epoch: ++turn, serverUrl: 'https://a.example.com', user: { id: 1 }, prefs: memoryPrefs(), remote };
  return { s, row, remote, room, emit: (k) => { for (const f of on.get(k) || []) f(); } };
}
const Watch = ({ room, active = true }) => { const { data } = useLimitsRefresh(room, room.remote.mac?.sid || '', active); return h('p', null, data ? String(data.platforms.at(-1).limits[0].used) : '없음'); };

/** 시계를 멈춰 두고 1초씩 흘려요 */
function clock(t, c) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.parse('2026-12-24T03:00:00Z') });
  return async (sec) => { for (let i = 0; i < sec; i += 1) await c.act(async () => { t.mock.timers.tick(1000); for (let k = 0; k < 4; k += 1) await Promise.resolve(); }); };
}

test('보고 있는 동안 1분마다 정말 한 번 받아요(답이 늦게 와도). 확인 중이면 15초마다, 보지 않으면 받지 않아요', async (t) => {
  const { act } = await import('react');
  const slow = world({ limits: () => new Promise((r) => setTimeout(() => r(values(42)), 2000)) });
  const c = { ...(await phone(t)), act };
  await c.open(Watch, { room: slow.room, active: false });
  const pass = clock(t, c);
  await pass(70);
  assert.equal(slow.s.asked, 0);
  await c.act(async () => { c.render(h(Watch, { room: slow.room, active: true })); });
  await pass(5);
  assert.equal(slow.s.asked, 1);
  assert.equal(c.text(), '42');
  await pass(125);
  assert.equal(slow.s.asked, 3, '130초에 세 번(0·60·120초)');
  await pass(600);
  assert.equal(slow.s.asked, 13);
  // 앞에 와서 먼저 받지 않아요(1분 안). 1분이 지나 와서 받으면 다음 차례는 그때부터
  await c.act(async () => { slow.emit('foreground'); });
  assert.equal(slow.s.asked, 13);
  const checking = world({ limits: async () => values(1, { platforms: [{ id: 'claude', name: 'Claude Code', source: true, checking: true, limits: [] }, ...values(9).platforms] }) });
  await c.act(async () => { c.render(h(React.Fragment, null, h(Watch, { key: 'a', room: checking.room }), h(Watch, { key: 'b', room: checking.room }))); });
  await pass(46);
  assert.equal(checking.s.asked, 4, '두 화면이 함께 봐도 15초마다 한 번(0·15·30·45초)');
});

test('받지 못하면 받아 둔 값을 두고 다음 차례에 다시 물어요', async (t) => {
  const { act } = await import('react');
  let fail = false;
  const w = world({ limits: async () => { if (fail) throw new Error('timeout'); return values(42); } });
  const c = { ...(await phone(t)), act };
  const pass = clock(t, c);
  await c.act(async () => { c.render(h(Watch, { room: w.room })); });
  await pass(1);
  fail = true;
  await pass(60);
  assert.deepEqual([w.s.asked, c.text()], [2, '42']);
  await pass(60);
  assert.equal(w.s.asked, 3);
});

test('이 Mac 이 폰에서 쓰기를 껐으면 받아 둔 값을 보이지 않고, 다시 켜면 새로 받아요. 다른 Mac 의 값이 있으면 고리는 그 값', async (t) => {
  const w = world();
  const c = await phone(t);
  const Both = () => h('div', null, h(Watch, { room: w.room }), h(TabUsage, { room: w.room }));
  await c.open(Both, {});
  await c.settle();
  assert.match(c.text(), /^4242$/);
  w.remote.phoneOff.add(w.row.sid);
  w.room.prefs.set(lastUsageKey(w.room.serverUrl, 1), ''); // session.js 의 'phoneUse' 가 지워요(account-usage.test.mjs)
  saveLastUsage(w.room.prefs, lastUsageKey(w.room.serverUrl, 1), { by: 'dev-2', at: Date.now() - 60e3, data: values(17) });
  await c.run(() => w.emit('macs'));
  await c.open(Both, {});
  assert.match(c.text(), /^없음17$/);
  const asked = w.s.asked;
  w.remote.phoneOff.clear();
  await c.run(() => w.emit('macs'));
  await c.open(Both, {});
  await c.settle();
  assert.match(c.text(), /^4242$/);
  assert.equal(w.s.asked, asked + 1, '두 자리가 함께 물어도 한 번');
});

test('고리의 이름: 지난 값이면 언제 값인지도 말해요(ko·en)', async (t) => {
  const w = world();
  saveLastUsage(w.room.prefs, lastUsageKey(w.room.serverUrl, 1), { by: 'dev-1', at: Date.now() - 3 * 36e5, data: values(31) });
  for (const [lang, tail] of [['ko', /^사용 한도 31% · Claude Code 5시간 한도, .+ 기준$/], ['en', /31%.*, Last updated: .+$/]]) await t.test(lang, async (t2) => {
    const c = await phone(t2, lang);
    await c.open(UsageRing, { room: w.room, data: null });
    assert.match(c.all('.usage-ring')[0].getAttribute('aria-label'), tail);
    await c.open(UsageRing, { room: w.room, data: values(31) });
    assert.doesNotMatch(c.all('.usage-ring')[0].getAttribute('aria-label'), /기준|Last updated/, '지금 받은 값');
  });
});

test('⋯ 시트: 연 채 할 일이 없어지면(Mac 꺼짐) 닫히는 동안 내용을 두고 닫고, 다시 생겨도 저절로 열리지 않아요', async (t) => {
  const c = await phone(t);
  let ran = 0;
  const items = [{ id: 'new', icon: 'Compose', label: 'solo.newTask', run: () => { ran += 1; } }];
  const more = T.ko('chat.room.more');
  await c.open(HeadMenu, { title: '에이전트', items });
  await c.press(more);
  assert.equal(c.all('.sheet').length, 1);
  await c.open(HeadMenu, { title: '에이전트', items: [null] });
  assert.equal(c.button(more), null, '할 일이 없으면 ⋯ 도 없음');
  const left = c.all('.sheet-back');
  assert.ok(!left.length || /closing/.test(left[0].className), '닫히는 중이거나 닫힘');
  if (left.length) assert.ok(c.text().includes(T.ko('solo.newTask')), '닫히는 동안 빈 시트가 되지 않게');
  await c.open(HeadMenu, { title: '에이전트', items });
  assert.ok(c.button(more));
  assert.ok(!c.all('.sheet-back').some((x) => !/closing/.test(x.className)), '저절로 열리지 않음');
  assert.equal(ran, 0);
  await c.press(more);
  await c.press(T.ko('solo.newTask'));
  assert.equal(ran, 1);
});

test('Mac 에 묻지 못하는 까닭: 폰 사용 꺼짐 · Mac 없음 · Mac 꺼짐, 켜져 있는데 답이 없을 뿐이면 꺼졌다고 하지 않아요', async (t) => {
  const cases = [[world({ off: true }), '폰 사용 꺼짐', 'Phone use is off'], [world({ macs: false }), 'Mac 없음', 'No Mac'], [world({ mac: false }), 'Mac 꺼짐', 'Mac is off'], [world(), 'Mac이 응답하지 않아요.', "Your Mac isn't responding."]];
  for (const [w, ko, en] of cases) for (const [lang, text] of [['ko', ko], ['en', en]]) await t.test(`${lang} ${text}`, async (t2) => {
    assert.equal(T[lang](macWhy(w.remote)), text);
    const c = await phone(t2, lang);
    await c.open(ModelPane, { remote: w.remote, ai: 'claude', ais: 'off', opts: null, save: async () => true });
    assert.ok(c.text().includes(text), c.text());
    await c.open(Tray, { remote: w.remote, comments: [], ready: false });
    assert.ok(c.text().includes(text), c.text());
    if (w.remote.mac && !w.remote.phoneUseOff) return;
    await c.open(AgentConnections, { room: w.room });
    assert.ok(c.text().includes(text), c.text());
  });
  assert.equal(macWhy(null), 'mobile.aiParts.noMacShort');
  // 시트 안의 한마디(macGone): 물을 수 있으면 말하지 않고, 아니면 같은 말
  assert.deepEqual(cases.map(([w]) => macGone(w.remote)), [...cases.slice(0, 3).map(([w]) => macWhy(w.remote)), '']);
  // 이 말을 스스로 고르는 자리가 다시 생기지 않게(설정 › Mac 연결의 상태 값만 자기 말이 있어요)
  for (const f of ['AgentConnections', 'AiChip', 'BotSetup', 'Me', 'AiTaskMeter', 'WorkspaceScreen', 'StageFlow', 'AiConsentSettings', 'Review', 'Home', 'HomeAi', 'AiParts']) assert.doesNotMatch(read(`ui/${f}.jsx`), /aiParts\.(macOffShort|noMacShort)/, f);
});

test('Mac 꺼짐은 한마디로: 띠와 Mac 줄에 풀어 말하는 문장이 없고, Mac 앱을 쓴 적이 없으면 할 일을 말해요', async (t) => {
  const c = await phone(t);
  const props = (w) => ({ remote: w.remote, macs: w.remote.macs, mac: w.remote.mac, off: w.remote.phoneUseOff });
  await c.open(MacBanner, props(world({ mac: false })));
  assert.equal(c.text(), 'Mac 꺼짐');
  await c.open(MacBanner, props(world({ macs: false })));
  assert.equal(c.text(), 'Mac 없음Mac 앱에 로그인하면 사용할 수 있어요.');
  await c.open(MacLine, { ...props(world({ mac: false })), onGuide() {} });
  await c.press(/Mac 꺼짐/);
  assert.equal(c.all('.sheet-note').length, 0);
  // "Mac이 켜지면 …"·"Mac과 연결되면 …" 문장은 폰의 사전에 두지 않아요(D-39)
  const texts = (o) => Object.values(o).flatMap((v) => (v && typeof v === 'object' ? texts(v) : [String(v)]));
  for (const lang of ['ko', 'en']) {
    const { default: pack } = await import(`../../app/core/i18n/${lang}/mobile.mjs`);
    assert.deepEqual(texts(pack).filter((s) => /Mac[^.]{0,8}(?:켜지면|연결되면|이어지면|돌아오면)|(?:when|once|until|after) (?:your|the) Mac|Mac reconnects/i.test(s)), [], lang);
  }
  // 작업 공간의 빈 화면: 위 띠가 말하는 까닭("켜져 있는 내 Mac이 없어요.")을 한 줄 더 두지 않아요
  assert.match(read('ui/WorkspaceScreen.jsx'), /\{failed\?\.text && !ws && !retryable && remote\.mac && !remote\.phoneUseOff \?/);
});

test('짧게 끊겼다 이어지면 연 ⋯ 시트가 닫히지 않아요(그사이 마지막 Mac 을 그대로 씀)', async (t) => {
  const c = await phone(t);
  const w = world();
  const Tab = () => { const { mac } = useMacs(w.remote); return h(HeadMenu, { title: '에이전트', items: [mac ? { id: 'new', icon: 'Compose', label: 'solo.newTask', run() {} } : null] }); };
  await c.open(Tab, {});
  await c.press(T.ko('chat.room.more'));
  for (const online of [false, true]) { w.row.online = online; await c.run(() => w.emit('macs')); }
  assert.equal(c.all('.sheet-back').filter((x) => !/closing/.test(x.className)).length, 1);
});

test('흐린 지난 작업의 시트: 제목 아래 까닭 한 줄, Mac 이 다시 켜지면 닫히고 또 꺼져도 저절로 열리지 않아요', async (t) => {
  const c = await phone(t);
  const w = world({ off: true });
  let row = { key: 'k', name: '배포 점검', ai: 'claude', at: Date.now() };
  const draw = () => c.open(DimTaskSheet, { row, remote: w.remote, onClose: () => { row = null; } });
  await draw();
  assert.equal(c.all('.sheet-title')[0].textContent, '배포 점검');
  assert.equal(c.all('.sheet-note')[0].textContent, '폰 사용 꺼짐');
  w.remote.phoneOff.clear();
  await draw();
  assert.equal(row, null);
  w.remote.phoneOff.add(w.row.sid);
  await draw();
  assert.ok(!c.all('.sheet-back').some((x) => !/closing/.test(x.className)));
  assert.match(read('ui/HomeAi.jsx'), /<TaskList rows=\{stillRows\(lastRows\)\}[^\n]*onOpen=\{setDimRow\}[^\n]*actions=\{dimActions\} \/>/, '흐린 지난 목록의 줄이 여는 시트');
  assert.match(read('ui/HomeAi.jsx'), /<DimTaskSheet row=\{dimRow\}/);
});

test('받기는 맨 위 화면만: 물어보기·작업·작업 공간도 보고 있는지를 넘겨요', () => {
  assert.match(read('ui/routes.jsx'), /ask: \(p, c\) => <Ask [^\n]*active=\{p\.active\}/);
  assert.match(read('ui/Ask.jsx'), /<TabUsage room=\{c\.room\} active=\{active\} \/>/);
  assert.match(read('ui/HomeAi.jsx'), /<AiChat\s+room=\{room\} remote=\{remote\} active=\{active\}/);
  assert.match(read('ui/WorkspaceScreen.jsx'), /room=\{room\} active=\{active\} scope=\{roomScope\(roomId\)\}/);
});

test('새 작업 시트: 제목 줄 오른쪽에 고리만, 다른 ⋯ 는 없어요', () => {
  assert.match(read('ui/HomeAi.jsx'), /<Sheet full open=\{open\}[^\n]*title=\{t\('solo\.newTask'\)\} titleEnd=\{<UsageRing room=\{room\} data=\{limits\} onRefresh=\{refreshLimits\} \/>\}>/);
});

test('방 안 찾기를 닫으면 초점이 ⋯ 로 돌아와요(스레드·채널·다이렉트 메시지)', () => {
  const src = read('ui/RoomScreen.jsx');
  assert.match(src, /if \(!searched\.current \|\| !active\) return;\s*searched\.current = false;\s*screenRef\.current\?\.querySelector\('\.bar \.head-more'\)\?\.focus\(\{ preventScroll: true \}\);/);
  assert.match(src, /<div ref=\{screenRef\} className="screen room-screen"/);
  assert.match(src, /menuRow \? <IconButton icon="More" label=\{t\('chat\.room\.more'\)\} className="head-more"/);
  assert.match(read('ui/TabUsage.jsx'), /className="head-more"/);
});

test('머리 줄 CSS: 큰 제목은 고리·⋯ 두 칸을 비우고 그 앞에서 멈춰요. 뒤로 옆의 안 읽은 수만큼 왼쪽 칸이 넓어져요', () => {
  const css = read('mobile.css');
  const big = css.match(/\.tab-screen:not\(:has\(\.tab-top \.bar-back\)\) \.big-title \{([^}]*)\}/)[1];
  assert.match(big, /--ends: calc\(2 \* var\(--tap\) \+ 12px\)/);
  assert.match(big, /padding: 0 calc\(var\(--ends\) \+ var\(--right\)\) 0 /);
  assert.match(big, /font-size: min\(var\(--fs-hero\), calc\(\(100vw - var\(--gut\) - var\(--ends\)\) \/ 7\.4\)\)/);
  assert.match(big, /white-space: nowrap; overflow: hidden; text-overflow: ellipsis/);
  const bars = [...css.matchAll(/(?:\.bar:has\(> \.bar-side > \.usage-ring\)|\.large-text \.room-screen > \.bar) \{([^}]*)\}/g)].map((m) => m[1]);
  assert.equal(bars.length, 3);
  for (const b of bars) assert.match(b, /grid-template-columns: minmax\(var\(--tap\), max-content\) minmax\(0, 1fr\) max-content/);
});
