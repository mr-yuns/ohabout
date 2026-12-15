// 2026-12 r6 다듬기(폰): 내 봇 시트의 기본 따르기 줄, 알림 카드, 거르기 칩·지우기 단추, 기기 화면 제목, 매크로 설명,
// 검토 링크, 새 다이렉트 메시지의 알림 줄 자리, 홈 머리줄 아이콘을 다시 어긋나지 않게 지키는 검사예요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ko } from './support/dict.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const css = read('../src/mobile.css');

let vite;
let botSetup;
test.before(async () => {
  vite = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  botSetup = await vite.ssrLoadModule('/src/ui/BotSetup.jsx');
});
test.after(() => vite?.close());

const noop = () => {};
const remote = { mac: null, macs: [], macGen: 0, on: noop, off: noop, info: async () => ({ ais: [] }), botOptions: async () => ({}) };
const AIS = [{ id: 'claude', name: 'Claude Code', connected: true, available: true, ok: true, choices: [] }, { id: 'codex', name: 'Codex', connected: true, available: true, ok: true, choices: [] }];
const sheet = (mine, botPlatform) => renderToStaticMarkup(React.createElement(botSetup.BotSetupBody, {
  room: { remote, api: async () => ({}) }, roomId: 7, info: { id: 7, title: '배포 준비', kind: 'chat', dm: null, botChain: true }, mine, botPlatform,
  options: { opts: { model: '', effort: '' }, save: async () => true, reload: noop }, onMemory: noop, onChanged: noop, onClose: noop, toast: noop, ais: AIS,
}));
const rowOf = (html, label) => {
  const at = html.indexOf(`>${label}</span>`);
  assert.ok(at > 0, label);
  const start = html.lastIndexOf('<button', at);
  return html.slice(start, html.indexOf('</button>', at));
};

test('내 봇 시트: 기본 따르기 중이면 "지금"은 기본 따르기 줄에만, 고른 기본 따르기 줄은 흐리게(막힌 줄로) 그리지 않음', () => {
  const now = ko('ai.setup.now');
  // 기본 플랫폼을 정하지 않은 채 따르는 중(봇은 Claude): 예전에는 고른 줄이 disabled 라 회색, '지금'이 두 줄에 있었어요
  const html = sheet({ userId: 1, role: '', ai: 'claude', aiPinned: false }, 'none');
  const follow = rowOf(html, ko('bots.core.followDefault'));
  assert.match(follow, /aria-checked="true"/);
  assert.doesNotMatch(follow, /disabled/, '고른 줄은 막힌 줄 모양이 아님');
  assert.match(follow, new RegExp(`<span class="bs-hint">${now} · `));
  const claude = rowOf(html, 'Claude');
  assert.match(claude, /aria-checked="false"/);
  assert.doesNotMatch(claude, new RegExp(`class="bs-hint">${now}`), '플랫폼 줄에는 상태 글만');
  assert.equal(html.split(`class="bs-hint">${now}`).length - 1, 1, '"지금"은 한 번');
  // 고정한 곳은 전처럼 그 플랫폼 줄이 고른 줄 · 지금, 따를 기본값이 없으면 기본 따르기 줄은 막혀요
  const pinned = sheet({ userId: 1, role: '', ai: 'claude', aiPinned: true }, 'none');
  assert.match(rowOf(pinned, 'Claude'), new RegExp(`aria-checked="true"[\\s\\S]*class="bs-hint">${now}</span>`));
  assert.match(rowOf(pinned, ko('bots.core.followDefault')), /disabled/);
});
