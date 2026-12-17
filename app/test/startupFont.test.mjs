// 시작 글꼴과 시작 묶음: 글꼴은 swap 으로 숨기지 않고, 빌드가 글꼴·앱 덩어리를 미리 받게 적고, 시작부는 글꼴을 잠깐만 기다려요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fontReady } from '../src/lib/fontReady.js';
import { preloadDynamic } from '../scripts/i18nPacks.mjs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('fonts.css: Pretendard 는 swap(글을 숨기지 않음), 같은 파일·같은 굵기 범위', () => {
  const css = read('../src/theme/fonts.css');
  assert.match(css, /font-display: swap;/);
  assert.doesNotMatch(css, /font-display: block/);
  assert.match(css, /PretendardVariable\.woff2[\s\S]*font-weight: 45 920;/);
});

test('fontReady: 글꼴이 오면 바로, 안 오면 limitMs 뒤에 끝나고, 실패나 document.fonts 없음도 그냥 지나가요', async () => {
  await fontReady(10, null);
  await fontReady(10, {});
  let asked = '';
  await fontReady(5000, { fonts: { load: (q) => { asked = q; return Promise.resolve([]); } } });
  assert.equal(asked, "400 1em 'Pretendard'");
  const t0 = Date.now();
  await fontReady(30, { fonts: { load: () => new Promise(() => {}) } });
  assert.ok(Date.now() - t0 < 1000, '멈추지 않음');
  await fontReady(30, { fonts: { load: () => Promise.reject(new Error('x')) } });
});

test('시작부: Mac·폰 모두 사전과 글꼴을 기다린 뒤 앱 덩어리(boot.jsx)를 불러요', () => {
  const mac = read('../src/main.jsx');
  assert.match(mac, /await Promise\.all\(\[loadLocale\(locale\)[^\n]*fontReady\(\)\]\)/);
  assert.ok(mac.indexOf('fontReady()') < mac.indexOf("import('./boot.jsx')"));
  const phone = read('../../mobile/src/main.jsx');
  assert.ok(phone.indexOf('await fontWait;') > 0 && phone.indexOf('await fontWait;') < phone.indexOf("import('./boot.jsx')"));
  assert.match(phone, /^followMotionPreference\(\)\.catch\(/m, "움직임 설정은 첫 화면을 막지 않아요(네이티브 왕복을 기다리지 않음)");
  assert.doesNotMatch(phone, /await followMotionPreference/);
});

test('preloadDynamic: 앱 덩어리와 그 정적 의존은 modulepreload, CSS 는 stylesheet, 글꼴은 head 맨 앞 preload', () => {
  const bundle = {
    'assets/index-a.js': { type: 'chunk', fileName: 'assets/index-a.js', isEntry: true, imports: [], viteMetadata: { importedCss: new Set(['assets/index-a.css']) } },
    'assets/boot-b.js': { type: 'chunk', fileName: 'assets/boot-b.js', isDynamicEntry: true, facadeModuleId: '/x/src/boot.jsx', moduleIds: ['/x/src/boot.jsx'], imports: ['assets/dep-c.js'], viteMetadata: { importedCss: new Set(['assets/boot-b.css']) } },
    'assets/dep-c.js': { type: 'chunk', fileName: 'assets/dep-c.js', imports: [], viteMetadata: { importedCss: new Set() } },
    'assets/Settings-d.js': { type: 'chunk', fileName: 'assets/Settings-d.js', isDynamicEntry: true, facadeModuleId: '/x/src/dialogs/Settings.jsx', imports: [], viteMetadata: { importedCss: new Set() } },
    'assets/PretendardVariable-e.woff2': { type: 'asset', fileName: 'assets/PretendardVariable-e.woff2' },
  };
  const html = '<head>\n    <script type="module" crossorigin src="./assets/index-a.js"></script>\n    <link rel="stylesheet" crossorigin href="./assets/index-a.css">\n</head>';
  const run = (opts) => preloadDynamic(['/src/boot.jsx'], opts).transformIndexHtml.handler(html, { bundle });

  const plain = run({ fonts: /PretendardVariable[^/]*\.woff2$/ });
  const hrefs = plain.tags.map((t) => `${t.attrs.rel}:${t.attrs.href}:${t.injectTo}`);
  assert.deepEqual(hrefs, [
    'preload:./assets/PretendardVariable-e.woff2:head-prepend',
    'stylesheet:./assets/boot-b.css:head',
    'modulepreload:./assets/boot-b.js:head',
    'modulepreload:./assets/dep-c.js:head',
  ]);
  assert.equal(plain.tags[0].attrs.as, 'font');
  assert.equal(plain.tags[0].attrs.crossorigin, true, '글꼴 미리 받기는 crossorigin 이 있어야 CSS 가 같은 받기를 다시 써요');
  assert.ok(!hrefs.some((h) => h.includes('Settings')), '따로 받는 화면은 미리 적지 않음(한가할 때 받음)');

  // cssFirst(Mac): 앱 CSS 를 시작 CSS 바로 앞에 둬 예전 순서(앱 CSS → main.jsx 의 CSS)와 같게
  const first = run({ cssFirst: true });
  assert.ok(first.html.indexOf('boot-b.css') > 0 && first.html.indexOf('boot-b.css') < first.html.indexOf('index-a.css'));
  assert.ok(!first.tags.some((t) => t.attrs.rel === 'stylesheet'));
});
