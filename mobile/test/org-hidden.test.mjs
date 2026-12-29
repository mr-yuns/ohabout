// 폰 설정 › 사용자 관리(회사 묶음, D9): 회사 관리자(대표·서브)가 같은 회사 계정을 워크스페이스 구성원 목록·사람 찾기에서 숨기고 다시 보이게 해요(Mac 설정 › 사용자 관리와 같은 경로).
//   · 숨긴 사람 목록과 [다시 보이기], 숨길 사람을 고르는 시트(달라지는 것을 한 줄로 알린 뒤 [숨기기])
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ko } from './support/dict.mjs';
import { load, phone, quietRoom } from './support/screen.mjs';
import { fakeApi } from '../../app/test/support/fakeApi.mjs';

const read = (rel) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');

const { UsersAdminPage } = await load('ui/OrgAdmin.jsx');
const org = (members) => ({ domain: 'example.com', isPublic: false, me: { orgAdmin: true, orgRole: 'sub', canAppoint: false }, settings: {}, admins: [], members });
const m = (id, name, over = {}) => ({ id, name, email: `u${id}@example.com`, title: '', role: null, canHide: true, ...over });

test('사용자 관리 › 구성원 목록에서 숨긴 계정: 숨길 때 달라지는 것을 알린 뒤 숨기고, 바꿀 수 없는 계정에는 단추가 없어요', async (t) => {
  const members = [m(1, '서브', { role: 'sub' }), m(2, '대표', { role: 'main', canHide: false }), m(3, '숨긴 이', { hidden: true }), m(4, '못 바꿈', { hidden: true, canHide: false }), m(5, '스스로', { selfHidden: true }), m(6, '이동료')];
  const net = fakeApi({ 'GET /api/org': org(members), 'GET /api/org/pending': { users: [] } });
  const page = await phone(t);
  await page.open(UsersAdminPage, { room: quietRoom({ api: net.api }), me: { id: 1, email: 'u1@example.com', orgAdmin: true }, toast() {}, onBack() {}, onProfile() {} });
  await page.press(/^구성원 목록에서 숨긴 계정3명$/);
  const inside = page.all('.screen').at(-1);
  assert.match(inside.textContent, /스스로본인이 숨김/);
  assert.equal(inside.querySelectorAll('button').filter((b) => b.textContent === '다시 보이기').length, 1);
  await page.press(/^다시 보이기$/);
  assert.deepEqual(net.calls.find(([k]) => k === 'PATCH /api/org/users/3/hidden')[1], { hidden: false });
  await page.press(new RegExp(`^${ko('settings.org.hiddenAdd')}$`));
  const sheet = page.all('.sheet').at(-1);
  assert.deepEqual(sheet.querySelectorAll('.ua-row').map((b) => b.textContent), ['서서브서브 관리자u1@example.com', '이이동료u6@example.com']);
  assert.match(sheet.textContent, /사람 검색과 접속 중 목록에도 보이지 않아요/);
  await page.run(() => page.propsOf(sheet.querySelectorAll('.ua-row')[1]).onClick({})); // 첫 화면의 목록에도 같은 줄이 있어요
  await page.press(/^숨기기$/);
  assert.deepEqual(net.calls.find(([k]) => k === 'PATCH /api/org/users/6/hidden')[1], { hidden: true });
  // 회사 화면에는 사람 묶음이 없어요
  assert.doesNotMatch(read('ui/Me.jsx'), /hiddenTitle|setHidden|PickSection/);
});

test('계정 화면: 서버가 알릴 때만 "구성원 목록에서 나 숨기기" 스위치를 보이고 PUT /api/me/directory-hidden 으로 바꿔요', () => {
  const src = read('ui/Me.jsx');
  assert.match(src, /\{user\.features\?\.selfHide === true \? \(\s*<Section title=\{t\('settings\.selfHide\.title'\)\}>\s*<Switch checked=\{selfHidden\}/);
  assert.equal(ko('settings.selfHide.title'), '구성원 목록');
  assert.match(src, /room\.api\('PUT', '\/api\/me\/directory-hidden', \{ hidden \}\)/);
});
