// 공식 사이트에서 받은 Mac 앱이 "Apple은 악성 코드가 없음을 확인할 수 없습니다"로 막히지 않게,
// 배포(npm run release)는 앱 안 실행 파일을 하나씩 hardened runtime 으로 서명하고 Apple 공증을 받아 붙인 뒤에만 올려요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { signOrder, isMachO, signArgs, ENTITLEMENTS } from '../scripts/code-sign.mjs';
import { parseEnv, notaryCreds, notaryResult, gatekeeperOk } from '../scripts/notarize.mjs';

const src = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const APP = '/r/ohabout.app';

test('서명 순서: 안쪽 실행 파일 → 안쪽 번들(깊은 것부터) → 앱 자신은 맨 끝', () => {
  const files = [
    `${APP}/Contents/MacOS/ohabout`,
    `${APP}/Contents/Resources/app.asar.unpacked/node_modules/node-pty/prebuilds/darwin-arm64/spawn-helper`,
    `${APP}/Contents/Frameworks/ohabout Helper.app/Contents/MacOS/ohabout Helper`,
  ];
  const bundles = [`${APP}/Contents/Frameworks/Electron Framework.framework`, `${APP}/Contents/Frameworks/Squirrel.framework/Versions/A/Resources/ShipIt.app`, `${APP}/Contents/Frameworks/ohabout Helper.app`];
  const order = signOrder(APP, files, bundles);
  assert.equal(order.at(-1), APP);
  assert.equal(order.length, files.length + bundles.length + 1);
  assert.ok(order.indexOf(files[1]) < order.indexOf(files[0]), '깊은 파일 먼저');
  for (const f of files) for (const b of bundles) assert.ok(order.indexOf(f) < order.indexOf(b), '파일을 모두 서명한 뒤 번들');
  assert.ok(order.indexOf(bundles[1]) < order.indexOf(bundles[0]), '깊은 번들 먼저');
  assert.deepEqual(signOrder(APP, [APP, ...files], [APP]).filter((p) => p === APP), [APP], '앱 자신은 한 번만');
});

test('실행 파일 알아보기: Mach-O(64·32비트, 유니버설)만', () => {
  const head = (...b) => Buffer.from(b);
  assert.equal(isMachO(head(0xcf, 0xfa, 0xed, 0xfe, 0, 0)), true, '64비트(arm64·x64)');
  assert.equal(isMachO(head(0xce, 0xfa, 0xed, 0xfe)), true);
  assert.equal(isMachO(head(0xca, 0xfe, 0xba, 0xbe)), true, '유니버설');
  assert.equal(isMachO(head(0x23, 0x21, 0x2f, 0x62)), false, '셸 스크립트(#!/b)');
  assert.equal(isMachO(head(0xcf, 0xfa)), false, '너무 짧음');
  assert.equal(isMachO(Buffer.from('{"a":1}')), false);
});

test('서명 옵션: hardened runtime·시간 도장·권한 파일을 늘 붙여요(공증 조건)', () => {
  const args = signArgs('B'.repeat(40), '/k/ohabout-signing.keychain-db');
  for (const a of ['--force', '--timestamp', '--options', 'runtime', '--entitlements', ENTITLEMENTS, '--sign', 'B'.repeat(40), '--keychain', '/k/ohabout-signing.keychain-db']) assert.ok(args.includes(a), a);
  assert.equal(args[args.indexOf('--options') + 1], 'runtime');
  assert.ok(!args.includes('--deep'), '--deep 대신 하나씩 서명');
  const plist = readFileSync(ENTITLEMENTS, 'utf8');
  for (const k of ['com.apple.security.cs.allow-jit', 'com.apple.security.cs.allow-unsigned-executable-memory', 'com.apple.security.cs.disable-library-validation']) assert.match(plist, new RegExp(`<key>${k.replaceAll('.', '\\.')}</key>\\s*<true/>`), k);
  assert.doesNotMatch(plist, /get-task-allow/, '디버거 붙이기 권한은 공증에서 거절돼요');
});

test('공증 자격: 환경 변수가 먼저, 없으면 자격 파일(KEY=값)에서', () => {
  assert.deepEqual(parseEnv('# 메모\nASC_KEY_ID=ABC123\nASC_ISSUER_ID="iss-1"\n\nASC_KEY_PATH=/k/AuthKey.p8\n'), { ASC_KEY_ID: 'ABC123', ASC_ISSUER_ID: 'iss-1', ASC_KEY_PATH: '/k/AuthKey.p8' });
  const file = 'ASC_KEY_ID=F1\nASC_ISSUER_ID=I1\nASC_KEY_PATH=/f.p8\n';
  assert.deepEqual(notaryCreds({}, file), { keyId: 'F1', issuer: 'I1', keyPath: '/f.p8' });
  assert.deepEqual(notaryCreds({ OHABOUT_NOTARY_KEY_ID: 'E1', OHABOUT_NOTARY_ISSUER: 'EI', OHABOUT_NOTARY_KEY_PATH: '/e.p8' }, file), { keyId: 'E1', issuer: 'EI', keyPath: '/e.p8' });
  assert.equal(notaryCreds({}, ''), null, '자격이 없으면 null(배포를 멈춰요)');
  assert.equal(notaryCreds({}, 'ASC_KEY_ID=F1\n'), null, '하나라도 빠지면 null');
});

test('공증 결과 읽기: Accepted 만 통과', () => {
  assert.deepEqual(notaryResult('{"id":"abc-1","status":"Accepted","message":"Processing complete"}'), { ok: true, id: 'abc-1', status: 'Accepted' });
  assert.deepEqual(notaryResult('{"id":"abc-2","status":"Invalid"}'), { ok: false, id: 'abc-2', status: 'Invalid' });
  assert.deepEqual(notaryResult('Error: HTTP 401'), { ok: false, id: '', status: 'unreadable' });
  assert.deepEqual(notaryResult('', '{"message":"Timeout of 1800 second(s) was reached before processing completed.","id":"abc-3"}'), { ok: false, id: 'abc-3', status: 'timeout' }, '기다리다 시간이 다 되면 stderr 로 와요');
});

test('macOS 검사(spctl): 공증된 Developer ID 로 허용될 때만', () => {
  assert.equal(gatekeeperOk('/x/ohabout.app: accepted\nsource=Notarized Developer ID\norigin=Developer ID Application: A (3AGZUL82ST)'), true);
  assert.equal(gatekeeperOk('/x/ohabout.app: rejected\nsource=Unnotarized Developer ID'), false);
  assert.equal(gatekeeperOk('/x/ohabout.app: accepted\nsource=Unnotarized Developer ID'), false);
});

test('배포 순서: 서명 → 봉인 확인 → 공증·붙이기·검사 → 압축(공증을 못 받으면 아무것도 올리지 않아요)', () => {
  const release = src('scripts/release.mjs');
  const at = (s) => { const i = release.indexOf(s); assert.ok(i > 0, s); return i; };
  assert.ok(at('signBundle(bundle);') < at("'--verify', '--deep', '--strict'"));
  assert.ok(at("'--verify', '--deep', '--strict'") < at('notarizeBundle(bundle);'));
  assert.ok(at('notarizeBundle(bundle);') < at("execFileSync('ditto'"));
  assert.ok(at('notarizeBundle(bundle);') < at('loadPrivateKey()'));
  assert.match(src('scripts/notarize.mjs'), /'stapler', 'staple'/);
});
