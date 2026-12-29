import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadMac, mac } from './support/macScreen.mjs';
import { mergeMe } from '../src/lib/meUpdate.js';

const mods = await loadMac({ Settings: 'src/dialogs/Settings.jsx' });

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('내 정보 합치기: 바뀐 값만 얹고, 그대로면 같은 객체, 다른 계정의 늦은 답은 버린다', () => {
  const me = { id: 1, name: '하나', isAdmin: false, features: { memos: true }, notificationSession: 'n' };
  assert.deepEqual(mergeMe(me, { id: 1, name: '하나', isAdmin: true }), { ...me, isAdmin: true });
  assert.equal(mergeMe(me, { id: 1, name: '하나', isAdmin: false, features: { memos: true } }), me, '다시 이어질 때마다 화면을 새로 그리지 않음');
  assert.equal(mergeMe(me, { id: 2, isAdmin: true }), me);
  assert.equal(mergeMe(null, { id: 1 }), null, '로그아웃한 뒤 온 답');
  assert.equal(mergeMe(me, undefined), me);
});

test('Mac: 다시 이어지면(끊긴 사이의 지정·해제) 서버가 준 내 정보를 바로 합친다', () => {
  const app = read('src/App.jsx');
  assert.match(app, /if \(msg\.type === 'hello'\) setUser\(\(u\) => mergeMe\(u, msg\.user\)\);/);
  assert.match(app, /api\('GET', '\/api\/me'\)\.then\(\(r\) => setUser\(\(u\) => mergeMe\(u, r\?\.user\)\)\)/);
});

test('Mac 설정: 앱 관리자에서 내려오면 열어 둔 관리 탭이 닫히고 계정 탭으로 돌아간다', async (t) => {
  const noop = () => {};
  const me = { id: 1, name: '김하늘', email: 'u1@example.com', features: {}, isAdmin: true, moderationReports: true };
  for (const tab of ['feedback', 'moderation', 'server', 'users', 'org']) await t.test(tab, async (t) => {
    const page = await mac(t, mods, { room: { api: async () => ({ items: [], users: [], next: null, overdue: 0, settings: {} }) } });
    const props = { user: me, serverUrl: 'https://room.example.com', prefs: {}, rooms: [], org: null, initialTab: tab, onClose: noop, onUser: noop, onPrefs: async (p) => p, onToast: noop, onLogout: noop, onOrgRefresh: noop };
    await page.open(mods.Settings, props);
    const on = () => page.all('.set-tab.on').map((x) => x.textContent).join();
    const was = on();
    assert.ok(was && !/계정/.test(was), was);
    await page.open(mods.Settings, { ...props, user: { ...me, isAdmin: false } });
    assert.match(on(), /계정/);
  });
});
