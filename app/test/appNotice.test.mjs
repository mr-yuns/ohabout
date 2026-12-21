// 앱 맨 위 안내 띠 하나(2026-12-15 소유자 결정): 연결 끊김·새로고침 실패를 화면마다 붉은 글 + [다시 시도]로 두지 않고
// 앱 맨 위 띠 한 곳에 한 줄 + ↻ 아이콘으로 알려요. lib/appNotice.js(상태)·components/AppNotice.jsx(띠)를 Mac·폰이 함께 써요.
// 알림 줄(토스트)은 가운데 위로 옮겼고(ui/toast.css), 입력칸의 연결 끊김 문구는 없앴어요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { clearFail, connText, currentFail, noticeOf, reportFail, resetFails, retryFails, subscribeFails } from '../src/lib/appNotice.js';
import { composerWarnings } from '../src/lib/sendBlock.js';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const app = (p) => read(`src/${p}`);
const mobile = (p) => read(`../mobile/src/${p}`);
const noComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

test('상태: 실패를 올리고 내리며, 가장 나중 것이 띠에 보이고, 바뀌지 않으면 같은 값', () => {
  resetFails();
  let pings = 0;
  const off = subscribeFails(() => { pings += 1; });
  assert.equal(currentFail(), null);
  const a = {};
  const b = {};
  reportFail(a, { text: '채널 목록을 불러오지 못했어요.' });
  reportFail(b, { text: '' });
  assert.deepEqual(currentFail(), { text: '', count: 2 }, '가장 나중에 생긴 실패(글이 없으면 띠가 기본 글)');
  assert.equal(currentFail(), currentFail(), '바뀌지 않는 동안 같은 값(useSyncExternalStore)');
  const before = pings;
  reportFail(a, { text: '채널 목록을 불러오지 못했어요.' });
  assert.equal(pings, before, '같은 글로 다시 올리면 다시 그리지 않음');
  clearFail(b);
  assert.deepEqual(currentFail(), { text: '채널 목록을 불러오지 못했어요.', count: 1 });
  clearFail(a);
  assert.equal(currentFail(), null, '다음에 성공하면 띠가 사라짐');
  off();
});

test('상태: ↻ 는 실패한 것을 모두 다시 읽고, 하나가 던져도 나머지는 읽음', async () => {
  resetFails();
  const calls = [];
  reportFail('x', { retry: () => { calls.push('x'); throw new Error('boom'); } });
  reportFail('y', { retry: async () => { calls.push('y'); } });
  reportFail('z', {});
  const out = await retryFails();
  assert.deepEqual(calls, ['x', 'y']);
  assert.deepEqual(out.map((r) => r.status), ['rejected', 'fulfilled']);
  resetFails();
});

test('띠 고르기: 끊김이 새로고침 실패보다 앞서고, 오래 끊기면 까닭 한 줄(warn)', () => {
  const fail = { text: '목록을 불러오지 못했어요.', count: 1 };
  assert.equal(noticeOf({}), null);
  assert.deepEqual(noticeOf({ fail }), { kind: 'fail', tone: 'warn', text: '목록을 불러오지 못했어요.' });
  assert.deepEqual(noticeOf({ conn: 'soft', note: 'x', fail }), { kind: 'conn', tone: 'soft', text: '' }, '잠깐 끊김: 기본 글(다시 연결하는 중)');
  assert.deepEqual(noticeOf({ conn: 'long', note: '서버에 닿지 않아요. 네트워크를 확인해 주세요.', fail }), { kind: 'conn', tone: 'warn', text: '서버에 닿지 않아요. 네트워크를 확인해 주세요.' });
});

test('끊김 까닭: 한 줄 글, 모르는 까닭은 "끊겼어요"', () => {
  assert.equal(connText({ status: 'connecting' }), '서버에 연결하는 중이에요.');
  assert.equal(connText({ reason: 'offline' }), '서버에 닿지 않아요. 네트워크를 확인해 주세요.');
  assert.equal(connText({ reason: 'whatever' }), '서버와 연결이 끊겼어요. 다시 연결하고 있어요.');
  for (const reason of ['limited', 'busy', 'timeout', 'unavailable', 'offline', 'lost']) {
    const line = connText({ reason });
    assert.ok(line.length <= 40, `${reason}: 띠 한 줄에 들어가는 길이(${line.length})`);
    assert.doesNotMatch(line, /자동으로 다시 시도/, '긴 덧붙임 없이');
  }
});

// ---------- 띠 그리기
const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-notice-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');

test('띠: 한 줄 글 + \'↻ 새로고침\' 한 단추(btn sm, 아이콘과 글자가 함께 눌림, 2026-12-21 소유자)', async () => {
  const out = path.join(dir, 'notice.mjs');
  await build({ entryPoints: [new URL('../src/components/AppNotice.jsx', import.meta.url).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty' } });
  const { default: AppNotice } = await import(pathToFileURL(out).href);
  const draw = (notice) => renderToStaticMarkup(React.createElement(AppNotice, { notice, onRefresh: () => {}, icon: React.createElement('svg') }));
  assert.equal(draw(null), '');
  const fail = draw({ kind: 'fail', tone: 'warn', text: '' });
  assert.match(fail, /^<div id="app-notice" class="app-notice warn" data-kind="fail" role="status"><span class="app-notice-text" title="새로고침하지 못했어요\.">새로고침하지 못했어요\.<\/span><button type="button" class="app-notice-refresh btn sm"><i class="app-notice-icon" aria-hidden="true"><svg><\/svg><\/i>새로고침<\/button><\/div>$/);
  assert.doesNotMatch(fail, /다시 시도|다시 연결|role="alert"/);
  assert.match(draw({ kind: 'conn', tone: 'soft', text: '' }), /app-notice soft" data-kind="conn".*서버와 연결이 끊겼어요\. 다시 연결하고 있어요\./);
});

test('띠 자리: Mac 은 위 막대 바로 아래 하나(모든 칸 위), 폰은 .app 맨 위(Nav 앞), ↻ 는 당긴 것처럼 새로 읽고 끊겼으면 다시 연결', () => {
  const mac = app('App.jsx');
  const top = mac.indexOf('<TopBar ');
  const band = mac.indexOf('<AppNotice notice={appNotice} onRefresh={noticeRefresh} icon={<Icon.Refresh size={13} />} />');
  assert.ok(top > 0 && band > top && band < mac.indexOf('<Rail ', top), '위 막대 바로 다음, 막대·목록·칸보다 앞');
  assert.match(mac, /const noticeRefresh = [\s\S]{0,600}refreshVisibleJobs\(\{ reveal: true \}\)[\s\S]{0,600}retryFails\(\)[\s\S]{0,300}reconnect\(\)/);
  assert.doesNotMatch(mac, /ConnStrip|connNote=|onReconnect=/, '화면마다 따로 두던 연결 띠 없음');
  assert.equal(fs.existsSync(new URL('../src/components/ConnStrip.jsx', import.meta.url)), false);
  const phone = mobile('ui/MobileApp.jsx');
  assert.match(phone, /<AppNotice notice=\{appNotice\} onRefresh=\{noticeRefresh\} icon=\{<Icon\.Refresh size=\{16\} \/>\} \/>/);
  assert.match(phone, /refreshVisibleJobs\(\{ reveal: true \}\)[\s\S]{0,400}retryFails\(\)[\s\S]{0,300}reconnectNow/);
  assert.doesNotMatch(phone, /conn-strip/);
  const shell = noComments(app('shell.css'));
  assert.match(shell, /:root:has\(\.app-notice\) \{ --note-h: 44px; \}/);
  assert.match(shell, /\.app > \.app-notice \{ position: fixed; z-index: 55; top: var\(--top-h\);/, '창(z 50) 위에서도 보임');
  const phoneCss = noComments(mobile('mobile.css'));
  assert.match(phoneCss, /:root:has\(\.app > \.app-notice\) \{ --note-h: 40px; \}/);
  assert.doesNotMatch(phoneCss + shell + noComments(app('styles.css')), /\.conn-strip/);
});

test('화면 안 실패 줄 없음: 홈·알림·채널/DM 목록·서비스 봇 목록·폰 화면은 안내 띠(useScreenFail) + 중립 빈 줄', () => {
  const side = app('components/Sidebar.jsx');
  assert.doesNotMatch(side, /common\.retry|role="alert"/);
  assert.match(side, /misc\.notice\.notLoaded/);
  assert.match(app('App.jsx'), /useScreenFail\(roomsLoad === 'failed' && !rooms\.length \? tNow\('nav\.list\.failed'\) : '', \(\) => retryRooms\(\)\)/);
  const board = app('components/HomeBoard.jsx');
  assert.doesNotMatch(board, /ErrorLine|onRetryRooms/);
  const alerts = app('components/AlertsList.jsx');
  assert.doesNotMatch(alerts, /ErrorLine/);
  assert.match(alerts, /useScreenFail\(turnError, onTurnRetry\)/);
  const svc = app('components/ServiceBots.jsx');
  assert.doesNotMatch(svc, /common\.retry/);
  assert.match(svc, /useScreenFail\(svc\.error \?/);
  const parts = mobile('ui/parts.jsx');
  assert.match(parts, /export function ErrorState\(\{ text, onRetry \}\) \{\s*useScreenFail\(text \|\| true, onRetry\);\s*return <LoadFailed \/>;/);
  assert.doesNotMatch(mobile('ui/Chats.jsx'), /ErrorLine|ErrorState/);
  // 목록 끝 '더 불러오지 못함'(방 목록·접속자 목록, Mac·폰): 중립 한 줄만, 다시 받기는 띠 ↻(2026-12-21 소유자: 글자 다시 받기 단추 없이 아이콘)
  for (const src of [app('components/Rail.jsx'), mobile('ui/OnlinePeople.jsx'), side, mobile('ui/Chats.jsx')]) assert.doesNotMatch(src, /common\.retry/);
  assert.match(app('App.jsx'), /useScreenFail\(roomsPage\.partial && roomsPage\.failed \? tNow\('nav\.list\.moreFailed'\)/);
  // 접속자 목록은 창·시트가 열려 있을 때만 띠에 올려요(닫으면 띠도 내려요, Mac·폰 같음)
  assert.match(app('components/Rail.jsx'), /useScreenFail\(anchor && !offline && moreFailed \? t\('nav\.rail\.onlineMoreFailed'\) : '', onRefresh\)/);
  assert.doesNotMatch(app('App.jsx'), /spaceOnline\.moreFailed \? tNow/);
  assert.match(mobile('ui/OnlinePeople.jsx'), /useScreenFail\(open && !offline && feed\.moreFailed \? t\('nav\.rail\.onlineMoreFailed'\)/);
  // 폰 방 목록 다음 쪽: 띠 ↻ 는 첫 쪽부터 다시(Mac 과 같음, 이미 다시 받는 중이면 겹쳐 부르지 않음)
  assert.match(mobile('ui/MobileApp.jsx'), /useScreenFail\(roomsPage\.partial && roomsPage\.failed \? tNow\('nav\.list\.moreFailed'\) : '', \(\) => \(roomFeed\.current\?\.resetting \? null : loadList\(true\)\)\)/);
  // 구성원 칸 다음 쪽(Mac 정보 칸·폰 방 정보 시트): 끝 중립 한 줄 + 띠, ↻ 는 그 다음 쪽을 다시(폰은 시트의 구성원 쪽이 열려 있을 때만)
  assert.match(app('components/InfoPanel.jsx'), /useScreenFail\(pages\?\.failed \? t\('room\.members\.moreFailed'\) : '', \(\) => pages\?\.more\(\)\)/);
  assert.match(mobile('ui/RoomDetails.jsx'), /useScreenFail\(open && page === 'members' && pages\?\.failed \? t\('room\.members\.moreFailed'\) : '', \(\) => pageRef\.current\?\.more\(\)\)/);
  // 열쇠 맞추기 멈춤(보안 검토 LOW-C, Mac·폰 같음): 띠 하나, ↻ 는 다시 맞추기. '그래도 계속' 단추 없음
  assert.match(app('App.jsx'), /useScreenFail\(keysHeld \? tNow\('core\.e2ee\.syncHeld'\) : '', \(\) => window\.room\.keyResync\?\.\(\)\)/);
  assert.match(mobile('ui/MobileApp.jsx'), /useScreenFail\(keysHeld \? tNow\('core\.e2ee\.syncHeld'\) : '', \(\) => room\.keyResync\?\.\(\)\)/);
  assert.match(app('App.jsx'), /window\.room\.onKeyHeld\?\.\(\(on\) => setKeysHeld\(!!on\)\)/, 'Mac: 본체의 keys:held 를 받아 띠를 올리고 내림');
  assert.match(mobile('ui/MobileApp.jsx'), /room\.on\('keys-held', onHeld\)/, '폰: 세션의 keys-held 를 받아 띠를 올리고 내림');
});

test('입력칸: 연결이 끊겨도 입력칸에는 알리지 않음(띠가 알림), 보내기·줄 세우기는 그대로', () => {
  assert.deepEqual(composerWarnings({ connected: false }), []);
  const over = composerWarnings({ connected: false, over: true, length: 5000, limit: 4000 });
  assert.equal(over.length, 1, '글자 수 초과는 끊겨 있어도 그대로 알림');
  assert.match(over[0], /4,000/);
  assert.doesNotMatch(app('components/Composer.jsx'), /composer\.ph\.offline/);
  assert.match(app('components/Composer.jsx'), /offlineQueue \? <Icon\.Clock size=\{15\} \/>/, '끊긴 동안 줄 세우기 단추는 그대로');
  const phone = mobile('ui/Composer.jsx');
  assert.doesNotMatch(phone, /composer-offline|composer\.ph\.offline|misc\.send\.offline/);
  assert.match(phone, /const canSend = !busy && !offline/, '끊긴 동안 보내기를 막는 것은 그대로');
});

test('알림 줄(토스트): Mac·폰 같은 모양으로 가운데 위, 띠·위 막대 아래, 내려오며 나타나고 움직임 줄이기를 따름', () => {
  const css = noComments(app('ui/toast.css'));
  assert.match(css, /\.toast \{[^}]*position: fixed;[^}]*top: var\(--toast-top/);
  assert.match(css, /left: 50%;[^}]*transform: translateX\(-50%\)|translate: -50% 0/);
  assert.match(css, /box-shadow:/);
  assert.match(css, /@keyframes toast-down/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(noComments(app('shell.css')), /--toast-top: calc\(var\(--top-h\) \+ var\(--note-h\) \+ 4px\)/, 'Mac: 위 막대와 띠 아래');
  assert.match(noComments(mobile('mobile.css')), /--toast-top: calc\(var\(--top\) \+ var\(--note-h\) \+ var\(--bar-row\) \+ var\(--sp-2\)\)/, '폰: 상태 막대·띠·머리 줄 아래');
  assert.match(app('main.jsx'), /import '\.\/ui\/toast\.css';/);
  assert.match(mobile('main.jsx'), /import '@app\/ui\/toast\.css';/);
  assert.doesNotMatch(noComments(app('styles.css')), /\.toast \{[^}]*bottom:/, '예전 아래쪽 알림 줄 없음');
  assert.match(app('App.jsx'), /<span className="toast-icon"/);
});
