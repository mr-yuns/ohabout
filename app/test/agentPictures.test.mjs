// Mac 에서 에이전트 대화의 그림을 크게 본 채 넘기기: 보낸 사진·도구 결과·답 속 그림이 한 줄(AgentFiles.jsx ChatPictures, FilePane.jsx), 붙여 둔 첨부와 의견의 사진(Attach.jsx), 메시지 글 속 그림(FilePreview.jsx TextPictures)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { loadMac, mac } from './support/macScreen.mjs';

const mods = await loadMac({
  AiChat: 'src/components/AiChat.jsx#AiChat', FilePane: 'src/components/FilePane.jsx', useFilePane: 'src/lib/filePane.js#useFilePane', setAiView: 'src/lib/aiView.js#setAiView',
  AttachChips: 'src/components/Attach.jsx#AttachChips', MessageFiles: 'src/components/Attach.jsx#MessageFiles', TextPictures: 'src/components/FilePreview.jsx#TextPictures', Markdown: 'src/lib/markdown.jsx#Markdown',
});
const h = React.createElement;
const IDLE = { on: false, parts: [], queue: [] };
const PNG = (s) => `data:image/png;base64,${s.repeat(8)}`;

async function screen(t, room = {}) {
  const Image = globalThis.Image;
  globalThis.Image = class { decode() { return Promise.resolve(); } };
  t.after(() => { globalThis.Image = Image; });
  const kept = new Map();
  if (!globalThis.localStorage) {
    globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: (k) => { kept.delete(k); }, key: () => null, length: 0 };
  }
  const page = await mac(t, mods, { room });
  const heard = [];
  page.doc.addEventListener = (type, fn) => { if (type === 'keydown') heard.push(fn); };
  page.doc.removeEventListener = (type, fn) => { if (type === 'keydown' && heard.includes(fn)) heard.splice(heard.indexOf(fn), 1); };
  const make = page.doc.createElement;
  page.doc.createElement = (tag) => {
    const el = make(tag);
    if (tag === 'canvas') el.getContext = () => ({ measureText: (text) => ({ width: text.length * 7 }) });
    return el;
  };
  const wait = () => page.run(() => new Promise((r) => { setTimeout(r, 30); }));
  const name = () => page.all('.image-name')[0]?.textContent || '';
  const shown = () => page.all('.shot-page').find((x) => !page.propsOf(x).inert)?.querySelector('img')?.getAttribute('src');
  return {
    ...page, wait, name, shown,
    title: () => name().split(' · ')[0], nth: () => / (\d+ \/ \d+)/.exec(name())?.[1] || '',
    tap: async (el) => { el.focus(); await page.on(el, 'onClick'); await wait(); },
    key: async (key) => { await page.run(() => { for (const fn of [...heard]) fn({ key, preventDefault() {}, stopPropagation() {}, target: page.doc.body }); }); await wait(); },
    shut: () => page.on(page.all('[data-autofocus]').at(-1), 'onClick'),
    focused: () => page.doc.activeElement?.getAttribute?.('data-pic'),
  };
}

const ENTRIES = [
  { id: 'm1', type: 'me', text: '봐 줘', batch: 'b1', files: [{ name: '하나.png', file: '1.png', image: true }, { name: '메모.txt', file: '2.txt' }, { name: '둘.png', file: '3.png', image: true }] },
  { id: 'a1', type: 'ai', text: '답이에요 ![표](/w/shots/table.png)', parts: [{ id: 'p1', kind: 'tool', name: 'Shot', status: 'done', images: [{ ref: 'r1' }, { ref: 'r2' }] }] },
  { id: 'm2', type: 'me', text: '하나 더', batch: 'b2', files: [{ name: '셋.png', file: '4.png', image: true }] },
  { id: 'a2', type: 'ai', text: `글 속 그림 ![붙임](${PNG('D')}) ![없음](/w/gone.png)` },
];
const ORDER = ['하나.png', '둘.png', '결과 이미지 1', '결과 이미지 2', 'table.png', '셋.png', '붙임'];

async function chat(t, { folded = false, pane = false, ...more } = {}) {
  t.after(() => mods.setAiView('compact'));
  const p = await screen(t, { aiImage: async (ref) => `data:tool-${ref}` });
  const asked = [];
  const key = `solo:claude:${Math.random()}`;
  const own = {
    key, folder: { key: `folder:${key}`, exists: async (paths) => paths.map((x) => !x.includes('gone')), preview: async (f) => { asked.push(f.id); return { kind: 'image', src: `data:file-${f.id}` }; } }, home: false,
    scope: { kind: 'solo', key }, files: { key: `files:${key}`, discard: async () => {}, thumb: async (f) => { asked.push(f.id); return `data:sent-${f.id}`; } },
  };
  const api = new Proxy(own, { get: (o, k) => (k in o ? o[k] : async () => null) });
  let now = { api, scopeKey: key, ai: 'claude', ready: true, working: false, activity: null, entries: ENTRIES, live: IDLE, approvals: [], draftKey: key, folder: '/w', loaded: true, onToast() {}, ...more };
  const Desk = (props) => { const [req, closePane] = mods.useFilePane(key); return h(React.Fragment, null, h(mods.AiChat, props), pane && req ? h(mods.FilePane, { key: req.n, request: req, onClose: closePane, onToast() {} }) : null); };
  const show = async (x = {}) => { now = { ...now, ...x }; await p.open(Desk, now); await p.wait(); };
  await show();
  // 자세히 보기로 도구 줄을 펴서 결과 그림을 보이게
  const unfold = async () => { await p.run(() => mods.setAiView('verbose')); await p.wait(); for (const b of p.all('.part-head')) if (b.getAttribute('aria-expanded') === 'false') await p.tap(b); };
  if (!folded) await unfold();
  const cell = (id) => p.all(`[data-pic="${id}"]`).at(-1);
  return { ...p, asked, show, cell };
}

test('대화 전체의 그림이 보이는 차례대로 한 줄: 보낸 사진 → 도구 결과 → 답 속 그림. ← → 와 단추로 넘기고 끝에서는 그쪽 단추가 없음', async (t) => {
  const p = await chat(t, { folded: true });
  await p.tap(p.cell('b1/1.png'));
  const seen = [[p.title(), p.nth()]];
  assert.equal(p.all('.shot-turn.prev').length, 0, '첫 장');
  for (let i = 1; i < ORDER.length; i += 1) {
    if (i % 2) await p.key('ArrowRight'); else await p.tap(p.all('.shot-turn.next')[0]);
    seen.push([p.title(), p.nth()]);
  }
  assert.deepEqual(seen, ORDER.map((x, i) => [x, `${i + 1} / ${ORDER.length}`]), '이 Mac 에 없는 그림(gone.png)은 차례에 없음');
  assert.equal(p.shown(), PNG('D'));
  assert.equal(p.all('.shot-turn.next').length, 0, '끝 장');
  await p.key('ArrowRight');
  assert.equal(p.title(), '붙임');
  await p.key('ArrowLeft');
  assert.deepEqual([p.title(), p.shown()], ['셋.png', 'data:sent-b2/4.png']);
});

test('넘긴 뒤 닫으면 보던 그림의 작은 칸으로 돌아감. 넘기지 않았으면 누른 칸 그대로', async (t) => {
  const p = await chat(t);
  await p.tap(p.cell('b1/3.png'));
  assert.equal(p.nth(), '2 / 7');
  await p.key('ArrowRight');
  await p.shut();
  await p.wait();
  assert.equal(p.all('.shot-strip').length, 0, '닫힘');
  assert.equal(p.focused(), 'r1');
  await p.tap(p.cell('b2/4.png'));
  await p.shut();
  await p.wait();
  assert.equal(p.focused(), 'b2/4.png');
});

test('보는 동안 답이 흘러 새 그림이 오고, 쓰던 답이 기록이 되어도 보던 그림은 그대로이고 차례만 늘어남', async (t) => {
  const live = (images) => ({ on: true, streamId: 's9', startedAt: 1, queue: [], parts: [{ id: 'q1', kind: 'tool', name: 'Shot', status: 'done', images: images.map((ref) => ({ ref })) }] });
  const p = await chat(t, { working: true, live: live(['n1']), pane: true });
  await p.tap(p.cell('n1'));
  assert.deepEqual([p.nth(), p.shown()], ['8 / 8', 'data:tool-n1']);
  await p.show({ live: live(['n0', 'n1', 'n2']) });
  assert.deepEqual([p.nth(), p.shown()], ['9 / 10', 'data:tool-n1'], '앞에 하나, 뒤에 하나 더 옴');
  await p.show({ working: false, live: IDLE, entries: [...ENTRIES, { id: 'a3', type: 'ai', streamId: 's9', text: '끝', parts: live(['n0', 'n1', 'n2']).parts }] });
  assert.deepEqual([p.nth(), p.shown()], ['9 / 10', 'data:tool-n1']);
  await p.key('ArrowRight');
  assert.equal(p.shown(), 'data:tool-n2');
});

test('옆 장의 원본은 넘어간 뒤에 받고, 앞의 대화를 다 불러오지 않았으면 전체 수를 말하지 않음', async (t) => {
  const p = await chat(t, { pane: true, older: { more: true, load: async () => {} }, entries: [ENTRIES[1], { id: 'a5', type: 'ai', text: '바꿨어요', changed: ['/w/new.png'], parts: [{ id: 'd', kind: 'diff', file: 'new.png', path: '/w/new.png', status: 'done', added: 0, removed: 0, diff: '' }] }] });
  p.asked.length = 0;
  await p.tap(p.cell('r2'));
  assert.equal(p.nth(), '');
  await p.key('ArrowRight');
  assert.equal(p.title(), 'table.png');
  const before = p.asked.filter((x) => x === '/w/new.png').length;
  await p.key('ArrowRight');
  assert.equal(p.title(), 'new.png');
  assert.equal(p.shown(), 'data:file-/w/new.png');
  assert.ok(p.asked.filter((x) => x === '/w/new.png').length > before, '넘어온 뒤에 읽음');
});

test('작업 중에 나온 그림과 답 글 속 그림은 오른쪽 칸을 거치지 않고 바로 큰 창', async (t) => {
  const p = await chat(t, { pane: true });
  for (const [id, title, nth] of [['r1', '결과 이미지 1', '3 / 7'], ['/w/shots/table.png', 'table.png', '5 / 7']]) {
    await p.tap(p.cell(id));
    assert.deepEqual([p.title(), p.nth(), p.all('.file-image').length], [title, nth, 0]);
    await p.shut();
    await p.wait();
    assert.equal(p.focused(), id);
  }
});

test('오른쪽 파일 칸의 큰 창에서도 대화의 그림을 넘기고, 닫으면 칸도 보던 그림으로', async (t) => {
  const p = await chat(t, { pane: true, entries: [...ENTRIES, { id: 'a9', type: 'ai', text: '[새 그림](/w/shots/new.png) ![새 그림](/w/shots/new.png)' }] });
  await p.tap(p.all('.file-ref').find((x) => x.textContent === '새 그림'));
  assert.equal(p.all('.file-image').length, 1, '파일 이름을 누르면 파일 칸');
  await p.tap(p.all('.file-image')[0]);
  assert.deepEqual([p.title(), p.nth()], ['new.png', '8 / 8']);
  for (let i = 0; i < 3; i += 1) await p.key('ArrowLeft');
  assert.equal(p.title(), 'table.png');
  await p.shut();
  await p.wait();
  assert.equal(p.all('.shot-strip').length, 0);
  assert.equal(p.all('.file-image')[0].querySelector('img').getAttribute('src'), 'data:file-/w/shots/table.png');
});

const DRAFTS = [{ id: 'd1', name: 'a.png', image: true, size: 10 }, { id: 'd2', name: 'b.pdf', size: 10 }, { id: 'd3', name: 'c.png', image: true, size: 10 }];
const source = (over = {}) => ({ key: `draft:${Math.random()}`, thumb: async (f) => `data:thumb-${f.id}`, ...over });

test('보내기 전 첨부: 같이 붙인 사진끼리 넘기고 다른 파일은 건너뜀. 한 장뿐이면 단추도 표시도 없음', async (t) => {
  const p = await screen(t);
  const attach = { files: DRAFTS, uploads: [], failures: [], uploading: 0, source: source(), remove() {} };
  await p.open(mods.AttachChips, { attach, onToast() {} });
  await p.wait();
  await p.tap(p.all('.attach-open')[0]);
  assert.deepEqual([p.title(), p.nth()], ['a.png', '1 / 2']);
  await p.key('ArrowRight');
  assert.deepEqual([p.title(), p.nth(), p.shown()], ['c.png', '2 / 2', 'data:thumb-d3']);
  await p.shut();
  await p.wait();
  assert.equal(p.focused(), 'd3');
  await p.open(mods.AttachChips, { attach: { ...attach, files: DRAFTS.slice(0, 2) }, onToast() {} });
  await p.wait();
  await p.tap(p.all('.attach-open')[0]);
  assert.deepEqual([p.title(), p.nth(), p.all('.shot-turn').length], ['a.png', '', 0]);
});

test('의견의 첨부(MessageFiles)도 같은 묶음의 사진끼리 넘기고, 원본은 그 장에 와서야 받음', async (t) => {
  const p = await screen(t);
  const full = [];
  await p.open(mods.MessageFiles, { files: DRAFTS, source: source({ full: async (f) => { full.push(f.id); return `data:full-${f.id}`; } }), onToast() {} });
  await p.wait();
  await p.tap(p.all('[data-pic="d1"]')[0]);
  assert.deepEqual([p.title(), p.nth(), p.shown()], ['a.png', '1 / 2', 'data:full-d1']);
  await new Promise((r) => { setTimeout(r, 120); });
  assert.deepEqual(full, ['d1']);
  await p.key('ArrowRight');
  assert.equal(p.shown(), 'data:full-d3');
  assert.deepEqual(full, ['d1', 'd3']);
});

test('메시지 글 속 그림: 누르면 크게 열리고 같은 글의 그림끼리 넘김', async (t) => {
  const p = await screen(t);
  const text = `![가](${PNG('A')})\n\n![나](${PNG('B')})`;
  await p.open(mods.TextPictures, { children: h('div', { className: 'selectable' }, h(mods.Markdown, { text })) });
  await p.tap(p.all('.md-image-btn')[1]);
  assert.deepEqual([p.title(), p.nth()], ['나', '2 / 2']);
  await p.key('ArrowLeft');
  assert.deepEqual([p.title(), p.shown()], ['가', PNG('A')]);
});
