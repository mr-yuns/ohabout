import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const file = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('폰 앱, 홈 화면, 알림이 동일한 제품 이름과 com.ohabout.mobile 식별자를 쓴다', () => {
  const { appId, appName } = JSON.parse(file('capacitor.config.json'));
  assert.equal(appName, 'OhAbout');
  assert.equal(appId, 'com.ohabout.mobile');
  assert.equal(JSON.parse(file('package.json')).productName, 'ohabout', '내부 제품 이름(데이터 폴더·파일 이름)은 소문자 그대로');
  assert.ok(file('index.html').includes('<title>OhAbout</title>'));
  assert.match(file('ios/App/App/Info.plist'), /<key>CFBundleDisplayName<\/key>\s*<string>OhAbout<\/string>/);
  assert.match(file('ios/App/App.xcodeproj/project.pbxproj'), /PRODUCT_BUNDLE_IDENTIFIER = com\.ohabout\.mobile;/);
  // 알림 확장 이름은 언어별 InfoPlist.strings 로 옮겼어요(기본값은 영어).
  assert.match(file('ios/App/NotificationService/Info.plist'), /<key>CFBundleDisplayName<\/key>\s*<string>OhAbout notifications<\/string>/);
  assert.match(file('ios/App/NotificationService/ko.lproj/InfoPlist.strings'), /"CFBundleDisplayName" = "OhAbout 알림";/);
  assert.match(file('ios/App/NotificationService/en.lproj/InfoPlist.strings'), /"CFBundleDisplayName" = "OhAbout notifications";/);
  assert.match(file('android/app/build.gradle'), /applicationId "com\.ohabout\.mobile"/);
  assert.match(file('android/app/build.gradle'), /namespace = "com\.ohabout\.mobile"/);
  assert.ok(file('android/app/src/main/java/com/ohabout/mobile/MainActivity.java').startsWith('package com.ohabout.mobile;'));
  const labels = file('android/app/src/main/res/values/strings.xml');
  for (const key of ['app_name', 'title_activity_main']) assert.ok(labels.includes(`<string name="${key}" translatable="false">OhAbout</string>`));
});
