// 색 입히기(설정 › 화면 › 색 입히기): 기본은 포인트만(값 없음), 앱 전체는 theme.tint = 'full' → <html data-tint="full"> → theme/tokens.css 가 공용 토큰을 강조색으로 섞어요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanTheme, THEME_TINTS } from '../core/settings.mjs';
import { cleanTheme as serverCleanTheme } from '../../server/src/userSettings.mjs';
import { applyTint } from '../core/accent.mjs';
import { GLASS_RESET_ATTRS } from '../src/lib/glassRebuild.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('색 입히기 값: 앱 전체만 남기고, 포인트만·모르는 값은 지워 기본으로 둠(Mac·서버 같음)', () => {
  assert.deepEqual(THEME_TINTS, ['point', 'full']);
  for (const clean of [cleanTheme, serverCleanTheme]) {
    assert.equal(clean({ mode: 'dark', accent: 'red', tint: 'full' }).tint, 'full');
    assert.equal('tint' in clean({ mode: 'dark', accent: 'red', tint: 'point' }), false);
    assert.equal('tint' in clean({ tint: 'rainbow' }), false);
    assert.deepEqual(clean({ mode: 'light', accent: 'green' }), { mode: 'light', accent: 'green' });
  }
});

test('applyTint: 앱 전체면 data-tint="full", 그 밖에는 속성을 걷어 냄', () => {
  const root = { dataset: {} };
  applyTint(root, 'full');
  assert.equal(root.dataset.tint, 'full');
  applyTint(root, 'point');
  assert.equal('tint' in root.dataset, false);
  applyTint(root, undefined);
  assert.equal('tint' in root.dataset, false);
  assert.ok(GLASS_RESET_ATTRS.includes('data-tint'), '색 입히기가 바뀌면 유리 흐림 층도 새로 만듦');
});

test('tokens.css: 앱 전체 규칙은 data-tint="full" 안에만 있고, color-mix 를 못 쓰는 기기는 포인트만 그대로', () => {
  const css = read('../src/theme/tokens.css');
  const at = css.indexOf('@supports (color: color-mix(in srgb, red 50%, blue))');
  assert.ok(at > 0);
  const block = css.slice(at);
  for (const sel of [':root[data-tint="full"] {', ':root[data-theme="dark"][data-tint="full"] {', ':root[data-tint="full"][data-vibrancy="on"]', ':root[data-tint="full"][data-transparency="reduce"]']) assert.ok(block.includes(sel), sel);
  for (const token of ['--side-on', '--glass-on', '--tray:', '--glass:', '--aurora-1']) assert.match(block, new RegExp(`${token}`), token);
  // 기본(포인트만)의 토큰 값은 바뀌지 않음: 앱 전체 규칙 앞의 :root 에 color-mix 로 섞은 창 바탕이 없음
  assert.doesNotMatch(css.slice(0, at), /--tray: color-mix/);
});

test('설정 › 화면(Mac)·막대 화면 단추·폰 화면 설정에 색 입히기 고르기가 있고, 둘 다 계정 theme.tint 로 저장', () => {
  const mac = read('../src/dialogs/Settings.jsx');
  assert.match(mac, /settings\.tint\.label/);
  assert.match(mac, /setTheme\(\{ tint: v \}\)/);
  // 막대의 화면 단추(밝기·강조색 바로 고르기)에서도 같은 값을 고름
  const rail = read('../src/components/Rail.jsx');
  assert.match(rail, /<LiquidSeg block value=\{theme\.tint === 'full' \? 'full' : 'point'\} onChange=\{\(v\) => setTheme\(\{ tint: v \}\)\} options=\{TINT_OPTIONS\}/);
  const phone = read('../../mobile/src/ui/Me.jsx');
  assert.match(phone, /settings\.tint\.label/);
  assert.match(phone, /set\(\{ tint: v \}\)/);
  assert.match(read('../../mobile/src/ui/theme.js'), /applyTint\(root, tint\)/);
  assert.match(read('../src/App.jsx'), /applyTint\(document\.documentElement, tint\)/);
  assert.match(read('../src/main.jsx'), /ohabout\.tint\.last/);
});

test('문구: ko·en 모두 있고 서버 사본과 같음', async () => {
  for (const l of ['ko', 'en']) {
    const { default: d } = await import(`../core/i18n/${l}/settings.mjs`);
    const tint = (d.settings || d).tint;
    for (const k of ['label', 'point', 'full', 'desc']) assert.ok(tint?.[k], `${l}.${k}`);
    assert.equal(read(`../core/i18n/${l}/settings.mjs`), read(`../../server/src/i18n/${l}/settings.mjs`));
  }
});
