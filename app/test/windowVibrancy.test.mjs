// 설정 › 화면 › 창 뒤 비침: 이 Mac 에만 저장하는 스위치. 켜면 창에 vibrancy, 끄면 해제, macOS 투명도 줄이기가 켜져 있으면 쓰지 않음.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanPrefs } from '../electron/ipcGuard.mjs';
import { SETTING_KEYS } from '../core/settings.mjs';
import { readKoSource } from './koSource.mjs';

const read = (p) => readKoSource(new URL(p, import.meta.url), 'utf8');
const main = read('../electron/main.mjs');

test('windowVibrancy 는 참·거짓만 받고, 계정 설정(서버로 맞추는 키)에는 없음(이 Mac 에만 저장)', () => {
  assert.deepEqual(cleanPrefs({ windowVibrancy: true }), { windowVibrancy: true });
  assert.deepEqual(cleanPrefs({ windowVibrancy: false }), { windowVibrancy: false });
  assert.deepEqual(cleanPrefs({ windowVibrancy: 'on' }), {});
  assert.deepEqual(cleanPrefs({ windowVibrancyBlocked: true }), {}, '투명도 줄이기 상태는 읽기 전용');
  assert.ok(!SETTING_KEYS.includes('windowVibrancy'));
  assert.match(main, /for \(const key of \['defaultAi', 'defaultWorkspaceAi', 'defaultFolder', 'favoritePeople', 'chatGroups', 'chatGroupSel', 'dmGroupSel', 'homeSvcKind', 'theme', 'gameReferee', 'bot', 'onboarding', 'language'\]\)/, '개인 설정 목록에 windowVibrancy 가 없어야 이 Mac 공용 설정으로 저장됨');
});

test('메인: 실행 중 setVibrancy 로 켜고(sidebar)·끄고(null), 투명도 줄이기(nativeTheme.prefersReducedTransparency)가 켜져 있으면 쓰지 않으며, 바뀌면 화면에 알림', () => {
  assert.match(main, /const vibrancyOn = \(\) => process\.platform === 'darwin' && \(store\.get\('prefs'\) \|\| \{\}\)\.windowVibrancy === true && !nativeTheme\.prefersReducedTransparency;/);
  assert.match(main, /w\.setVibrancy\(vibrancyOn\(\) \? 'sidebar' : null\)/);
  assert.match(main, /const windowBackground = \(\) => \(vibrancyOn\(\) \? '#00000000' : nativeTheme\.shouldUseDarkColors \? WINDOW_BG_DARK : WINDOW_BG_LIGHT\)/, '끄면 바탕색, 켜면 투명');
  assert.match(main, /\.\.\.\(vibrancyOn\(\) \? \{ vibrancy: 'sidebar' \} : \{\}\),\s*\n\s*backgroundColor: windowBackground\(\)/, '새 창도 같은 상태로 엶');
  assert.match(main, /if \('windowVibrancy' in clean\) applyVibrancy\(\);/);
  assert.match(main, /function vibrancyChanged\(\) \{ applyVibrancy\(\); send\('ui:vibrancy', vibrancyState\(\)\); \}/, '비침 관련 두 값만 알림(prefs:changed 로 전체를 보내지 않음)');
  assert.match(main, /nativeTheme\.on\('updated', vibrancyChanged\)/);
  assert.match(main, /systemPreferences\.subscribeWorkspaceNotification\('NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification', vibrancyChanged\)/, '투명도 줄이기가 실행 중 바뀌어도 반영');
  assert.match(main, /windowVibrancy: \(store\.get\('prefs'\) \|\| \{\}\)\.windowVibrancy === true, windowVibrancyBlocked: nativeTheme\.prefersReducedTransparency === true/, '기본은 끔');
  assert.match(read('../electron/preload.cjs'), /onVibrancy: fn => on\('ui:vibrancy', fn\)/);
  assert.match(read('../src/App.jsx'), /window\.room\.onVibrancy\?\.\(\(v\) => setPrefs\(\(cur\) => \(\{ \.\.\.cur, \.\.\.v \}\)\)\)/);
  assert.doesNotMatch(main, /systemPreferences\.accessibilityDisplayShouldReduceTransparency/, '옛(deprecated) API 를 쓰지 않음');
});

test('화면: 설정 › 화면의 스위치, 투명도 줄이기면 끈 채 흐리게 + 안내, <html data-vibrancy> 는 켜짐일 때만', () => {
  const settings = read('../src/dialogs/Settings.jsx');
  assert.match(settings, /<SetTitle title="창 뒤 비침" desc=\{prefs\.windowVibrancyBlocked \? 'Mac의 투명도 줄이기가 켜져 있어 사용할 수 없어요\.' : '바탕화면이 창 뒤로 은은하게 비쳐요\./);
  assert.match(settings, /<Toggle checked=\{prefs\.windowVibrancy === true && !prefs\.windowVibrancyBlocked\} disabled=\{prefs\.windowVibrancyBlocked === true\}/);
  const app = read('../src/App.jsx');
  assert.match(app, /prefs\.windowVibrancy === true && prefs\.windowVibrancyBlocked !== true/);
  assert.match(app, /document\.documentElement\.dataset\.vibrancy = 'on'/);
});
