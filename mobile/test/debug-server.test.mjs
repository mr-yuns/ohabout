// 시뮬레이터 촬영용 서버 주소 바꾸기: Debug 빌드에서만 되고, Release·TestFlight 빌드(일반 빌드)에는 영향이 0.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { browserDebugServer, pickServer } from '../src/bridge/debugServer.js';
import { debugRoomUrl } from '../scripts/debugRoomUrl.mjs';
import { findLocalServer } from '../scripts/check-release-bundle.mjs';
import { DEFAULT_SERVER, serverChoice } from '../src/bridge/csp.js';
import { PUBLIC_SITE_ORIGIN } from '../../app/core/brand.mjs';

const FALLBACK = 'https://www.example.com';
const LOCAL = 'https://localhost:5443';

test('pickServer: 로컬(localhost·127.0.0.1·[::1])만', () => {
  for (const host of ['localhost:5443', '127.0.0.1:5443', '[::1]:5443']) assert.equal(pickServer({ debugUrl: `https://${host}`, nativeDebug: true, fallback: FALLBACK }), `https://${host}`);
});

test('pickServer: 빌드 상수와 네이티브 Debug 가 모두 맞을 때만 그 https 주소, 그 밖에는 평소 서버', () => {
  assert.equal(pickServer({ debugUrl: LOCAL, nativeDebug: true, fallback: FALLBACK }), LOCAL);
  assert.equal(pickServer({ debugUrl: `${LOCAL}/`, nativeDebug: true, fallback: FALLBACK }), LOCAL);
  assert.equal(pickServer({ debugUrl: LOCAL, nativeDebug: false, fallback: FALLBACK }), FALLBACK, '네이티브 Release 면 무시');
  assert.equal(pickServer({ debugUrl: LOCAL, nativeDebug: undefined, fallback: FALLBACK }), FALLBACK);
  assert.equal(pickServer({ debugUrl: '', nativeDebug: true, fallback: FALLBACK }), FALLBACK);
  for (const bad of ['http://127.0.0.1:5000', 'ftp://x', 'not a url', 'https://u:p@h.test', 'https://h.test/path', 'https://example.com', 'https://localhost.evil.test', 'https://h.test/?a=1', null, 5]) {
    assert.equal(pickServer({ debugUrl: bad, nativeDebug: true, fallback: FALLBACK }), FALLBACK, String(bad));
  }
});

const SHOT = 'https://localhost:5443';
test('브라우저 길(촬영 도구): 네이티브가 아니고 화면을 연 출처가 그 임시 서버와 같을 때만', () => {
  const ok = { debugUrl: SHOT, nativeDebug: false, native: false, pageOrigin: SHOT, fallback: FALLBACK };
  assert.equal(pickServer(ok), SHOT);
  assert.equal(browserDebugServer({ debugUrl: SHOT, native: false, pageOrigin: SHOT }), SHOT);
  // 폰 앱 안(native 가 true·알 수 없음)에서는 화면 출처가 같아 보여도 쓰지 않음
  for (const native of [true, undefined, null]) assert.equal(pickServer({ ...ok, native }), FALLBACK, String(native));
  // 화면을 연 출처가 다르면(운영 사이트·다른 포트·앱 출처) 쓰지 않음
  for (const pageOrigin of ['', 'https://www.example.com', 'https://localhost:5444', 'https://localhost', 'capacitor://localhost', 'http://localhost:5443']) assert.equal(pickServer({ ...ok, pageOrigin }), FALLBACK, pageOrigin);
  // 포트가 없는 주소(Android 앱 출처 https://localhost 와 같아짐)는 브라우저 길에서 거절
  assert.equal(pickServer({ ...ok, debugUrl: 'https://localhost', pageOrigin: 'https://localhost' }), FALLBACK);
  // 주소 모양 규칙은 그대로
  for (const bad of ['', 'http://localhost:5443', 'https://example.com:5443', 'https://localhost.evil.test:5443', 'https://u:p@localhost:5443', 'https://localhost:5443/x']) {
    assert.equal(pickServer({ ...ok, debugUrl: bad, pageOrigin: bad }), FALLBACK, bad);
  }
  // 빌드 상수가 비어 있으면(일반 빌드) 어떤 출처에서도 쓰지 않음
  assert.equal(pickServer({ ...ok, debugUrl: '' }), FALLBACK);
  assert.equal(browserDebugServer({ debugUrl: '', native: false, pageOrigin: SHOT }), '');
});

test('serverChoice: 폰 앱 껍데기(Android·iOS)가 보이면 화면 출처가 임시 서버와 같아도 평소 서버', () => {
  const browser = { isNativePlatform: () => false };
  const web = { Capacitor: browser, location: { origin: SHOT } };
  assert.deepEqual(serverChoice(web, SHOT), { server: SHOT, browserShot: true });
  for (const shell of [{ androidBridge: {} }, { webkit: { messageHandlers: { bridge: {} } } }]) {
    assert.deepEqual(serverChoice({ ...web, ...shell }, SHOT), { server: PUBLIC_SITE_ORIGIN, browserShot: false });
  }
  assert.deepEqual(serverChoice({ ...web, Capacitor: { isNativePlatform: () => true } }, SHOT), { server: PUBLIC_SITE_ORIGIN, browserShot: false });
  assert.deepEqual(serverChoice({ location: { origin: SHOT } }, SHOT), { server: PUBLIC_SITE_ORIGIN, browserShot: false }, 'Capacitor 를 알 수 없으면 앱 안으로 침');
  assert.deepEqual(serverChoice(web, ''), { server: PUBLIC_SITE_ORIGIN, browserShot: false });
  assert.deepEqual(serverChoice({ Capacitor: { DEBUG: true, isNativePlatform: () => true }, location: { origin: 'capacitor://localhost' } }, SHOT), { server: SHOT, browserShot: false }, '시뮬레이터 Debug 앱 길은 그대로');
});

test('debugRoomUrl: --mode debug 에서만 환경 변수를 읽음(production 등 다른 모드는 늘 빈 값)', () => {
  const env = { VITE_ROOM_URL: LOCAL };
  assert.equal(debugRoomUrl('debug', env), LOCAL);
  for (const host of ['127.0.0.1:5443', '[::1]:5443']) assert.equal(debugRoomUrl('debug', { VITE_ROOM_URL: `https://${host}` }), `https://${host}`);
  for (const mode of ['production', 'development', 'test', undefined]) assert.equal(debugRoomUrl(mode, env), '');
  assert.equal(debugRoomUrl('debug', {}), '');
});

test('시험 실행(빌드 상수 없음)의 서버는 늘 공개 서버', () => {
  assert.equal(DEFAULT_SERVER, PUBLIC_SITE_ORIGIN);
});

test('Capacitor iOS npm version matches the Swift manifest, resolved version and license', () => {
  const npmLock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
  const version = npmLock.packages['node_modules/@capacitor/ios'].version;
  const manifest = readFileSync(new URL('../ios/App/CapApp-SPM/Package.swift', import.meta.url), 'utf8');
  const swiftLock = JSON.parse(readFileSync(new URL('../ios/App/App.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved', import.meta.url), 'utf8'));
  const pin = swiftLock.pins.find(({ identity }) => identity === 'capacitor-swift-pm');
  assert.ok(manifest.includes(`.package(url: "https://github.com/ionic-team/capacitor-swift-pm.git", exact: "${version}")`));
  assert.equal(pin?.state.version, version);
  const license = readFileSync(new URL(`../licenses/capacitor-swift-pm-${version}.txt`, import.meta.url), 'utf8');
  assert.match(license, /The MIT License/);
});

async function bundle(mode) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const outDir = mkdtempSync(join(tmpdir(), 'ohabout-mobile-debugsrv-'));
  const before = process.env.VITE_ROOM_URL;
  process.env.VITE_ROOM_URL = LOCAL;
  try {
    await build({ root, mode, logLevel: 'silent', build: { outDir, emptyOutDir: true } });
    return { js: readdirSync(join(outDir, 'assets')).filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(outDir, 'assets', f), 'utf8')).join('\n'), hits: findLocalServer(outDir) };
  } finally {
    if (before === undefined) delete process.env.VITE_ROOM_URL; else process.env.VITE_ROOM_URL = before;
    rmSync(outDir, { recursive: true, force: true });
  }
}

test('일반 빌드(Release·TestFlight)는 VITE_ROOM_URL 이 있어도 묶음에 그 주소가 없음', { timeout: 180000 }, async () => {
  const { js: release, hits: releaseHits } = await bundle('production');
  assert.deepEqual(releaseHits, [], 'Release 묶음 검사(check-release-bundle)가 통과해야 함');
  assert.ok(!release.includes('localhost:5443'), '일반 빌드에 디버그 주소가 들어감');
  assert.ok(!release.includes('__DEBUG_ROOM_URL__'), '빌드 상수가 치환되지 않고 남음');
  assert.ok(!release.includes('ohaboutShotSeed'), '일반 빌드에 촬영용 견본 자료 통로가 들어감');
  assert.ok(release.includes(PUBLIC_SITE_ORIGIN));
});

test('--mode debug 빌드에는 그 주소가 들어가고 Release 묶음 검사에 걸림', { timeout: 180000 }, async () => {
  const { js: debug, hits: debugHits } = await bundle('debug');
  assert.ok(debugHits.length > 0, '디버그 묶음은 Release 묶음 검사에 걸려야 함');
  assert.ok(debug.includes('localhost:5443'), '디버그 빌드에는 주소가 들어가야 촬영할 수 있음');
  assert.ok(debug.includes('ohaboutShotSeed'), '디버그 빌드에는 브라우저 촬영의 견본 자료 통로가 있어야 함');
});

// 디버그 묶음에는 촬영 통로 표식이 늘 있어, 주소마다 빌드해 봐도 주소를 알아보는지는 알 수 없어요. 표식 하나씩만 든 묶음으로 봐요
test('Release 묶음 검사는 로컬 주소 셋(localhost·127.0.0.1·[::1])과 촬영 통로를 저마다 알아보고, 깨끗한 묶음은 지나감', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-mobile-marks-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const put = (file, text) => { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), text); };
  put('index.html', '<script src="./assets/index.js"></script>'); put('assets/index.js', `const s="${PUBLIC_SITE_ORIGIN}";`);
  assert.deepEqual(findLocalServer(dir), []);
  for (const mark of ['https://localhost:5443', 'https://127.0.0.1:5443', 'https://[::1]:5443', 'ohaboutShotSeed']) for (const file of ['assets/index.js', 'assets/deep/lazy.mjs', 'index.html', 'assets/index.css']) {
    const before = (() => { try { return readFileSync(join(dir, file), 'utf8'); } catch { return null; } })();
    put(file, `${before || ''}/* "${mark}" */`);
    assert.deepEqual(findLocalServer(dir), [join(dir, file)], `${mark} · ${file}`);
    if (before === null) rmSync(join(dir, file)); else put(file, before);
  }
});

test('iOS 설정은 건드리지 않음: 앱 정보(Info.plist)에 http 허용(ATS 예외)이 없음, 디버그 동기화 스크립트는 따로', () => {
  const plist = readFileSync(new URL('../ios/App/App/Info.plist', import.meta.url), 'utf8');
  assert.doesNotMatch(plist, /NSAppTransportSecurity|NSAllowsArbitraryLoads|NSAllowsLocalNetworking/);
  const pbx = readFileSync(new URL('../ios/App/App.xcodeproj/project.pbxproj', import.meta.url), 'utf8');
  const phase = pbx.split('\n').find((line) => line.includes('PBXShellScriptBuildPhase'));
  assert.ok(phase?.includes('\\"$CONFIGURATION\\" = \\"Release\\"') && phase.includes('check-release-bundle.mjs'), 'Release 구성의 Run Script 가 묶음 검사를 함');
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.scripts['ios:sync'], 'vite build && node scripts/check-release-bundle.mjs && cap sync ios');
  assert.match(pkg.scripts['android:sync'], /vite build && node scripts\/check-release-bundle\.mjs && cap sync android/);
  assert.equal(pkg.scripts['ios:sync:debug'], 'vite build --mode debug && cap sync ios');
});
