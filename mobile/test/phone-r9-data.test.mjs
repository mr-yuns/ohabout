// 2026-12 r9 소유자 결정(폰에서 보는 데이터)을 다시 어긋나지 않게 지키는 검사예요.
//   1. 명령 출력: Mac 이 명령 단계에 명령과 앞뒤만 남긴 출력을 보내요(app/electron/remoteAi.mjs commandIO). 폰은 펼친 명령 칸에 출력을 그리고,
//      "명령 출력은 Mac에서 볼 수 있어요."는 출력 칸을 받지 못한 단계(옛 Mac·기록 쪽의 자리가 모자라 뺀 오래된 단계)에만 보여요.
//   2. 새 작업 시트의 추론 강도: 제목이 "플랫폼 · 모델 · 추론 강도"인데 막대가 없었어요(시작 요청이 모델만 보냄). 작업 화면 칩과 같은 부품(플랫폼 → 모델 → 추론 강도)이고,
//      처음 값은 그 플랫폼에서 마지막으로 고른 값(D20), 고른 추론 강도는 solo.start 에 실려 Mac 이 작업 화면의 칩과 같은 길로 그 작업에 적어요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ko } from './support/dict.mjs';
import { e2ee, openSigned as openFromSelf, sealSigned as sealToSelf } from '@core/index.mjs';
import { RemoteAi, StreamView } from '../src/bridge/remote.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const css = read('../src/mobile.css');

let vite;
let steps;
let mac;
let home;
let chip;
test.before(async () => {
  vite = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  steps = await vite.ssrLoadModule('/src/ui/AiSteps.jsx');
  mac = await import('../../app/electron/remoteAi.mjs');
  home = await vite.ssrLoadModule('/src/ui/HomeAi.jsx');
  chip = await vite.ssrLoadModule('/src/ui/AiChip.jsx');
});
test.after(() => vite?.close());

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const turn = (parts) => renderToStaticMarkup(React.createElement(steps.StepsOpen.Provider, { value: true }, React.createElement(steps.TurnParts, { foldKey: `r9-${Math.random()}`, parts, took: 0, answer: true, mode: 'verbose' })));
const body = (html) => html.slice(html.indexOf('class="ai-step-body"'));
// Mac 의 원래 단계(feed 모양) → Mac 이 폰에 보내는 모양(remoteAi.mjs slimPart)
const relayed = (part) => mac.slimPart({ id: 'c1', kind: 'tool', tool: 'Bash', group: 'command', label: '명령 실행', target: '장바구니 시험', status: 'error', exit: 1, ms: 3200, ...part });

test('명령 출력: Mac 이 보낸 명령과 출력이 펼친 칸에 보이고, Mac 안내는 없어요', () => {
  const log = Array.from({ length: 300 }, (_, i) => `ok ${i} - cart case ${i}`).join('\n');
  const p = relayed({ input: 'npm test -- cart', output: log });
  assert.equal(p.input, 'npm test -- cart');
  assert.equal(p.output.split('\n').length, 81, '앞 40줄 · 생략 한 줄 · 뒤 40줄');
  const html = body(turn([p]));
  assert.match(html, /class="ai-step-pre selectable cmd"><span class="ai-step-prompt" aria-hidden="true">\$ <\/span>npm test -- cart<\/pre>/, '설명이 아니라 실제 명령');
  assert.ok(html.includes(`>${ko('ai.parts.result')}</p>`), '결과 머리글');
  assert.ok(html.includes('ok 0 - cart case 0') && html.includes('ok 299 - cart case 299'), '앞뒤 줄');
  assert.ok(html.includes(esc('… (220줄 생략) …')), '가운데는 생략 한 줄');
  assert.ok(!html.includes('ok 150 - cart case 150'));
  assert.ok(!html.includes(ko('mobile.aiParts.outputOnMac')), '출력을 받았으면 Mac 안내 없음');
});

test('명령 출력: 받았지만 비어 있으면(출력 없는 명령·아직 도는 명령) 명령만 보이고 Mac 안내는 없어요', () => {
  for (const status of ['done', 'running']) {
    const p = relayed({ input: 'mkdir -p dist', status, exit: 0 });
    assert.equal(p.output, '', 'Mac 은 빈 출력 칸도 보냄');
    const html = body(turn([p]));
    assert.match(html, /\$ <\/span>mkdir -p dist<\/pre>/);
    assert.ok(!html.includes(`>${ko('ai.parts.result')}</p>`), `${status}: 빈 결과 칸은 그리지 않음`);
    assert.ok(!html.includes(ko('mobile.aiParts.outputOnMac')), `${status}: Mac 안내 없음`);
  }
});

test('명령 출력: 출력 칸이 없는 단계(옛 Mac·기록에서 자리가 모자라 뺀 단계)만 "Mac에서 볼 수 있어요"', () => {
  const p = relayed({ input: 'npm test -- cart', output: 'PASS' });
  delete p.input;
  delete p.output;
  const html = body(turn([p]));
  assert.ok(html.includes(ko('mobile.aiParts.outputOnMac')));
  // 기록 쪽: 조각을 다 얹고 남은 자리에 새 줄부터 출력을 싣고, 오래된 줄은 출력 없이 와서 안내가 보여요
  const entries = [];
  for (let i = 0; i < 30; i++) {
    entries.push({ id: `m${i}`, type: 'me', text: `질문 ${i}` });
    entries.push({ id: `a${i}`, type: 'ai', text: `답 ${i}`, parts: Array.from({ length: 60 }, (_, k) => ({ id: `t${i}-${k}`, kind: 'tool', tool: 'Bash', group: 'command', label: '명령 실행', target: `case ${k}`, input: `npm test -- ${k}`, output: 'x'.repeat(3000), status: 'done' })) });
  }
  const page = mac.slimPage(entries).filter((e) => e.parts);
  const newest = body(turn([page.at(-1).parts.at(-1)]));
  const oldest = body(turn([page[0].parts[0]]));
  assert.ok(!newest.includes(ko('mobile.aiParts.outputOnMac')) && newest.includes('xxx'), '새 단계는 출력');
  assert.ok(oldest.includes(ko('mobile.aiParts.outputOnMac')), '오래된 단계는 안내');
});

test('명령 출력: 다른 단계(파일 읽기·고치기)는 Mac 이 입력·출력을 보내지 않아 펼칠 것이 없어요', () => {
  const read = mac.slimPart({ id: 'r1', kind: 'tool', tool: 'Read', group: 'read', label: '파일 읽기', target: 'src/cart.js', status: 'done', input: '/Users/me/shop/src/cart.js', output: 'export const SECRET = 1' });
  const edit = mac.slimPart({ id: 'e1', kind: 'tool', tool: 'Edit', group: 'edit', label: '고치기', target: 'cart.js', status: 'done', input: '{"old_string":"a"}', output: 'SECRET-EDIT' });
  const html = turn([read, edit]);
  assert.ok(!html.includes('SECRET') && !html.includes('/Users/me'));
  assert.doesNotMatch(html, /aria-expanded/);
});

test('명령 출력: 진행 중에 받은 출력도 StreamView 가 그대로 들고, 긴 줄은 접어 넘기고 높이 안에서 밀어 봐요', () => {
  const view = new StreamView({ live: { streamId: 's1', parts: [] } });
  const first = relayed({ input: 'npm test', output: 'ok 1', status: 'running' });
  view.apply([{ streamId: 's1', changes: [first] }]);
  view.apply([{ streamId: 's1', changes: [{ ...first, output: 'ok 1\nok 2', status: 'done' }] }]);
  assert.equal(view.parts[0].output, 'ok 1\nok 2');
  assert.equal(view.parts[0].input, 'npm test');
  const rule = (sel) => css.match(new RegExp(`(?:^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`))?.[1] || '';
  const pre = rule('.ai-step-pre');
  for (const want of [/white-space: pre-wrap/, /overflow-wrap: anywhere/, /max-height: 18rem/, /overflow-y: auto/, /overscroll-behavior: contain/]) assert.match(pre, want);
});

// ---------- 2. 새 작업 시트의 추론 강도

const EFFORTS = ['low', 'medium', 'high', 'xhigh'];
const INFO = {
  device: 'MacBook', agentSessionModels: true, startEffort: true, folders: ['/work/shop'], defaultFolder: '',
  ais: [
    { id: 'claude', name: 'Claude Code', ok: true, choices: [{ id: 'opus', name: 'Opus', efforts: EFFORTS, defaultEffort: 'high' }, { id: 'haiku', name: 'Haiku' }], last: { model: 'opus', effort: 'medium' } },
    { id: 'codex', name: 'Codex', ok: true, choices: [{ id: 'gpt-5', name: 'GPT-5', efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' }], last: { model: '', effort: '' } },
    { id: 'kiro', name: 'Kiro', ok: true, choices: [{ id: 'auto', name: 'Auto' }], last: { model: 'auto' } },
  ],
};
const AVAILABLE = [{ id: 'claude', label: 'Claude Code' }, { id: 'codex', label: 'Codex' }, { id: 'kiro', label: 'Kiro' }];
const pane = (props) => renderToStaticMarkup(React.createElement(home.StartPlatformPane, { available: AVAILABLE, ais: INFO.ais, connection: 'claude', withEffort: true, onAgent: () => {}, onPick: async () => true, ...props }));
const taskPane = (opts) => renderToStaticMarkup(React.createElement(chip.ModelPane, { ai: 'claude', ais: INFO.ais, opts, save: async () => true, name: 'start-model' }));

test('새 작업 시트: 처음 값은 그 플랫폼에서 마지막으로 고른 모델·추론 강도(D20), 시트에서 고른 것이 있으면 그것', () => {
  assert.deepEqual(home.startPick(INFO, 'claude').sel, { model: 'opus', effort: 'medium' });
  assert.deepEqual(home.startPick(INFO, 'codex').sel, { model: '', effort: '' }, '기억한 값이 기본이면 기본');
  assert.deepEqual(home.startPick(INFO, 'kiro').sel, { model: 'auto', effort: '' }, '추론 강도가 없는 플랫폼');
  assert.deepEqual(home.startPick(INFO, 'claude', { claude: { model: 'opus', effort: 'xhigh' } }).sel, { model: 'opus', effort: 'xhigh' });
  assert.deepEqual(home.startPick(INFO, 'codex', { claude: { model: 'haiku', effort: '' } }).sel, { model: '', effort: '' }, '다른 플랫폼에서 고른 값은 번지지 않음');
  // 옛 Mac(새 작업에 추론 강도를 받지 않음): 막대 없이 모델만, 기억한 값도 모름
  const old = home.startPick({ ...INFO, startEffort: undefined }, 'claude');
  assert.equal(old.withEffort, false);
  assert.deepEqual(old.sel, { model: '', effort: '' });
});

test('새 작업 시트: 플랫폼(아이콘과 이름) → 모델 → 추론 강도 막대, 작업 화면 칩과 같은 부품(ModelPane)', () => {
  const html = pane({ sel: { model: 'opus', effort: 'medium' } });
  // 플랫폼 줄: 아이콘 바로 뒤에 이름(D12), 지금 고른 줄만 체크
  for (const row of AVAILABLE) assert.match(html, new RegExp(`<span class="bs-icon" aria-hidden="true"><span class="agent-icon">[\\s\\S]*?</span></span><span class="bs-label">${row.label}</span>`), row.label);
  assert.equal(html.split('aria-checked="true"').length - 1, 1);
  // 차례: 플랫폼 → 모델 → 추론 강도
  const order = [html.indexOf('role="radiogroup"'), html.indexOf('class="model-pane"'), html.indexOf('class="effort-row"')];
  assert.ok(order.every((i) => i > 0) && order[0] < order[1] && order[1] < order[2], `차례 ${order}`);
  assert.match(html, /<input type="range"[^>]*min="0"[^>]*max="3"[^>]*value="1"/, '고른 단계(보통)에 손잡이');
  // 작업 화면 칩(TaskPlatformChip)이 그리는 ModelPane 과 같은 마크업
  assert.ok(html.includes(taskPane({ model: 'opus', effort: 'medium' })), '같은 부품·같은 모양');
});

test('새 작업 시트: 추론 강도를 모르는 모델·플랫폼과 옛 Mac 에서는 막대가 없어요', () => {
  assert.doesNotMatch(pane({ sel: { model: 'haiku', effort: '' } }), /effort-row/, '단계를 모르는 모델');
  assert.doesNotMatch(pane({ connection: 'kiro', sel: { model: 'auto', effort: '' } }), /effort-row/, '추론 강도가 없는 플랫폼');
  assert.doesNotMatch(pane({ sel: { model: 'opus', effort: 'medium' }, withEffort: false }), /effort-row/, '옛 Mac');
});

test('새 작업 시트: 고른 추론 강도를 시작 요청(solo.start)에 실어요 — 기본("")도 그대로, 옛 Mac 에는 보내지 않음', async () => {
  const pair = e2ee.generateKeyPair();
  const ME = { userId: 4, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
  const sent = [];
  const remote = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, timeoutMs: 2000 });
  remote.onMessage({ type: 'mac_status', macs: [{ sid: '1'.repeat(24), device: 'MacBook', online: true, lastSeen: '2026-12-16T01:00:00Z' }] });
  const opened = (m) => openFromSelf(m.body, ME, { id: m.id, dir: 'p2m' }).value;
  const answer = (m) => { const s = sealToSelf({ t: 'result', re: m.id, ok: true, value: { key: 'claude:n' } }, ME, { dir: 'm2p', from: 'mac' }); remote.onMessage({ type: 'remote', id: s.id, fromSid: '1'.repeat(24), body: s.body }); };
  for (const [args, want] of [
    [['claude', '/work/shop', 'opus', 'high'], { ai: 'claude', folder: '/work/shop', model: 'opus', effort: 'high' }],
    [['claude', '/work/shop', '', ''], { ai: 'claude', folder: '/work/shop', model: '', effort: '' }],
    [['claude', '/work/shop', 'opus'], { ai: 'claude', folder: '/work/shop', model: 'opus' }],
    [['claude', '/work/shop'], { ai: 'claude', folder: '/work/shop' }],
    [['claude', '/work/shop', 'opus', 'high', 'plan', false], { ai: 'claude', folder: '/work/shop', model: 'opus', effort: 'high', mode: 'plan' }],
    [['claude', '/work/shop', undefined, undefined, 'bypassPermissions', true], { ai: 'claude', folder: '/work/shop', mode: 'bypassPermissions', confirm: true }],
  ]) {
    const p = remote.solo.start(...args);
    const m = sent.at(-1);
    assert.deepEqual(opened(m), { op: 'solo.start', args: want });
    answer(m);
    assert.equal(await p, 'claude:n');
  }
  // 시트는 새 Mac 이면 모델과 추론 강도를 함께, 옛 Mac 이면 모델만 보내요(HomeAi StartBox send)
  const src = read('../src/ui/HomeAi.jsx');
  assert.match(src, /remote\.solo\.start\(kind, value, withEffort \|\| info\?\.agentSessionModels \? selectedModel : undefined, withEffort \? sel\.effort : undefined, mode\.send, mode\.send !== undefined && sure\[kind\] === mode\.send\)/);
  assert.match(src, /<StartPlatformPane only="model" available=\{available\} ais=\{info\?\.ais \|\| \[\]\} connection=\{connection\} sel=\{sel\} withEffort=\{withEffort\}/);
  assert.match(src, /<Sheet open=\{pickOpen\} onClose=\{\(\) => setPickOpen\(false\)\} title=\{t\('ai\.chat\.model'\)\}>/);
  assert.match(src, /const modelShown = modelText\(info\?\.ais, connection, withEffort \? sel : \{ model: selectedModel \}\);/);
  assert.match(src, /<span className="ai-chip-model">\{modelShown \|\| t\('ai\.chat\.model'\)\}<\/span>/, '칩에도 모델 · 추론 강도(작업 화면 칩과 같은 글)');
});

test('새 작업 시트: 플랫폼 칩은 그 줄 끝까지 "모델 · 추론 강도"를 쓰고, 넘치면 다음 줄 오른쪽으로(입력칸 줄의 62% 상한은 그대로)', () => {
  const tasksCss = read('../src/ui/tasks.css');
  const chipCss = read('../src/ui/aiChip.css');
  assert.match(chipCss, /\.ai-chip \{[^}]*max-width: 62%;/, '입력칸 줄(승인 칩·보내기와 나눔)');
  assert.match(tasksCss, /\n\.task-start-tools \.ai-chip \{ max-width: 100%; margin-left: auto; \}/, '새 작업 줄');
  assert.match(tasksCss, /\n\.task-start-tools \{ display: flex; flex-wrap: wrap;/, '승인 방식 칩·그림 단추와 함께 넘치면 줄바꿈(PH-018)');
});

test('폰의 진행 모습: 스스로 이어 답하는 차례(auto)인지 처음 받은 모습과 시작 알림에서 알고, 옛 Mac 이 싣지 않으면 아님', () => {
  const v = new StreamView({ live: { streamId: 's1', auto: true, parts: [] } });
  assert.equal(v.auto, true);
  v.apply([{ streamId: 's2', begin: true, kind: 'chat' }]);
  assert.equal(v.auto, false);
  v.apply([{ streamId: 's3', begin: true, kind: 'chat', auto: true }]);
  assert.equal(v.auto, true);
  v.reset({ live: { streamId: 's4', parts: [] } });
  assert.equal(v.auto, false);
});
