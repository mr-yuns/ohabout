// 설정 검색(D-34 17): 맨 위 찾기 칸, Mac 설정과 같은 낱말, 이 계정에 있는 줄만, 누르면 그 화면의 그 줄로, 돌아오면 찾던 말 그대로.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import React from 'react';
import { load, loadApp, phone, quietRoom } from './support/screen.mjs';

const { default: Settings, DisplayPage } = await load('ui/Me.jsx');
const { PAGES, findSettings } = await load('ui/settingsFind.js');
const { default: SettingSpot, spotOf } = await load('ui/SettingSpot.jsx');
const { createI18n } = await loadApp('core/i18n/index.mjs');
const ko = createI18n('ko').t;
const en = createI18n('en').t;

const HOURS = { enabled: true, scope: 'important', hours: { mode: 'off', start: '09:00', end: '18:00' } };
const plain = { user: { id: 1, name: '김하늘', email: 'haneul@example.com', features: { personalBot: true, sealed: true, botPlatform: true, selfHide: true } }, org: null, prefs: HOURS, push: 'registered', mac: true, autoResume: true, remote: true, canDelete: true, news: true, replay: true };
const company = { domain: 'example.com', isPublic: false, homeSpace: null, settings: { companyOnly: false }, me: { orgAdmin: true, orgRole: 'main', canAppoint: true }, admins: [{ role: 'main', name: '김하늘' }], members: [{ id: 1, role: 'main' }, { id: 2, role: null, canScope: true }] };
const boss = { ...plain, org: company, user: { ...plain.user, isAdmin: true, userBlocks: true, moderationReports: true } };
const names = (q, c = plain, t = ko) => findSettings(t, q, c)?.map((r) => [r.title, r.place]);

test('줄 이름과 어느 화면인지 나오고, 이름이 맞는 줄이 낱말로 맞은 화면보다 먼저다', () => {
  assert.deepEqual(names('강조색'), [['강조색', '화면']]);
  assert.deepEqual(names('방해'), [['방해 금지', '폰 알림']]);
  assert.deepEqual(names('화면')[0], ['화면', '일반']);
  assert.deepEqual(names('accent', plain, en), [['Accent color', 'Appearance']]);
});

test('Mac 설정 검색의 낱말로도 찾고, Mac 에만 있는 낱말로는 나오지 않는다', () => {
  assert.deepEqual(names('로그인한 기기')[0], [ko('mobile.me.devices'), '계정과 보안']);
  assert.deepEqual(names('자동 참여'), [['작업 공간', '봇과 에이전트']]);
  for (const q of ['Dock', '흔들기', '링크 미리보기', '메시지 간격', '오픈소스', '기록 폴더', 'MCP', '키워드', '이 Mac 자료']) assert.deepEqual(names(q, boss), [], q);
});

test('흔한 다른 말은 그 줄로, 띄어쓰기는 가리지 않고, 치는 도중에도 그 줄이 그대로', () => {
  assert.deepEqual(names('dark mode', plain, en), [[en('settings.appearance.mode'), 'Appearance']]);
  assert.deepEqual(names('다크 모드'), [[ko('settings.appearance.mode'), '화면']]);
  for (const q of ['darkmode', 'dark mode']) assert.deepEqual(names(q), [[ko('settings.appearance.mode'), '화면']], q);
  for (const q of ['배경', 'background']) assert.deepEqual(names(q), [['화면', '일반']], q);
  assert.deepEqual(names('모델'), [], '밝기(모드)가 아님');
  assert.deepEqual(names('폰트'), [[ko('mobile.me.textSize'), '화면']]);
  for (const q of ['소리', '진동']) assert.deepEqual(names(q), [['폰 알림', '일반']], q);
  assert.deepEqual(names('탈퇴'), [['계정 삭제', '계정']]);
  assert.deepEqual(names('탈퇴', { ...plain, canDelete: false }), []);
  assert.deepEqual(names('글자크기')[0], [ko('mobile.me.textSize'), '화면']);
  assert.deepEqual(names('방해금지')[0], ['방해 금지', '폰 알림']);
  for (const q of ['강좃', '강조새']) assert.deepEqual(names(q), [['강조색', '화면']], q);
  assert.deepEqual(names('빔'), names('비밀'), '받침은 다음 글자의 첫소리일 수 있어요');
  assert.equal(names('쌰'), undefined, '첫 글자를 치는 중이면 묶음 그대로');
});

test('흔히 쓰는 다른 말로도 그 줄이 맨 먼저 나온다', () => {
  const ask = (t, q) => { const [first] = findSettings(t, q, boss) || []; return first && (first.at || first.go || first.run); };
  for (const [t, list] of [[ko, {
    signOut: '로그오프', addAccount: '계정전환 다른계정', 'settings.password': '비번 패스워드', 'settings.account': '닉네임 프사', 'settings.push': '푸시 벨소리 음소거', 'settings.display': '테마 색상',
    'settings.appearance.mode': '야간모드', 'settings.language': '영어 번역', 'auth.page.support': '문의 도움말', 'settings.feedback': '버그 건의', 'settings.mac': '컴퓨터', replay: '튜토리얼', 'settings.about': '업데이트', 'settings.devices': '디바이스', 'settings.agents': '챗봇 인공지능',
  }], [en, {
    signOut: 'log_out logout log_off', addAccount: 'switch_account', 'settings.password': 'passcode', 'settings.account': 'avatar picture', 'settings.push': 'push mute vibrate dnd', 'settings.display': 'theme colour',
    'settings.language': 'english translation', 'auth.page.support': 'help contact', 'settings.feedback': 'bug problem', 'settings.mac': 'computer desktop', replay: 'tutorial', 'settings.about': 'changelog', 'settings.devices': 'sessions', 'account.deletion.card': 'deactivate', 'settings.agents': 'chatbot assistant',
  }]]) for (const [want, words] of Object.entries(list)) for (const q of words.split(' ')) assert.equal(ask(t, q.replace('_', ' ')), want, q);
  assert.deepEqual(names('비번', { ...plain, push: 'off' }), [[ko('account.login.change'), ko('mobile.me.security')]]);
  assert.ok(names('푸시', { ...plain, push: 'off' }).length, '알림이 꺼져 있어도 켜는 화면으로');
});

test('영어 한두 글자로 거의 모든 줄이 나오지 않는다', () => {
  const all = PAGES.flatMap((p) => [p, ...(p.rows || [])]).length;
  for (const q of ['a', 'e', 's', 'on', 'in', 'to']) assert.ok((names(q, boss, en) || []).length < all * 0.45, `${q}: ${names(q, boss, en).length}/${all}`);
});

test('Mac 이 폰 사용을 꺼 두었거나 옛 Mac 이면 작업 공간 규칙 줄이 없다', () => {
  assert.deepEqual(names('자동으로 이어서')[0], [ko('settings.rules.autoResume'), '작업 공간']);
  assert.ok(!names('자동으로 이어서', { ...plain, autoResume: false }).some(([title]) => title === ko('settings.rules.autoResume')));
  assert.deepEqual(names('폰에서', { ...plain, mac: false }).filter(([, place]) => place === '작업 공간'), []);
});

test('어느 언어로든 언어 줄을 찾고, 초성으로도 찾는다', () => {
  assert.deepEqual(names('language')[0], ['언어', '일반']);
  assert.deepEqual(names('ㄱㅈㅅ')[0], ['강조색', '화면']);
});

test('비었거나 치는 중인 낱자 하나면 묶음을 그대로 두고, 없으면 빈 결과', () => {
  assert.equal(findSettings(ko, '  ', plain), null);
  assert.equal(findSettings(ko, 'ㅂ', plain), null);
  assert.deepEqual(names('없는설정이름'), []);
});

test('이 계정·역할·서버·폰에 없는 줄은 나오지 않는다', () => {
  for (const q of ['사용자 관리', '받은 의견', '신고 관리', '회사', '차단', '최근 메시지 참고']) assert.ok(!names(q).some(([, place]) => place === '회사와 관리') && !names(q).some(([title]) => title === ko('settings.users.context')), q);
  assert.ok(names('사용자 관리', boss).some(([title]) => title === '사용자 관리'));
  assert.deepEqual(names('참고 허용', boss), [[ko('settings.users.context'), '작업 공간']]);
  // 회사 관리자이지만 앱 관리자가 아니면 사용자 관리는 있고 앱 관리자의 줄은 없어요
  const orgOnly = { ...plain, org: company };
  assert.ok(names('사용자 관리', orgOnly).length && !names('의견', orgOnly).some(([title]) => title === ko('settings.nav.feedback')));
  assert.deepEqual(names('자동 참여', { ...plain, mac: false }), [], 'Mac 이 꺼져 있으면 규칙 줄이 없어요');
  assert.deepEqual(names('방해', { ...plain, push: 'off' }), []);
  assert.deepEqual(names('방해 금지', { ...plain, prefs: { enabled: true, quiet: null } }), [['방해 금지 시간', '폰 알림']], '옛 서버의 폰 알림에는 방해 금지 시간만 있어요');
  assert.ok(!names('계정 삭제', { ...plain, canDelete: false }).length && names('계정 삭제').length);
  assert.ok(!names('별칭', { ...plain, user: { ...plain.user, features: {} } }).length);
});

test('표의 줄 이름은 그 화면이 실제로 쓰는 사전 이름이다(이름이 바뀌거나 줄이 없어지면 여기서 알아요)', () => {
  const src = ['Me', 'ProfileOpen', 'AgentConnections', 'OrgAdmin', 'SetupMac'].map((f) => fs.readFileSync(new URL(`../src/ui/${f}.jsx`, import.meta.url), 'utf8')).join('\n')
    + fs.readFileSync(new URL('../../app/src/lib/profileEdit.js', import.meta.url), 'utf8'); // 공개 스위치의 글(openText)
  for (const page of PAGES) {
    for (const key of [page.title, page.group, ...(page.rows || []).map(([at]) => at)]) {
      assert.notEqual(ko(key), key, key);
      assert.ok(src.includes(`'${key}'`), `${key} 를 쓰는 화면이 없어요`);
    }
  }
});

const draw = async (t, { room = {}, props = {}, user = plain.user } = {}) => {
  const page = await phone(t);
  const went = [];
  const api = async (method, path) => (path === '/api/me/push-prefs' ? { prefs: HOURS } : path === '/api/me/bot' ? { bot: { alias: '' } } : {});
  await page.open(Settings, { tab: true, active: true, room: { ...quietRoom({ api }), accounts: async () => [], health: async () => ({ accountDeletion: true }), ...room }, push: { state: 'registered', permission: 'granted', watch: () => () => {} }, user, org: null, toast() {}, onGo: (...x) => went.push(x), onBack() {}, ...props });
  await page.settle();
  const type = async (value) => { await page.type(page.all('input')[0], value); await page.settle(); };
  const row = (title) => page.all('.nav-row').find((r) => r.querySelector('.nav-title')?.textContent === title);
  return { page, went, type, row };
};

test('찾기 칸은 맨 위에 있고, 치는 동안 결과만 보이며, 누르면 그 줄로 가고 찾던 말은 그대로 남는다', async (t) => {
  const { page, went, type, row } = await draw(t);
  const order = page.all('.search, .profile-card');
  assert.ok(order[0].classList.contains('search'), '프로필보다 위');
  await type('강조색');
  assert.equal(page.all('.profile-card').length, 0);
  assert.deepEqual(page.all('.nav-row').map((r) => [r.querySelector('.nav-title').textContent, r.querySelector('.nav-sub').textContent]), [['강조색', '화면']]);
  await page.on(row('강조색'), 'onClick');
  assert.deepEqual(went, [['settings.display', { at: 'settings.accent.label' }]]);
  assert.equal(page.propsOf(page.all('input')[0]).value, '강조색');
  assert.ok(row('강조색'));
});

test('찾기 시작하면 Mac 에 규칙을 한 번 물어, 폰 사용을 꺼 두었으면 그 줄들이 빠진다', async (t) => {
  const mac = { sid: 's', device: 'Mac', online: true };
  let asked = 0; let answer = async () => ({ aiAutoResume: true });
  const remote = { on() {}, off() {}, mac, macs: [mac], phoneUseOff: false, phoneOff: new Set(), rules: () => { asked += 1; return answer(); } };
  const { page, type, row } = await draw(t, { room: { remote } });
  assert.equal(asked, 0);
  const title = ko('settings.rules.autoResume');
  await type('이어서'); await page.settle();
  assert.ok(row(title));
  await type('이어서 하');
  assert.equal(asked, 1, '치는 동안 또 묻지 않음');
  await type('');
  answer = async () => { throw Object.assign(new Error('꺼 둠'), { code: 'remote_off' }); };
  await type('자동'); await page.settle();
  assert.equal(page.all('.nav-row').filter((r) => r.querySelector('.nav-sub')?.textContent === '작업 공간').length, 0);
  answer = async () => { throw Object.assign(new Error('답 없음'), { code: 'timeout' }); };
  await type(''); await type('자동 조사'); await page.settle();
  assert.equal(asked, 3);
});

test('찾는 동안에만 찾기 칸이 머리줄 아래에 붙어 남는다', async (t) => {
  const { page, type } = await draw(t);
  const on = () => page.all('.settings-search')[0].classList.contains('on');
  assert.equal(on(), false);
  await type('화면');
  assert.equal(on(), true);
  const css = fs.readFileSync(new URL('../src/ui/settingsm.css', import.meta.url), 'utf8');
  assert.match(css, /\.settings-search\.on \{ position: sticky; top: /);
});

test('못 찾으면 한 줄만, 지우면 묶음이 다시 보인다', async (t) => {
  const { page, type } = await draw(t);
  await type('없는설정이름');
  assert.equal(page.all('.settings-none').length, 1);
  assert.equal(page.all('.settings-none')[0].textContent, '검색 결과 없음');
  assert.equal(page.all('.nav-row').length, 0);
  await type('');
  assert.ok(page.all('.profile-card').length);
});

test('로그아웃은 결과에서 눌러도 확인을 먼저 묻는다', async (t) => {
  let out = 0;
  const { page, type, row, went } = await draw(t, { room: { logout: async () => { out += 1; } } });
  await type('로그아웃');
  await page.on(row('로그아웃'), 'onClick');
  await page.settle();
  assert.equal(out, 0);
  assert.deepEqual(went, []);
  assert.match(page.text(), /로그아웃할까요/);
});

test('줄 찾기: 줄·묶음·칸·그림 단추의 이름이 똑같은 곳', async (t) => {
  const page = await phone(t);
  await page.open(DisplayPage, { theme: { mode: 'system', accent: 'blue' }, onTheme() {}, onBack() {} });
  await page.settle();
  const scroll = page.all('.scroll')[0];
  for (const key of PAGES.find((p) => p.go === 'settings.display').rows.map(([at]) => at)) assert.ok(spotOf(scroll, ko(key)), key);
  assert.equal(spotOf(scroll, '없는 줄'), null);
});

test('고른 줄이 있는 화면이 열리면 그 줄로 가서 밝히고, 화면을 닫으면 지운다', async (t) => {
  const page = await phone(t);
  const Screen = ({ at }) => React.createElement('div', null, React.createElement(DisplayPage, { theme: { mode: 'system', accent: 'blue' }, onTheme() {}, onBack() {} }), at ? React.createElement(SettingSpot, { at }) : null);
  await page.open(Screen, { at: 'settings.accent.label' });
  await page.settle();
  const lit = page.all('[data-found]');
  assert.equal(lit.length, 1);
  assert.equal(lit[0].querySelector('.section-title').textContent, '강조색');
  await page.open(Screen, {});
  assert.equal(page.all('[data-found]').length, 0);
});
