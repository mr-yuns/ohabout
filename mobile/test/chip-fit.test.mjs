// 작업 화면 입력칸의 두 칩(단계 C G3): 승인 방식은 짧은 이름, 플랫폼 칩은 아이콘 · 모델(· 추론 강도) · 자물쇠(플랫폼 이름 없음),
// 좁으면 조각을 통째로 빼고(app/src/lib/chipFit.js) 말줄임으로 글자 가운데를 자르지 않음. "기본" 낱말 없음.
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
let vite;
let meter;
test.before(async () => {
  vite = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  meter = await vite.ssrLoadModule('/src/ui/AiTaskMeter.jsx');
});
test.after(() => vite?.close());

const ais = [
  { id: 'claude', choices: [{ id: 'claude-opus-4-5', name: 'Opus 4.5', efforts: ['low', 'medium', 'high'], defaultEffort: 'high' }] },
  { id: 'codex', choices: [{ id: 'gpt-5.1-codex', name: 'GPT-5.1-Codex', efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' }] },
];
const task = (mode) => ({ opts: { model: '', effort: '', mode }, save: async () => true, failed: false });
const room = { remote: null };

test('승인 방식 짧은 이름: Claude·Codex·ACP 의 값마다(긴 이름은 시트에)', () => {
  const cases = [['claude', 'default', 'ask'], ['claude', 'acceptEdits', 'acceptEdits'], ['claude', 'auto', 'auto'], ['claude', 'plan', 'plan'], ['claude', 'bypassPermissions', 'bypass'], ['claude', 'dontAsk', 'dontAsk'],
    ['codex', 'read-only', 'readOnly'], ['codex', 'auto', 'auto'], ['codex', 'full-access', 'fullAccess'], ['codex', 'plan', 'plan'], ['codex', 'by-trust', 'byTrust'], ['codex', 'write-ask', 'writeAsk'], ['codex', 'profile', 'profile'], ['codex', '', 'unknown'],
    ['cursor', '', 'ask'], ['cursor', 'default', 'ask'], ['kiro', 'acceptEdits', 'acceptEdits'], ['gemini', 'bypassPermissions', 'bypass']];
  for (const [ai, mode, key] of cases) assert.equal(meter.modeShort(ai, mode), ko(`ai.modeShort.${key}`), `${ai} ${mode}`);
  assert.equal(meter.modeShort('claude', null), '');
  assert.equal(ko('ai.modeShort.acceptEdits'), '파일 수정 안 묻기');
  assert.equal(en('ai.modeShort.byTrust'), 'By trust');
});

test('짧은 이름은 한국어 9자 이내이고 ko·en 키가 같음', async () => {
  const { default: kAi } = await import('../../app/core/i18n/ko/ai.mjs');
  const { default: eAi } = await import('../../app/core/i18n/en/ai.mjs');
  assert.deepEqual(Object.keys(kAi.modeShort), Object.keys(eAi.modeShort));
  for (const v of Object.values(kAi.modeShort)) assert.ok(v.length <= 10, `짧은 이름: ${v}`);
});

test('플랫폼 칩(fit): 플랫폼 이름 없이 아이콘 · 모델 · 추론 강도 · 자물쇠, 화면 읽기에는 이름(Claude Code)과 모델 전체', () => {
  const fit = { ais, measure: null, show: { mode: true, model: true, effort: true }, mode: '매번 묻기', model: 'Opus 4.5', effort: '높음' };
  const html = renderToStaticMarkup(React.createElement(meter.TaskPlatformChip, { room: { remote: { mac: null, on() {}, off() {} } }, ai: 'claude', task: task('default'), fit }));
  assert.match(html, /class="ai-chip fit"/);
  assert.doesNotMatch(html, /ai-chip-name/, '칩 글에 플랫폼 이름 없음');
  assert.match(html, /<span class="ai-chip-model">Opus 4\.5 · [^<]+<\/span>/);
  assert.match(html, /aria-label="Claude Code · Opus 4\.5 · [^"]+"/);
  assert.doesNotMatch(html, /기본/);
  // 좁으면 추론 강도, 그다음 모델을 통째로 뺌(화면 읽기는 그대로 전체)
  const narrow = renderToStaticMarkup(React.createElement(meter.TaskPlatformChip, { room: { remote: { mac: null, on() {}, off() {} } }, ai: 'claude', task: task('default'), fit: { ...fit, show: { mode: true, model: true, effort: false } } }));
  assert.match(narrow, /<span class="ai-chip-model">Opus 4\.5<\/span>/);
  assert.match(narrow, /aria-label="Claude Code · Opus 4\.5 · [^"]+"/);
  const tiny = renderToStaticMarkup(React.createElement(meter.TaskPlatformChip, { room: { remote: { mac: null, on() {}, off() {} } }, ai: 'claude', task: task('default'), fit: { ...fit, show: { mode: false, model: false, effort: false } } }));
  assert.doesNotMatch(tiny, /ai-chip-model/);
});

test('승인 방식 칩(fit): 짧은 이름, 좁으면 방패만(화면 읽기는 긴 이름)', () => {
  const fit = { ais, show: { mode: true, model: true, effort: true }, mode: meter.modeShort('claude', 'acceptEdits') };
  const html = renderToStaticMarkup(React.createElement(meter.TaskModeChip, { ai: 'claude', task: task('acceptEdits'), fit }));
  assert.match(html, /class="ai-meter fit"/);
  assert.match(html, /<span>파일 수정 안 묻기<\/span>/);
  assert.match(html, new RegExp(`aria-label="[^"]*${ko('main.aiOptions.claudeMode.acceptEdits.label')}`));
  const tiny = renderToStaticMarkup(React.createElement(meter.TaskModeChip, { ai: 'claude', task: task('acceptEdits'), fit: { ...fit, show: { mode: false } } }));
  assert.doesNotMatch(tiny, /<span>/, '방패와 ▾ 만');
  assert.match(tiny, new RegExp(`aria-label="[^"]*${ko('main.aiOptions.claudeMode.acceptEdits.label')}`), '글이 빠져도 화면 읽기는 승인 방식 전체 이름');
});

test('MA5b-23 승인 방식 칩: 에이전트의 자기 모드가 앞에, 묻지 않게 하는 모드는 위험 색', () => {
  const ask = ko('ai.modeShort.ask');
  const kiro = { ...task(''), opts: { model: '', effort: '', mode: '', agentModes: [{ name: 'Autopilot', risky: true }] } };
  const fit = { ais, show: { mode: true, model: true, effort: true }, mode: meter.modeShort('kiro', '', kiro.opts.agentModes) };
  const html = renderToStaticMarkup(React.createElement(meter.TaskModeChip, { ai: 'kiro', task: kiro, fit }));
  assert.match(html, /class="ai-meter fit danger"/);
  assert.match(html, /<span>Autopilot<\/span>/, "'매번 묻기'는 칩에 덧붙이지 않음");
  assert.match(html, /aria-label="[^"]*Autopilot"/);
  assert.equal(meter.modeLabel('gemini', 'acceptEdits', [{ name: 'Plan' }]), `Plan · ${ko('main.aiOptions.acpMode.acceptEdits.label')}`);
  assert.equal(meter.modeShort('gemini', 'acceptEdits', [{ name: 'Plan' }]), `Plan · ${ko('ai.modeShort.acceptEdits')}`);
  assert.equal(meter.modeShort('gemini', '', []), ask, '보통 모드면 예전 그대로');
  const start = renderToStaticMarkup(React.createElement(meter.StartModeChip, { ai: 'kiro', mode: '', agentModes: kiro.opts.agentModes, onPick() {} }));
  assert.match(start, /class="ai-meter danger"[\s\S]*<span>Autopilot<\/span>/);
  assert.deepEqual(meter.agentModesOf({}), [], '옛 Mac');
});

test('작업 화면이 두 칩에 같은 맞추기 값을 주고, 칩 CSS 는 퍼센트 상한 없이(fit)', () => {
  const home = read('../src/ui/HomeAi.jsx');
  assert.match(home, /const chipFit = useChipFit\(room, ai, task, remote\);/);
  assert.match(home, /composerFoot=\{<TaskModeChip ai=\{ai\} task=\{task\} fit=\{chipFit\} ask=\{askMode\} \/>\}/);
  assert.match(home, /composerChip=\{<TaskPlatformChip room=\{room\} remote=\{remote\} ai=\{ai\} task=\{task\} fit=\{chipFit\} ask=\{askModel\} unlinked=\{unlinked\} \/>\}/);
  const css = read('../src/ui/tasks.css');
  assert.match(css, /\.ai-meter\.fit \{ max-width: none;/);
  assert.match(css, /\.ai-chip\.fit \{ max-width: none; \}/);
  assert.match(read('../src/ui/aiChip.css'), /@media \(max-width: 359px\) \{ \.ai-chip:not\(\.fit\) \.ai-chip-model:not\(\.main\), \.ai-chip-effort \{ display: none; \} \}/, '좁은 폰에서도 맞춘 칩은 모델 글을 JS 가 정함');
  const shot = read('../scripts/ui-shot.mjs');
  assert.doesNotMatch(shot, /name: '기본 모델'/, '촬영용 가짜 Mac 도 실제 모델 이름');
});

test('칩의 글은 작업·새 작업·작업 공간·채널이 같은 굵기이고, 채널 봇 칩의 긴 모델 글은 줄어들어요', () => {
  const css = read('../src/ui/aiChip.css');
  const rule = (sel) => css.split('\n').find((l) => l.startsWith(`${sel} {`)) || '';
  for (const sel of ['.ai-chip-name', '.ai-chip-model']) { assert.match(rule(sel), /font-weight: inherit/); assert.match(rule(sel), /text-overflow: ellipsis/); }
  assert.doesNotMatch(css, /\.ai-chip[^\n]*font-weight: [5-9]00/);
});

test('질문 단추의 긴 이름은 칸보다 넓어지지 않아요(영어 + 가장 큰 글씨)', () => {
  const css = read('../src/mobile.css').split('\n').find((l) => l.startsWith('.decide-btn {'));
  assert.match(css, /min-width: fit-content/);
  assert.match(css, /white-space: normal/);
});
