// 폰의 처음 설정(ui/Setup.jsx, MobileApp.jsx 연결): 알림 안내 → 프로필·화면·알림·동의, 끝낸 계정은 알림 안내만, 로그인만으로는 권한을 묻지 않음
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ko } from './support/dict.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const withServer = async (fn) => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try { await fn(server); } finally { await server.close(); }
};
const user = { id: 3, name: '나주인', title: '백엔드', tone: 1, photoV: 0 };
const props = (extra = {}) => ({ room: { api: async () => ({ prefs: { enabled: true, scope: 'important', deferToMac: true } }) }, push: { permission: 'prompt', allow: async () => 'granted' }, user, shared: { theme: { mode: 'system', accent: 'blue' } }, setShared: () => {}, onUser: () => {}, onProgress: () => {}, onFinish: () => {}, toast: () => {}, ...extra });

test('새 계정: 알림 안내가 먼저 나오고(왜 필요한지 + [알림 켜기] [나중에]), 이어서 프로필·화면·알림·동의 1/4~4/4', async () => {
  await withServer(async (server) => {
    const Setup = (await server.ssrLoadModule('/src/ui/Setup.jsx')).default;
    const html = (p) => renderToStaticMarkup(React.createElement(Setup, props(p)));
    const push = html({ flow: 'full', step: 'push' });
    assert.match(push, /중요한 것만 알려 드릴게요/);
    assert.match(push, /알림 켜기/);
    assert.match(push, /나중에/);
    assert.match(push, /멘션·질문·판정·답·차례/);
    assert.match(push, /Mac을 사용 중이면 2분 미루기/);
    assert.doesNotMatch(push, /처음 설정 \d\/4/); // 알림 안내에는 진행 막대가 없어요
    const profile = html({ flow: 'full', step: 'profile' });
    assert.match(profile, /처음 설정 1\/4/);
    assert.match(profile, /Mac 앱과 같은 값을 써요/);
    assert.match(profile, /value="나주인"/);
    assert.match(profile, /건너뛰기/);
    const look = html({ flow: 'full', step: 'look' });
    assert.match(look, /처음 설정 2\/4/);
    assert.match(look, /Mac 앱에도 같이 적용돼요/);
    assert.match(look, /aria-label="뒤로"/);
    const notify = html({ flow: 'full', step: 'notify' });
    assert.match(notify, /처음 설정 3\/4/);
    assert.match(notify, /다음/);
    const consent = html({ flow: 'full', step: 'consent' });
    assert.match(consent, /처음 설정 4\/4/);
    assert.match(consent, /에이전트 전송 동의/);
    assert.match(consent, /건너뛰기/);
    assert.match(consent, /시작하기/);
  });
});

test('끝낸 계정이 새 폰에서 로그인하면 알림 안내만(흐름 device 에는 알림 안내 한 단계)', async () => {
  const core = await import('../../app/core/onboarding.mjs');
  assert.deepEqual(core.PHONE_FLOWS.device, ['push']);
  assert.deepEqual(core.PHONE_FLOWS.full, ['push', 'profile', 'look', 'notify', 'consent']);
});

test('MobileApp 연결: 서버 설정을 받은 뒤에만 판단하고, 처음 설정은 앱 위 한 화면이며, 설정 탭에서 다시 볼 수 있음', () => {
  const app = read('src/ui/MobileApp.jsx');
  assert.match(app, /shared\.loaded/); // 서버 설정을 받은 뒤
  assert.match(app, /decideSetup\(\{\s*where: 'phone'/);
  assert.match(app, /permission: pushPerm/);
  assert.match(app, /<Setup /);
  assert.match(app, /replaySetup/);
  assert.match(read('src/ui/Tabs.jsx'), /onReplaySetup=\{c\.replaySetup\}/);
  assert.match(read('src/ui/Me.jsx'), /t\('mobile\.me\.replaySetup'\)/);
  assert.equal(ko('mobile.me.replaySetup'), '처음 설정 다시 보기');
  // 나중에를 누른 폰도 설정 › 폰 알림에서 켤 수 있음(권한을 아직 묻지 않은 상태 ask)
  assert.match(read('src/ui/Me.jsx'), /state === 'ask'[\s\S]{0,260}push\.allow\(\)/);
  // [알림 켜기] 줄은 다른 설정 화면의 단추 줄과 같은 여백(page-actions, 점검 PX-E02: 안전 영역 값만 쓰던 래퍼가 화면 끝까지 닿았어요)
  assert.match(read('src/ui/Me.jsx'), /state === 'ask' \? <div className="page-actions"><Busy className="btn primary wide lg" onClick=\{\(\) => push\.allow\(\)\}/);
  // 로그인만으로는 권한을 묻지 않음: start() 에는 requestPermissions 가 없고 allow() 에만 있음
  const push = read('src/bridge/push.js');
  const start = push.slice(push.indexOf('async start(api)'), push.indexOf('async allow()'));
  assert.doesNotMatch(start, /requestPermissions/);
  assert.match(push.slice(push.indexOf('async allow()')), /requestPermissions/);
});

test('처음 설정 3/4: 아직 권한을 묻지 않은 폰은 [폰 알림 받기]를 켤 때 처음 묻고, 허용했을 때만 켠 채로 둠', () => {
  const setup = read('src/ui/Setup.jsx');
  assert.match(setup, /if \(v && push\?\.permission === 'prompt'\) \{[\s\S]{0,300}push\.allow\(\)[\s\S]{0,400}savePrefs\(\{ enabled: granted \}\)/);
  assert.match(setup, /sub=\{permSub\(t\)\[perm\]\}/); // 권한 상태 글(묻기 전·꺼짐·지원 안 함)
});

test('폰 스위치 크기는 Mac 토글과 같은 36×20(손잡이 16)이고 누를 때 넓어지는 움직임도 같은 크기를 따름', () => {
  const css = read('src/mobile.css');
  assert.match(css, /\.switch, input\.switch \{[^}]*width: 36px;[^}]*height: 20px;/);
  assert.match(css, /\.switch:checked::after \{ transform: translateX\(16px\); \}/);
  const motion = read('src/ui/motion.css');
  assert.match(motion, /\.switch:not\(:disabled\):active::after \{ width: 20px; \}/);
});
