// 채널에 공유 상자(ShareBox): 전체·앞부분을 오가도 고친 글이 남고(MA4c-14), ⌘↵ 로 올리고(MA4c-09), 고친 글이 있으면 Esc 가 먼저 물어요.
// 채널 정보 › 투표·게임 [더 보기]는 한 번에 세 쪽까지 이어서 읽고, 없으면 어디까지 찾았는지 단추가 말해요(MA4c-13). 작업 공간을 열기 전에 들고 온 파일을 알려요(MA4c-10).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { createI18n, setLocale } from '../core/i18n/index.mjs';
import { shareLead } from '../src/lib/shareLead.js';
import { directedText } from '../src/lib/quoteFlow.js';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-share-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
async function bundle(entry, name) {
  const out = path.join(dir, name);
  await build({ entryPoints: [new URL(entry, import.meta.url).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
  return import(pathToFileURL(out).href);
}
const storage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.localStorage ??= storage;
globalThis.window ??= { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), localStorage: storage };
globalThis.requestAnimationFrame ??= (fn) => setTimeout(fn, 0);
globalThis.cancelAnimationFrame ??= clearTimeout;
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
const React = (await import('react')).default;
const { mountMini } = await import('./support/miniDom.mjs');
const props = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps'))];
const act = (fn) => React.act(async () => { await fn(); await new Promise((r) => setTimeout(r, 5)); });

const paragraph = '결제 만료 안내를 정리했어요. '.repeat(12).trim();
const answer = Array.from({ length: 8 }, (_, i) => `${i + 1}. ${paragraph}`).join('\n\n');

async function shareBox(t, extra = {}) {
  setLocale('ko');
  const { default: ShareBox } = await bundle('../src/components/ShareBox.jsx', 'share.mjs');
  const { container, doc, render } = await mountMini(t, React.act);
  Object.assign(globalThis.window, { room: {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), localStorage: storage });
  const seen = { sent: [], cancelled: 0 };
  await render(React.createElement(ShareBox, { initial: answer, mode: 'share', roomId: 1, onSubmit: async (text) => { seen.sent.push(text); return { messages: [{ id: 5 }] }; }, onComplete() {}, onCancel: () => { seen.cancelled += 1; }, ...extra }));
  const area = () => container.querySelector('textarea');
  const seg = (label) => container.querySelectorAll('button').find((b) => b.textContent === label);
  const key = (e) => act(() => props(area()).onKeyDown({ nativeEvent: {}, preventDefault() {}, stopPropagation() {}, ...e }));
  return { container, doc, seen, key, value: () => props(area()).value, type: (value) => act(() => props(area()).onChange({ target: { value } })), pick: (label) => act(() => props(seg(label)).onClick({ currentTarget: seg(label), preventDefault() {} })), checked: (label) => props(seg(label))['aria-checked'] ?? props(seg(label))['aria-pressed'] };
}

test('전체·앞부분을 오가도 고친 글이 남고, 지금 무엇을 고치는지 표시가 켜져 있어요', async (t) => {
  assert.ok(shareLead(answer), '앞부분이 있는 긴 답');
  const box = await shareBox(t);
  await box.pick('앞부분만');
  const lead = box.value();
  assert.ok(lead.length < answer.length);
  await box.type(`${lead}\n덧붙인 말`);
  await box.pick('전체');
  assert.equal(box.value(), answer);
  await box.pick('앞부분만');
  assert.equal(box.value(), `${lead}\n덧붙인 말`);
  assert.equal(box.checked('앞부분만'), true);
});

test('⌘↵ 로 올리고, 고친 글이 있을 때만 Esc 가 먼저 물어요', async (t) => {
  const box = await shareBox(t);
  await box.key({ key: 'Escape' });
  assert.equal(box.seen.cancelled, 1, '고친 것이 없으면 바로 닫음');
  await box.type('짧게 고친 글');
  await box.key({ key: 'Escape' });
  assert.equal(box.seen.cancelled, 1);
  assert.ok(box.doc.body.textContent.includes('닫을까요?입력한 내용이 사라져요.'));
  await box.key({ key: 'Enter', metaKey: true });
  assert.deepEqual(box.seen.sent, ['짧게 고친 글']);
});

test('작업 공간을 열기 전: 채널에서 들고 온 파일·메시지를 한 줄로 알려요(다른 채널의 것·글만 채우는 요청은 아님)', () => {
  const ko = createI18n('ko').t;
  const en = createI18n('en').t;
  assert.equal(directedText({ roomId: 1, postedFile: { messageId: 3, fileId: 4, name: '명세.pdf' } }, 1, ko), '작업 공간을 열면 입력칸에 함께 넣어요: 명세.pdf');
  assert.equal(directedText({ roomId: 1, quotes: [{}, {}] }, 1, ko), '작업 공간을 열면 입력칸에 함께 넣어요: 선택한 메시지 2개');
  assert.equal(directedText({ roomId: 1, quotes: [{}] }, 1, en), 'Added to your message when you open the work area: 1 selected message');
  assert.equal(directedText({ roomId: 1, quotes: [{}] }, 2, ko), '');
  assert.equal(directedText({ roomId: 1, text: '초안' }, 1, ko), '');
  assert.equal(directedText(null, 1, ko), '');
});
