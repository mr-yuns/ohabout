// 폰 네이티브 글(iOS·Android 언어 파일)의 짝 맞추기: 영어·한국어가 같은 이름을 갖고, 한국어는 원문 그대로이며 영어에는 한글이 없습니다.
// 네이티브 소스가 쓰는 이름이 언어 파일에 있는지도 봅니다. 웹 화면 쪽 글(mobile.native.*)은 app/test/i18nDict.test.mjs 가 지킵니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (file) => readFileSync(resolve(root, file), 'utf8');
const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;
const IOS = 'ios/App';
const RES = 'android/app/src/main/res';
const JAVA = 'android/app/src/main/java/com/ohabout/mobile';

// .strings 파일: "키" = "값";
function strings(file) {
  const out = {};
  for (const m of read(file).replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/^\s*"((?:[^"\\]|\\.)*)"\s*=\s*"((?:[^"\\]|\\.)*)"\s*;/gm)) out[m[1]] = m[2];
  return out;
}
// .stringsdict: 키 → { one, other, ... }
function stringsdict(file) {
  const out = {};
  for (const m of read(file).matchAll(/<key>([\w.]+)<\/key>\s*<dict>\s*<key>NSStringLocalizedFormatKey<\/key>[\s\S]*?<key>count<\/key>\s*<dict>([\s\S]*?)<\/dict>\s*<\/dict>/g)) {
    out[m[1]] = Object.fromEntries([...m[2].matchAll(/<key>(zero|one|two|few|many|other)<\/key>\s*<string>([^<]*)<\/string>/g)].map((x) => [x[1], x[2]]));
  }
  return out;
}
// Android strings.xml: 번역하는 글(translatable="false" 제외)과 복수형
function androidStrings(file) {
  const text = read(file);
  const out = {};
  for (const m of text.matchAll(/<string name="([^"]+)"([^>]*)>([^<]*)<\/string>/g)) if (!/translatable="false"/.test(m[2])) out[m[1]] = m[3];
  const plurals = {};
  for (const m of text.matchAll(/<plurals name="([^"]+)">([\s\S]*?)<\/plurals>/g)) {
    plurals[m[1]] = Object.fromEntries([...m[2].matchAll(/<item quantity="(\w+)">([^<]*)<\/item>/g)].map((x) => [x[1], x[2]]));
  }
  return { strings: out, plurals };
}
const placeholders = (text) => (text.match(/%(?:\d\$)?(?:ld|[@sd])/g) || []).map((p) => p.replace(/\d\$/, '')).sort().join();

// 오늘의 원문(한국어): 바뀌면 안 됩니다.
const KO_NOTIFICATION = {
  'notify.fallback': '새 알림이 있어요.',
  'preview.activity.poll': '[투표 제안]', 'preview.activity.ladder': '[사다리 제안]', 'preview.activity.game': '[게임 제안]', 'preview.activity.unknown': '[투표·사다리 제안]',
  'preview.botOf': '%@님의 봇', 'preview.botNameless': '알 수 없음님의 봇',
  'preview.card.failedHead': '❌ 실행하지 못했어요: ',
};
const KO_ANDROID = {
  notification_channel_name: '메시지', notification_fallback: '새 메시지가 있어요',
  preview_activity_poll: '[투표 제안]', preview_activity_ladder: '[사다리 제안]', preview_activity_game: '[게임 제안]', preview_activity_unknown: '[투표·사다리 제안]',
  preview_bot_of: '%1$s님의 봇', preview_bot_nameless: '알 수 없음님의 봇',
  preview_card_failed_head: '"❌ 실행하지 못했어요: "',
};

test('iOS: en.lproj 와 ko.lproj 의 .strings 는 같은 이름을 갖고, 한국어는 원문 그대로, 영어에는 한글이 없다', () => {
  for (const file of ['App/InfoPlist.strings', 'NotificationService/InfoPlist.strings', 'NotificationService/Localizable.strings']) {
    const en = strings(`${IOS}/${file.replace('/', '/en.lproj/')}`);
    const ko = strings(`${IOS}/${file.replace('/', '/ko.lproj/')}`);
    assert.ok(Object.keys(en).length > 0, file);
    assert.deepEqual(Object.keys(en).sort(), Object.keys(ko).sort(), file);
    for (const key of Object.keys(en)) {
      assert.ok(!HANGUL.test(en[key]), `${file} ${key} 영어에 한글`);
      assert.equal(placeholders(en[key]), placeholders(ko[key]), `${file} ${key} 자리 표시`);
    }
  }
  const ko = strings(`${IOS}/NotificationService/ko.lproj/Localizable.strings`);
  assert.deepEqual(ko, KO_NOTIFICATION);
  assert.deepEqual(strings(`${IOS}/App/ko.lproj/InfoPlist.strings`), {
    NSCameraUsageDescription: '보낼 사진과 동영상을 찍을 때 카메라를 써요.',
    NSMicrophoneUsageDescription: '보낼 동영상을 찍을 때 소리도 함께 담아요.', // 카메라에서 동영상을 고를 수 있어 필요해요(LEAD-UI-04)
    NSPhotoLibraryUsageDescription: '+ 단추를 누르면 최근 사진과 동영상을 보여 줘요. 선택한 것만 보내요.',
    NSPhotoLibraryAddUsageDescription: '채팅에서 저장한 사진과 동영상을 사진 보관함에 넣어요.',
  });
  assert.equal(strings(`${IOS}/NotificationService/ko.lproj/InfoPlist.strings`).CFBundleDisplayName, 'OhAbout 알림');
});

test('iOS: 복수형(stringsdict)은 영어 one·other, 한국어 other 이고 두 언어가 같은 이름을 갖는다', () => {
  const en = stringsdict(`${IOS}/NotificationService/en.lproj/Localizable.stringsdict`);
  const ko = stringsdict(`${IOS}/NotificationService/ko.lproj/Localizable.stringsdict`);
  assert.deepEqual(Object.keys(en).sort(), ['l10n.notes.files.count', 'preview.attachments', 'preview.photos']);
  assert.deepEqual(Object.keys(en).sort(), Object.keys(ko).sort());
  assert.deepEqual(en['preview.photos'], { one: '%ld photo', other: '%ld photos' });
  assert.deepEqual(en['preview.attachments'], { one: '%ld attachment', other: '%ld attachments' });
  assert.deepEqual(en['l10n.notes.files.count'], { one: '%ld file', other: '%ld files' });
  assert.deepEqual(ko, { 'preview.photos': { other: '사진 %ld장' }, 'preview.attachments': { other: '첨부 파일 %ld개' }, 'l10n.notes.files.count': { other: '파일 %ld개' } });
});

test('iOS: Info.plist 는 개발 지역 en·언어 en/ko·영어 기본 문구를 갖고, 프로젝트에 두 언어 파일이 묶여 있다', () => {
  const plist = read(`${IOS}/App/Info.plist`);
  assert.match(plist, /<key>CFBundleDevelopmentRegion<\/key>\s*<string>en<\/string>/);
  assert.match(plist, /<key>CFBundleLocalizations<\/key>\s*<array>\s*<string>en<\/string>\s*<string>ko<\/string>\s*<\/array>/);
  for (const key of ['NSCameraUsageDescription', 'NSMicrophoneUsageDescription', 'NSPhotoLibraryUsageDescription', 'NSPhotoLibraryAddUsageDescription']) {
    const value = plist.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`))[1];
    assert.equal(value, strings(`${IOS}/App/en.lproj/InfoPlist.strings`)[key]);
    assert.ok(!HANGUL.test(value));
  }
  assert.ok(!HANGUL.test(plist));
  assert.match(read(`${IOS}/NotificationService/Info.plist`), /<key>CFBundleLocalizations<\/key><array><string>en<\/string><string>ko<\/string><\/array>/);
  const pbx = read(`${IOS}/App.xcodeproj/project.pbxproj`);
  assert.match(pbx, /knownRegions = \(\s*en,\s*ko,\s*Base,\s*\);/);
  assert.match(pbx, /developmentRegion = en;/);
  for (const name of ['InfoPlist.strings', 'Localizable.strings', 'Localizable.stringsdict']) {
    assert.match(pbx, new RegExp(`isa = PBXVariantGroup;\\s*children = \\(\\s*\\w+ /\\* en \\*/,\\s*\\w+ /\\* ko \\*/,\\s*\\);\\s*name = ${name.replace('.', '\\.')};`), name);
    for (const lang of ['en', 'ko']) assert.ok(pbx.includes(`path = ${lang}.lproj/${name};`), `${lang} ${name}`);
  }
  // 변형 묶음(InfoPlist 두 개 포함)이 모두 자원 단계에 들어 있어야 빌드 결과에 담깁니다.
  assert.equal((pbx.match(/\.strings(?:dict)? in Resources \*\/ = \{isa = PBXBuildFile;/g) || []).length, 4);
});

test('iOS: 소스가 쓰는 글 이름이 언어 파일에 있다', () => {
  const names = new Set();
  for (const file of ['NotificationService/NotificationService.swift', 'PreviewShared/PreviewMessage.swift']) {
    for (const m of read(`${IOS}/${file}`).matchAll(/(?:strings\.(?:string|count)\(|\bstring\(|\bcount\()"([\w.]+)"/g)) names.add(m[1]);
    for (const m of read(`${IOS}/${file}`).matchAll(/"(preview\.(?:photos|attachments))"/g)) names.add(m[1]);
  }
  assert.ok(names.size >= 6, [...names].join());
  const known = new Set([...Object.keys(strings(`${IOS}/NotificationService/en.lproj/Localizable.strings`)), ...Object.keys(stringsdict(`${IOS}/NotificationService/en.lproj/Localizable.stringsdict`))]);
  for (const name of names) assert.ok(known.has(name), name);
});

test('Android: values/strings.xml 과 values-ko/strings.xml 은 같은 이름과 복수형을 갖고, 한국어는 원문 그대로, 영어에는 한글이 없다', () => {
  const en = androidStrings(`${RES}/values/strings.xml`);
  const ko = androidStrings(`${RES}/values-ko/strings.xml`);
  assert.deepEqual(Object.keys(en.strings).sort(), Object.keys(ko.strings).sort());
  assert.deepEqual(Object.keys(en.plurals).sort(), Object.keys(ko.plurals).sort());
  for (const [key, value] of Object.entries(en.strings)) {
    assert.ok(!HANGUL.test(value), `${key} 영어에 한글`);
    assert.equal(placeholders(value), placeholders(ko.strings[key]), key);
  }
  for (const [key, forms] of Object.entries(en.plurals)) {
    assert.deepEqual(Object.keys(forms).sort(), ['one', 'other'], key);
    for (const value of Object.values(forms)) assert.ok(!HANGUL.test(value), key);
    assert.deepEqual(Object.keys(ko.plurals[key]), ['other'], `${key} 한국어는 other 하나`);
  }
  assert.deepEqual(ko.strings, KO_ANDROID);
  assert.deepEqual(ko.plurals, { preview_photos: { other: '사진 %d장' }, preview_attachments: { other: '첨부 파일 %d개' }, preview_files_count: { other: '파일 %d개' } });
  assert.deepEqual(en.plurals.preview_photos, { one: '%d photo', other: '%d photos' });
  // 번역하지 않는 이름(앱 이름 등)은 기본 파일에만 두고 translatable="false" 로 표시합니다(없으면 values-ko 가 비었다고 린트가 막습니다).
  assert.ok(!HANGUL.test(read(`${RES}/values/strings.xml`)));
});

test('Android: 자바 소스가 쓰는 R.string·R.plurals 이름이 언어 파일에 있다', () => {
  const en = androidStrings(`${RES}/values/strings.xml`);
  const used = { string: new Set(), plurals: new Set() };
  for (const file of readdirSync(resolve(root, JAVA)).filter((f) => f.endsWith('.java'))) {
    for (const m of read(`${JAVA}/${file}`).matchAll(/R\.(string|plurals)\.(\w+)/g)) used[m[1]].add(m[2]);
  }
  const alsoPlain = new Set([...read(`${RES}/values/strings.xml`).matchAll(/<string name="(\w+)" translatable="false">/g)].map((m) => m[1]));
  for (const name of used.string) assert.ok(name in en.strings || alsoPlain.has(name), name);
  for (const name of used.plurals) assert.ok(name in en.plurals, name);
  for (const name of ['notification_channel_name', 'notification_fallback', 'preview_photos']) assert.ok(name in en.strings || name in en.plurals, name);
});

test('네이티브 소스에는 사람이 보는 한국어가 남지 않는다: 알림 확장·FCM 서비스·플러그인 오류 문구', () => {
  const visible = [
    `${IOS}/NotificationService/NotificationService.swift`, `${IOS}/PreviewShared/PreviewMessage.swift`,
    `${IOS}/App/OhaboutNotificationPreviewPlugin.swift`, `${IOS}/App/OhaboutBadgePlugin.swift`, `${IOS}/App/OhaboutPhotosPlugin.swift`, `${IOS}/App/OhaboutPhotoFile.swift`,
    `${JAVA}/OhaboutMessagingService.java`, `${JAVA}/PreviewMessage.java`, `${JAVA}/PreviewText.java`,
    `${JAVA}/OhaboutNotificationPreviewPlugin.java`, `${JAVA}/OhaboutImageClipboardPlugin.java`,
  ];
  for (const file of visible) {
    const code = read(file).split('\n').filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line)).map((line) => line.replace(/\/\/.*$/, '').replace(/\/\*.*?\*\//g, ''));
    // 문자열 안의 한글만 찾습니다. 정규식(투표·사다리 판별에 쓰는 ASCII 패턴)에는 한글이 없습니다.
    assert.deepEqual(code.filter((line) => HANGUL.test(line)), [], file);
  }
  // 붙여넣은 이미지의 기본 이름은 웹 화면이 name 을 주지 않을 때(옛 화면)만 쓰는 한국어 그대로의 값입니다.
  const clip = read(`${IOS}/App/OhaboutImageClipboardPlugin.swift`).split('\n').filter((line) => !/^\s*\/\//.test(line)).join('\n');
  assert.equal([...clip.matchAll(/"([^"\n]*[가-힯][^"\n]*)"/g)].map((m) => m[1]).join('|'), '붙여넣은 이미지');
});

test('플러그인 오류는 안정된 코드로 나가고, 웹 화면이 앱 언어의 글로 바꿔 보여 준다(en 에 한글이 없다)', async () => {
  const swift = read(`${IOS}/App/OhaboutImageClipboardPlugin.swift`);
  const java = read(`${JAVA}/OhaboutImageClipboardPlugin.java`);
  const codes = new Set([...swift.matchAll(/reject\("[^"]*", "(\w+)"\)/g), ...java.matchAll(/reject\("[^"]*", "(\w+)"\)/g), ...swift.matchAll(/emitPasteError\("(\w+)"\)/g)].map((m) => m[1]));
  assert.deepEqual([...codes].sort(), ['clipboard_denied', 'clipboard_empty', 'clipboard_unavailable', 'image_too_large', 'paste_too_large']);
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { setLocale, t } = await server.ssrLoadModule('@core/i18n/index.mjs');
    const clip = await server.ssrLoadModule('/src/bridge/imageClipboard.js');
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAHrvQbgAAAABJRU5ErkJggg==', 'base64').toString('base64');
    try {
      setLocale('en');
      assert.equal(clip.fileFromClipboard({ data: png }).name, 'Pasted image.png');
      assert.equal(clip.fileFromClipboard({ data: png, name: 'Custom.png' }).name, 'Custom.png');
      assert.throws(() => clip.fileFromClipboard({}), { message: "There's no image on the clipboard." });
      assert.throws(() => clip.fileFromClipboard({ data: Buffer.from('not an image').toString('base64') }), { message: "This image can't be pasted." });
      for (const key of ['clipboardEmpty', 'pasteTooLarge', 'unsupportedImage', 'useSystemPaste', 'clipboardDenied', 'clipboardUnavailable', 'pastedImage']) {
        assert.ok(!HANGUL.test(t(`mobile.native.${key}`)), key);
      }
      setLocale('ko');
      assert.equal(clip.fileFromClipboard({ data: png }).name, '붙여넣은 이미지.png');
      assert.throws(() => clip.fileFromClipboard({}), { message: '클립보드에 이미지가 없어요.' });
    } finally { setLocale('ko'); }
  } finally { await server.close(); }
});

test('plutil 이 있으면(macOS) 만지거나 더한 plist·strings·stringsdict 가 모두 문법에 맞다', { skip: process.platform !== 'darwin' }, () => {
  const files = ['App/Info.plist', 'NotificationService/Info.plist', 'App/en.lproj/InfoPlist.strings', 'App/ko.lproj/InfoPlist.strings',
    'NotificationService/en.lproj/InfoPlist.strings', 'NotificationService/ko.lproj/InfoPlist.strings',
    'NotificationService/en.lproj/Localizable.strings', 'NotificationService/ko.lproj/Localizable.strings',
    'NotificationService/en.lproj/Localizable.stringsdict', 'NotificationService/ko.lproj/Localizable.stringsdict', 'App.xcodeproj/project.pbxproj'];
  for (const file of files) execFileSync('plutil', ['-lint', resolve(root, IOS, file)], { stdio: 'pipe' });
});

test('네이티브가 가진 언어 목록 6곳이 서로 같고, 모두 등록된 언어 팩이다', async () => {
  const set = (list) => [...new Set(list)].sort();
  const quoted = (text) => [...text.matchAll(/"([\w-]+)"/g)].map((m) => m[1]);
  const dirs = (dir, re) => readdirSync(resolve(root, dir)).map((name) => name.match(re)?.[1]).filter(Boolean);
  const swift = quoted(read(`${IOS}/PreviewShared/PreviewMessage.swift`).match(/static let supported = \[([^\]]*)\]/)[1]);
  const java = quoted(read(`${JAVA}/PreviewText.java`).match(/SUPPORTED = Arrays\.asList\(([^)]*)\)/)[1]);
  const plistCodes = (file) => [...read(file).match(/<key>CFBundleLocalizations<\/key>\s*<array>([\s\S]*?)<\/array>/)[1].matchAll(/<string>([\w-]+)<\/string>/g)].map((m) => m[1]);
  const regions = [...read(`${IOS}/App.xcodeproj/project.pbxproj`).match(/knownRegions = \(([\s\S]*?)\);/)[1].matchAll(/([\w-]+),/g)].map((m) => m[1]).filter((c) => c !== 'Base');
  const lprojApp = dirs(`${IOS}/App`, /^([\w-]+)\.lproj$/).filter((c) => c !== 'Base');
  const lprojExt = dirs(`${IOS}/NotificationService`, /^([\w-]+)\.lproj$/);
  const values = ['en', ...dirs(RES, /^values-([a-z]{2,3})$/)];
  const sets = { swift, java, appPlist: plistCodes(`${IOS}/App/Info.plist`), extPlist: plistCodes(`${IOS}/NotificationService/Info.plist`), regions, lprojApp, lprojExt, values };
  const expected = set(swift);
  assert.ok(expected.includes('en') && expected.includes('ko'));
  for (const [name, codes] of Object.entries(sets)) assert.deepEqual(set(codes), expected, name);
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { isLocale } = await server.ssrLoadModule('@core/i18n/packs.mjs');
    for (const code of expected) assert.ok(isLocale(code), `${code} 는 등록된 언어 팩이 아님`);
  } finally { await server.close(); }
});

test('한국어 활동 이름(투표 제안 등)은 core activityLabel 과 같다: 네이티브는 대괄호로 감싼 같은 말', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { activityLabel } = await server.ssrLoadModule('@core/activityRequest.mjs');
    const ios = strings(`${IOS}/NotificationService/ko.lproj/Localizable.strings`);
    const android = androidStrings(`${RES}/values-ko/strings.xml`).strings;
    for (const kind of ['poll', 'ladder', 'game', 'unknown']) {
      const label = `[${activityLabel(kind === 'unknown' ? undefined : kind)}]`;
      assert.equal(ios[`preview.activity.${kind}`], label, `ios ${kind}`);
      assert.equal(android[`preview_activity_${kind}`], label, `android ${kind}`);
    }
  } finally { await server.close(); }
});

test('알림 확장이 보는 사람 언어로 다시 그리는 번역 칸 글은 앱 사전과 같다(파일 개수·실패 카드 머리)', async () => {
  const { i18nFor } = await import('@core/i18n/index.mjs');
  const iosDict = (lang) => stringsdict(`${IOS}/NotificationService/${lang}.lproj/Localizable.stringsdict`)['l10n.notes.files.count'];
  const iosStr = (lang) => strings(`${IOS}/NotificationService/${lang}.lproj/Localizable.strings`)['preview.card.failedHead'];
  const android = (lang) => androidStrings(`${RES}/${lang === 'ko' ? 'values-ko' : 'values'}/strings.xml`);
  for (const lang of ['en', 'ko']) {
    const t = i18nFor(lang).t;
    for (const n of [1, 2, 7, 999]) {
      const want = t('notes.files.count', { n });
      const form = (forms) => (n === 1 && forms.one ? forms.one : forms.other);
      assert.equal(form(iosDict(lang)).replace('%ld', String(n)), want, `${lang} ios ${n}`);
      assert.equal(form(android(lang).plurals.preview_files_count).replace('%d', String(n)), want, `${lang} android ${n}`);
    }
    const failed = t('notes.svc.card.failed', { code: 'run_error' });
    const shown = t('notes.svc.cardFailed', { code: 'run_error' });
    const head = failed.slice(0, failed.length - shown.length + 2);
    assert.equal(`❌ ${failed.slice(head.length)}`, shown, lang);
    assert.equal(iosStr(lang).replace(/\\'/g, "'"), head, `${lang} ios head`);
    assert.equal(android(lang).strings.preview_card_failed_head.replace(/^"|"$/g, '').replace(/\\'/g, "'"), head, `${lang} android head`);
  }
});
