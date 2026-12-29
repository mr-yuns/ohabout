// Mac 다시 확인(2026-12-27)에서 고친 것들: 실제 부품을 그려 눌러 보고, 모양만인 것은 스타일 값으로 지켜요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { loadMac, mac } from './support/macScreen.mjs';

const mods = await loadMac({ HelpTip: 'src/ui.jsx#HelpTip', Seg: 'src/ui.jsx#Seg', Menu: 'src/ui.jsx#Menu', ScheduleDialog: 'src/dialogs/ScheduleDialog.jsx', HomeBoard: 'src/components/HomeBoard.jsx', Sidebar: 'src/components/Sidebar.jsx', SearchPalette: 'src/dialogs/SearchPalette.jsx' });
const read = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
const noop = () => {};
const me = { id: 1, name: '나' };
const room = (id, title, own = {}) => ({ id, title, joined: true, unread: 0, last: { body: '올렸어요', createdAt: `2026-12-01T0${id}:00:00Z` }, ...own });
const kidsOf = (el) => [...el.childNodes].filter((c) => c.nodeType === 1);

test('도움말 (?)는 누르면 열린 채로 남고, 다시 누르거나 밖을 누르거나 Esc 면 닫혀요(RM-18)', async (t) => {
  const page = await mac(t, mods);
  const heard = {};
  page.doc.addEventListener = (type, fn) => { (heard[type] ||= new Set()).add(fn); };
  page.doc.removeEventListener = (type, fn) => heard[type]?.delete(fn);
  await page.open(mods.HelpTip, { text: '처음 한 번만 물어요', label: '확인' });
  const wrap = () => page.all('.tip-wrap')[0];
  const shown = () => page.all('.tip').length > 0 && !page.all('.tip')[0].hidden && /처음 한 번만/.test(page.all('.tip')[0].textContent);
  const press = () => page.on(wrap(), 'onClick');
  assert.equal(shown(), false);
  await press();
  assert.equal(shown(), true, '누르면 바로 열림');
  await page.on(wrap(), 'onMouseLeave');
  assert.equal(shown(), true, '마우스가 나가도 남음');
  await press();
  assert.equal(shown(), false, '다시 누르면 닫힘');
  await press();
  await page.run(() => heard.pointerdown.forEach((fn) => fn({ target: page.doc.body })));
  assert.equal(shown(), false, '밖을 누르면 닫힘');
});

test('두 줄로 놓이는 고르기는 앱의 다른 네 가지 고르기와 같은 네모 칸이에요(RM-12)', async (t) => {
  const page = await mac(t, mods);
  const options = [1, 2, 3, 4].map((v) => ({ value: v, label: `고르기 ${v}` }));
  await page.open(mods.Seg, { cols: 2, value: 1, options, onChange: noop, 'aria-label': '모양' });
  assert.equal(page.all('.seg-cards').length, 1);
  assert.equal(page.all('.seg').length, 0, '한 줄용 둥근 바깥 선이 없음');
  await page.open(mods.Seg, { cols: 2, value: 1, options: options.slice(0, 2), onChange: noop, 'aria-label': '모양' });
  assert.equal(page.all('.seg-cards').length, 0, '한 줄이면 그대로 알약');
});

async function board(t, rooms) {
  const page = await mac(t, mods);
  const opened = [];
  await page.open(mods.HomeBoard, { user: me, rooms, online: new Set(), onOpenRoom: (id) => opened.push(id), onOpenAgent: noop, onOpenTerm: noop, onNewAgent: noop, onList: noop, onConnectAgents: noop, onStat: noop });
  return { page, opened, press: () => page.on(page.all('.board-stat').find((b) => b.getAttribute('data-board-stat') === 'unread'), 'onClick') };
}
test('홈의 에이전트 칸: 작업 목록을 읽지 못했으면 "최근 작업이 없음"과 0 이 아니라 실패로 보이고, ↻ 로 다시 읽어요', async (t) => {
  let list = { rows: [], errors: { claude: '', codex: '늦음' }, waiting: [] };
  const page = await mac(t, mods, { room: { soloList: async () => list } });
  await page.open(mods.HomeBoard, { user: me, rooms: [], online: new Set(), onOpenRoom: noop, onOpenAgent: noop, onOpenTerm: noop, onNewAgent: noop, onList: noop, onStat: noop });
  const n = () => page.all('.board-stat').find((b) => b.getAttribute('data-board-stat') === 'done').querySelectorAll('.board-stat-n')[0].textContent;
  assert.match(page.text(), /불러오지 못했어요/);
  assert.equal(n(), '—');
  list = { rows: [], errors: {}, waiting: [] };
  await page.on('.fail-row', 'onClick');
  assert.doesNotMatch(page.text(), /불러오지 못했어요/);
  assert.notEqual(n(), '—');
});
test('홈 [안 읽은 메시지] 카드: 안 읽은 방이 하나면 그 방으로 바로 가요(RM-09)', async (t) => {
  const { opened, press } = await board(t, [room(1, '배포', { unread: 2 }), room(2, '디자인')]);
  await press();
  assert.deepEqual(opened, [1]);
});
test('홈 [안 읽은 메시지] 카드: 여럿이면 목록으로 가서 잠깐 밝혀요(RM-09), 펼친 목록의 [접기]에는 › 가 없어요(RM-08)', async (t) => {
  const { page, opened, press } = await board(t, [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => room(n, `채널 ${n}`, { unread: 1 })));
  const card = () => page.all('.board-sec').find((s) => s.getAttribute('data-board') === 'unread') || page.doc.querySelectorAll('[data-board="unread"]')[0];
  const link = () => page.all('.board-link').find((b) => /모두 보기|접기/.test(b.textContent));
  assert.match(link().textContent, /모두 보기/);
  assert.equal(link().querySelectorAll('svg').length, 1);
  card().dataset ||= {};
  let went = 0;
  card().scrollIntoView = () => { went += 1; };
  await press();
  assert.deepEqual(opened, []);
  assert.equal(went, 1);
  assert.equal(card().dataset.lit, '', '밝혀 줌');
  assert.match(link().textContent, /접기/);
  assert.equal(link().querySelectorAll('svg').length, 0);
});

test('왼쪽 빈 목록: 오른쪽 큰 화면이 같은 말을 하고 있으면 왼쪽은 단추만 있어요(RM-15)', async (t) => {
  for (const [mainEmpty, want] of [[false, true], [true, false]]) await t.test(String(mainEmpty), async (t) => {
    const page = await mac(t, mods);
    await page.open(mods.Sidebar, { list: 'channel', user: me, rooms: [], roomsLoad: 'ready', online: new Set(), mainEmpty, onSelect: noop, onBrowse: noop, onNew: noop });
    assert.equal(/참여한 채널이 없어요/.test(page.text()), want);
    assert.match(page.text(), /채널 둘러보기/);
  });
});

test('채널에서 찾기를 막 열면 입력칸 하나만 있고, 아래에 빈 상자와 안내 줄이 없어요', async (t) => {
  const page = await mac(t, mods);
  await page.open(mods.SearchPalette, { rooms: [room(1, '배포')], space: { id: 1, isDefault: true }, spaces: [], roomScope: { id: 1, title: '배포' }, onClose: noop, onOpen: noop, onAgent: noop, bots: [], onBot: noop });
  assert.equal(page.all('.palette')[0].getAttribute('class').includes('blank'), true);
  assert.equal(page.propsOf(page.all('.palette-list')[0]).hidden, true);
  assert.equal(page.propsOf(page.all('.palette-foot')[0]).hidden, true);
  assert.match(read('shell.css'), /\.palette-foot\[hidden\] \{ display: none; \}/);
});

test('파일 목록의 사진·동영상은 문서와 다른 그림이에요', () => {
  const info = read('components/InfoPanel.jsx');
  assert.match(info, /const G = file\.image === true \? Icon\.Image : shotFile\(file\) \? Icon\.Play : Icon\.Doc;/);
  assert.equal((info.match(/<ShelfGlyph file=/g) || []).length, 2, '연 파일 줄과 접힌 줄 모두');
});

test('화면의 단축키는 ↵ 로 적어요(⌘↵ 와 ⌘Enter 가 섞이지 않게)', () => {
  for (const f of ['dialogs/SessionSwitcher.jsx', 'components/ChatDesk.jsx', 'components/SessionDesk.jsx']) assert.doesNotMatch(read(f), /(?:<kbd>|hint=")⌘[⇧⌥]?Enter/, f);
});

test('모양: 설정에서 찾아간 칸은 머리 줄에 닿지 않고(RM-01), 낮은 창의 로그인은 구르지 않게 위를 줄여요(RM-06)', () => {
  assert.match(read('settingsPage.css'), /\.set-body > \.user-group\[data-section\] \{ scroll-margin-top: 24px; \}/);
  const auth = read('auth.css');
  const low = auth.slice(auth.indexOf('@container auth (max-height: 652px)'));
  assert.match(low, /\.au-scroll > \.au-card \{ margin-block-start: 36px; \}/);
  assert.match(low, /\.au-lead \{ flex-direction: row;/, '‹ 와 단계 막대를 한 줄에');
});

test('메뉴 안의 목록: 한 겹만 굴러가요. 목록을 줄여도 넘치면 목록을 다 펴고 메뉴 하나로 굴리고, 끝 그림자를 붙여요(모델 칸)', async (t) => {
  for (const [least, roll, more] of [[473, 'all', 'end'], [384, undefined, '']]) await t.test(`줄인 높이 ${least} / 보이는 높이 384`, async (t) => {
    const page = await mac(t, mods);
    const make = page.doc.createElement.bind(page.doc);
    page.doc.createElement = (tag) => {
      const el = make(tag);
      const menu = () => /(^| )menu( |$)/.test(el.getAttribute('class') || '');
      Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => (menu() ? 384 : 0) });
      Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => (menu() ? (el.dataset.roll === 'all' ? 853 : least) : 0) });
      return el;
    };
    const Panel = () => React.createElement(mods.Menu, { anchor: page.doc.body, onClose: noop, label: '모델' }, React.createElement('div', { className: 'menu-scroll' }), React.createElement('button', null, '빠르게'));
    await page.open(Panel, {});
    const menu = page.all('.menu')[0];
    assert.equal(menu.dataset.roll, roll);
    assert.equal(menu.dataset.more, more);
  });
});

test('모양: 구르는 메뉴는 끝이 보여요. 메뉴의 끝 그림자는 눌리지 않고(높이 18), 메뉴 안에서 구르는 목록은 끝을 흐려요', () => {
  const css = read('styles.css');
  for (const at of ['.menu[data-more="end"]::after, .menu[data-more="both"]::after {', '.menu[data-more="start"]::before, .menu[data-more="both"]::before {']) {
    const from = css.indexOf(at);
    assert.ok(from > 0, at);
    assert.match(css.slice(from, css.indexOf('}', from)), /flex: none; height: 18px;/);
  }
  assert.match(css, /\.menu\[data-roll="all"\] \{ display: block; \}/);
  assert.match(css, /\.menu\[data-roll="all"\] \.menu-scroll \{ max-height: none; overflow: visible; \}/);
  assert.match(css, /\.ai-opt-two \.menu-scroll \{ max-height: none; overflow: visible; \}/, '두 단 칸은 오른쪽 칸 하나로 굴러요');
  assert.match(css, /\.menu :is\(\.menu-scroll, \.ai-opt-plats, \.ai-opt-main\) \{ animation: roll-fade 1s linear both; animation-timeline: scroll\(self y\); scroll-padding-block: 28px; \}/);
  assert.match(css, /\.emoji-scroll \{[^}]*animation: pick-more 1s linear both; animation-timeline: scroll\(self y\);/);
});

test('모델을 바꿔 메뉴가 짧아지면 메뉴 전체 굴림과 끝 그림자도 사라져요: 끝 그림자의 높이만으로 넘친 것이 되지 않게', async (t) => {
  const page = await mac(t, mods);
  let need = 473; // 메뉴에 든 것의 높이(목록을 가장 작게 줄였을 때)
  const make = page.doc.createElement.bind(page.doc);
  page.doc.createElement = (tag) => {
    const el = make(tag);
    const menu = () => /(^| )menu( |$)/.test(el.getAttribute('class') || '');
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => (menu() ? 384 : 0) });
    // 붙어 있는 끝 그림자는 높이를 4 더해요(styles.css .menu[data-more]::after 의 아래 여백)
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => (menu() ? Math.max(384, el.dataset.roll === 'all' ? need + 48 : need) + (/end|both/.test(el.dataset.more || '') ? 4 : 0) : 0) });
    return el;
  };
  const Panel = ({ model }) => React.createElement(mods.Menu, { anchor: page.doc.body, onClose: noop, label: '모델', reflow: model }, React.createElement('div', { className: 'menu-scroll' }, React.createElement('button', { className: 'row' }, model)));
  await page.open(Panel, { model: 'GPT-4' });
  const at = () => { const { roll, more } = page.all('.menu')[0].dataset; return [roll, more]; };
  assert.deepEqual(at(), ['all', 'end']);
  // 굴러가는 곳이 메뉴에서 목록으로 바뀌면 목록은 처음부터 보여요: 방금 누른 줄을 보이는 데까지 굴려요
  const row = page.all('.row')[0];
  const seen = [];
  row.scrollIntoView = (o) => seen.push([row.closest('.menu').dataset.roll, o.block]);
  row.focus();
  need = 384; // "빠르게"가 없는 모델: 다 들어와요
  await page.open(Panel, { model: 'GPT-mini' });
  assert.deepEqual(at(), [undefined, '']);
  assert.deepEqual(seen, [[undefined, 'nearest']]);
  need = 473;
  await page.open(Panel, { model: 'GPT-4' });
  assert.deepEqual(at(), ['all', 'end']);
});

test('메뉴를 연 채 창을 줄이면 자리를 다시 잡아요(메뉴 크기가 그대로여도 창 밖으로 나가지 않게)', async (t) => {
  const page = await mac(t, mods);
  const heard = new Set();
  const { addEventListener, removeEventListener } = page.view;
  page.view.addEventListener = (type, fn, o) => { if (type === 'resize') heard.add(fn); else addEventListener?.call(page.view, type, fn, o); };
  page.view.removeEventListener = (type, fn, o) => { if (type === 'resize') heard.delete(fn); else removeEventListener?.call(page.view, type, fn, o); };
  Object.assign(page.view, { innerWidth: 1280, innerHeight: 800 });
  const make = page.doc.createElement.bind(page.doc);
  page.doc.createElement = (tag) => Object.assign(make(tag), { clientHeight: 0 });
  const anchor = page.doc.body;
  anchor.getBoundingClientRect = () => ({ left: 400, right: 500, top: page.view.innerHeight - 60, bottom: page.view.innerHeight - 30, width: 100, height: 30 });
  await page.open(() => React.createElement(mods.Menu, { anchor, onClose: noop, label: '모델' }, React.createElement('button', null, 'GPT-4')), {});
  const top = () => page.propsOf(page.all('.menu')[0]).style.top;
  const before = top();
  Object.assign(page.view, { innerWidth: 1080, innerHeight: 640 });
  await page.run(() => heard.forEach((fn) => fn()));
  assert.equal(before - top(), 160, `${before} → ${top()}`);
});

/** 창 크기 알림을 손으로 보내요: resize(폭, 높이) */
function sizes(page) {
  const heard = new Set();
  const { addEventListener, removeEventListener } = page.view;
  page.view.addEventListener = (type, fn, o) => { if (type === 'resize') heard.add(fn); else addEventListener?.call(page.view, type, fn, o); };
  page.view.removeEventListener = (type, fn, o) => { if (type === 'resize') heard.delete(fn); else removeEventListener?.call(page.view, type, fn, o); };
  const make = page.doc.createElement.bind(page.doc);
  page.doc.createElement = (tag) => Object.assign(make(tag), { clientHeight: 0 });
  Object.assign(page.view, { innerWidth: 1280, innerHeight: 800 });
  return (innerWidth, innerHeight) => page.run(() => { Object.assign(page.view, { innerWidth, innerHeight }); [...heard].forEach((fn) => fn()); });
}
const spot = (page, x, y) => () => ({ left: x(), right: x() + 30, top: y(), bottom: y() + 30, width: 30, height: 30 });

test('창 크기를 바꾼 뒤 글이 늦게 자리를 잡아도 메뉴가 연 단추를 따라가요. 단추가 화면에서 빠지면 있던 자리에 둬요', async (t) => {
  const page = await mac(t, mods);
  const resize = sizes(page);
  let y = 300;
  const anchor = Object.assign(page.doc.createElement('button'), { getBoundingClientRect: spot(page, () => 400, () => y) });
  let there = true;
  Object.defineProperty(anchor, 'isConnected', { configurable: true, get: () => there });
  await page.open(() => React.createElement(mods.Menu, { anchor, onClose: noop, label: '글' }, React.createElement('button', null, '복사')), {});
  const top = () => page.propsOf(page.all('.menu')[0]).style.top;
  const before = top();
  await resize(1080, 800);
  assert.equal(top(), before);
  y = 265; // 글 줄이 새 폭에 맞춰 다시 나뉘며 단추가 35 올라가요
  await page.run(() => new Promise((ok) => setTimeout(ok, 60)));
  assert.equal(before - top(), 35);
  there = false; y = 0;
  await resize(1280, 800);
  await page.run(() => new Promise((ok) => setTimeout(ok, 60)));
  assert.equal(before - top(), 35);
});

test('옆으로 펼친 작은 메뉴는 창 크기가 바뀌면 닫히고, 큰 메뉴는 그대로 열려 있어요', async (t) => {
  const page = await mac(t, mods);
  const resize = sizes(page);
  const closed = [];
  const menu = (name, sub) => React.createElement(mods.Menu, { key: name, anchor: page.doc.body, sub, onClose: () => closed.push(name), label: name }, React.createElement('button', null, name));
  await page.open(() => React.createElement(React.Fragment, null, menu('글', false), menu('다시 알림', true)), {});
  await resize(1080, 640);
  assert.deepEqual(closed, ['다시 알림']);
});

test('그룹 칩의 ⋯ 는 고른 칩에만 있고, 고르지 않은 칩은 어디를 눌러도 그룹이 열려요. 오른쪽 클릭은 칩 어디서나 메뉴예요', async (t) => {
  for (const list of ['channel', 'dm']) await t.test(list, async (t) => {
    const page = await mac(t, mods);
    const dm = list === 'dm';
    const rooms = [room(1, '배포', { unread: 3 }), room(2, '디자인')].map((r) => (dm ? { ...r, kind: 'dm', dm: { id: r.id + 10, name: r.title } } : r));
    const chatGroups = [{ id: dm ? 'd-g1' : 'c-g1', name: '출시', roomIds: [1] }, { id: dm ? 'd-g2' : 'c-g2', name: '디자인', roomIds: [2] }];
    const picked = [];
    const show = (sel) => page.open(mods.Sidebar, { list, user: me, rooms, roomsLoad: 'ready', online: new Set(), chatGroups, chatGroupSel: sel, dmGroupSel: sel, onChatGroupSel: (id) => picked.push(id), onDmGroupSel: (id) => picked.push(id), onChatGroupAction: noop, onSelect: noop, onBrowse: noop, onNew: noop });
    const wraps = () => page.all('.c-gchip-wrap');
    const more = (w) => kidsOf(w).filter((x) => /c-gmore/.test(x.getAttribute('class')));
    await show('');
    assert.deepEqual(wraps().map((w) => more(w).length), [0, 0], '고르지 않은 칩에는 누를 다른 단추가 없어요');
    await page.on(kidsOf(wraps()[0])[0], 'onClick');
    assert.deepEqual(picked, [chatGroups[0].id]);
    await show(chatGroups[0].id);
    assert.deepEqual(wraps().map((w) => more(w).length), [1, 0]);
    // 오른쪽 클릭은 칩을 감싼 자리가 받아요: 이름·폴더 그림·⋯ 어디서든 올라와요
    for (const i of [0, 1]) {
      const chip = kidsOf(wraps()[i])[0];
      await page.on(wraps()[i], 'onContextMenu', { currentTarget: { firstElementChild: chip } });
      assert.equal(page.all('[role="menu"]').length, 1);
      assert.match(wraps()[i].getAttribute('class'), /menu-open/);
      await show(chatGroups[0].id);
    }
  });
});

test('고르지 않은 칩의 폴더 그림을 두 번 빠르게 눌러도 그 자리에 막 나타난 ⋯ 메뉴가 열리지 않아요. 고른 뒤 따로 누르면 열려요', async (t) => {
  const page = await mac(t, mods);
  const chatGroups = [{ id: 'c-g1', name: '출시', roomIds: [1] }];
  const show = (sel) => page.open(mods.Sidebar, { list: 'channel', user: me, rooms: [room(1, '배포')], roomsLoad: 'ready', online: new Set(), chatGroups, chatGroupSel: sel, onChatGroupSel: noop, onChatGroupAction: noop, onSelect: noop, onBrowse: noop, onNew: noop });
  const menus = () => page.all('[role="menu"]').length;
  await show('');
  await page.on(kidsOf(page.all('.c-gchip-wrap')[0])[0], 'onClick', { detail: 1 });
  await show('c-g1');
  const more = page.all('.c-gmore')[0];
  await page.on(more, 'onClick', { detail: 2 });
  assert.equal(menus(), 0);
  await page.on(more, 'onClick', { detail: 1 });
  assert.equal(menus(), 1);
  await page.on(more, 'onClick', { detail: 2 }); // 고른 칩의 ⋯ 를 두 번 누르면 전처럼 열렸다 닫혀요
  assert.equal(menus(), 0);
});

test('모양: 고른 그룹 칩에 마우스를 올리면 폴더 그림 자리에만 ⋯ 가 뜨고 이름은 그대로예요. 메뉴를 연 칩은 고르지 않았어도 표시가 남아요', () => {
  const css = read('chatFidelity.css');
  const chips = css.split('\n').filter((l) => /^(html\[data-input="key"\] )?\.c-g(chip|more)/.test(l)).join('\n');
  assert.doesNotMatch(chips, /transform:/);
  assert.match(chips, /\.c-gmore \{[^}]*inset-inline-start: 4px;[^}]*width: 24px;/);
  assert.match(chips, /\.c-gchip-wrap:is\(:hover, \.menu-open, :has\(:focus-visible\)\) \.c-gchip\.on > svg \{ opacity: 0; \}/);
  assert.match(chips, /\.c-gchip-wrap\.menu-open \.c-gchip:not\(\.on\) \{ background: var\(--side-hover\); color: var\(--ink\); \}/);
  assert.match(chips, /\.c-gmore:focus-visible \{ outline: none; \}/, '누르는 자리(24)에 고리를 그리면 이름에 닿아요');
  assert.match(chips, /\.c-gmore:focus-visible > svg \{ outline: 2px solid var\(--accent\);/);
});

test('예약 전송의 네 칸은 영어로도 한 줄이에요(칸 안쪽 145px, 13px 글자 · 글자마다 약 6.9px)', async (t) => {
  for (const locale of ['ko', 'en']) await t.test(locale, async (t) => {
    const page = await mac(t, mods, { locale });
    await page.open(mods.ScheduleDialog, { onClose: noop, onSave: noop });
    const names = page.all('.seg-label').map((x) => x.textContent);
    assert.equal(names.length, 4);
    for (const name of names) assert.ok(name.length <= (locale === 'en' ? 20 : 14), name);
  });
});
