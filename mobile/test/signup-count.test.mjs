// 설정 › 사용자 관리 줄의 수는 그 화면에서 내가 승인할 신청 수와 같아요: 앱 관리자와 회사 관리자가 함께 받은 신청은 한 번만(S5P-53).
import test from 'node:test';
import assert from 'node:assert/strict';
import { signupRequests } from '@app/lib/org.js';
import { load, phone, quietRoom } from './support/screen.mjs';
import { ko } from './support/dict.mjs';

const { default: Settings } = await load('ui/Me.jsx');
const wait = (id, email, approvalBy = 'app') => ({ id, email, name: `신청 ${id}`, status: 'pending', approvalBy, createdAt: `2026-12-2${id}T00:00:00Z` });
const APP = [{ id: 1, email: 'boss@example.com', status: 'active' }, wait(2, 'a@example.com', 'org'), wait(3, 'b@gmail.com'), wait(4, 'c@gmail.com')];
const ORG = [wait(2, 'a@example.com', 'org')];
const OTHER = wait(5, 'd@other.example', 'org'); // 다른 회사 관리자가 승인할 신청

async function count(t, { isAdmin, orgAdmin, app = APP, org = ORG }) {
  const v = await phone(t); const asked = [];
  const api = async (method, path) => { asked.push(path); return path === '/api/admin/users' ? { users: app } : path === '/api/org/pending' ? { users: org } : {}; };
  await v.open(Settings, { tab: true, active: true, room: { ...quietRoom({ api }), accounts: async () => [] }, push: { state: 'registered', permission: 'granted', watch: () => () => {} },
    user: { id: 1, name: '나주인', email: 'boss@example.com', isAdmin }, org: { domain: 'example.com', me: { orgAdmin } }, toast() {}, onGo() {}, onBack() {} });
  await v.settle();
  const row = v.all('.nav-row').find((r) => r.querySelector('.nav-title')?.textContent === ko('settings.nav.users'));
  return row?.querySelector('.badge')?.textContent || '';
}

test('앱 관리자이면서 회사 관리자: 둘 다에 온 신청은 한 번만 세요', async (t) => {
  assert.equal(signupRequests(APP, ORG).length, 3, '그 화면의 목록');
  assert.equal(await count(t, { isAdmin: true, orgAdmin: true }), '3');
});
test('회사 관리자만', async (t) => { assert.equal(await count(t, { isAdmin: false, orgAdmin: true }), '1'); });
test('앱 관리자만: 회사 관리자가 승인할 신청은 내 할 일이 아니에요(Mac 의 수와 같음)', async (t) => { assert.equal(await count(t, { isAdmin: true, orgAdmin: false, app: [...APP, OTHER] }), '2'); });
test('기다리는 신청이 없으면 수도 없어요', async (t) => { assert.equal(await count(t, { isAdmin: true, orgAdmin: true, app: APP.slice(0, 1), org: [] }), ''); });
