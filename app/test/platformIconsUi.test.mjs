// 플랫폼을 고르거나 지금 플랫폼을 보이는 곳은 플랫폼 아이콘을 함께 보여요(내 봇 칩 메뉴와 같은 AgentIcon):
// 작업 공간 머리줄 플랫폼 칩, 설정 › 에이전트 연결의 기본 플랫폼·작업 공간 기본 플랫폼, 채널 정보의 봇 플랫폼, 작업 공간 전환 구분 줄.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const src = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const dir = fs.mkdtempSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '.tmp-platform-icons-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
async function load(rel, name) {
  const out = path.join(dir, `${name}.mjs`);
  await build({ entryPoints: [fileURLToPath(new URL(rel, import.meta.url))], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.css': 'empty', '.png': 'empty', '.svg': 'empty', '.jpg': 'empty', '.webp': 'empty' } });
  return import(pathToFileURL(out).href);
}
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
const CLAUDE_FILL = 'fill="#D97757"'; // AgentIcon 의 Claude 모양

test('work area platform chip shows the platform icon (button and read-only chip)', async () => {
  const { PlatformChip } = await load('../src/components/WorkspacePlatform.jsx', 'chip');
  const chip = renderToStaticMarkup(React.createElement(PlatformChip, { ws: { has: true, platform: 'claude' }, roomId: 3, onToast() {} }));
  assert.match(chip, /class="ws-chip ws-chip-platform ws-chip-pick"/);
  assert.ok(chip.includes('class="agent-icon"') && chip.includes(CLAUDE_FILL), chip);
  const codex = renderToStaticMarkup(React.createElement(PlatformChip, { ws: { has: true, platform: 'codex' }, roomId: 3, onToast() {} }));
  assert.ok(codex.includes('class="agent-icon"') && !codex.includes(CLAUDE_FILL), '플랫폼마다 제 아이콘');
  // 고를 수 없는 머리줄(보관된 방 등)의 읽기 전용 칩도 같은 아이콘
  const { WorkspaceHead } = await load('../src/components/WorkspaceParts.jsx', 'head');
  const head = renderToStaticMarkup(React.createElement(WorkspaceHead, { ws: { has: true, folder: '/w/app', mode: 'direct', platform: 'claude', bytes: 10 } }));
  const platformChip = head.slice(head.indexOf('ws-chip ws-chip-platform'));
  assert.ok(platformChip.includes(CLAUDE_FILL), head);
});

test('PlatformIcon draws the catalog icon, and "none" draws the bot-off icon', async () => {
  const { PlatformIcon } = await load('../src/components/AgentIcon.jsx', 'icon');
  assert.ok(renderToStaticMarkup(React.createElement(PlatformIcon, { id: 'claude', label: 'Claude' })).includes(CLAUDE_FILL));
  const off = renderToStaticMarkup(React.createElement(PlatformIcon, { id: 'none', label: 'Off' }));
  assert.ok(off.includes('<svg') && !off.includes('agent-letter'), off);
});

test('platform choices in settings and channel info carry icons; switch lines show the new platform icon', () => {
  const settings = src('src/dialogs/Settings.jsx');
  assert.match(settings, /\.map\(\(a\) => \(\{ value: a\.id, label: a\.label, icon: <PlatformIcon id=\{a\.id\} label=\{a\.label\} \/> \}\)\)/);
  assert.match(settings, /\{ value: '', label: t\('settings\.agents\.workspacePlatformSame'\), icon: <Icon\.Bot size=\{15\} \/> \}/);
  assert.match(settings, /onChange=\{setDefault\} options=\{aiChoices\} \/>/);
  const info = src('src/components/InfoPanel.jsx');
  // 채널 봇 플랫폼 고르기는 내 봇 창(AiSetup.jsx)의 아이콘 줄 하나만(채널 정보에 겹친 고르기 없음)
  assert.doesNotMatch(info, /function BotPlatformRow/);
  assert.match(src('src/components/AiSetup.jsx'), /<MenuItem key=\{k\} icon=\{<AgentIcon icon=\{agentIconOf\(k\)\}/);
  const chat = src('src/components/AiChat.jsx');
  assert.match(chat, /\{e\.wsSwitch && <PlatformIcon id=\{e\.wsSwitch\.to\}/);
  assert.match(chat, /<dd className="ai-info-platform"><PlatformIcon id=\{ai\}/); // /status 칸의 플랫폼 줄
  // 작업 공간 ⋯ 메뉴의 설정 줄도 아이콘 자리를 채워 글자가 같은 세로선에 와요
  const panel = src('src/components/WorkspacePanel.jsx');
  assert.match(panel, /<MenuItem icon=\{<Icon\.Search size=\{16\} \/>\} checked=\{!!local\.autoAnswerOn\}/);
  assert.match(panel, /<MenuItem icon=\{<Icon\.Eye size=\{16\} \/>\} checked=\{!!local\.reviewBeforeShare\}/);
  // 아이콘 자리만큼 넓히고, 그래도 긴 이름은 말줄임 대신 줄바꿈
  assert.match(panel, /width=\{296\} className="ws-more-menu"/);
  assert.match(src('src/components/workspace.css'), /\.ws-more-menu \.menu-item \.mi-label \{ white-space: normal;/);
});
