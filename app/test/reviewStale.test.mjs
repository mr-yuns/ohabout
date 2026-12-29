// 변경 보기(Mac): 목록을 읽은 뒤 그 파일이 커밋되거나 되돌아가면 "새로고침해 주세요" 대신 목록을 조용히 한 번 다시 읽어요(D-24).
// 실제 React 로 그려요(작은 가짜 DOM). 같은 말이 되풀이되면 끝없이 다시 읽지 않고 그 까닭을 보여요.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { fakePage, findAll, propsOf } from '../../mobile/test/support/dom.mjs';

const workDir = mkdtempSync(join(fileURLToPath(new URL('.', import.meta.url)), '.tmp-review-stale-'));
after(() => rmSync(workDir, { recursive: true, force: true }));

const file = (path) => ({ path, status: 'modified', added: 1, removed: 1, unstaged: true, sig: path });
const list = (...paths) => ({ git: true, scope: 'uncommitted', branch: 'main', head: true, files: paths.map(file), added: paths.length, removed: paths.length, more: 0, folders: [{ name: 'shop', path: '/w/shop' }] });
const gone = () => Object.assign(new Error('그 파일의 변경을 찾지 못했어요.'), { code: 'review_changed', local: true }); // 메인이 쓴 까닭(localError)
const soon = () => new Promise((r) => setTimeout(r, 2)); // 메인에 다녀오는 틈(그사이 화면이 그려짐)
const diff = (path) => ({ path, status: 'modified', parts: [{ part: 'unstaged', hunks: [{ header: '@@ -1 +1 @@', hash: 'aaaaaaaaaaaaaaaa', lines: ['-a', '+b'] }] }] });

const outfile = join(workDir, 'ReviewPane.mjs');
let built = null;
async function screen(t) {
  const doc = fakePage(t);
  built ??= build({ stdin: { resolveDir: fileURLToPath(new URL('../src/', import.meta.url)), contents: "export { default } from './components/ReviewPane.jsx'; export { reviewComments, setReviewComments } from './lib/review.js';" }, outfile, bundle: true, format: 'esm', platform: 'node', jsx: 'automatic',
    external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'], logLevel: 'silent', loader: { '.md': 'text', '.svg': 'text', '.png': 'dataurl', '.css': 'empty', '.mp3': 'dataurl', '.wav': 'dataurl' } });
  await built;
  const { default: ReviewPane, ...lib } = await import(pathToFileURL(outfile).href);
  const { default: React, act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
  return async (key, api) => {
    const box = doc.createElement('div');
    const root = createRoot(box);
    const back = { key, reviewAct() {}, chat() {}, ...api };
    const draw = async (more = {}) => {
      await act(async () => { root.render(React.createElement(ReviewPane, { api: back, scopeKey: key, entries: [], live: null, mode: 'dock', onClose() {}, onToast() {}, request: { scope: 'uncommitted', n: 1 }, ...more })); });
      await settle();
    };
    await draw();
    return { box, draw, lib, press: async (ok) => { const b = findAll(box, (n) => n.tagName === 'BUTTON' && ok(n)); await act(async () => { propsOf(b[0]).onClick({ currentTarget: b[0] }); }); await settle(); },
      menu: async (label) => { const b = findAll(document.body, (n) => n.tagName === 'BUTTON' && n.attrs.role?.startsWith('menuitem') && n.textContent === label); await act(async () => { propsOf(b[0]).onClick({ currentTarget: b[0], preventDefault() {}, stopPropagation() {} }); }); await settle(); },
      wait: (ms) => act(async () => { await new Promise((r) => setTimeout(r, ms)); }), done: () => act(async () => root.unmount()) };
  };
}

test('펼친 파일이 그사이 없어졌으면 목록을 한 번 다시 읽어 그 줄을 치우고, 또 그러면 까닭만 보여요', async (t) => {
  const open = await screen(t);

  // 목록 1: a·b, 그사이 b 를 커밋함 → diff 가 "없음" → 목록 2: a 만
  let lists = 0;
  const a = await open('s1', { reviewList: async () => (++lists === 1 ? list('a.js', 'b.js') : list('a.js')), reviewDiff: async ({ path }) => { await soon(); if (path === 'b.js') throw gone(); return diff(path); } });
  assert.equal(lists, 2, '저절로 한 번 다시 읽음');
  assert.match(a.box.textContent, /a\.js[\s\S]*1번째 줄부터/, '남은 파일은 펼친 그대로');
  assert.doesNotMatch(a.box.textContent, /b\.js|찾지 못했어요/);
  await a.done();

  // 목록에는 계속 있는데 diff 만 못 찾으면: 한 번만 다시 읽고 까닭을 보여요
  lists = 0;
  const b = await open('s2', { reviewList: async () => { lists += 1; return list('b.js'); }, reviewDiff: async () => { await soon(); throw gone(); } });
  assert.equal(lists, 2, '되풀이하지 않음');
  assert.match(b.box.textContent, /그 파일의 변경을 찾지 못했어요\./);
  await b.done();
});

test('폴더를 아직 열 수 없는 작업(다른 앱에서 만든 것)은 "폴더가 없어요" 대신 메인이 준 까닭을 보여요', async (t) => {
  const open = await screen(t);
  for (const [key, note, want] of [['n1', '이 작업에서 한 번 보낸 뒤에 열 수 있어요.', /이 작업에서 한 번 보낸 뒤에 열 수 있어요/], ['n2', undefined, /연결된 작업 폴더가 없어요/]]) {
    const p = await open(key, { reviewList: async () => ({ folders: [], git: false, none: true, ...(note ? { note } : {}) }), reviewDiff: async () => null });
    assert.match(p.box.textContent, want);
    if (note) assert.doesNotMatch(p.box.textContent, /연결된 작업 폴더가 없어요/);
    await p.done();
  }
});

test('일하는 동안 앞에 새 파일이 끼어들어도 "몇째"는 보던 파일을 따라가요', async (t) => {
  const open = await screen(t);
  let files = ['a.js', 'b.js'];
  const p = await open('s3', { reviewList: async () => list(...files), reviewDiff: async ({ path }) => { await soon(); return diff(path); } });
  const at = () => findAll(p.box, (n) => n.attrs?.class === 'review-at')[0].textContent;
  assert.equal(at(), '1/2');
  await p.press((n) => n.attrs.class === 'review-file-btn' && /b\.js/.test(n.textContent));
  assert.equal(at(), '2/2');
  files = ['0.js', 'a.js', 'b.js'];
  await p.draw({ working: true });
  await p.draw({ working: false }); // 차례가 끝나면 조용히 다시 읽음
  assert.match(p.box.textContent, /0\.js/);
  assert.equal(at(), '3/3');
  files = ['0.js', 'a.js'];
  await p.draw({ working: true });
  await p.draw({ working: false });
  assert.equal(at(), '2/2', '보던 파일이 없어지면 그 자리에 남은 것');
  await p.done();
});

test('의견을 보내면 알림 없이: 옆 칸이면 그대로 두고(대화에 바로 보임), 대화를 덮은 칸이면 닫아 대화를 보여요', async (t) => {
  const open = await screen(t);
  for (const [mode, closed] of [['dock', 0], ['overlay', 1], ['sheet', 1]]) {
    let closes = 0; const sent = []; const toasts = [];
    const p = await open(`s4-${mode}`, { reviewList: async () => list('a.js'), reviewDiff: async ({ path }) => diff(path), chat: async (text) => { sent.push(text); } });
    p.lib.setReviewComments(`s4-${mode}`, [{ id: 'c1', folder: 0, path: 'a.js', line: 1, side: 'new', text: '확인해 주세요' }]);
    await p.draw({ mode, ready: true, onClose: () => { closes += 1; }, onToast: (m) => toasts.push(m) });
    await p.press((n) => /primary/.test(n.attrs.class || '') && /보내/.test(n.textContent));
    assert.match(sent[0], /확인해 주세요/, mode);
    assert.deepEqual([closes, toasts.length, p.lib.reviewComments(`s4-${mode}`).length], [closed, 0, 0], mode);
    await p.done();
  }
});

test('목록에 다 담지 못했으면 제목은 덜어 낸 것까지 세고 줄 수도 모두 더해요', async (t) => {
  const open = await screen(t);
  const p = await open('s5', { reviewList: async () => ({ ...list('a.js', 'b.js'), added: 40, removed: 7, more: 31 }), reviewDiff: async ({ path }) => diff(path) });
  assert.equal(findAll(p.box, (n) => n.tagName === 'H2')[0].textContent, '바뀐 파일 33개');
  assert.match(findAll(p.box, (n) => n.attrs?.class === 'review-total')[0].textContent, /\+40\s*−7/);
  assert.match(p.box.textContent, /파일 31개가 더 있어요/);
  await p.done();
});

test('메뉴에서 되돌리는 동안 그 메뉴의 단추가 처리 중이 되어 다시 열리지 않고, 끝나면 돌아와요', async (t) => {
  const open = await screen(t);
  const isMore = (n) => n.attrs['aria-haspopup'] === 'menu';
  for (const [key, label, what] of [['s7', 'a.js 더 보기', '되돌리기'], ['s8', '더 보기', '모두 되돌리기']]) {
    let finish = null; let calls = 0;
    const p = await open(key, { reviewList: async () => list('a.js'), reviewDiff: async ({ path }) => diff(path), reviewAct: () => { calls += 1; return new Promise((r) => { finish = () => r({ ok: true }); }); } });
    const more = () => findAll(p.box, (n) => n.tagName === 'BUTTON' && isMore(n) && n.attrs['aria-label'] === label)[0];
    await p.press((n) => n === more());
    await p.menu(what);
    assert.deepEqual([calls, more().attrs['aria-busy'], more().attrs['aria-expanded']], [1, 'true', 'false'], label);
    await p.press((n) => n === more());
    assert.equal(more().attrs['aria-expanded'], 'false', '처리 중에는 메뉴가 열리지 않음');
    finish();
    await p.wait(500); // 처리 중 표시는 적어도 0.4초
    assert.equal(more().attrs['aria-busy'], undefined, label);
    await p.done();
  }
});

test('변경을 처리한 답에 알릴 글이 있으면(모두 되돌리기가 일부를 남김) 오류가 아닌 알림으로 보여요', async (t) => {
  const open = await screen(t);
  const toasts = [];
  const p = await open('s6', { reviewList: async () => list('a.js'), reviewDiff: async ({ path }) => diff(path), reviewAct: async () => ({ ok: true, notice: '남겼어요' }) });
  await p.draw({ onToast: (...a) => toasts.push(a) });
  await p.press((n) => n.attrs.class?.includes('link-btn') && n.textContent === '담기'); // 메뉴의 [모두 되돌리기]와 같은 길
  assert.deepEqual(toasts, [['남겼어요']]);
  await p.done();
});
