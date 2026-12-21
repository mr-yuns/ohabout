// 플랫폼이 화면에 이미 드러난 곳(새 작업 화면 히어로, 흐름 시작 창의 플랫폼 줄)의 입력칸 칩은 이름 없이 마크 · 모델 · 강도예요.
// 플랫폼을 바꾸는 칩(작업 공간·서비스 봇·내 봇)은 이름을 그대로 보이고, 화면 읽기 이름에는 어디서나 플랫폼 이름이 남아요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const src = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const dir = fs.mkdtempSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '.tmp-chip-no-name-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
async function load(rel, name) {
  const out = path.join(dir, `${name}.mjs`);
  await build({ entryPoints: [fileURLToPath(new URL(rel, import.meta.url))], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.css': 'empty', '.png': 'empty', '.svg': 'empty', '.jpg': 'empty', '.webp': 'empty' } });
  return import(pathToFileURL(out).href);
}
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };

const chipOf = (html) => html.match(/<button type="button" class="picker ai-chip"[\s\S]*?<\/button>/)?.[0] || '';

test('hideName drops the platform name from the chip text but keeps it in the screen reader name', async () => {
  const { AiMeter } = await load('../src/components/AiChat.jsx', 'chip');
  const plain = chipOf(renderToStaticMarkup(React.createElement(AiMeter, { ai: 'claude', scope: { roomId: 3 }, onToast() {} })));
  assert.match(plain, /<b class="ai-chip-name">Claude Code<\/b>/, '플랫폼을 바꾸는 칩은 이름이 보여요');
  const hidden = chipOf(renderToStaticMarkup(React.createElement(AiMeter, { ai: 'claude', scope: { roomId: 3 }, platform: { key: 'solo-start', hideName: true }, onToast() {} })));
  assert.ok(hidden, '칩이 그려져요');
  assert.doesNotMatch(hidden, /ai-chip-name/, '이름 없이 마크 · 모델 · 강도');
  assert.match(hidden, /aria-label="Claude Code · [^"]+"/, '화면 읽기에는 이름까지');
  assert.match(hidden, /class="agent-icon"/, '마크는 그대로');
  assert.doesNotMatch(hidden, /ai-chip-lock/, '이름만 숨기는 칩은 잠그지 않아요(자물쇠 없음)');
  // 시작한 작업(잠금)도 이름이 빠지고 자물쇠가 붙어요(예전 그대로)
  const locked = chipOf(renderToStaticMarkup(React.createElement(AiMeter, { ai: 'codex', scope: { roomId: 3 }, platform: { key: 'solo:x', locked: true }, onToast() {} })));
  assert.doesNotMatch(locked, /ai-chip-name/);
  assert.match(locked, /ai-chip-lock/);
  assert.match(locked, /aria-label="Codex · [^"]+"/);
});

test('new task screen and flow start dialog hide the name; platform-switching chips keep it', () => {
  const chat = src('src/components/AiChat.jsx');
  assert.match(chat, /const hideName = !!\(platform\?\.locked \|\| platform\?\.hideName\);/);
  const home = src('src/components/Home.jsx');
  const start = home.slice(home.indexOf('const platform = startPage ? {'), home.indexOf('} : { key: `solo:${skey}`'));
  assert.match(start, /\n    hideName: true,\n/, '새 작업 화면 칩은 이름 없이');
  assert.doesNotMatch(start, /locked/, '새 작업 화면은 잠그지 않아요(자물쇠·잠금 안내 없음)');
  // 히어로가 이 화면의 플랫폼(마크 타일·"…와 단둘이")을 보여 줘요
  assert.match(home, /<div className="ai-start-hero"><span className="ai-start-tile"><AgentIcon icon=\{agentIconOf\(ai\)\}/);
  const flow = src('src/dialogs/FlowStartDialog.jsx');
  assert.match(flow, /const CHIP_NO_NAME = \{ hideName: true \};/);
  assert.match(flow, /<AiMeter key=\{`\$\{room\.id\}:\$\{ai\}`\} ai=\{ai\}[^>]*platform=\{CHIP_NO_NAME\} limitsLine/);
  assert.match(flow, /<AgentIcon icon=\{agentIconOf\(ai\)\} label=\{aiName\} size=\{15\} \/><b>\{aiName\}<\/b>/, '위 플랫폼 줄이 이름을 보여요');
  // 플랫폼을 바꾸는 칩은 이름을 숨기지 않아요
  for (const f of ['src/components/BotChip.jsx', 'src/components/ServiceBotChips.jsx', 'src/components/WorkspacePanel.jsx']) {
    assert.doesNotMatch(src(f), /hideName/, f);
  }
});
