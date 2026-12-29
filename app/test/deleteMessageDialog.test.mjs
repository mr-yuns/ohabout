// 내 메시지 삭제 확인: 그사이 바뀐 글이면 지우지 않고 바뀐 글을 보여 준 채 다시 물어요(폰은 mobile/test/message-delete.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadMac, mac } from './support/macScreen.mjs';

const mods = await loadMac({ DeleteMessageDialog: 'src/dialogs/DeleteMessageDialog.jsx' });
const BASE = { id: 9, roomId: 7, authorId: 1, kind: 'chat', body: '처음 글', bodyRev: 0 };
const open = async (t, api) => {
  const did = { applied: [], failed: [], closed: 0, calls: [] };
  const page = await mac(t, mods, { room: { api: async (...a) => { did.calls.push(a); return api(...a); } } });
  await page.open(mods.DeleteMessageDialog, { roomId: 7, message: BASE, onApply: (m) => did.applied.push(m), onFail: (e) => did.failed.push(e.code), onClose: () => { did.closed += 1; } });
  return { did, page, press: async () => { for (let i = 0; i < 100 && page.all('.busy').length; i++) await page.run(() => new Promise((r) => setTimeout(r, 10))); await page.on(page.all('button').find((b) => b.textContent.startsWith('삭제')), 'onClick'); await page.settle(); } };
};
const refused = () => { throw Object.assign(new Error('그사이 메시지가 바뀌었어요.'), { code: 'message_changed' }); };

test('바뀐 글이면 창을 닫지 않고 지금 글을 보여 주고, 다시 누르면 그 글 기준으로 지움', async (t) => {
  let now = { ...BASE, body: '**고친** 글', bodyRev: 1 };
  const { did, page, press } = await open(t, (method, _path, body) => {
    if (method === 'DELETE') { if (body.expectedBodyRev !== now.bodyRev) refused(); now = { ...now, body: '', deleted: true }; }
    return { message: now };
  });
  assert.equal(page.all('.confirm-now').length, 0);
  await press();
  assert.deepEqual([did.closed, did.failed, page.all('.confirm-now')[0].textContent], [0, [], '지금 메시지: 고친 글']);
  await press();
  assert.deepEqual([did.closed, did.applied.at(-1).deleted, did.calls.at(-1)[2]], [1, true, { expectedBodyRev: 1 }]);
});

test('다른 기기에서 이미 지웠으면 조용히 닫음', async (t) => {
  const gone = await open(t, (method) => (method === 'DELETE' ? refused() : { message: { ...BASE, body: '', deleted: true } }));
  await gone.press();
  assert.deepEqual([gone.did.closed, gone.did.failed, gone.did.applied.length], [1, [], 1]);
});

test('그 밖의 실패는 알리고 닫음', async (t) => {
  const bad = await open(t, () => { throw Object.assign(new Error('연결할 수 없어요.'), { code: 'offline' }); });
  await bad.press();
  assert.deepEqual([bad.did.closed, bad.did.failed], [1, ['offline']]);
});

test('메시지 메뉴의 [삭제]는 이 창으로 물어요', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /<DeleteMessageDialog [^>]*message=\{/);
  assert.doesNotMatch(app, /'DELETE', `\/api\/rooms\/\$\{[^}]+\}\/messages\//);
});
