// 따로 받는 폰 화면(로그인·처음 설정·관리자): 받는 동안 기존 시작 화면을 보이고, 고른 이름이 실제 내보내기와 맞고, 받기에 실패해도 앱이 멈추지 않아요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const here = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const withServer = async (fn) => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try { await fn(server); } finally { await server.close(); }
};

test('연결: 로그인·연결 끊김·처음 설정·관리자 화면은 lazyScreen 으로 따로 받고, 시작 화면 부품은 brand.jsx 에', () => {
  const app = read('src/ui/MobileApp.jsx');
  assert.match(app, /const Auth = lazyScreen\(\(\) => import\('\.\/Auth\.jsx'\), \{ where: 'auth', fallback: splash, crash: 'app', first: true \}\);/);
  // 로그인 화면은 첫 그리기 전에 받아 둬요(받는 중에 그리면 React 가 드러내기를 300ms 붙잡아 로그인 화면이 늦게 떠요)
  assert.match(read('src/main.jsx'), /const \{ start, firstScreens \} = await import\('\.\/boot\.jsx'\);\nawait firstScreens\(\);[^\n]*\nstart\(\);/);
  assert.match(read('src/boot.jsx'), /export const firstScreens = \(\) => preloadFirstScreens\(\);/);
  assert.match(read('../app/src/main.jsx'), /await firstScreens\(\);[^\n]*\n  start\(locale\);/);
  assert.match(app, /const Offline = lazyScreen\(\(\) => import\('\.\/Auth\.jsx'\), \{ pick: \(m\) => m\.Offline,/);
  assert.match(app, /const Setup = lazyScreen\(\(\) => import\('\.\/Setup\.jsx'\)/);
  assert.match(app, /import \{ MBrand, MSpin \} from '\.\/brand\.jsx';/);
  assert.doesNotMatch(app, /from '\.\/Auth\.jsx'/, 'Auth.jsx 를 정적으로 부르면 다시 시작 묶음에 들어가요');
  const routes = read('src/ui/routes.jsx');
  assert.match(routes, /const FeedbackAdminPage = lazyScreen\(\(\) => import\('\.\/OrgAdmin\.jsx'\), \{ pick: \(m\) => m\.FeedbackAdminPage/);
  assert.match(routes, /const UsersAdminPage = lazyScreen\(\(\) => import\('\.\/OrgAdmin\.jsx'\), \{ pick: \(m\) => m\.UsersAdminPage/);
  for (const f of ['src/ui/Setup.jsx', 'src/ui/OrgHome.jsx']) assert.doesNotMatch(read(f), /from '\.\/Auth\.jsx'/, f);
});

test('고른 이름이 실제 내보내기와 맞고, Auth.jsx 는 예전 이름(MBrand·MSpin)도 그대로 내보내요', async () => {
  await withServer(async (server) => {
    const auth = await server.ssrLoadModule('/src/ui/Auth.jsx');
    assert.equal(typeof auth.default, 'function');
    assert.equal(typeof auth.Offline, 'function');
    const brand = await server.ssrLoadModule('/src/ui/brand.jsx');
    assert.equal(auth.MBrand, brand.MBrand);
    assert.equal(auth.MSpin, brand.MSpin);
    const admin = await server.ssrLoadModule('/src/ui/OrgAdmin.jsx');
    assert.equal(typeof admin.FeedbackAdminPage, 'function');
    assert.equal(typeof admin.UsersAdminPage, 'function');
    assert.equal(typeof (await server.ssrLoadModule('/src/ui/Setup.jsx')).default, 'function');
  });
});

test('받는 동안은 기존 시작 화면(m-splash), 받기에 실패하면 오류 경계(앱 전체 안내)로 가고, 다시 시도하면 다시 받아요', async () => {
  await withServer(async (server) => {
    const { lazyScreen } = await server.ssrLoadModule('/@fs' + new URL('../../app/src/lib/lazyScreen.jsx', import.meta.url).pathname);
    const splash = React.createElement('main', { className: 'm-splash' });
    let tries = 0;
    const Screen = lazyScreen(() => (++tries === 1 ? Promise.reject(new Error('chunk')) : Promise.resolve({ default: () => React.createElement('p', null, 'ok') })), { where: 'auth', fallback: splash, crash: 'app' });
    assert.match(renderToStaticMarkup(React.createElement(Screen)), /m-splash/, '받기 전에는 시작 화면');
    const boundary = Screen({});
    assert.equal(boundary.props.fallback, 'app', '로그인처럼 화면 전체인 곳은 실패하면 앱 전체 안내(흰 화면 아님)');
    const inner = boundary.props.children.props.children;
    let thrown;
    try { inner.type(inner.props); } catch (e) { thrown = e; }
    await thrown;
    assert.throws(() => inner.type(inner.props), /chunk/, '실패는 오류 경계로');
    try { inner.type(inner.props); } catch (e) { thrown = e; }
    await thrown;
    assert.match(renderToStaticMarkup(inner.type(inner.props)), /<p>ok<\/p>/, '다시 시도하면 다시 받아서 그려요');
    assert.equal(tries, 2);
  });
});

test('설정·채널 설정·묻기처럼 눌러야 열리는 화면은 첫 묶음에 들어가지 않고, 받는 동안에도 화면 틀이 있어요', async () => {
  const root = new URL('..', import.meta.url).pathname;
  const alias = { '@core/': join(root, '../app/core/'), '@app/': join(root, '../app/src/') };
  const first = new Set();
  const walk = (file) => {
    if (first.has(file)) return;
    first.add(file);
    if (!/\.(jsx?|mjs)$/.test(file)) return;
    for (const m of readFileSync(file, 'utf8').matchAll(/^(?:import|export)\s(?:[^'"]*?\sfrom\s+)?'((?:\.{1,2}|@core|@app)\/[^'?]+)'/gm)) {
      const a = Object.keys(alias).find((k) => m[1].startsWith(k));
      walk(a ? join(alias[a], m[1].slice(a.length)) : resolve(dirname(file), m[1]));
    }
  };
  walk(join(root, 'src/boot.jsx'));
  const has = (p) => first.has(join(root, p));
  assert.ok(has('src/ui/MobileApp.jsx') && has('src/ui/RoomScreen.jsx') && has('src/ui/Tabs.jsx'), '첫 묶음을 따라가지 못했어요');
  for (const f of ['Me', 'RoomSettings', 'BrowseChannels', 'Ask', 'BotMemory', 'AgentConnections', 'SetupMac', 'OrgAdmin', 'Setup', 'Auth']) assert.ok(!has(`src/ui/${f}.jsx`), `${f}.jsx 가 첫 묶음에 들어갔어요`);
  // 모양은 처음에 정한 차례로 받아요(나중에 받으면 차례가 뒤로 밀려 먼저 그린 화면이 바뀔 수 있음)
  for (const f of ['aiConsentSettings', 'reportsBlocks', 'setupm', 'setupMac', 'orgAdmin', 'settingsAccount', 'settingsFinal', 'stageRows', 'roomSettings', 'ask', 'botMemory']) assert.ok(has(`src/ui/${f}.css`), `${f}.css`);
  await withServer(async (server) => {
    const { ROUTES } = await server.ssrLoadModule('/src/ui/routes.jsx');
    const c = { room: {}, user: { features: {} }, rooms: [], counts: {}, toast() {}, back() {}, go() {}, showTab() {}, setUser() {}, setShared() {} };
    for (const name of ['settings.account', 'settings.password', 'settings.mac', 'settings.mac.how', 'settings.agents', 'settings.botMemory', 'org', 'roomSettings', 'browseChannels', 'ask', 'botMemory.room']) {
      assert.match(renderToStaticMarkup(ROUTES[name]({ question: 'q', roomId: 1 }, c)), /<div class="screen" aria-busy="true"><\/div>/, name);
    }
  });
});
