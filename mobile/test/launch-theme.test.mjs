// iOS 시작 바탕: 웹 화면이 그리기 전 바탕색이 기기 밝기가 아니라 앱에서 고른 테마를 따름(SceneDelegate.swift OhaboutLaunchTheme).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('웹 화면이 계정 테마의 밝기를 남기고, iOS 가 다음 실행의 첫 바탕에 같은 키로 씀', () => {
  const swift = read('../ios/App/App/SceneDelegate.swift');
  const theme = read('../src/ui/theme.js');
  assert.match(swift, /static let key = "ohabout\.theme\.mode"/);
  assert.match(swift, /UserDefaults\.standard\.set\(mode, forKey: OhaboutLaunchTheme\.key\)/);
  assert.match(swift, /window\?\.backgroundColor = OhaboutLaunchTheme\.background\(\)/, '창 바탕도 웹 화면보다 먼저 맞춤');
  assert.match(swift, /if let launch = OhaboutLaunchTheme\.background\(\)/, '웹 화면 바탕');
  assert.match(swift, /resolvedColor\(with: UITraitCollection\(userInterfaceStyle: style\)\)/, '밝게·어둡게면 그 밝기의 색');
  assert.match(swift, /registerPluginInstance\(OhaboutThemePlugin\(\)\)/);
  assert.match(swift, /jsName = "OhaboutTheme"/);
  assert.match(theme, /registerPlugin\('OhaboutTheme'\)/);
  assert.match(theme, /setLaunchTheme\(\{ mode \}\)/);
  // 계정 테마를 남길 때(rememberTheme) 함께 보냄
  assert.match(theme, /function rememberTheme\(theme\) \{[\s\S]*?rememberLaunchTheme\(cleanTheme\(theme\)\.mode\);/);
  // 시작 화면(storyboard)은 그대로: 앱 코드가 돌기 전이라 기기 밝기를 따름
  assert.match(read('../ios/App/App/Base.lproj/LaunchScreen.storyboard'), /LaunchBackground/);
});

test('rememberLaunchTheme: iOS 에서만, 바뀔 때만 보냄', async () => {
  const { rememberLaunchTheme } = await import('../src/ui/theme.js');
  // iOS 가 아니면 아무것도 하지 않음(플러그인을 만들지 않음)
  assert.equal(rememberLaunchTheme('dark', 'web'), undefined);
  assert.equal(rememberLaunchTheme('dark', 'android'), undefined);
});

test('iPhone 앱의 시작 테마 저장 사유를 앱 리소스에 포함한다', () => {
  const manifest = read('../ios/App/App/PrivacyInfo.xcprivacy');
  const project = read('../ios/App/App.xcodeproj/project.pbxproj');
  assert.match(manifest, /<string>NSPrivacyAccessedAPICategoryUserDefaults<\/string>\s*<key>NSPrivacyAccessedAPITypeReasons<\/key>\s*<array>\s*<string>CA92\.1<\/string>/);
  const resources = project.split('isa = PBXResourcesBuildPhase;').slice(1)
    .map((block) => block.split(');')[0]).find((block) => block.includes('Assets.xcassets in Resources'));
  assert.ok(resources?.includes('PrivacyInfo.xcprivacy in Resources'));
});
