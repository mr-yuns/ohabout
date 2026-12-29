import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const root = new URL('../', import.meta.url).pathname;

test('light/dark 타일 아이콘과 macOS 패키지 아이콘이 함께 준비된다', () => {
  for (const name of ['build/icon.png', 'build/icon-dark.png']) {
    const file = join(root, name);
    assert.equal(existsSync(file), true, name);
    assert.ok(statSync(file).size > 1024, name);
  }
  const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  assert.equal(packageJson.productName, 'ohabout');
  assert.equal(packageJson.build.productName, 'ohabout');
  assert.equal(packageJson.build.mac.extendInfo.CFBundleDisplayName, 'OhAbout');
  // Electron derives its helper paths from the bundle name, including letter case.
  assert.equal(packageJson.build.mac.extendInfo.CFBundleName ?? packageJson.build.productName, packageJson.build.productName);
  assert.equal(packageJson.build.appId, 'com.ohabout', 'macOS 번들 식별자는 com.ohabout');
  assert.deepEqual(packageJson.build.protocols[0].schemes, ['ohabout']);
  for (const locale of ['ko', 'en']) {
    const plist = readFileSync(join(root, 'build', `${locale}.lproj`, 'InfoPlist.strings'), 'utf8');
    assert.match(plist, /"CFBundleDisplayName" = "OhAbout";/);
    assert.match(plist, /"CFBundleName" = "OhAbout";/);
  }
  assert.equal(packageJson.build.mac.icon, 'build/icon.png');
  assert.deepEqual(packageJson.build.mac.extraResources.slice(0, 2), [
    { from: 'build/icon.png', to: 'icon.png' },
    { from: 'build/icon-dark.png', to: 'icon-dark.png' },
  ]);
});

test('onboarding, settings and the phone use the same in-app mark as sign-in', () => {
  const src = path => readFileSync(join(root, path), 'utf8');
  const auth = src('src/components/authParts.jsx');
  const onboarding = src('src/components/Onboarding.jsx');
  const settings = src('src/dialogs/Settings.jsx');
  assert.match(auth, /AppMark as Mark/);
  assert.match(settings, /<AppMark size=\{36\}/);
  assert.match(settings, /className="set-dockpv"[^>]*><AppMark /);
  assert.doesNotMatch(onboarding, /className="ob-app">o/);
  assert.match(onboarding, /className="ob-app"><Mark /);
  assert.match(src('../mobile/src/ui/brand.jsx'), /<AppMark /);
});

test('Mac 설치 이름과 앱 내부 제목·아이콘의 접근성 이름을 구분해요', async () => {
  const { APP_NAME, BRAND_NAME } = await import('../core/brand.mjs');
  assert.equal(APP_NAME, 'OhAbout');
  assert.equal(BRAND_NAME, 'Oh! About');
  const main = readFileSync(join(root, 'electron/main.mjs'), 'utf8');
  assert.match(main, /appName: APP_NAME/);
  assert.match(main, /title: BRAND_NAME/);
  assert.match(main, /applicationName: BRAND_NAME/);
  for (const icon of ['app-icon.svg', 'ohabout-mark.svg']) {
    assert.ok(readFileSync(join(root, 'src/assets', icon), 'utf8').includes('<title>Oh! About</title>'));
  }
});
