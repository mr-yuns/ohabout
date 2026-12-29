// 언어 사전 따로 받기(화면 빌드): app/scripts/i18nPacks.mjs 가 만드는 등록표(meta 만, 사전은 import())로 core/i18n 을 돌려 봐요.
// Node 의 진짜 등록표는 사전을 모두 바로 실으므로, 임시 폴더에 i18n 을 복사하고 packs.mjs 만 화면 빌드 판으로 바꿔 시험해요.
// 시험용 팩 pt(일부 번역 beta, fallback en)·ar 도 함께 넣어 "빠진 키는 영어" 를 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { lazyPacksSource, pruneDefaultObject, MAC_MOBILE_KEEP } from '../scripts/i18nPacks.mjs';
import * as fixturePacks from './fixtures/i18nPacks/packs.mjs';
import * as realPacks from '../core/i18n/packs.mjs';
import ko from '../core/i18n/ko/index.mjs';
import en from '../core/i18n/en/index.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(here, '..');

let seq = 0;
/** 새 모듈 상태로: 임시 폴더에 core/i18n(+ 시험용 pt·ar)과 decisionRequest.mjs 를 복사하고 packs.mjs 를 화면 빌드 판으로. */
async function fresh({ packs = fixturePacks, drop = [] } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `i18n-lazy-${++seq}-`));
  const core = path.join(root, 'core');
  fs.cpSync(path.join(APP, 'core', 'i18n'), path.join(core, 'i18n'), { recursive: true });
  fs.copyFileSync(path.join(APP, 'core', 'roomTerms.mjs'), path.join(core, 'roomTerms.mjs')); // 사전 몇 개가 부름
  for (const code of ['pt', 'ar']) fs.cpSync(path.join(here, 'fixtures', 'i18nPacks', code), path.join(core, 'i18n', code), { recursive: true });
  fs.copyFileSync(path.join(APP, 'core', 'decisionRequest.mjs'), path.join(core, 'decisionRequest.mjs'));
  fs.copyFileSync(path.join(APP, 'core', 'blockTags.mjs'), path.join(core, 'blockTags.mjs')); // decisionRequest 가 부름
  fs.writeFileSync(path.join(core, 'i18n', 'packs.mjs'), lazyPacksSource(packs));
  for (const code of drop) fs.renameSync(path.join(core, 'i18n', code), path.join(core, 'i18n', `${code}.gone`));
  const i18n = await import(pathToFileURL(path.join(core, 'i18n', 'index.mjs')).href);
  const decision = await import(pathToFileURL(path.join(core, 'decisionRequest.mjs')).href);
  return { i18n, decision, restore: (code) => fs.renameSync(path.join(core, 'i18n', `${code}.gone`), path.join(core, 'i18n', code)) };
}

test('화면 빌드 등록표: 진짜 등록표와 언어 목록·meta·기준 언어가 같고 사전은 비어 있어요', async () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-lazy-src-')), 'i18n');
  fs.cpSync(path.join(APP, 'core', 'i18n'), dir, { recursive: true });
  fs.copyFileSync(path.join(APP, 'core', 'roomTerms.mjs'), path.join(dir, '..', 'roomTerms.mjs'));
  fs.writeFileSync(path.join(dir, 'packs.mjs'), lazyPacksSource(realPacks));
  const lazy = await import(pathToFileURL(path.join(dir, 'packs.mjs')).href);
  assert.deepEqual([...lazy.LOCALES], [...realPacks.LOCALES]);
  assert.equal(lazy.DEFAULT_LOCALE, realPacks.DEFAULT_LOCALE);
  for (const code of realPacks.LOCALES) {
    assert.deepEqual(lazy.packMeta(code), realPacks.packMeta(code));
    assert.equal(lazy.PACKS[code].dict, null);
    const dict = await lazy.loadPackDict(code);
    assert.deepEqual(Object.keys(dict).sort(), Object.keys(realPacks.PACKS[code].dict).sort());
  }
  assert.equal(lazy.isLocale('xx'), false);
  assert.equal(await lazy.loadPackDict('xx'), undefined);
});

test('보는 사람 언어 팩만 먼저: ko 는 ko 하나, en 은 en + ko(koT), 덜 번역된 팩은 그 팩 + en + ko', async () => {
  const { i18n } = await fresh();
  assert.deepEqual(i18n.packsFor('ko'), ['ko']);
  assert.deepEqual(i18n.packsFor('en'), ['en', 'ko']);
  assert.deepEqual(i18n.packsFor('pt'), ['pt', 'en', 'ko']);
  assert.deepEqual(i18n.packsFor('zz'), ['en', 'ko']); // 모르는 코드는 기준 언어

  // 받기 전에는 글이 없어요(그래서 main.jsx 가 그리기 전에 기다림)
  assert.equal(i18n.localeReady('ko'), false);
  assert.equal(i18n.t('common.cancel'), 'common.cancel');

  await i18n.loadLocale('ko');
  assert.equal(i18n.localeReady('ko'), true);
  assert.equal(i18n.localeReady('en'), false, 'ko 화면은 en 을 받지 않아요');
  i18n.setLocale('ko');
  assert.equal(i18n.t('common.cancel'), ko.common.cancel);
  assert.equal(i18n.koT('common.cancel'), ko.common.cancel);
});

test('미리 만든 번역기도 나중에 받은 팩을 따라가요(모듈을 읽을 때 만든 createI18n·i18nFor)', async () => {
  const { i18n } = await fresh();
  const early = i18n.createI18n('en'); // en 팩을 받기 전에 만듦
  const byLang = i18n.i18nFor('en');
  await i18n.loadLocale('ko');
  assert.equal(early.locale, 'en');
  assert.equal(early.t('common.cancel'), ko.common.cancel, '받기 전에는 받은 팩(ko)에서 찾아요');
  const before = i18n.packsVersion();
  await i18n.loadAllLocales();
  assert.ok(i18n.packsVersion() > before);
  assert.equal(early.t('common.cancel'), en.common.cancel);
  assert.equal(byLang.t('common.cancel'), en.common.cancel);
});

test('언어 바꾸기: 받지 않은 팩이면 받은 뒤에 바꾸고 알려요. 그동안은 지금 언어 그대로', async () => {
  const { i18n } = await fresh();
  await i18n.loadLocale('ko');
  i18n.setLocale('ko');
  const heard = [];
  i18n.onLocaleChange((l) => heard.push(l));
  i18n.setLocale('en');
  assert.equal(i18n.getLocale(), 'ko', '받는 동안은 지금 언어');
  assert.equal(i18n.t('common.cancel'), ko.common.cancel);
  await i18n.loadLocale('en');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(i18n.getLocale(), 'en');
  assert.deepEqual(heard, ['en']);
  assert.equal(i18n.t('common.cancel'), en.common.cancel);

  // 받는 중에 다른 언어를 고르면 마지막 것만
  i18n.setLocale('pt');
  i18n.setLocale('ko');
  await i18n.loadLocale('pt');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(i18n.getLocale(), 'ko');
  assert.deepEqual(heard, ['en', 'ko']);
});

test('언어 바꾸기: 팩을 받지 못하면 지금 언어로 남고 화면에 알려요(onLocaleLoadError)', async () => {
  const { i18n } = await fresh({ drop: ['en'] });
  await i18n.loadLocale('ko');
  i18n.setLocale('ko');
  const failed = [];
  const off = i18n.onLocaleLoadError((l) => failed.push(l));
  const changed = [];
  i18n.onLocaleChange((l) => changed.push(l));
  i18n.setLocale('en');
  await i18n.loadLocale('en').catch(() => {});
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(i18n.getLocale(), 'ko', '지금 언어 그대로');
  assert.deepEqual(failed, ['en']);
  assert.deepEqual(changed, []);
  // 화면이 먼저 받는 길(boot.jsx·MobileApp.jsx)도 같은 알림을 씀
  i18n.localeLoadFailed('en');
  assert.deepEqual(failed, ['en', 'en']);
  off();
  i18n.localeLoadFailed('en');
  assert.equal(failed.length, 2, '해제하면 더 듣지 않음');
  // 알림 문구는 ko·en 사전에 모두 있음
  assert.ok(ko.settings.language.loadFailed && en.settings.language.loadFailed);
});

test('Mac·폰 언어 바꾸기가 받지 못한 팩을 알림 줄로 알림', () => {
  const read = (p) => fs.readFileSync(path.join(APP, p), 'utf8');
  assert.match(read('src/boot.jsx'), /\(err\) => \{ if \(mine === seq\) localeLoadFailed\(l, err\); \}/);
  assert.match(read('src/App.jsx'), /onLocaleLoadError\(\(\) => notify\(tNow\('settings\.language\.loadFailed'\), null, 'error'\)\)/);
  const phone = read('../mobile/src/ui/MobileApp.jsx');
  assert.match(phone, /localeLoadFailed\(next, err\)/);
  assert.match(phone, /onLocaleLoadError\(\(\) => toast\(tNow\('settings\.language\.loadFailed'\), 'bad'\)\)/);
});

test('덜 번역된 팩: 빠진 키는 영어로(그 팩과 en 을 함께 받음)', async () => {
  const { i18n } = await fresh();
  await i18n.loadLocale('pt');
  i18n.setLocale('pt');
  assert.equal(i18n.getLocale(), 'pt');
  assert.equal(i18n.t('common.cancel'), 'Cancelar');
  assert.equal(i18n.t('common.close'), en.common.close);
});

test('팩을 받지 못하면 지금 언어로 남고, 다음에 다시 받아요', async () => {
  const { i18n, restore } = await fresh({ drop: ['ar'] });
  await i18n.loadLocale('ko');
  i18n.setLocale('ko');
  await assert.rejects(i18n.loadLocale('ar'));
  i18n.setLocale('ar');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(i18n.getLocale(), 'ko');
  assert.equal(i18n.t('common.cancel'), ko.common.cancel);
  restore('ar');
  await i18n.loadLocale('ar');
  i18n.setLocale('ar');
  assert.equal(i18n.getLocale(), 'ar');
});

test('결정 요청 제목: 사전을 나중에 받아도 모든 언어(ko·en·추가 팩)의 제목을 알아봐요', async () => {
  const { i18n, decision } = await fresh();
  await i18n.loadLocale('ko');
  const draft = (heading) => decision.decisionRequestDraft(`Answer\n\n## ${heading}\nPlease decide X.`);
  assert.equal(draft(ko.chat.shareBox.requestHeading), 'Please decide X.');
  await i18n.loadAllLocales();
  for (const code of i18n.LOCALES) {
    const heading = i18n.i18nFor(code).t('chat.shareBox.requestHeading');
    assert.equal(draft(heading), 'Please decide X.', code);
  }
  assert.equal(draft(en.chat.shareBox.requestHeading), 'Please decide X.');
  assert.equal(draft('Something else'), '');
});

test('Mac 빌드의 폰 전용 사전(mobile): Mac 코드가 찾는 칸만 남겨요', async () => {
  // Mac 이 읽는 코드(app/src, app/core, app/electron)에서 mobile.<칸> 을 모아 남기는 목록에 모두 있는지
  const used = new Set();
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== 'i18n' && e.name !== 'node_modules') walk(p); continue; }
      if (!/\.(m?js|jsx)$/.test(e.name)) continue;
      const src = fs.readFileSync(p, 'utf8');
      assert.doesNotMatch(src, /[`'"]mobile\.\$\{/, `${p}: mobile.* 키를 글자로 이어 만들면 남길 칸을 알 수 없어요`);
      for (const m of src.matchAll(/[`'"]mobile\.([A-Za-z]\w*)\./g)) used.add(m[1]);
    }
  };
  for (const d of ['src', 'core', 'electron']) walk(path.join(APP, d));
  for (const k of used) assert.ok(MAC_MOBILE_KEEP.includes(k), `mobile.${k} 를 Mac 이 써요: app/scripts/i18nPacks.mjs MAC_MOBILE_KEEP 에 더하세요`);
  for (const k of MAC_MOBILE_KEEP) assert.ok(Object.hasOwn(en.mobile, k) && Object.hasOwn(ko.mobile, k), k);

  // 잘라 낸 사전은 남긴 칸이 원래 값과 같고 다른 칸은 없어요
  const { parseAst } = await import('rollup/parseAst'); // vite 빌드가 쓰는 것과 같은 해석기(this.parse)
  const parser = (c) => parseAst(c);
  for (const [code, dict] of [['en', en], ['ko', ko]]) {
    const file = path.join(APP, 'core', 'i18n', code, 'mobile.mjs');
    const pruned = pruneDefaultObject(fs.readFileSync(file, 'utf8'), MAC_MOBILE_KEEP, parser);
    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-prune-')), 'mobile.mjs');
    fs.writeFileSync(out, pruned.replace(/'\.\.\/(josa|mid)\.mjs'/g, (_, f) => JSON.stringify(new URL(`../core/i18n/${f}.mjs`, import.meta.url).href))); // 앱을 만들 때는 제자리에서 읽어요
    const { default: kept } = await import(pathToFileURL(out).href);
    assert.deepEqual(Object.keys(kept).sort(), [...MAC_MOBILE_KEEP].sort());
    for (const k of MAC_MOBILE_KEEP) assert.deepEqual(JSON.stringify(kept[k]), JSON.stringify(dict.mobile[k]));
  }
});

test('따로 받는 화면: 받기에 실패하면 흰 화면 대신 오류 경계로 가고, 다시 시도하면 다시 받아요', async () => {
  const dir = fs.mkdtempSync(path.join(here, '.tmp-lazy-screen-'));
  try {
    const entry = path.join(dir, 'entry.jsx');
    fs.writeFileSync(entry, [
      `export { lazyScreen, preloadFirstScreens, preloadScreens } from ${JSON.stringify(path.join(APP, 'src/lib/lazyScreen.jsx'))};`,
      `export { ErrorBoundary } from ${JSON.stringify(path.join(APP, 'src/ErrorBoundary.jsx'))};`,
    ].join('\n'));
    const out = path.join(dir, 'bundle.mjs');
    await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', packages: 'external', jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty' } });
    const { lazyScreen, preloadFirstScreens, preloadScreens, ErrorBoundary } = await import(pathToFileURL(out).href);
    const React = (await import('react')).default;
    const { renderToString } = await import('react-dom/server');

    let tries = 0;
    const Real = ({ name }) => React.createElement('b', null, `hello ${name}`);
    const Screen = lazyScreen(() => (++tries === 1 ? Promise.reject(new Error('chunk gone')) : Promise.resolve({ Named: Real })), { pick: (m) => m.Named, where: 'demo', fallback: React.createElement('i', null, 'loading') });

    // 받는 동안: 이미 있는 불러오기 부품(fallback)을 그려요
    assert.match(renderToString(React.createElement(Screen, { name: 'a' })), /loading/);

    // 틀: 오류 경계 > Suspense > 안쪽 부품
    const boundary = Screen({ name: 'a' });
    assert.equal(boundary.type, ErrorBoundary);
    assert.equal(boundary.props.where, 'demo');
    const inner = boundary.props.children.props.children;
    // 첫 받기는 실패: 기다림(promise)을 던지고, 다시 그리면 오류를 던져 오류 경계가 받아요(앱이 죽지 않음)
    let thrown;
    try { inner.type(inner.props); } catch (e) { thrown = e; }
    assert.ok(thrown && typeof thrown.then === 'function');
    await thrown;
    assert.throws(() => inner.type(inner.props), /chunk gone/);
    const state = ErrorBoundary.getDerivedStateFromError(new Error('chunk gone'));
    const shown = new ErrorBoundary({ where: 'demo' });
    shown.state = { ...state, key: undefined };
    const part = renderToString(shown.render());
    assert.match(part, /role="alert"/); // 부분 오류 안내 + [다시 시도]
    // 다시 시도: 처음부터 다시 받아서 그려요
    try { inner.type(inner.props); } catch (e) { thrown = e; }
    await thrown;
    assert.match(renderToString(inner.type(inner.props)), /hello a/);
    assert.equal(tries, 2);
    // 미리 받기는 실패해도 던지지 않아요
    const Broken = lazyScreen(() => Promise.reject(new Error('offline')), { where: 'broken' });
    await assert.doesNotReject(preloadScreens());
    await assert.doesNotReject(Broken.preload());
    // 화면 전체인 곳(crash: 'app')은 앱 전체 안내로
    const Full = lazyScreen(() => Promise.resolve({ default: Real }), { where: 'auth', crash: 'app' });
    assert.equal(Full({}).props.fallback, 'app');
    // 처음 보일 수 있는 화면(first)은 첫 그리기 전에 받아 두면 Suspense 없이 바로 그려요(React 의 300ms 붙잡기를 피함)
    let firstLoads = 0, otherLoads = 0;
    const First = lazyScreen(() => { firstLoads++; return Promise.resolve({ default: Real }); }, { where: 'login', first: true });
    lazyScreen(() => { otherLoads++; return Promise.resolve({ default: Real }); }, { where: 'later' });
    await preloadFirstScreens();
    assert.equal(firstLoads, 1);
    assert.equal(otherLoads, 0, '처음 화면이 아닌 것은 한가할 때(preloadScreens)');
    const firstInner = First({ name: 'b' }).props.children.props.children;
    assert.match(renderToString(firstInner.type(firstInner.props)), /hello b/, '받아 둔 뒤에는 던지지 않고 바로 그려요');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('게임 화면·흐름 판은 따로 받아요: 정적 import 없이 lazyScreen 으로만(아이콘·초안 지우기는 작은 파일)', () => {
  const APP_SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src');
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]));
  const files = walk(APP_SRC).filter((f) => /\.(jsx?|mjs)$/.test(f));
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    const rel = path.relative(APP_SRC, f);
    // 게임 화면 안끼리(같은 덩어리)는 괜찮아요
    if (!/^components\/(Game|GameBodies|GameRecord|Omok|WordGames|SecretGames|MarbleRace|MarbleWindow|GameSpeed)\.jsx$/.test(rel)) {
      assert.doesNotMatch(src, /^import [^;]* from '\.{1,2}\/(components\/)?Game\.jsx';/m, `${rel}: Game.jsx 는 lazyScreen 으로`);
    }
    if (rel !== 'components/FlowPanel.jsx') assert.doesNotMatch(src, /^import [^;]* from '\.{1,2}\/(components\/)?FlowPanel\.jsx';/m, `${rel}: FlowPanel.jsx 는 lazyScreen 으로`);
  }
  const read = (p) => fs.readFileSync(path.join(APP_SRC, p), 'utf8');
  assert.match(read('components/Message.jsx'), /const GameCard = lazyScreen\(\(\) => import\('\.\/Game\.jsx'\), \{ pick: \(m\) => m\.GameCard, where: 'gameCard' \}\);/);
  assert.match(read('components/InfoPanel.jsx'), /const FlowStages = lazyScreen\(\(\) => import\('\.\/FlowPanel\.jsx'\), \{ pick: \(m\) => m\.FlowStages, where: 'flowStages' \}\);/);
  assert.match(read('components/InfoPanel.jsx'), /import \{ GameIcon \} from '\.\/GameIcon\.jsx';/);
  assert.match(read('App.jsx'), /import \{ clearPlanDrafts \} from '\.\/lib\/flowDrafts\.js';/);
  assert.match(read('components/FlowPanel.jsx'), /import \{ [^}]*\bplanDrafts\b[^}]* \} from '\.\.\/lib\/flowDrafts\.js';/);
});

test('눌러야 열리는 큰 창과 사용 안내 글은 첫 묶음에 들어가지 않아요(boot.jsx 에서 정적 import 로 닿지 않음)', () => {
  const first = new Set();
  const walk = (file) => {
    if (first.has(file)) return;
    first.add(file);
    if (!/\.(jsx?|mjs)$/.test(file)) return;
    for (const m of fs.readFileSync(file, 'utf8').matchAll(/^(?:import|export)\s(?:[^'"]*?\sfrom\s+)?'(\.{1,2}\/[^'?]+)'/gm)) walk(path.resolve(path.dirname(file), m[1]));
  };
  walk(path.join(APP, 'src/boot.jsx'));
  const has = (p) => first.has(path.join(APP, p));
  assert.ok(has('src/App.jsx') && has('src/components/AiChat.jsx') && has('src/components/InfoPanel.jsx'), '첫 묶음을 따라가지 못했어요');
  for (const p of ['core/appGuideText.mjs', 'src/dialogs/RoomDialogs.jsx', 'src/dialogs/Settings.jsx', 'src/dialogs/SearchPalette.jsx', 'src/components/ReviewPane.jsx', 'src/components/RoomSettingsPane.jsx', 'src/components/FlowPanel.jsx', 'src/components/Game.jsx']) {
    assert.ok(fs.existsSync(path.join(APP, p)), p);
    assert.ok(!has(p), `${p} 가 첫 묶음에 들어갔어요. 화면은 lazyScreen 으로, 안내 탭은 core/appGuideTabs.mjs 에서 불러요`);
  }
  // 옆 칸은 받는 동안에도 같은 자리·너비의 틀이 있어요(본문이 움직이거나 비어 보이지 않게)
  const read = (p) => fs.readFileSync(path.join(APP, 'src', p), 'utf8');
  assert.match(read('components/AiChat.jsx'), /where: 'review', fallback: \(\{ mode = 'dock' \}\) => <aside className=\{`review review-\$\{mode\}`\} aria-busy="true" style=\{mode === 'sheet' \? undefined : \{ width: readReviewWidth\(globalThis\.localStorage\) \}\} \/>/);
  assert.match(read('components/InfoPanel.jsx'), /where: 'roomSettings', fallback: <div className="room-settings-pane" aria-busy="true" \/>/);
});
