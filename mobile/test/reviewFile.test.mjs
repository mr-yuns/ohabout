// 누른 파일 하나 보기(src/ui/Review.jsx ReviewBody only): 이름이 같은 다른 폴더의 파일을 열지 않고, 목록을 못 읽었다가 다시 읽으면 이어서 찾아요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { findChanged } from '../../app/src/lib/review.js';
import { fakePage, findAll, propsOf } from './support/dom.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
async function screens(fn) {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try { await fn((p) => server.ssrLoadModule(p)); } finally { await server.close(); }
}
const row = (path, more) => ({ path, status: 'modified', added: 2, removed: 1, ...more });
const files = [row('admin/index.js'), row('web/index.js'), row('new/name.js', { old: 'web/old.js' })];

test('바뀐 파일 찾기: 경로를 알면 그 경로만, 모르면 이름으로(둘 이상이면 고르게)', () => {
  assert.equal(findChanged(files, { file: 'index.js', path: 'web/index.js' }).hit, files[1]);
  assert.deepEqual(findChanged(files, { file: 'index.js', path: 'index.js' }), {}, '맨 위 폴더의 파일인데 다른 폴더의 같은 이름을 열지 않음');
  assert.equal(findChanged(files, { file: 'old.js', path: 'web/old.js' }).hit, files[2], '이름을 바꾼 파일은 옛 경로로도');
  assert.deepEqual(findChanged(files, { file: 'index.js' }).same, files.slice(0, 2));
  assert.equal(findChanged(files, { file: 'name.js' }).hit, files[2]);
  assert.deepEqual(findChanged(undefined, { file: 'a' }), {});
});

test('파일 하나 보기: 읽지 못한 뒤 다시 읽으면 그 파일을 열고, 옛 Mac 에서 이름이 겹치면 고르게 함', async (t) => {
  await screens(async (load) => {
    const { setLocale } = await load('@core/i18n/index.mjs');
    setLocale('ko');
    const { ReviewBody } = await load('/src/ui/Review.jsx');
    const { createRoot } = await import('react-dom/client');
    const doc = fakePage(t);
    const open = async (only, review, diff = async () => ({ parts: [] })) => {
      const box = doc.createElement('div');
      const asked = [];
      const remote = { review: { list: review, diff: async (_s, r) => { asked.push(`${r.folder}:${r.path}`); return diff(r); } } };
      const root = createRoot(box);
      await act(async () => root.render(React.createElement(ReviewBody, { req: { scope: 'turn', turn: 'e1', only }, remote, scope: { kind: 'solo', key: 'k' }, send() {}, ready: true, toast() {}, onClose() {} })));
      const press = async (ok) => { const b = findAll(box, (n) => n.tagName === 'BUTTON' && ok(n)); await act(async () => { await propsOf(b[0]).onClick({}); }); };
      return { box, asked, press, done: () => act(async () => root.unmount()) };
    };
    let fail = true;
    const list = async () => { if (fail) throw new Error('끊김'); return { git: true, files, folders: [{ name: 'a' }] }; };
    const a = await open({ file: 'index.js', path: 'web/index.js', root: 0 }, list);
    assert.doesNotMatch(a.box.textContent, /지금 바뀐 곳이 없어요/);
    fail = false;
    const { retryFails } = await load('@app/lib/appNotice.js');
    await act(async () => { await retryFails(); }); // 맨 위 안내 띠의 ↻
    assert.deepEqual(a.asked, ['0:web/index.js'], '다시 읽으면 누른 그 파일');
    assert.doesNotMatch(a.box.textContent, /지금 바뀐 곳이 없어요/);
    await a.done();

    const b = await open({ file: 'index.js', path: '', root: 0 }, list);
    assert.deepEqual(b.asked, [], '아무거나 열지 않음');
    assert.match(b.box.textContent, /이름이 같은 파일이 여러 개예요\.(?! )/);
    assert.equal(findAll(b.box, (n) => n.attrs?.class === 'rv-file').length, 2);
    await b.press((n) => /web\//.test(n.textContent));
    assert.deepEqual(b.asked, ['0:web/index.js']);
    await b.press((n) => n.attrs['aria-label'] === '파일 목록');
    assert.equal(findAll(b.box, (n) => n.attrs?.class === 'rv-file').length, 2, '돌아가면 다시 고르는 줄');
    await b.done();

    const c = await open({ file: 'gone.js', path: 'web/gone.js', root: 1 }, list);
    assert.match(c.box.textContent, /이 파일은 지금 바뀐 곳이 없어요/);
    await c.done();

    // 목록을 읽은 뒤 그 파일이 커밋됨: "새로고침해 주세요"와 ↻ 대신 바뀐 곳이 없다는 한 줄, 목록은 조용히 다시 읽어 둬요(D-24)
    let left = files;
    const d = await open(null, async () => ({ git: true, files: left, folders: [{ name: 'a' }] }), async () => { left = files.slice(1); throw Object.assign(new Error('x'), { code: 'review_changed', key: 'review.error.notFound' }); });
    const rows = () => findAll(d.box, (n) => n.attrs?.class === 'rv-file').length;
    const before = rows();
    await d.press((n) => n.attrs?.class === 'rv-file');
    assert.match(d.box.textContent, /이 파일은 지금 바뀐 곳이 없어요/);
    assert.equal(findAll(d.box, (n) => /error-state/.test(n.attrs?.class || '')).length, 0);
    assert.doesNotMatch(d.box.textContent, /0\/\d/, '목록에서 빠진 파일은 몇째인지 보이지 않음');
    await d.press((n) => n.attrs['aria-label'] === '파일 목록');
    assert.equal(rows(), before - 1, '돌아가면 새 목록');
    await d.done();
  });
});

test('바뀐 파일 카드: 이름이 같은 두 파일이 한 줄로 합쳐지지 않고 폴더가 붙으며, 명령으로 바뀐 같은 이름의 파일도 보임', async () => {
  await screens(async (load) => {
    const { setLocale } = await load('@core/i18n/index.mjs');
    setLocale('ko');
    const { ChangedCard } = await load('/src/ui/Review.jsx');
    const diff = (id, path) => ({ id, kind: 'diff', file: 'index.js', path, added: 1, removed: 0, status: 'done' });
    const html = (e) => renderToStaticMarkup(React.createElement(ChangedCard, { e }));
    const now = html({ id: 'e', changed: 4, parts: [diff('a', 'web/index.js'), diff('b', 'admin/index.js')], changedNames: ['index.js', 'index.js', 'index.js', 'a.txt'], changedAt: [{ path: 'web/index.js' }, { path: 'admin/index.js' }, { path: 'out/index.js' }, null] });
    assert.deepEqual([...now.matchAll(/class="file-name">([^<]*)(?:<small>([^<]*)<\/small>)?/g)].map((m) => [m[1], m[2]]), [['index.js', 'web'], ['index.js', 'admin'], ['index.js', 'out'], ['a.txt', undefined]]);
    const old = html({ id: 'e', changed: 2, parts: [diff('a', undefined)], changedNames: ['index.js', 'a.txt'] });
    assert.equal([...old.matchAll(/class="file-name"/g)].length, 2, '옛 Mac: 이름으로 겹침을 봄');
  });
});
