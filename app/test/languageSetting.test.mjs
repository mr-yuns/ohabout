// 언어 설정(language): 값 검사, 서버·기기 맞추기, 메인 프로세스의 실제 언어 정하기(applyLocale), 화면 제공자(I18nProvider)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SETTING_KEYS, DEFAULT_LANGUAGE, cleanSetting } from '../core/settings.mjs';
import { isDefaultSetting, mergeSetting, planSync } from '../core/settingsSync.mjs';
import { cleanPrefs } from '../electron/ipcGuard.mjs';
import { applyLocale, systemLocaleInput } from '../electron/locale.mjs';
import { getLocale, setLocale, onLocaleChange } from '../core/i18n/index.mjs';
import ko from '../core/i18n/ko/index.mjs';
import en from '../core/i18n/en/index.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const fakeApp = (languages = ['en-US'], region = 'KR') => ({ getPreferredSystemLanguages: () => languages, getLocaleCountryCode: () => region });

test('language 설정: 키 목록에 있고, 모르는 값은 auto', () => {
  assert.ok(SETTING_KEYS.includes('language'));
  assert.equal(DEFAULT_LANGUAGE, 'auto');
  assert.equal(cleanSetting('language', 'xx').value, 'auto');
  assert.equal(cleanSetting('language', 1).value, 'auto');
  assert.deepEqual(cleanSetting('language', 'en'), { ok: true, value: 'en' });
  assert.equal(cleanSetting('language', 'ko').value, 'ko');
});

test('language 맞추기: auto 는 기본값, 한 값이라 이 기기에서 고른 값이 이김', () => {
  assert.equal(isDefaultSetting('language', 'auto'), true);
  assert.equal(isDefaultSetting('language', undefined), true);
  assert.equal(isDefaultSetting('language', 'en'), false);
  assert.equal(mergeSetting('language', 'ko', 'en'), 'en');
  const plan = planSync({ server: { language: { value: 'en', updatedAt: '2026-12-01T00:00:00Z' } }, local: {} });
  assert.equal(plan.apply.language, 'en');
});

test('cleanPrefs: language 는 auto·ko·en 만 받음', () => {
  assert.equal(cleanPrefs({ language: 'en' }).language, 'en');
  assert.equal(cleanPrefs({ language: 'auto' }).language, 'auto');
  assert.equal('language' in cleanPrefs({ language: 1 }), false);
  assert.equal('language' in cleanPrefs({ language: 'xx' }), false);
});

test('systemLocaleInput: 앱 객체에서 기기 언어와 지역을 읽음', () => {
  assert.deepEqual(systemLocaleInput(fakeApp(['ja-JP'], 'JP')), { languages: ['ja-JP'], region: 'JP' });
});

test('applyLocale: auto 는 지역이 KR 이면 ko, 실제로 바뀔 때만 onChange 를 한 번 부름', () => {
  setLocale('en');
  const seen = [];
  const sent = [];
  const windows = () => [{ isDestroyed: () => false, webContents: { send: (c, p) => sent.push([c, p]) } }, { isDestroyed: () => true, webContents: { send: () => assert.fail('닫힌 창') } }];
  let changes = 0;
  const off = onLocaleChange((l) => seen.push(l));
  try {
    assert.equal(applyLocale({ setting: 'auto', app: fakeApp(['en-US'], 'KR'), windows, onChange: () => { changes += 1; } }), 'ko');
    assert.equal(getLocale(), 'ko');
    assert.equal(changes, 1);
    assert.deepEqual(sent, [['locale:changed', 'ko']]);
    applyLocale({ setting: 'auto', app: fakeApp(['en-US'], 'KR'), windows, onChange: () => { changes += 1; } });
    assert.equal(changes, 1, '같은 언어를 다시 정해도 부르지 않음');
    assert.equal(sent.length, 1);
    assert.equal(applyLocale({ setting: 'en', app: fakeApp(), windows, onChange: () => { changes += 1; } }), 'en');
    assert.equal(changes, 2);
    assert.equal(applyLocale({ setting: 'auto', app: fakeApp(['ja-JP'], 'JP'), onChange: () => { changes += 1; } }), 'en');
    assert.equal(changes, 2);
    assert.equal(applyLocale({ setting: 'zz', app: fakeApp(['ko-KR'], 'US') }), 'ko', '모르는 값은 auto 로 보고 기기 언어를 따름');
    assert.deepEqual(seen, ['ko', 'en', 'ko']);
  } finally { off(); setLocale('ko'); }
});

test('설정 화면의 언어 문구가 두 언어 사전에 있음', () => {
  assert.equal(ko.settings.language.title, '언어');
  assert.equal(ko.settings.language.hint, '시스템 설정 따르기를 선택하면 Mac의 언어와 지역을 따라요.');
  assert.equal(en.settings.language.title, 'Language');
  assert.equal(en.settings.language.hint, "Match system uses your Mac's language and region.");
});

test('연결: main.mjs·preload·화면이 같은 길로 이어짐', () => {
  const main = read('electron/main.mjs');
  assert.match(main, /language: cleanLanguage\(personal\.language\)/);
  assert.match(main, /'theme', 'gameReferee', 'bot', 'onboarding', 'language'\]\) if \(key in clean\)/);
  assert.match(main, /if \('language' in personal\) applyLocaleNow\(\);/);
  assert.match(main, /handle\('locale:get', \(\) => getLocale\(\)\)/);
  // 켤 때 옮기기를 묻는 창(appPlace)도 언어를 정한 뒤, 첫 창(startMain)보다 먼저
  assert.match(main, /applyLocaleNow\(\);[^\n]*\n  if \(!menuBuilt\) buildMenu\(\);[^\n]*\n(?:  \/\/[^\n]*\n)*  if \(\(await placeAsk\('launch'\)\) === 'stay'\) startMain\(\);/, '메뉴를 만들기 전에 언어를 정함');
  const preload = read('electron/preload.cjs');
  assert.match(preload, /getLocale: \(\) => call\('locale:get'\)/);
  assert.match(preload, /onLocale: \(fn\) => on\('locale:changed', fn\)/);
  const entry = read('src/main.jsx') + read('src/boot.jsx'); // 시작부(main.jsx)가 언어를 받고, 그리기(boot.jsx)가 제공자를 둠
  assert.match(entry, /window\.room\.getLocale\(\)/, '첫 화면을 그리기 전에 언어를 받음');
  assert.match(entry, /I18nProvider/);
  assert.match(read('src/dialogs/Settings.jsx'), /t\('settings\.language\.title'\)/);
});

test('시뮬레이터 기기 언어(systemLang): auto 는 그 언어를 따르고, 계정에서 고른 언어가 이기고, 없으면 그대로', () => {
  const mac = fakeApp(['ko-KR'], 'KR');
  assert.deepEqual(systemLocaleInput(mac, 'en'), { languages: ['en'], region: '' });
  assert.deepEqual(systemLocaleInput(mac, ''), { languages: ['ko-KR'], region: 'KR' });
  assert.equal(applyLocale({ setting: 'auto', app: mac, systemLang: 'en' }), 'en');
  assert.equal(applyLocale({ setting: 'ko', app: mac, systemLang: 'en' }), 'ko');
  assert.equal(applyLocale({ setting: 'auto', app: mac }), 'ko');
  assert.equal(applyLocale({ setting: 'auto', app: mac, systemLang: '' }), 'ko');
});
