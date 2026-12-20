// 닫은 작업 공간의 기록이 남아 있을 때 입력칸 자리의 [새 작업 공간 열기](2026-12-16 소유자: 닫은 뒤 다시 여는 단추가 없었음). 순수 그리기 검사(esbuild + renderToStaticMarkup).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createI18n } from '../core/i18n/index.mjs';
import { openButtons } from '../core/workspaceText.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = fs.mkdtempSync(path.join(here, '.tmp-ws-reopen-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };

const out = path.join(dir, 'bundle.mjs');
await build({
  stdin: { contents: "export { WorkspaceOpenBar } from './src/components/WorkspaceParts.jsx'; export { I18nProvider } from './src/lib/i18n.jsx';", resolveDir: path.join(here, '..'), loader: 'js' },
  outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.css': 'empty' },
});
const { WorkspaceOpenBar, I18nProvider } = await import(pathToFileURL(out).href);
const ko = createI18n('ko').t;
const en = createI18n('en').t;
const ws = { available: true, has: false };
const render = (props, lang = 'ko') => renderToStaticMarkup(React.createElement(I18nProvider, { locale: lang }, React.createElement(WorkspaceOpenBar, { ws, roomId: 1, needFolder: false, ...props })));

test('directed open still requires a click and omits the generic first task hint', () => {
  for (const [lang, t] of [['ko', ko], ['en', en]]) {
    const html = render({ collaboration: true, skipFirst: true }, lang);
    assert.ok(html.includes(t('workspace.core.ws.openButton')));
    assert.ok(!html.includes(t('workspace.collaboration.openHint')));
    assert.ok(render({ collaboration: true }, lang).includes(t('workspace.collaboration.openHint')));
  }
});

test('openButtons: 닫은 기록이 있으면(again) 주 단추는 [새 작업 공간 열기], 아니면 [작업 공간 열기], 이어 가기는 그대로', () => {
  assert.deepEqual(openButtons(ws, ko).map((b) => b.label), [ko('workspace.core.ws.openButton')]);
  assert.deepEqual(openButtons(ws, ko, { again: true }).map((b) => [b.label, b.primary]), [[ko('workspace.core.ws.freshButton'), true]]);
  assert.deepEqual(openButtons({ ...ws, carry: true }, ko, { again: true }).map((b) => b.label), [ko('workspace.core.ws.carryButton'), ko('workspace.core.ws.freshButton')]);
  assert.equal(openButtons(ws, en, { again: true })[0].label, en('workspace.core.ws.freshButton'));
});

test('입력칸 자리(dock): 설명 없이 파란 [새 작업 공간 열기] 하나', () => {
  const html = render({ dock: true });
  assert.match(html, /class="ws-open ws-open-dock"/);
  assert.match(html, new RegExp(`class="btn sm primary"[^>]*>${ko('workspace.core.ws.freshButton')}<`));
  assert.doesNotMatch(html, /class="hint"/);
  // 폴더를 먼저 골라야 하면 그 안내는 남겨요
  assert.match(render({ dock: true, needFolder: true }), /class="hint"/);
});

test('작업 공간 패널: 기록이 있고 할 일이 오지 않았으면 입력칸 자리에 dock 열기 줄', () => {
  const src = fs.readFileSync(path.join(here, '../src/components/WorkspacePanel.jsx'), 'utf8');
  assert.match(src, /composer=\{wsGate \? \(entries\.length > 0 && !todoWaiting && !room\.archived && !!me\s*\? <WorkspaceOpenBar dock /);
  const phone = fs.readFileSync(path.join(here, '../../mobile/src/ui/WorkspaceScreen.jsx'), 'utf8');
  assert.match(phone, /<OpenBar ws=\{ws\} onOpen=\{open\} again=\{hasLog\} \/>/, '폰도 같은 이름의 단추');
});
