// 앱 맨 위 안내 띠 하나: 서버와 끊김처럼 앱 전체의 일만 한 줄로 알려요(단추 없음, 스스로 다시 붙음). 화면·목록을 못 읽은 것은 그 자리에서(2026-12-23 소유자 결정 D-23). lib/appNotice.js(상태)·components/AppNotice.jsx(띠)를 Mac·폰이 함께 써요.
// 알림 줄(토스트)은 가운데 위로 옮겼고(ui/toast.css), 입력칸의 연결 끊김 문구는 없앴어요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { AGAIN_MS, clearFail, connText, currentFail, noteConn, notePullFail, noticeOf, onPullFail, reportFail, resetFails, retryFails, subscribeFails } from '../src/lib/appNotice.js';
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
  assert.deepEqual(noticeOf({ conn: 'long', note: '인터넷 연결을 확인해 주세요.', fail }), { kind: 'conn', tone: 'warn', text: '인터넷 연결을 확인해 주세요.' });
});

test('끊김 까닭: 한 문장만(D-24), 모르는 까닭은 "다시 연결하고 있어요", 서버 쪽 까닭 셋은 사람이 할 일이 없어 한 가지 글', () => {
  assert.equal(connText({ status: 'connecting' }), '연결하고 있어요.');
  assert.equal(connText({ reason: 'offline' }), '인터넷 연결을 확인해 주세요.');
  assert.equal(connText({ reason: 'whatever' }), '다시 연결하고 있어요.');
  assert.equal(connText({ reason: 'busy' }), connText({ reason: 'unavailable' }));
  assert.equal(connText({ reason: 'timeout' }), connText({ reason: 'unavailable' }));
  for (const reason of ['limited', 'busy', 'timeout', 'unavailable', 'offline', 'lost']) {
    const line = connText({ reason });
    assert.ok(line.length <= 30, `${reason}: 띠 한 줄에 들어가는 길이(${line.length})`);
    assert.equal(line.split('.').length, 2, `${reason}: 한 문장`);
    assert.doesNotMatch(line, /자동으로 다시 시도/, '긴 덧붙임 없이');
  }
});

// ---------- 띠 그리기
const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-notice-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');

test('띠: 끊김은 한 줄 글만(단추 없음), 화면 전체에 걸린 실패는 글자 단추 [다시 시도] 하나(2026-12-23, 그림과 글자를 함께 쓰지 않음)', async () => {
  const out = path.join(dir, 'notice.mjs');
  await build({ entryPoints: [new URL('../src/components/AppNotice.jsx', import.meta.url).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty' } });
  const { default: AppNotice } = await import(pathToFileURL(out).href);
  const draw = (notice) => renderToStaticMarkup(React.createElement(AppNotice, { notice, onRefresh: () => {} }));
  assert.equal(draw(null), '');
  const fail = draw({ kind: 'fail', tone: 'warn', text: '' });
  assert.match(fail, /^<div id="app-notice" class="app-notice warn" data-kind="fail" role="status"><span class="app-notice-text" title="새로고침하지 못했어요\.">새로고침하지 못했어요\.<\/span><button type="button" class="app-notice-refresh btn sm retry-btn"><span class="retry-label">다시 시도<\/span><\/button><\/div>$/);
  assert.doesNotMatch(fail, /<svg|role="alert"/);
  const conn = draw({ kind: 'conn', tone: 'soft', text: '' });
  assert.match(conn, /app-notice soft" data-kind="conn".*>다시 연결하고 있어요\.</);
  assert.doesNotMatch(conn, /<button/, '앱이 스스로 다시 붙으니 단추 없음');
});

test('띠 자리: Mac 은 위쪽 가운데 알약 하나(화면을 밀지 않음), 폰은 .app 맨 위(Nav 앞), [다시 시도]는 당긴 것처럼 새로 읽음, 끊겼을 때 당기기·⌘R 은 바로 다시 연결', () => {
  const mac = app('App.jsx');
  const top = mac.indexOf('<TopBar ');
  const band = mac.indexOf('<AppNotice notice={appNotice} onRefresh={noticeRefresh} />');
  assert.ok(top > 0 && band > top && band < mac.indexOf('<Rail ', top), '위 막대 바로 다음, 막대·목록·칸보다 앞');
  assert.match(mac, /const noticeRefresh = [\s\S]{0,600}refreshVisibleJobs\(\{ reveal: true \}\)[\s\S]{0,600}retryFails\(\)/);
  assert.match(app('lib/usePullRefresh.js'), /if \(!o\?\.silent\) reconnectIfDown\(\);/, '사람이 당기거나 ⌘R 을 누르면 기다리지 않고 바로 다시 붙음');
  assert.match(mobile('ui/parts.jsx'), /reconnectIfDown\(\);\n\s*try \{ await onRefresh/);
  assert.doesNotMatch(mac, /ConnStrip|connNote=|onReconnect=/, '화면마다 따로 두던 연결 띠 없음');
  assert.equal(fs.existsSync(new URL('../src/components/ConnStrip.jsx', import.meta.url)), false);
  const phone = mobile('ui/MobileApp.jsx');
  assert.match(phone, /<AppNotice notice=\{appNotice\} onRefresh=\{noticeRefresh\} \/>/);
  assert.match(phone, /refreshVisibleJobs\(\{ reveal: true \}\)[\s\S]{0,400}retryFails\(\)/);
  assert.doesNotMatch(phone, /conn-strip/);
  const shell = noComments(app('shell.css'));
  assert.match(shell, /:root:has\(\.app-notice\) \{ --note-h: 40px; \}/);
  assert.match(shell, /:is\(\.app, \.auth\.au-shell\) > \.app-notice \{ position: fixed; z-index: 55; top: var\(--note-top\); left: var\(--note-l\); right: var\(--note-r\); margin-inline: var\(--note-m\); width: max-content;/, '창(z 50) 위에서도 보이는 알약');
  // 탭 이름·공지를 가리지 않게(2026-12-28): 위 막대가 있으면 검색 칸 안, 별도 창은 알약 한 줄만큼 내려가요
  assert.match(shell, /:root \{ --note-h: 0px; --note-top: 15px; --note-l: anchor\(--tb-cmd left, 0px\); --note-r: calc\(anchor\(--tb-cmd right, 0px\) \+ 66px\); --note-m: auto 0;/);
  assert.match(shell, /\.tb-cmd \{ anchor-name: --tb-cmd; \}/);
  assert.match(shell, /\.app\.popout \{ isolation: isolate; [^}]*padding-top: calc\(var\(--gap-card\) \+ 1px \+ var\(--note-h\)\); \}/);
  // 잠깐 끊겨도 화면이 내려가지 않게: 안내 높이(--note-h)를 쓰는 것은 알림 줄 자리와 창이 시작하는 자리뿐
  for (const f of ['shell.css', 'workspace-layout.css', 'settingsPage.css', 'styles.css']) for (const m of noComments(app(f)).matchAll(/([^{};]+):[^{};]*var\(--note-h/g)) assert.match(`${f} ${m[1].trim()}`, /--toast-top$|padding-top$|shell\.css inset$/);
  const phoneCss = noComments(mobile('mobile.css'));
  assert.match(phoneCss, /:root:has\(\.app > \.app-notice\) \{ --note-h: 40px; \}/);
  assert.doesNotMatch(phoneCss + shell + noComments(app('styles.css')), /\.conn-strip/);
});

// 못 읽은 자리가 스스로 조용히 다시 읽기. 채널을 누른 순간만 서버 오류가 나고 곧 돌아왔는데 실패 글이 그대로 남던 일(2026-12-23)
const quiet = (t, doc = { hidden: false }) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(Math, 'random', () => 0.5); // 사이를 흩뜨리지 않고(×1) 재요
  const had = globalThis.document;
  globalThis.document = doc;
  resetFails();
  t.after(() => { resetFails(); if (had === undefined) delete globalThis.document; else globalThis.document = had; });
  return async (ms) => { t.mock.timers.tick(ms); for (let i = 0; i < 6; i += 1) await Promise.resolve(); };
};

test('조용히 다시 읽기: 10초 → 30초 → 1분마다, 띠도 알림도 없이. 자리가 사라지면(읽음) 멈춤', async (t) => {
  const after = quiet(t);
  const toasts = [];
  t.after(onPullFail(() => toasts.push(1)));
  const spot = {}; let reads = 0;
  const read = async () => { reads += 1; }; // LoadFail·FailRow 의 onRetry: 실패해도 던지지 않고 자리를 그대로 둠
  reportFail(spot, { retry: read, again: read, spot: true });
  await after(AGAIN_MS[0] - 1); assert.equal(reads, 0);
  await after(1); assert.equal(reads, 1);
  await after(AGAIN_MS[1]); assert.equal(reads, 2);
  await after(AGAIN_MS[2]); await after(AGAIN_MS[2]); assert.equal(reads, 4, '그 뒤로는 1분마다');
  assert.equal(currentFail(), null, '제자리에서 알리는 것은 띠에 올리지 않음');
  assert.deepEqual(toasts, []);
  clearFail(spot); // 읽어서 자리가 사라짐
  await after(600_000); assert.equal(reads, 4);
});

test('조용히 다시 읽기: 실패 글만 바뀌면 횟수를 이어 가요(5분에 30번 읽던 일), 다시 읽는 중에 글이 바뀌어도 겹쳐 읽지 않음', async (t) => {
  const after = quiet(t);
  const key = {}; let reads = 0; let n = 0;
  const report = () => reportFail(key, { again: async () => { reads += 1; report(); return false; }, text: `까닭 ${n += 1}` });
  report();
  for (let i = 0; i < 300; i += 1) await after(1000);
  assert.equal(reads, 6, '10초, 40초, 그 뒤 1분마다(100·160·220·280초)');
  assert.equal(currentFail().text, `까닭 ${n}`, '띠의 글은 새 까닭으로');
});

test('조용히 다시 읽기: 앱이 뒤에 있거나 끊긴 동안은 읽지 않음, 다시 붙으면 바로 한 번', async (t) => {
  const doc = { hidden: true };
  const after = quiet(t, doc);
  const key = {}; let reads = 0;
  const read = async () => { reads += 1; };
  reportFail(key, { retry: read, again: read, spot: true });
  await after(200_000); assert.equal(reads, 0, '뒤에 있음');
  doc.hidden = false;
  noteConn(false);
  await after(200_000); assert.equal(reads, 0, '끊김(띠가 알림)');
  noteConn(true);
  await after(0); assert.equal(reads, 1, '다시 붙으면 기다리지 않음');
});

test('보이던 것이 그대로 있는 목록: 스스로 두 번 더 읽어 보고도 안 될 때만 말함(D-24), 그동안 사람이 당긴 것은 바로 답함', async (t) => {
  resetFails();
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  t.mock.method(Math, 'random', () => 0.5);
  const flush = () => new Promise((r) => { setImmediate(r); });
  let reads = 0;
  let said = 0;
  const row = {};
  reportFail(row, { retry: () => { reads += 1; }, again: () => { reads += 1; }, spot: true, late: () => { said += 1; } });
  t.mock.timers.tick(AGAIN_MS[0]); await flush(); t.mock.timers.tick(100);
  assert.deepEqual([reads, said], [1, 0], '한 번 더 읽고 안 됐어도 아직 말하지 않음');
  const pulls = [];
  const off = onPullFail(() => pulls.push(1));
  notePullFail(Date.now() + 10_000);
  assert.equal(pulls.length, 1, '아직 말하지 않은 자리는 "이미 알렸다"로 세지 않아, 사람이 당긴 것의 답은 빠지지 않음');
  off();
  t.mock.timers.tick(AGAIN_MS[1]); await flush();
  assert.equal(said, 0, '읽어서 자리가 사라질 틈을 둠(글이 번쩍 보였다 사라지지 않게)');
  t.mock.timers.tick(100);
  assert.deepEqual([reads, said], [2, 1], '두 번째도 안 되면 한 줄로 말함');
  t.mock.timers.tick(AGAIN_MS[2]); await flush(); t.mock.timers.tick(100);
  assert.deepEqual([reads, said], [3, 1], '말한 뒤에도 계속 조용히 읽고, 다시 말하지 않음');
  clearFail(row);
  // 두 번째에 읽혀 자리가 사라지면 끝까지 말하지 않음
  const ok = {};
  reportFail(ok, { again: () => { if (++reads === 5) clearFail(ok); }, spot: true, late: () => { said += 1; } });
  t.mock.timers.tick(AGAIN_MS[0]); await flush(); t.mock.timers.tick(AGAIN_MS[1]); await flush(); t.mock.timers.tick(200);
  assert.deepEqual([reads, said], [5, 1]);
  resetFails();
});

test('당기기 실패의 알림 줄: 보이는 화면이 이미 말하고 있으면 겹치지 않고, 뒤에 깔린 화면의 실패는 세지 않음', (t) => {
  let shown = true;
  quiet(t, { hidden: false, querySelectorAll: () => [{ closest: () => (shown ? null : {}) }] });
  let toasts = 0;
  t.after(onPullFail(() => { toasts += 1; }));
  reportFail({}, { retry() {}, spot: true });
  notePullFail(10_000); assert.equal(toasts, 0);
  shown = false;
  notePullFail(20_000); assert.equal(toasts, 1);
  notePullFail(20_500); assert.equal(toasts, 1, '여러 칸을 한꺼번에 읽다 실패해도 한 번');
});

test('채널을 못 열었을 때(Mac·폰): 그 자리 가운데 하나로 알리고 조용히 다시 읽음, 같은 실패를 띠·빨간 알림으로 또 말하지 않음', () => {
  const src = app('App.jsx');
  assert.match(src, /<RoomSkeleton [^\n]*onRetry=\{\(\) => reopenRoom\(/);
  assert.match(app('components/Room.jsx') + src, /<LoadFail [^\n]*onRetry=\{onRetry\}/);
  assert.doesNotMatch(src, /useScreenFail\(roomFailText/);
  assert.match(mobile('ui/RoomScreen.jsx'), /<ErrorState [^\n]*onRetry=\{/);
  assert.doesNotMatch(mobile('ui/RoomScreen.jsx'), /useScreenFail/);
});

test('화면 하나에 실패를 알리는 곳 하나: 목록·칸은 그 자리에서(LoadFail·FailRow·MoreRow), 띠는 앱 전체의 일만', () => {
  // 보일 것이 없으면 가운데, 있으면 한 줄. 옛 붉은 줄(ErrorLine)로 되돌아가지 않음
  for (const src of [app('components/Sidebar.jsx'), app('components/AlertsList.jsx'), mobile('ui/Chats.jsx')]) {
    assert.match(src, /<LoadFail\b/);
    assert.doesNotMatch(src, /ErrorLine|common\.retry|role="alert"/);
  }
  for (const src of [app('components/HomeBoard.jsx'), app('components/AlertsList.jsx'), app('components/ServiceBots.jsx'), mobile('ui/Chats.jsx')]) assert.match(src, /<FailRow\b/);
  assert.doesNotMatch(app('components/HomeBoard.jsx') + app('components/ServiceBots.jsx'), /ErrorLine|common\.retry/);
  const parts = mobile('ui/parts.jsx');
  assert.match(parts, /export function ErrorState\(\{ error = null, onRetry \}\) \{[\s\S]{0,400}return <LoadFail className="whole" /);
  assert.doesNotMatch(parts, /LoadFailed|useScreenFail/, '같은 실패를 띠와 화면에서 두 번 알리지 않음');
  // 목록의 다음 쪽(방 목록·접속자·구성원, Mac·폰): 목록 끝 한 줄. 누르면 처음부터가 아니라 그 쪽만 이어 받음
  for (const [name, src] of [['Rail', app('components/Rail.jsx')], ['Sidebar', app('components/Sidebar.jsx')], ['InfoPanel', app('components/InfoPanel.jsx')], ['Chats', mobile('ui/Chats.jsx')], ['OnlinePeople', mobile('ui/OnlinePeople.jsx')], ['RoomMembers', mobile('ui/RoomMembers.jsx')]]) {
    assert.match(src, /<MoreRow\b[^\n]*\bfailed=\{[^\n]*\bonMore=\{/, name);
    assert.doesNotMatch(src, /useScreenFail/, name);
  }
  // 열쇠 맞추기 멈춤(보안 검토 LOW-C, Mac·폰 같음): 띠 하나, [다시 시도]는 다시 맞추기. '그래도 계속' 단추 없음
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
  assert.match(app('components/Composer.jsx'), /canSend && offlineQueue \? ' queued' : ''/, '끊긴 동안에도 줄 세워 보내요(그림은 같은 화살표, 흐린 모양)');
  const phone = mobile('ui/Composer.jsx');
  assert.doesNotMatch(phone, /composer-offline|composer\.ph\.offline|misc\.send\.offline/);
  assert.match(phone, /const canSend = [^\n]*\(asking \? !cut && /, '끊긴 동안 막는 것은 질문뿐(2026-12-27)');
  assert.match(phone, /\$\{queues && !held \? ' queued' : ''\}/, '폰도 줄 세워 보내고, 같은 화살표를 흐리게');
});

test('알림 줄(토스트): Mac·폰 같은 모양으로 가운데 위, 띠·위 막대 아래, 내려오며 나타나고 움직임 줄이기를 따름', () => {
  const css = noComments(app('ui/toast.css'));
  assert.match(css, /\.toast \{[^}]*position: fixed;[^}]*top: var\(--toast-top/);
  assert.match(css, /left: 50%;[^}]*transform: translateX\(-50%\)|translate: -50% 0/);
  assert.match(css, /box-shadow:/);
  assert.match(css, /@keyframes toast-down/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(noComments(app('shell.css')), /:root:has\(\.app\.popout\) \{[^}]*--toast-top: calc\(var\(--top-h\) \+ var\(--note-h\) \+ 4px\)/, 'Mac 별도 창: 채널 머리와 알약 아래');
  assert.match(noComments(mobile('mobile.css')), /--toast-top: calc\(var\(--top\) \+ var\(--note-h\) \+ var\(--bar-row\) \+ var\(--sp-2\)\)/, '폰: 상태 막대·띠·머리 줄 아래');
  assert.match(app('main.jsx'), /import '\.\/ui\/toast\.css';/);
  assert.match(mobile('main.jsx'), /import '@app\/ui\/toast\.css';/);
  assert.doesNotMatch(noComments(app('styles.css')), /\.toast \{[^}]*bottom:/, '예전 아래쪽 알림 줄 없음');
  assert.match(app('App.jsx'), /<span className="toast-icon"/);
});
