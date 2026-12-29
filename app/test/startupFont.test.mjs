// 시작 묶음: 화면 글꼴은 기기 기본 글꼴이라 앱에 글꼴 파일이 없고 기다리지 않아요. 빌드는 앱 덩어리를 미리 받게 적어요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { preloadDynamic } from '../scripts/i18nPacks.mjs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('화면 글꼴은 기기 기본 글꼴: 글꼴 파일·@font-face·글꼴 기다리기가 없어요', () => {
  assert.ok(!existsSync(new URL('../src/theme/fonts.css', import.meta.url)));
  assert.ok(!existsSync(new URL('../src/assets/fonts/', import.meta.url)));
  assert.ok(!existsSync(new URL('../src/lib/fontReady.js', import.meta.url)));
  for (const f of ['../src/main.jsx', '../../mobile/src/main.jsx']) assert.doesNotMatch(read(f), /fontReady|fonts\.css|@font-face/, f);
});

test('시작부: Mac·폰 모두 사전을 받은 뒤 앱 덩어리(boot.jsx)를 불러요', () => {
  const mac = read('../src/main.jsx');
  assert.match(mac, /await loadLocale\(locale\)\.catch\(/);
  assert.ok(mac.indexOf('await loadLocale(locale)') < mac.indexOf("import('./boot.jsx')"));
  const phone = read('../../mobile/src/main.jsx');
  assert.ok(phone.indexOf('applyLocale(await packsReady)') > 0 && phone.indexOf('applyLocale(await packsReady)') < phone.indexOf("import('./boot.jsx')"));
  assert.match(phone, /^followMotionPreference\(\)\.catch\(/m, "움직임 설정은 첫 화면을 막지 않아요(네이티브 왕복을 기다리지 않음)");
  assert.doesNotMatch(phone, /await followMotionPreference/);
});

test('preloadDynamic: 앱 덩어리와 그 정적 의존은 modulepreload, CSS 는 stylesheet, 글꼴 미리 받기는 없음', () => {
  const bundle = {
    'assets/index-a.js': { type: 'chunk', fileName: 'assets/index-a.js', isEntry: true, imports: [], viteMetadata: { importedCss: new Set(['assets/index-a.css']) } },
    'assets/boot-b.js': { type: 'chunk', fileName: 'assets/boot-b.js', isDynamicEntry: true, facadeModuleId: '/x/src/boot.jsx', moduleIds: ['/x/src/boot.jsx'], imports: ['assets/dep-c.js'], viteMetadata: { importedCss: new Set(['assets/boot-b.css']) } },
    'assets/dep-c.js': { type: 'chunk', fileName: 'assets/dep-c.js', imports: [], viteMetadata: { importedCss: new Set() } },
    'assets/Settings-d.js': { type: 'chunk', fileName: 'assets/Settings-d.js', isDynamicEntry: true, facadeModuleId: '/x/src/dialogs/Settings.jsx', imports: [], viteMetadata: { importedCss: new Set() } },
    'assets/Some-e.woff2': { type: 'asset', fileName: 'assets/Some-e.woff2' },
  };
  const html = '<head>\n    <script type="module" crossorigin src="./assets/index-a.js"></script>\n    <link rel="stylesheet" crossorigin href="./assets/index-a.css">\n</head>';
  const run = (opts) => preloadDynamic(['/src/boot.jsx'], opts).transformIndexHtml.handler(html, { bundle });

  const plain = run({});
  const hrefs = plain.tags.map((t) => `${t.attrs.rel}:${t.attrs.href}:${t.injectTo}`);
  assert.deepEqual(hrefs, [
    'stylesheet:./assets/boot-b.css:head',
    'modulepreload:./assets/boot-b.js:head',
    'modulepreload:./assets/dep-c.js:head',
  ]);
  assert.ok(!plain.tags.some((t) => t.attrs.as === 'font'), '글꼴 파일은 미리 받지 않음');
  assert.ok(!hrefs.some((h) => h.includes('Settings')), '따로 받는 화면은 미리 적지 않음(한가할 때 받음)');

  // cssFirst(Mac): 앱 CSS 를 시작 CSS 바로 앞에 둬 예전 순서(앱 CSS → main.jsx 의 CSS)와 같게
  const first = run({ cssFirst: true });
  assert.ok(first.html.indexOf('boot-b.css') > 0 && first.html.indexOf('boot-b.css') < first.html.indexOf('index-a.css'));
  assert.ok(!first.tags.some((t) => t.attrs.rel === 'stylesheet'));
});
