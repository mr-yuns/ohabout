// 작업 공간을 처음 열 때(확정 시안 36, DM-225·MR-06·MR-18): 설명·에이전트·단추가 처음부터 보이고, 연결한 것이 없으면 그 자리에서 연결해요. 순수 그리기 검사(esbuild + renderToStaticMarkup).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createI18n } from '../core/i18n/index.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = fs.mkdtempSync(path.join(here, '.tmp-ws-entry-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };

const out = path.join(dir, 'bundle.mjs');
await build({
  stdin: { contents: "export { default as Entry, entryChoice, foundAgents } from './src/components/WorkspaceEntryPlatform.jsx'; export { I18nProvider } from './src/lib/i18n.jsx';", resolveDir: path.join(here, '..'), loader: 'js' },
  outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.css': 'empty', '.png': 'dataurl' },
});
const { Entry, entryChoice, foundAgents, I18nProvider } = await import(pathToFileURL(out).href);
const ko = createI18n('ko').t;
const p = (id, name, more = {}) => ({ id, name, connected: true, available: true, ok: true, ...more });
const render = (props) => renderToStaticMarkup(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(Entry, { ws: { available: true, has: false, platforms: [] }, roomId: 1, onChooseSession: () => {}, ...props })));

test('골라 둘 에이전트: 누른 것 → 이 채널이 쓰는 것 → 최근에 연 것 → 첫 번째', () => {
  const platforms = [p('claude', 'Claude'), p('codex', 'Codex'), p('kiro', 'Kiro')];
  assert.equal(entryChoice({ platforms, picked: 'kiro', current: 'codex', recent: 'claude' }).id, 'kiro');
  assert.equal(entryChoice({ platforms, current: 'codex', recent: 'kiro' }).id, 'codex');
  assert.equal(entryChoice({ platforms, recent: 'kiro' }).id, 'kiro');
  assert.equal(entryChoice({ platforms, recent: 'gone' }).id, 'claude');
  assert.equal(entryChoice({}), null);
});

test('이 Mac 에서 찾은 것만 줄로, 로그인이 필요한 것은 [로그인]', () => {
  const rows = foundAgents({ claude: { available: true, login: 'local' }, codex: { available: true, login: 'needed' }, kiro: { available: false, login: 'unknown' }, aider: { available: true, login: 'local' } });
  assert.deepEqual(rows.map((r) => [r.id, r.login]), [['claude', false], ['codex', true]], '없는 것과 터미널로만 쓰는 것은 빼요');
  assert.deepEqual(foundAgents(null), []);
});

test('하나만 연결했으면 골라 둔 채 이름과 [작업 공간 열기]가 바로 보여요(먼저 고르지 않음)', () => {
  const html = render({ ws: { available: true, has: false, platforms: [p('claude', 'Claude')] } });
  assert.ok(html.includes(ko('workspace.entry.title')));
  assert.match(html, /class="ws-entry-who">.*Claude/);
  assert.ok(html.includes(ko('workspace.core.ws.openButton')));
  assert.ok(!html.includes('ws-entry-who pick'), '고를 것이 하나면 누르는 칸이 아니에요');
});

test('둘 이상이면 이름을 눌러 바꿔요', () => {
  const html = render({ ws: { available: true, has: false, platforms: [p('claude', 'Claude'), p('codex', 'Codex')] }, current: 'codex' });
  assert.match(html, /class="ws-entry-who pick"[^>]*aria-haspopup="menu"/);
  assert.match(html, /<span>Codex<\/span>/);
});

test('연결한 것이 없으면 설정으로 보내지 않고 찾기부터, [모두 보기]만 설정으로', () => {
  const html = render({});
  assert.ok(html.includes(ko('workspace.entry.connectFirst')));
  assert.ok(html.includes(ko('workspace.entry.seeAll')));
  assert.ok(!html.includes(ko('workspace.panel.agentNone')));
  assert.ok(!html.includes(ko('workspace.core.ws.openButton')), '연결하기 전에는 여는 단추를 두지 않아요');
});

test('[로그인]을 누르고 로그인한 뒤 돌아오면 이어서 연결됨. 돌아올 때 다시 보는 것은 누른 뒤 한 번, 그 에이전트만(저절로 로그인 창이 뜨지 않게)', async (t) => {
  const { mountMini } = await import('./support/miniDom.mjs');
  const m = await mountMini(t, React.act);
  const calls = [];
  const focus = [];
  const finds = [];
  let login = { claude: 'needed', codex: 'needed' };
  Object.assign(m.view, { addEventListener: (type, fn) => { if (type === 'focus') focus.push(fn); }, removeEventListener() {} });
  m.view.room = {
    detectLocalAgents: async (o) => { finds.push(o.login); return Object.fromEntries(Object.entries(login).map(([id, l]) => [id, { available: true, login: l }])); },
    aiLogin: async (id) => { calls.push(['login', id]); },
    connectLocalAgents: async (id) => { calls.push(['connect', id]); return { connected: [id] }; },
  };
  await m.render(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(Entry, { ws: { available: true, has: false, platforms: [] }, roomId: 1, onRefresh: async () => { calls.push(['refresh']); } })));
  await React.act(async () => {});
  const row = [...m.doc.body.querySelectorAll('button')].find((b) => /Codex/.test(b.getAttribute?.('aria-label') || ''));
  const ready = async () => { for (let i = 0; i < 100 && row.getAttribute('aria-busy') === 'true'; i += 1) await React.act(() => new Promise((ok) => setTimeout(ok, 20))); }; // 처리 중에는 눌리지 않아요
  const press = async () => { await ready(); await React.act(async () => { await row[Object.keys(row).find((k) => k.startsWith('__reactProps'))].onClick(); await new Promise((ok) => setTimeout(ok, 5)); }); };
  const comeBack = () => React.act(async () => { await focus[0](); });
  await comeBack();
  assert.deepEqual(finds, [''], '목록이 보이면 돌아와도 다시 찾지 않음');
  await press();
  assert.deepEqual(calls, [['login', 'codex']]);
  await comeBack();
  assert.deepEqual(finds, ['', 'codex'], '누른 에이전트만 로그인을 확인');
  assert.equal(calls.length, 1, '아직 로그인하지 않았으면 그대로');
  await comeBack();
  assert.equal(finds.length, 2, '누른 뒤 한 번만');
  // 그 뒤에 로그인을 마치고 다시 누르면 또 로그인하지 않고 바로 연결
  login = { claude: 'local', codex: 'local' };
  await press();
  assert.deepEqual(calls, [['login', 'codex'], ['connect', 'codex'], ['refresh']]);
  assert.equal(finds.at(-1), '');
  await comeBack();
  assert.equal(calls.length, 3, '한 번만');
});

test('하나도 찾지 못했을 때만 돌아오면 다시 찾고, 로그인하고 처음 돌아왔을 때 바로 연결됨', async (t) => {
  const { mountMini } = await import('./support/miniDom.mjs');
  const m = await mountMini(t, React.act);
  const focus = [];
  const calls = [];
  let found = {};
  Object.assign(m.view, { addEventListener: (type, fn) => { if (type === 'focus') focus.push(fn); }, removeEventListener() {} });
  m.view.room = {
    detectLocalAgents: async (o) => { calls.push(['find', o.login]); return found; },
    aiLogin: async (id) => { calls.push(['login', id]); },
    connectLocalAgents: async (id) => { calls.push(['connect', id]); return { connected: [id] }; },
  };
  await m.render(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(Entry, { ws: { available: true, has: false, platforms: [] }, roomId: 1, onRefresh: async () => { calls.push(['refresh']); } })));
  await React.act(async () => {});
  found = { codex: { available: true, login: 'needed' } };
  await React.act(async () => { await focus[0](); }); // 설치하고 돌아옴
  assert.deepEqual(calls, [['find', ''], ['find', '']]);
  const row = [...m.doc.body.querySelectorAll('button')].find((b) => /Codex/.test(b.getAttribute?.('aria-label') || ''));
  await React.act(async () => { await row[Object.keys(row).find((k) => k.startsWith('__reactProps'))].onClick(); });
  found = { codex: { available: true, login: 'local' } };
  await React.act(async () => { await focus[0](); });
  assert.deepEqual(calls.slice(2), [['login', 'codex'], ['find', 'codex'], ['connect', 'codex'], ['refresh']]);
});

test('확인하지 못한 것과 없는 것은 다른 말, 다시 찾다 실패해도 보이던 목록은 남김', () => {
  const src = fs.readFileSync(path.join(here, '../src/components/WorkspaceEntryPlatform.jsx'), 'utf8');
  assert.match(src, /catch \{ next = 'failed'; \}/);
  assert.match(src, /next === 'failed' && Array\.isArray\(cur\) && cur\.length \? cur : next/);
  assert.notEqual(ko('workspace.entry.checkFailed'), ko('workspace.entry.notFound'));
});

test('작업 공간 칸은 연결이 바뀐 소식에 고를 플랫폼을 다시 읽어요(MR-06)', () => {
  const parts = fs.readFileSync(path.join(here, '../src/components/WorkspaceParts.jsx'), 'utf8');
  assert.match(parts, /const offAi = window\.room\.onAiChanged\?\.\(read\)/);
  assert.match(parts, /if \(!next\?\.cancelled\) await onOpened\?\.\(\)/);
});
