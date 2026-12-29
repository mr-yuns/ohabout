// 서버 범위(serverScope.mjs) 시험: 이 Mac 의 자료를 서버 주소 대신 서버 고유 번호(serverId)로 나눕니다.
//   · 번호가 있으면 번호, 닿지 못하면 기억해 둔 번호, 둘 다 없으면 주소
//   · 옛 범위의 자료를 옮기는 기능과 "이전 서버의 자료 가져오기"는 없음(서버를 새로 시작함)
//   · 한 줄 설치로 서버 주소가 바뀌면 옛 로그인을 버림
//   · 비밀번호 최소 길이: 서버가 알려 준 값을 가입·바꾸기·재설정에 씀
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { KeyStore } from '../electron/keyStore.mjs';
import * as e2ee from '../electron/e2ee.mjs';
import * as account from '../electron/account.mjs';
import * as scope from '../electron/serverScope.mjs';

const { idBase, isIdBase, rememberServerId, scopeBaseFor, validServerId } = scope;
const OLD = 'http://192.0.2.10:8768';
const NEW = 'https://ohabout.example.com';
const SID = 'AbCdEfGhIjKlMnOpQrStUv';
const fakeSafe = () => ({
  isEncryptionAvailable: () => true,
  getSelectedStorageBackend: () => 'keychain',
  encryptString: (t) => Buffer.from([...Buffer.from(t, 'utf8')].reverse()),
  decryptString: (b) => Buffer.from([...b].reverse()).toString('utf8'),
});
const tmp = () => mkdtempSync(join(tmpdir(), 'ohabout-scope-'));
// 설정 파일(config.json) 흉내: store.mjs 의 get/set 만
const fakeConfig = (data = {}) => ({ data, get: (k) => data[k], set: (k, v) => { data[k] = v; } });
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('범위 기준: 서버 고유 번호가 있으면 그 번호, 닿지 못하면 기억해 둔 번호, 둘 다 없으면 주소', () => {
  assert.equal(validServerId(SID), true);
  assert.equal(validServerId('짧음'), false);
  assert.equal(idBase('../x'), '');
  assert.equal(isIdBase(idBase(SID)), true);
  const config = fakeConfig({});
  assert.equal(scopeBaseFor(config, NEW), NEW); // 아직 모름: 주소 그대로(번호를 주지 않는 옛 서버와 같음)
  rememberServerId(config, NEW, SID);
  assert.deepEqual(config.data.serverIds, { [NEW]: SID });
  assert.equal(scopeBaseFor(config, NEW), idBase(SID)); // 서버에 닿지 못해도 같은 범위
  assert.equal(scopeBaseFor(config, NEW, 'ZyXwVuTsRqPoNmLkJiHgFe'), idBase('ZyXwVuTsRqPoNmLkJiHgFe')); // 새로 받은 번호가 먼저
  rememberServerId(config, NEW, null); // 번호를 주지 않는 서버로 바뀜
  assert.deepEqual(config.data.serverIds, {});
});

test('옛 자료 옮기기는 없다: 옮기기 함수·설정 화면의 가져오기·옛 주소 기억을 쓰지 않는다', () => {
  for (const name of ['migrateScope', 'findOldScopes', 'chooseAutoMigration', 'scopePaths', 'configKeys']) assert.equal(name in scope, false, name);
  const main = read('../electron/main.mjs');
  assert.doesNotMatch(main, /previousServerUrl|previousEmail|scopeImport|local:oldScopes|local:importOldScope/);
  assert.doesNotMatch(read('../electron/preload.cjs'), /oldScopes|importOldScope/);
  assert.doesNotMatch(read('../src/dialogs/Settings.jsx'), /이전 서버의 자료/);
});

test('한 줄 설치로 서버 주소가 바뀌면 옛 로그인(토큰)을 버리고 다시 로그인하게 한다', () => {
  const main = read('../electron/main.mjs');
  const install = main.slice(main.indexOf('(function applyInstallServer()'), main.indexOf('})();', main.indexOf('(function applyInstallServer()')));
  assert.match(install, /if \(url === current\) return;\s*store\.set\('token', ''\);\s*store\.set\('serverUrl', url\);/);
  // 되살릴 때는 지금 서버 범위 기준 하나만 봅니다(옛 주소로 저장한 열쇠를 이어 쓰지 않음).
  assert.doesNotMatch(main, /LEGACY_SERVICE_ORIGIN|currentServiceOrigin/);
  assert.match(main, /restoreSaved\(\{ keyStore: keyFile, serverUrl: keyBase,/);
  assert.match(main, /const keyFile = await keysAtStart\(\{ token, base: keyBase,/);
});

test('키체인에 잠근 열쇠: 서버 범위 기준과 같을 때만 쓰고, 다른 기준이면 지운다', async () => {
  const dir = tmp();
  const store = new KeyStore({ file: join(dir, 'session-key.bin'), safeStorage: fakeSafe() });
  const pair = e2ee.generateKeyPair();
  const sign = e2ee.generateSignKeyPair();
  const keys = { userId: 5, publicKey: pair.publicKey, privateKey: pair.privateKey, signPublicKey: sign.signPublicKey, signKey: sign.signKey };
  assert.equal(await store.save({ serverUrl: OLD, ...keys }), true);
  const loaded = await store.load({ serverUrl: OLD });
  assert.equal(loaded.serverUrl, OLD);
  assert.equal(loaded.userId, 5);
  assert.equal(await store.save({ serverUrl: idBase(SID), ...keys }), true);
  assert.equal((await store.load({ serverUrl: idBase(SID) })).serverUrl, idBase(SID));
  // 다른 기준이면 쓰지 않고 지움
  assert.equal(await store.load({ serverUrl: OLD }), null);
  assert.equal(existsSync(store.file), false);
});

test('비밀번호 최소 길이: 서버가 알려 준 값(공개 모드 10)을 가입·비밀번호 바꾸기·재설정 마무리에 쓴다', async () => {
  assert.equal(e2ee.checkPassword('abcdef', 'me@corp.com'), 'abcdef');
  assert.throws(() => e2ee.checkPassword('abcdefghi', 'me@corp.com', '비밀번호', 10), /10자 이상/);
  assert.equal(e2ee.checkPassword('abcdefghij', 'me@corp.com', '비밀번호', 10), 'abcdefghij');
  assert.throws(() => e2ee.checkPassword('abcde', '', '비밀번호', 3), /6자 이상/); // 기본값 아래로는 내리지 않음
  const api = async () => { throw new Error('서버로 보내면 안 됨'); };
  await assert.rejects(account.signup(api, { email: 'me@corp.com', name: '나', password: 'short-pw1' }, { passwordMin: 10 }), /10자 이상/);
  await assert.rejects(account.finishReset(api, { email: 'me@corp.com', tempPassword: 'temp-temp', newPassword: 'short-pw1' }, { passwordMin: 10 }), /10자 이상/);
  await assert.rejects(account.passwordChange(api, { email: 'me@corp.com', currentPassword: 'x', newPassword: 'short-pw1', privateKey: Buffer.alloc(32), signKey: Buffer.alloc(32) }, { passwordMin: 10 }), /10자 이상/);
});
