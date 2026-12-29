// 플랫폼을 고르거나 지금 플랫폼을 보이는 곳은 플랫폼 아이콘을 함께 보여요(내 봇 칩 메뉴와 같은 AgentIcon):
// 입력칸의 플랫폼 칩·칸, 설정 › 에이전트 연결의 기본 플랫폼·작업 공간 기본 플랫폼, 채널 정보의 봇 플랫폼, 작업 공간 전환 구분 줄.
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

test('composer platform chip shows the platform icon; the work area lists platforms with icons', async () => {
  const { AiMeter } = await load('../src/components/AiChat.jsx', 'chip');
  const chip = renderToStaticMarkup(React.createElement(AiMeter, { ai: 'claude', scope: { roomId: 3 }, onToast() {} }));
  assert.match(chip, /class="picker ai-chip"/);
  assert.ok(chip.includes('class="agent-icon"') && chip.includes(CLAUDE_FILL), chip);
  const codex = renderToStaticMarkup(React.createElement(AiMeter, { ai: 'codex', scope: { roomId: 3 }, onToast() {} }));
  assert.ok(codex.includes('class="agent-icon"') && !codex.includes(CLAUDE_FILL), '플랫폼마다 제 아이콘');
  // 작업 공간 머리줄에는 플랫폼 칩이 없어요(입력칸 칩 하나, 2026-12-15)
  const { WorkspaceHead } = await load('../src/components/WorkspaceParts.jsx', 'head');
  const head = renderToStaticMarkup(React.createElement(WorkspaceHead, { ws: { has: true, folder: '/w/app', mode: 'direct', platform: 'claude', bytes: 10 } }));
  assert.ok(!head.includes('ws-chip-platform') && !head.includes(CLAUDE_FILL), head);
  // 뜻을 알기 어려운 크기 숫자 칩("881B")도 없어요. 크기는 폴더 칩의 풍선말에 이름과 함께
  assert.deepEqual([...head.matchAll(/class="ws-chip-text">([^<]*)</g)].map((m) => m[1]), ['app'], head);
  assert.ok(head.includes('크기 10B'), head);
  assert.match(src('src/components/WorkspaceParts.jsx'), /const size = ws\.sizing \? wsText\(t\)\.sizing : `\$\{wsText\(t\)\.sizeChip\} \$\{fileSize\(ws\.bytes \|\| 0\)\}/);
  // 칸의 왼쪽 줄은 아이콘과 함께(AiOptionsPanel.jsx)
  assert.match(src('src/components/AiOptionsPanel.jsx'), /<MenuItem icon=\{<AgentIcon icon=\{agentIconOf\(it\.icon \|\| it\.id\)\}/);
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
  assert.doesNotMatch(settings, /workspacePlatformSame/); // 작업 공간은 기본 플랫폼을 따라요(따로 고르는 칸 없음)
  assert.match(settings, /onChange=\{setDefault\} options=\{aiChoices\} \/>/);
  const info = src('src/components/InfoPanel.jsx');
  // 채널 봇 플랫폼 고르기는 입력칸 내 봇 칩 칸(BotChip.jsx → AiOptionsPanel.jsx)의 아이콘 줄 하나만(채널 정보에 겹친 고르기 없음)
  assert.doesNotMatch(info, /function BotPlatformRow/);
  assert.match(src('src/components/BotChip.jsx'), /platform=\{platform\}/);
  const chat = src('src/components/AiChat.jsx');
  assert.match(chat, /\{e\.wsSwitch && <PlatformIcon id=\{e\.wsSwitch\.to\}/);
  assert.match(chat, /<dd className="ai-info-platform"><PlatformIcon id=\{ai\}/); // /status 칸의 플랫폼 줄
  // 작업 공간 ⋯ 메뉴의 설정 줄도 아이콘 자리를 채워 글자가 같은 세로선에 와요
  const panel = src('src/components/WorkspacePanel.jsx');
  assert.match(panel, /<MenuItem icon=\{<Icon\.Search size=\{16\} \/>\} toggle checked=\{!!local\.autoAnswerOn\}/);
  assert.match(panel, /<MenuItem icon=\{<Icon\.Eye size=\{16\} \/>\} toggle checked=\{!!local\.reviewBeforeShare\}/);
  // 아이콘 자리만큼 넓히고, 그래도 긴 이름은 말줄임 대신 줄바꿈
  assert.match(panel, /width=\{296\} className="ws-more-menu"/);
  assert.match(src('src/components/workspace.css'), /\.ws-more-menu \.menu-item \.mi-label \{ white-space: normal;/);
});
