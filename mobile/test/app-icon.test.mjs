import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import test from 'node:test';
import { APP_ICON_IDS, DEFAULT_APP_ICON } from '../../app/core/appIcon.mjs';

const url = (path) => new URL(`../${path}`, import.meta.url);
const file = (path) => readFileSync(url(path), 'utf8');
const others = APP_ICON_IDS.filter((id) => id !== DEFAULT_APP_ICON);
const upper = (id) => id[0].toUpperCase() + id.slice(1);

test('iOS: 고를 수 있는 아이콘마다 밝게·어둡게·색 입힘 그림이 있고, 빌드 설정과 플러그인의 목록이 같다', () => {
  const swift = file('ios/App/App/SceneDelegate.swift');
  assert.match(swift, /registerPluginInstance\(OhaboutAppIconPlugin\(\)\)/);
  assert.ok(swift.includes(`standard = "${DEFAULT_APP_ICON}"`));
  assert.ok(swift.includes(`others = [${others.map((id) => `"${id}"`).join(', ')}]`));
  const names = file('ios/App/App.xcodeproj/project.pbxproj').match(/ASSETCATALOG_COMPILER_ALTERNATE_APPICON_NAMES = "([^"]+)"/g);
  assert.equal(names.length, 2, 'Debug·Release');
  for (const line of names) assert.ok(line.endsWith(`"${others.map((id) => `AppIcon-${id}`).join(' ')}"`));
  for (const set of ['AppIcon', ...others.map((id) => `AppIcon-${id}`)]) {
    const dir = `ios/App/App/Assets.xcassets/${set}.appiconset`;
    const { images } = JSON.parse(file(`${dir}/Contents.json`));
    assert.deepEqual(images.map((i) => i.appearances?.[0].value), [undefined, 'dark', 'tinted']);
    for (const i of images) assert.ok(statSync(url(`${dir}/${i.filename}`)).size > 1024, i.filename);
  }
});

test('Android: 아이콘마다 입구(activity-alias)가 하나씩 있고 기본만 켜져 있으며, 본 화면에는 따로 입구가 없다', () => {
  const manifest = file('android/app/src/main/AndroidManifest.xml');
  const java = file('android/app/src/main/java/com/ohabout/mobile/OhaboutAppIconPlugin.java');
  assert.ok(java.includes(`STANDARD = "${DEFAULT_APP_ICON}"`));
  assert.ok(java.includes(`Arrays.asList(STANDARD, ${others.map((id) => `"${id}"`).join(', ')})`));
  assert.match(file('android/app/src/main/java/com/ohabout/mobile/MainActivity.java'), /registerPlugin\(OhaboutAppIconPlugin\.class\)/);
  assert.equal(manifest.match(/category\.LAUNCHER/g).length, APP_ICON_IDS.length);
  for (const id of APP_ICON_IDS) {
    const suffix = id === DEFAULT_APP_ICON ? '' : `_${id}`;
    assert.ok(manifest.includes(`android:name=".Icon${upper(id)}" android:targetActivity=".MainActivity" android:enabled="${!suffix}"`), id);
    assert.ok(manifest.includes(`android:icon="@mipmap/ic_launcher${suffix}" android:roundIcon="@mipmap/ic_launcher${suffix}_round"`), id);
    const res = 'android/app/src/main/res';
    for (const path of [`mipmap-anydpi-v26/ic_launcher${suffix}.xml`, `mipmap-anydpi-v26/ic_launcher${suffix}_round.xml`, `mipmap-xxxhdpi/ic_launcher${suffix}.png`, `mipmap-xxxhdpi/ic_launcher${suffix}_round.png`, `drawable/ic_launcher_fore${suffix}.xml`]) assert.ok(existsSync(url(`${res}/${path}`)), path);
  }
});

test('기기가 아이콘을 바꾸지 못하면 앱 안의 표지도 되돌린다', () => {
  const src = file('src/bridge/appIcon.js');
  assert.match(src, /catch \(e\) \{ showAppIcon\(before\); throw e; \}/);
  assert.match(file('src/boot.jsx'), /void syncAppIcon\(\);/);
  assert.match(file('src/ui/Me.jsx'), /pickAppIcon\(id\)\.catch\(\(\) => toast\?\.\(t\('settings\.appIcon\.failed'\), 'bad'\)\)/);
});
