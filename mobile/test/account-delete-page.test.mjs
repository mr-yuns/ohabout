// 폰 계정 삭제 화면: 오류와 "아직 넘겨야 할 권한이 있어요"를 함께 말하지 않아요(Mac 은 app/test/accountDeleteDialog.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, phone, quietRoom } from './support/screen.mjs';

const { AccountDeletionPage } = await load('ui/Me.jsx');
const LEFT = { handoffs: [{ kind: 'server' }] };
const lines = (page) => [page.all('.inline-error').length, /아직 넘겨야 할 권한이 있어요/.test(page.text())];
async function open(t, room) {
  const page = await phone(t);
  await page.open(AccountDeletionPage, { room: quietRoom({ hasPendingAccountDeletion: () => false, ...room }), onBack() {} });
  await page.settle();
  return page;
}

test('다시 확인하지 못하면 까닭만, 확인했는데 남아 있으면 그 한 줄만 말함', async (t) => {
  let down = false;
  const page = await open(t, { api: async () => { if (down) throw Object.assign(new Error('서버에 연결할 수 없어요.'), { code: 'offline' }); return LEFT; } });
  const again = async () => {
    for (let i = 0; i < 100 && page.all('button').some((b) => b.getAttribute('aria-busy') === 'true'); i++) await page.run(() => new Promise((r) => setTimeout(r, 10)));
    await page.on(page.all('button').find((b) => /다시 확인/.test(b.textContent)), 'onClick'); await page.settle();
  };
  assert.deepEqual(lines(page), [0, false]);
  await again(); assert.deepEqual(lines(page), [0, true]);
  down = true;
  await again(); assert.deepEqual(lines(page), [1, false]);
});

test('지우려는 사이 넘길 권한이 생겼으면 그 목록만 보임(Mac 과 같음)', async (t) => {
  const page = await open(t, { api: async () => ({ handoffs: [] }), deleteAccount: async () => { throw Object.assign(new Error('관리자 권한을 넘긴 뒤 다시 시도해 주세요.'), { code: 'account_deletion_handoff', detail: LEFT }); } });
  const [password, check] = page.all('input');
  await page.on(password, 'onChange', { target: { value: 'fixture-password' } });
  await page.on(check, 'onChange', { target: { checked: true } });
  await page.on(page.all('form')[0], 'onSubmit', { preventDefault() {} }); await page.settle();
  assert.match(page.text(), /먼저 넘겨야 할 권한/);
  assert.deepEqual(lines(page), [0, false]);
});
