// 폰에서 에이전트 대화의 그림을 크게 본 채 넘기기(ui/AiParts.jsx AiChat·BigImage): 보낸 사진·답 속 그림·도구 결과가 한 줄, 붙여 둔 사진(AiFileTiles·Composer.jsx)끼리, 메시지 글 속 그림
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { load, loadApp, phone, quietRoom } from './support/screen.mjs';

const { AiChat, AiEntry, AiFileTiles } = await load('ui/AiParts.jsx');
const { default: Composer } = await load('ui/Composer.jsx');
const { forgetAiImages } = await load('ui/aiImages.js');
const { dataPics } = await loadApp('src/lib/agentPics.js');
const PNG = (s) => `data:image/png;base64,${s.repeat(8)}`;

/** 크게 보는 화면의 손: 이름·몇째·보이는 그림·넘기는 단추(화면 읽기용. 손가락 밀기와 같은 길) */
function eyes(s) {
  const view = () => s.all('.viewer.iv').at(-1);
  const steps = () => s.all('.sr-only').filter((b) => b.tagName === 'BUTTON' && ['이전', '다음'].includes(b.textContent));
  const rest = () => s.run(() => new Promise((r) => { setTimeout(r, 30); }));
  return {
    open: () => !!view(), rest, title: () => view()?.querySelector('.bar-title').childNodes[0].textContent, note: () => view()?.querySelector('.bar-title')?.querySelector('p')?.textContent || '',
    pages: () => s.all('.iv-page').map((x) => `${x.querySelector('img')?.getAttribute('src') || ''}${s.propsOf(x).inert ? '' : '*'}`),
    steps: () => steps().map((b) => b.textContent),
    go: async (name) => { await s.on(steps().find((b) => b.textContent === name), 'onClick'); await rest(); },
    tap: async (el) => { await s.on(el, 'onClick'); await rest(); },
  };
}

const ENTRIES = [
  { id: 'm1', type: 'me', text: '봐 줘', files: [{ name: '하나.png', image: true, pic: true }, { name: '메모.txt', image: false }, { name: '둘.png', image: true, pic: true }] },
  { id: 'a1', type: 'ai', text: `답 ![표](${PNG('T')}) ![맥에만](/w/a.png)`, parts: [{ id: 'p', kind: 'tool', name: 'Shot', status: 'done', images: 2 }], images: ['r1', 'r2'] },
  { id: 'm2', type: 'me', text: '하나 더', files: [{ name: '셋.png', image: true, pic: true }] },
].map((e, i) => ({ ...e, at: new Date(Date.UTC(2026, 11, 24, 0, i)).toISOString() }));

async function chat(t, { entries = ENTRIES, cursor = null, live = null } = {}) {
  forgetAiImages();
  const { Image } = globalThis;
  globalThis.Image = class { set src(_) { setTimeout(() => this.onload?.(), 0); } decode() { return Promise.resolve(); } };
  t.after(() => { globalThis.Image = Image; });
  const s = await phone(t);
  const subs = {};
  const asked = [];
  const any = (own) => new Proxy(own, { get: (o, k) => (k in o ? o[k] : typeof k === 'string' ? new Proxy(async () => ({}), { get: (f, x) => (x === 'then' ? undefined : f[x] ?? (async () => ({}))) }) : undefined) });
  const give = (kind) => async (r) => { const id = typeof r === 'string' ? r : `${r.entryId}-${r.i}`; asked.push(`${kind}:${id}`); return `data:${kind}-${id}`; };
  const mac = { sid: 'A', device: 'MacBook', online: true };
  const remote = any({
    mac, macs: [mac], macGen: 1, picked: 'A', outdated: new Set(), phoneOff: new Set(),
    on: (ev, fn) => { (subs[ev] ||= new Set()).add(fn); }, off: (ev, fn) => { subs[ev]?.delete(fn); }, info: async () => ({}),
    ai: any({ image: give('small'), full: give('full'), sent: give('small'), sentFull: give('full') }),
    room: any({ watch: async () => ({ live, queued: 0, asked: [] }), unwatch: async () => {}, log: async () => ({ entries, cursor }) }),
  });
  await s.open(AiChat, { room: quietRoom({ remote, epoch: 1, user: { id: 7 } }), scope: { kind: 'room', roomId: 5 }, ai: 'claude', title: '작업 공간', me: { id: 7 }, toast() {}, onBack() {} });
  const v = eyes(s);
  await v.rest();
  const cell = (id) => s.all('.ai-image').find((x) => (x.getAttribute('data-pic') || '').includes(id));
  return { s, v, asked, cell, tell: async (entry) => { await s.run(() => { for (const fn of subs.entry) fn({ scope: { kind: 'room', roomId: 5 }, entry }); }); await v.rest(); } };
}
const sent = (id, i) => `"entryId":"${id}","i":${i}`;

test('대화 전체의 그림이 보이는 차례대로 한 줄: 보낸 사진 → 답 속 그림 → 도구 결과 → 다음 말의 사진. 끝에는 그쪽으로 넘기는 단추가 없음', async (t) => {
  const { v, cell } = await chat(t);
  await v.tap(cell(sent('m1', 0)));
  const seen = [[v.title(), v.note()]];
  assert.deepEqual(v.steps(), ['다음']);
  for (let i = 0; i < 5; i += 1) { await v.go('다음'); seen.push([v.title(), v.note()]); }
  assert.deepEqual(seen, [['하나.png', '1 / 6'], ['둘.png', '2 / 6'], ['표', '3 / 6'], ['결과 이미지', '4 / 6'], ['결과 이미지', '5 / 6'], ['셋.png', '6 / 6']], '폰이 받지 못하는 Mac 안의 그림은 차례에 없음');
  assert.deepEqual(v.steps(), ['이전']);
  await v.go('이전');
  assert.equal(v.note(), '5 / 6');
});

test('옆 장은 이미 받은 작은 그림만 보이고, 원본은 그 장으로 넘어온 뒤에 하나씩 받음', async (t) => {
  const { v, cell, asked } = await chat(t);
  asked.length = 0;
  await v.tap(cell('r1'));
  assert.deepEqual(asked, ['full:r1']);
  assert.deepEqual(v.pages().map((x) => x.replace(/,.*(?=\*?$)/, '')), [PNG('T').split(',')[0], 'data:full-r1*', 'data:small-r2']);
  await v.go('다음');
  assert.deepEqual(asked, ['full:r1', 'full:r2']);
  assert.equal(v.pages()[1], 'data:full-r2*');
});

test('보는 동안 새 답이 와도 보던 그림은 그대로이고 뒤에 이어짐', async (t) => {
  const { v, cell, tell } = await chat(t);
  await v.tap(cell(sent('m2', 0)));
  assert.equal(v.note(), '6 / 6');
  await tell({ id: 'a2', type: 'ai', text: '끝', images: ['r9'], at: new Date(Date.UTC(2026, 11, 24, 1)).toISOString() });
  assert.deepEqual([v.title(), v.note()], ['셋.png', '6 / 7']);
  await v.go('다음');
  assert.equal(v.pages().at(-1), 'data:full-r9*');
});

test('앞의 대화가 남아 있으면 전체 수를 말하지 않음', async (t) => {
  const { v, cell } = await chat(t, { cursor: 40 });
  await v.tap(cell(sent('m1', 0)));
  assert.deepEqual([v.title(), v.note(), v.steps()], ['하나.png', '', ['다음']]);
});

test('쓰는 중인 답의 그림(진행 칸)도 대화의 그림에서 이어 넘김', async (t) => {
  const part = { id: 'w1', kind: 'tool', name: 'Shot', status: 'done', images: ['n1', 'n2'] };
  const { v, cell } = await chat(t, { live: { streamId: 's9', on: true, parts: [part] } });
  await v.tap(cell('n1'));
  assert.equal(v.note(), '7 / 8');
  await v.go('이전');
  assert.equal(v.title(), '셋.png');
  await v.go('다음');
  await v.go('다음');
  assert.deepEqual([v.note(), v.pages().at(-1)], ['8 / 8', 'data:full-n2*']);
});

test('답 속 그림을 눌러도 같은 한 줄에서 넘김', async (t) => {
  const { s, v } = await chat(t);
  await v.tap(s.all('.md-image-btn')[0]);
  assert.deepEqual([v.title(), v.note()], ['표', '3 / 6']);
  await v.go('이전');
  assert.equal(v.title(), '둘.png');
});

test('한 장뿐이면 넘기는 단추도 몇째인지도 없음(대화 밖에서 그린 줄도 열림)', async (t) => {
  const s = await phone(t);
  await s.open(AiEntry, { e: { id: 'm1', type: 'me', text: '', files: [{ name: 'a.png', image: true, blob: new Blob(['x']) }] }, ai: 'claude', me: null, where: 'solo:claude:k1' });
  const v = eyes(s);
  await v.rest();
  await v.tap(s.all('.ai-image')[0]);
  assert.deepEqual([v.title(), v.note(), v.steps()], ['a.png', '', []]);
});

const png = (n) => new Blob([new Uint8Array(n)], { type: 'image/png' });
test('에이전트 입력칸에 붙인 사진: 타일을 누르면 크게, 같이 붙인 사진끼리 넘김. 다른 파일은 누를 것이 없음', async (t) => {
  const s = await phone(t);
  const files = [{ key: 'a', name: 'a.png', size: 1024, blob: png(1024), url: 'blob:a' }, { key: 'b', name: 'b.pdf', size: 10, blob: new Blob(['x']), url: '' }, { key: 'c', name: 'c.png', size: 2048, blob: png(2048), url: 'blob:c' }];
  await s.open(AiFileTiles, { files, onRemove() {} });
  const v = eyes(s);
  assert.deepEqual(s.all('.up-open').map((x) => x.tagName), ['BUTTON', 'SPAN', 'BUTTON']);
  await v.tap(s.all('.up-open')[0]);
  assert.deepEqual([v.title(), v.note()], ['a.png', '1 / 2 · 1KB']);
  await v.go('다음');
  assert.deepEqual([v.title(), v.note(), v.steps()], ['c.png', '2 / 2 · 2KB', ['이전']]);
});

test('채널·DM 입력칸에 붙인 사진: 사진끼리 넘기고, 다른 파일은 받은 첨부와 같은 보기 화면으로', async (t) => {
  const s = await phone(t);
  const state = { text: '', replyTo: null, askTo: null, busy: false, error: '', aiPicks: [], files: [
    { key: 'a', name: 'a.png', blob: png(1024), preview: png(10) }, { key: 'b', name: 'b.pdf', mime: 'application/pdf', blob: new Blob(['x'], { type: 'application/pdf' }) }, { key: 'c', name: 'c.png', blob: png(2048), preview: png(10), pending: true }] };
  const draft = { subscribe: () => () => {}, snapshot: () => state, edit() {}, remember() {} };
  const opened = [];
  await s.open(Composer, { room: quietRoom({ user: { id: 1 } }), roomId: 1, draft: new Proxy(draft, { get: (o, k) => (k in o ? o[k] : () => null) }), members: [], me: { id: 1 }, onSend() {}, onPost() {}, onOpenFile: (f) => opened.push(f.name), toast() {} });
  const v = eyes(s);
  await v.tap(s.all('.up-open')[2]);
  assert.deepEqual([v.title(), v.note(), opened], ['c.png', '2 / 2 · 2KB', []]);
  await v.go('이전');
  assert.deepEqual([v.title(), v.steps()], ['a.png', ['다음']]);
  await v.tap(s.all('.up-open')[1]);
  assert.deepEqual(opened, ['b.pdf']);
});

test('메시지 글 속 그림도 같은 글의 그림끼리 넘김', async (t) => {
  const s = await phone(t);
  const { BigImage } = await load('ui/AiParts.jsx');
  const { ImageOpener, Markdown } = await loadApp('src/lib/markdown.jsx');
  const Screen = () => { // MobileApp.jsx 의 openImage 와 같은 자리
    const [pic, setPic] = React.useState(null);
    return React.createElement(ImageOpener.Provider, { value: (src, name, _row, text) => setPic(dataPics(text, src, name)) }, React.createElement(Markdown, { text: `![가](${PNG('A')})\n\n![나](${PNG('B')})` }), pic ? React.createElement(BigImage, { ...pic, onClose() {} }) : null);
  };
  await s.open(Screen, {});
  const v = eyes(s);
  await v.tap(s.all('.md-image-btn')[1]);
  assert.deepEqual([v.title(), v.note()], ['나', '2 / 2']);
  await v.go('이전');
  assert.deepEqual([v.title(), v.pages()[0]], ['가', `${PNG('A')}*`]);
});
