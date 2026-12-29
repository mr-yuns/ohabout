// 설정 첫 화면(PA7-10, DP-98·99·100): 묶음은 Mac 과 같고, 줄 오른쪽에는 지금 값만, 바로 답할 요청은 맨 위, 계정은 바꾸는 줄인 것이 보여요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, phone, quietRoom } from './support/screen.mjs';

const { default: Settings } = await load('ui/Me.jsx');
const user = { id: 1, name: '김하늘', email: 'haneul@example.com', userBlocks: true, moderationReports: true, features: { personalBot: true } };
const PUSH = { state: 'registered', permission: 'granted', watch: () => () => {} };
const draw = async (t, { prefs = { enabled: true, scope: 'important' }, push = PUSH, alias = '하늘봇', room = {}, props = {}, locale } = {}) => {
  const page = await phone(t, locale ? { locale } : undefined);
  const said = [];
  const went = [];
  const api = async (method, path) => (path === '/api/me/push-prefs' ? { prefs } : path === '/api/me/bot' ? { bot: { alias } } : {});
  await page.open(Settings, { tab: true, active: true, room: { ...quietRoom({ api }), accounts: async () => [], ...room }, push, user, org: null, toast: (x) => said.push(x), onGo: (x) => went.push(x), onBack() {}, ...props });
  await page.settle();
  return { page, said, went };
};
const row = (page, title) => page.all('.nav-row').find((r) => r.querySelector('.nav-title')?.textContent === title);
const value = (page, title) => row(page, title)?.querySelector('.nav-value')?.textContent || '';

test('DP-98 묶음과 차례가 Mac 설정과 같고, 화면·언어는 지금 보이는 것을 먼저 말한다', async (t) => {
  const { page, went } = await draw(t);
  assert.deepEqual(page.all('.section-title').map((x) => x.textContent), ['일반', '봇과 에이전트', '계정과 보안', '개인정보와 안전', '앱', '이 폰의 계정']);
  assert.deepEqual(page.all('.nav-row').slice(0, 3).map((r) => r.querySelector('.nav-title').textContent), ['폰 알림', '화면', '언어']);
  assert.equal(value(page, '화면'), '밝게(시스템) · 파랑');
  assert.equal(value(page, '언어'), '한국어(시스템)');
  assert.equal(value(page, '봇'), '하늘봇');
  await page.on(row(page, '에이전트에 보내는 자료'), 'onClick');
  assert.deepEqual(went, ['settings.aiPermissions']);
});

for (const [name, over, want] of [
  ['받는 중', {}, '중요한 것만'],
  ['모두 받음', { prefs: { enabled: true, scope: 'all' } }, '모든 새 메시지'],
  ['앱에서 끔', { prefs: { enabled: false, scope: 'all' } }, '꺼짐'],
  ['iPhone 에서 거부함', { push: { ...PUSH, state: 'denied' } }, '꺼짐'],
  ['아직 묻지 않음', { push: { ...PUSH, state: 'ask' } }, '꺼짐'],
  ['등록 못 함', { push: { ...PUSH, state: 'failed' } }, '등록 실패'],
]) {
  test(`PA7-10 폰 알림 줄: ${name} → ${want}`, async (t) => {
    const { page } = await draw(t, over);
    assert.equal(value(page, '폰 알림'), want);
  });
}

test('DP-99 새 기기 로그인 요청은 프로필 바로 아래, 없으면 자리도 없다', async (t) => {
  const { page } = await draw(t, { room: { keyReplacementRequests: async () => ({ requests: [{ requestId: 'r1', device: 'iPhone 17 Pro', carry: 'all' }], approved: [] }) } });
  const titles = page.all('.nav-title').map((x) => x.textContent);
  assert.ok(titles.indexOf('새 기기 로그인 요청') >= 0 && titles.indexOf('새 기기 로그인 요청') < titles.indexOf('폰 알림'), titles.join());
});

test('DP-100 이 폰의 계정: 지금 계정에 ✓, 다른 계정은 [바꾸기]이고 바꾸면 누구인지 알린다', async (t) => {
  const { page, said } = await draw(t, { room: { accounts: async () => [{ key: 'a', current: true, userId: 1, name: '김하늘', email: 'haneul@example.com' }, { key: 'b', userId: 2, name: '이도윤', email: 'doyun@example.com' }], switchTo: async () => ({ status: 'ok' }) } });
  assert.equal(row(page, '김하늘').getAttribute('aria-current'), 'true');
  assert.ok(row(page, '김하늘').querySelector('.nav-check'));
  assert.equal(value(page, '이도윤'), '바꾸기');
  assert.equal(row(page, '이도윤').querySelector('.nav-chev'), null);
  await page.on(row(page, '이도윤'), 'onClick');
  await page.settle();
  assert.deepEqual(said, ['이도윤 계정으로 바꿨어요.']);
});
