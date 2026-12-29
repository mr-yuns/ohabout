// 계정 삭제 창: 오류와 "아직 넘겨야 할 권한이 있어요"를 함께 말하지 않아요(폰은 mobile/test/account-delete-page.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadMac, mac } from './support/macScreen.mjs';

const mods = await loadMac({ DeleteAccount: 'src/dialogs/AccountDelete.jsx' });
const LEFT = { handoffs: [{ kind: 'server' }] };
const lines = (page) => [page.all('.error-text').length, /아직 넘겨야 할 권한이 있어요/.test(page.text())];
async function open(t, room) {
  const page = await mac(t, mods, { room: { serverInfo: async () => ({ accountDeletion: true }), accountDeletionPending: async () => false, ...room } });
  await page.open(mods.DeleteAccount, {});
  await page.settle();
  const press = async (text) => {
    for (let i = 0; i < 100 && page.all('.busy').length; i++) await page.run(() => new Promise((r) => setTimeout(r, 10)));
    await page.on(page.all('button').find((b) => b.textContent.trim().startsWith(text)), 'onClick'); await page.settle();
  };
  await press('삭제…');
  return { page, press };
}

test('다시 확인하지 못하면 까닭만, 확인했는데 남아 있으면 그 한 줄만 말함', async (t) => {
  let down = false;
  const { page, press } = await open(t, { api: async () => { if (down) throw new Error('서버에 연결할 수 없어요.'); return LEFT; } });
  assert.deepEqual(lines(page), [0, false]);
  await press('다시 확인'); assert.deepEqual(lines(page), [0, true]);
  down = true;
  await press('다시 확인'); assert.deepEqual(lines(page), [1, false]);
});

test('지우려는 사이 넘길 권한이 생겼으면 그 목록만 보임', async (t) => {
  const { page } = await open(t, { api: async () => ({ handoffs: [] }), deleteAccount: async () => { throw Object.assign(new Error('관리자 권한을 넘긴 뒤 다시 시도해 주세요.'), { code: 'account_deletion_handoff', detail: LEFT }); } });
  const [password, check] = page.all('input');
  await page.on(password, 'onChange', { target: { value: 'fixture-password' } });
  await page.on(check, 'onChange', { target: { checked: true } });
  await page.on(page.all('form')[0], 'onSubmit', { preventDefault() {} }); await page.settle();
  assert.equal(page.all('.account-delete-block').length, 1);
  assert.deepEqual(lines(page), [0, false]);
});
