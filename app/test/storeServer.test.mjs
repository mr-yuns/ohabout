import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

async function openProfile(t, config, { packaged = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-store-server-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const filename = join(dir, 'config.json');
  writeFileSync(filename, JSON.stringify(config), { mode: 0o600 });
  const electron = `data:text/javascript,${encodeURIComponent(`export const app = {
    isPackaged: ${packaged}, getPath: () => ${JSON.stringify(dir)}
  };`)}`;
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      return specifier === 'electron' ? { url: electron, shortCircuit: true } : next(specifier, context);
    },
  });
  try {
    const url = new URL('../electron/store.mjs', import.meta.url);
    url.searchParams.set('profile', dir);
    const { store, PRODUCTION_SERVER } = await import(url);
    return { store, production: PRODUCTION_SERVER, saved: () => JSON.parse(readFileSync(filename, 'utf8')) };
  } finally {
    hooks.deregister();
  }
}

test('설치본이 이전 서버 주소를 운영 주소로 바꿀 때 현재 토큰을 함께 비웁니다', async (t) => {
  const rooms = { isolated: { 1: { folder: '/tmp/example' } } };
  const profile = await openProfile(t, { serverUrl: 'http://localhost:4610', token: 'fixture-old-session', rooms });
  assert.equal(profile.store.get('serverUrl'), profile.production);
  assert.equal(profile.store.get('token'), '');
  assert.deepEqual(profile.saved(), { serverUrl: profile.production, token: '', rooms });
});

test('서버 주소가 없는 토큰은 운영 서버 로그인으로 복원하지 않습니다', async (t) => {
  const profile = await openProfile(t, { token: 'fixture-unknown-session' });
  assert.equal(profile.store.get('serverUrl'), profile.production);
  assert.equal(profile.store.get('token'), '');
  assert.equal(profile.saved().token, '');
});

test('운영 서버의 기존 로그인과 개발 실행의 별도 서버 로그인은 이어 갑니다', async (t) => {
  const prodConfig = { serverUrl: 'https://www.ohabout.com', token: 'fixture-production-session' };
  const packaged = await openProfile(t, prodConfig);
  assert.equal(packaged.store.get('serverUrl'), packaged.production);
  assert.equal(packaged.store.get('token'), prodConfig.token);
  assert.equal(packaged.production, 'https://www.ohabout.com');
  assert.deepEqual(packaged.saved(), prodConfig);

  const testConfig = { serverUrl: 'http://localhost:4610', token: 'fixture-development-session' };
  const development = await openProfile(t, testConfig, { packaged: false });
  assert.equal(development.store.get('serverUrl'), testConfig.serverUrl);
  assert.equal(development.store.get('token'), testConfig.token);
  assert.deepEqual(development.saved(), testConfig);
});
