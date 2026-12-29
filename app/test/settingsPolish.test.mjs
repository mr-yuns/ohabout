// 설정·창 다듬기 지킴(4차 소유자 점검 27~33): 플랫폼 이름 옆 아이콘, 카드 글은 카드 폭을 다 쓰기,
// 제목·설명이 겹치지 않기, 링크 줄은 카드 안쪽 시작선, 도움말 ? 는 글 끝에 붙이기, 입력칸 안내에 키 힌트 넣지 않기.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createI18n } from '../core/i18n/index.mjs';

const src = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const dir = fs.mkdtempSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '.tmp-settings-polish-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
async function load(rel, name) {
  const out = path.join(dir, `${name}.mjs`);
  await build({ entryPoints: [fileURLToPath(new URL(rel, import.meta.url))], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.css': 'empty', '.png': 'empty', '.svg': 'empty', '.jpg': 'empty', '.webp': 'empty' } });
  return import(pathToFileURL(out).href);
}
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };

// CSS 규칙 하나의 본문(선택자가 정확히 같은 첫 규칙)
const rule = (css, selector) => {
  const at = css.indexOf(`${selector} {`);
  assert.ok(at >= 0, `규칙이 없어요: ${selector}`);
  return css.slice(at, css.indexOf('}', at));
};

test('the platform switches for what others may read show the platform icon next to the name', async () => {
  const { PlatformSwitches } = await load('../src/components/WorkspaceConsent.jsx', 'switches');
  const { workspaceConsentUi } = await load('../src/components/WorkspaceConsentMac.jsx', 'macui');
  const { I18nProvider } = await load('../src/lib/i18n.jsx', 'i18n');
  const grantOf = (provider) => ({ provider, scope: 'context', roomId: 3, version: 1 });
  const html = renderToStaticMarkup(React.createElement(I18nProvider, { locale: 'ko' },
    React.createElement(PlatformSwitches, { ui: workspaceConsentUi, found: { ids: ['claude', 'codex'] }, saved: { grants: [grantOf('codex')], revoked: [] }, grantOf, onChange() {} })));
  assert.equal(html.split('class="agent-icon"').length - 1, 2, html);
  assert.deepEqual([...html.matchAll(/role="switch"[^>]*aria-checked="(true|false)"/g)].map((m) => m[1]), ['false', 'true']);
  // 터미널 전용 줄은 두지 않아요(2026-12-18 소유자 결정: 에이전트 연결 화면 말고는 연결한 플랫폼만)
  assert.doesNotMatch(src('src/components/WorkspaceConsent.jsx'), /terminal\.map|permissions\.terminal/);
});

test('while the members are being read only the loading line shows, so granted switches do not move when the rest arrive', async () => {
  const { PlatformSwitches } = await load('../src/components/WorkspaceConsent.jsx', 'switches');
  const draw = (found) => renderToStaticMarkup(React.createElement(PlatformSwitches, { ui: { Switch: ({ label }) => label, Note: 'p' }, found, saved: { grants: [], revoked: [] }, grantOf: () => ({ provider: 'codex', scope: 'context', roomId: 3, version: 1 }), onChange() {}, wait: 'WAIT' }));
  assert.equal(draw({ ids: ['codex'], loading: true, failed: false }), 'WAIT');
  assert.notEqual(draw({ ids: ['codex'], loading: false, failed: true }), 'WAIT', 'what is already granted can still be turned off when the members could not be read');
});

test('consent rows and the confirm list put the platform icon next to the platform name', () => {
  const s = src('src/components/BotConsentSettings.jsx');
  for (const line of s.split('\n').filter((l) => /\{providerName\(g\.provider\)\}/.test(l) && !/label=/.test(l.split('{providerName(g.provider)}')[0].slice(-12)))) {
    assert.match(line, /<AgentIcon /, line.trim());
  }
});

test('the consent heading is drawn once in Settings › agent connections', () => {
  assert.match(src('src/dialogs/Settings.jsx'), /<BotConsentSettings rooms=\{rooms\} heading=\{false\} \/>/);
  assert.match(src('src/components/BotConsentSettings.jsx'), /heading \? <>\s*<h3>/);
  // 묶음 안 제목은 음수 아래 여백(-16px)을 쓰지 않아 카드·설명과 겹치지 않아요
  assert.match(rule(src('src/settingsPage.css'), '.page.settings .set-body .set-permissions > h3'), /margin: 0;/);
});

test('card body text uses the card width: no narrow max-width on settings descriptions', () => {
  const styles = src('src/styles.css');
  for (const sel of ['.set-row-desc', '.set-desc']) assert.doesNotMatch(rule(styles, sel), /max-width:\s*\d+px/, sel);
  const page = src('src/settingsPage.css');
  // 글·단추를 담은 카드는 16px 안쪽 여백(줄 목록 카드만 위아래 4px)
  assert.doesNotMatch(page, /\.page\.settings \.set-body \.set-card \{ padding: 4px/);
  assert.match(page, /\.page\.settings \.set-body \.user-list\.set-card \{ padding: 4px 16px; \}/);
  // 링크 줄은 카드 안쪽 시작선에서(들여쓰기 없음)
  assert.match(rule(page, '.set-body .service-links'), /padding: 12px 0 0;/);
});

test('a help ? stays glued to the last word of its sentence', async () => {
  assert.match(src('src/dialogs/Settings.jsx'), /<span className="tip-glue">\{line\.slice\(cut\)\}\{tip\}<\/span>/);
  assert.match(rule(src('src/settingsPage.css'), '.tip-glue'), /white-space: nowrap;/);
});

test('an icon before hint text keeps a gap', () => {
  const css = src('src/components/serviceBots.css');
  assert.match(css, /\.svc-waitline \{ display: inline-flex; align-items: [a-z-]+; gap: \d+px;/);
});

test('role input placeholder holds no keyboard hint; the hint is a tooltip', () => {
  for (const lang of ['ko', 'en']) {
    const { t } = createI18n(lang);
    assert.doesNotMatch(t('presets.editor.customPh'), /Enter|⌘|Shift|Esc/, lang);
    assert.match(t('presets.editor.customTip'), /Enter/, lang);
  }
  assert.match(src('src/components/StageEditor.jsx'), /placeholder=\{t\('presets\.editor\.customPh'\)\} title=\{t\('presets\.editor\.customTip'\)\}/);
});

test('the people picker search field carries no key chips inside it; the keys are its tooltip', () => {
  const jsx = src('src/components/PeoplePicker.jsx');
  const field = jsx.slice(jsx.indexOf('<label className="search-field">'), jsx.indexOf('</label>', jsx.indexOf('<label className="search-field">')));
  assert.doesNotMatch(field, /<Kbd|pick-keys/);
  assert.match(field, /title=\{t\('nav\.people\.keysTip'\)\}/);
  for (const lang of ['ko', 'en']) assert.match(createI18n(lang).t('nav.people.keysTip'), /↑/, lang);
});

test('settings admin lists use one look: every user list is a card and counts are chips', () => {
  const jsx = src('src/dialogs/Settings.jsx');
  assert.doesNotMatch(jsx, /<ul className="user-list flat">/);
  assert.doesNotMatch(jsx, /mini-label set-title">\{t\('settings\.org\.[a-zA-Z]+'\)\}\{[^}]+&& <span>\{/);
});

test('report and block rows keep their parts aligned', () => {
  const css = src('src/settingsPage.css');
  assert.match(css, /\.set-body \.reports-wrap > \.rep-chips \{ margin-bottom: 12px; \}/);
  assert.match(css, /\.set-body \.block-card \.btn, \.set-body \.block-card \.btn:not\(\.sm\) \{ margin: 0 14px 0 0; \}/);
});
