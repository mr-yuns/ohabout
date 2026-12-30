// 폰 새 작업 시트(ui/HomeAi.jsx StartBox): 가운데에 누구에게(에이전트 그림 · 이름)·어디서(폴더), 아래에 입력창 하나(붙이기 · 승인 방식 · 모델 · 보내기)예요.
// Mac 새 작업 화면(히어로 마크·문구 + 이름 없는 칩)과 같은 규칙이에요. 에이전트를 바꾸면 모델 칩도 따라 바뀌어요(connection). 그려서 눌러 보는 시험은 list-root.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ko, en } from './support/dict.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const noop = () => {};

let vite;
let chip;
test.before(async () => {
  vite = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  chip = await vite.ssrLoadModule('/src/ui/AiChip.jsx');
});
test.after(() => vite?.close());

test('이름을 숨긴 칩: 칩 글에는 이름이 없고 마크·모델만, 화면 읽기에는 이름까지', () => {
  const html = renderToStaticMarkup(React.createElement(chip.AiChip, { icon: 'claude', name: 'Claude Code', detail: 'Opus · 높음', hideName: true, onOpen: noop }));
  assert.doesNotMatch(html, /ai-chip-name/);
  assert.match(html, /class="agent-icon"/);
  assert.match(html, /<span class="ai-chip-model">Opus · 높음<\/span>/);
  assert.match(html, /aria-label="Claude Code · Opus · 높음"/);
  // 이름을 숨기지 않은 칩(작업 공간·봇 칩)은 예전 그대로
  const shown = renderToStaticMarkup(React.createElement(chip.AiChip, { icon: 'claude', name: 'Claude Code', detail: 'Opus', onOpen: noop }));
  assert.match(shown, /<b class="ai-chip-name">Claude Code<\/b>/);
});

test('새 작업 시트: 제목은 "새 작업", 에이전트 그림·이름·폴더는 가운데, 모델 칩과 둥근 보내기는 아래 입력창에', () => {
  const src = read('../src/ui/HomeAi.jsx');
  assert.match(src, /<Sheet full open=\{open\} onClose=\{\(\) => \{ if \(!busy\) setOpen\(false\); \}\} title=\{t\('solo\.newTask'\)\} titleEnd=\{<UsageRing room=\{room\} data=\{limits\} ai=\{connection\} onRefresh=\{refreshLimits\} \/>\}>/);
  const box = src.slice(src.indexOf('<Sheet full open={open}'));
  assert.match(box, /<span className="task-mark" aria-hidden="true"><PlatformIcon id=\{connection\} label=\{label\} size=\{34\} \/><\/span>[^]*?<button type="button" className="task-agent"[^\n]*\n\s*<span>\{label\}<\/span>/, '에이전트: 그림과 이름');
  assert.ok(box.indexOf('className="task-picks"') < box.indexOf('task-compose"'), '에이전트·폴더가 쓰는 칸 위');
  assert.ok(box.indexOf('task-compose"') < box.indexOf('className="ai-chip-model"') && box.indexOf('className="ai-chip-model"') < box.indexOf('composer-send'), '모델 칩 다음 보내기');
  // 에이전트를 고르면 connection 이 바뀌어 이름과 모델 칩이 함께 바뀌어요
  assert.match(src, /const changeAgent = id => \{ choose\(\{ ai: id \}\);/);
  assert.match(box, /only="agent"[^\n]*onAgent=\{\(id\) => \{ if \(id !== connection\) changeAgent\(id\); setAgentOpen\(false\); \}\}/);
  assert.equal(ko('mobile.aiHome.agentPickAria', { name: 'Codex' }), '에이전트: Codex, 바꾸기');
  assert.equal(en('mobile.aiHome.agentPickAria', { name: 'Codex' }), 'Agent: Codex, change');
});

test('시트 제목의 앞 아이콘은 내 봇 시트와 같은 자리·같은 모양(Sheet titleLead)', () => {
  assert.match(read('../src/ui/parts.jsx'), /className=\{`sheet-title\$\{look\.titleLead \? ' has-lead' : ''\}`\}>\{look\.titleLead\}\{look\.title/);
  assert.match(read('../src/mobile.css'), /\.sheet-title\.has-lead \{ display: flex; align-items: center; gap: var\(--sp-2\); \}/);
});
