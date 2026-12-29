// 2026-12 r8(실제 iPhone 에서 소유자가 찾은 에이전트 탭 결함): 다시 어긋나지 않게 지키는 검사예요.
//   1. 명령 단계를 펼치면 안이 비어 있었어요: 단계 줄은 눌러서 펼쳐도 그릴 것이 없었어요(폰은 Mac 의 명령 출력을 받지 않음, docs/remote-ai.md).
//      펼치면 명령(받았으면 출력도)과 안내가 보이고, 펼쳐도 보일 것이 없는 줄은 누르는 줄이 아니어야 해요.
//   2. 플랫폼 칩 시트의 추론 강도 막대가 깨져 보였어요: 폰의 입력칸 모양(테두리·바탕·높이·여백·초점 고리)이 단계 막대의 range 에도 걸려
//      손잡이 줄 위에 빈 입력칸이 덮였어요(어두운 화면은 시트 입력칸 바탕까지). 그 모양을 range 에서 모두 걷었는지 봐요.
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
const css = read('../src/mobile.css');
const chipCss = read('../src/ui/aiChip.css');
const slideCss = read('../../app/src/ui/slide.css');

let vite;
let steps;
let chip;
test.before(async () => {
  vite = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  steps = await vite.ssrLoadModule('/src/ui/AiSteps.jsx');
  chip = await vite.ssrLoadModule('/src/ui/AiChip.jsx');
});
test.after(() => vite?.close());

const OUT = ['> real-shop@1.4.0 test', '> node --test test/cart.test.js', '', '▶ cart', '  ✖ total multiplies price by qty (1.92ms)', '    12000 !== 36000', '        at TestContext.<anonymous> (file:///Users/me/real-shop/test/cart.test.js:18:10)', 'ℹ fail 1'].join('\n');
// 출력 칸이 없는 명령 단계(옛 Mac, 또는 기록 쪽의 자리가 모자라 출력을 뺀 단계: 이름·대상·상태·종료 코드·걸린 시간만, phone-r9-data 참고)
const cmd = (extra = {}) => ({ id: 'c1', kind: 'tool', tool: 'Bash', group: 'command', label: '명령 실행', target: 'npm test -- cart', status: 'error', exit: 1, ms: 3200, ...extra });
const turn = (parts, mode = 'verbose') => renderToStaticMarkup(React.createElement(steps.StepsOpen.Provider, { value: true }, React.createElement(steps.TurnParts, { foldKey: `r8-${Math.random()}`, parts, took: 0, answer: true, mode })));
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// 펼친 줄(.ai-step.open)마다 안쪽(.ai-step-body · .ai-step-kids)이 있는지
const openSteps = (html) => html.split(/<div class="ai-step(?=[ "])/).slice(1).filter((s) => /^[^"]*\bopen\b/.test(s));

test('명령 단계: 펼치면 "$ 명령"과 받은 출력이 안에 보여요(출력을 받은 경우)', () => {
  const html = turn([cmd({ input: 'npm test -- cart', output: OUT })]);
  const body = html.slice(html.indexOf('class="ai-step-body"'));
  assert.ok(html.includes('class="ai-step-body"'), '펼친 줄에 안쪽 칸이 있음');
  assert.match(body, /class="ai-step-pre selectable cmd"><span class="ai-step-prompt" aria-hidden="true">\$ <\/span>npm test -- cart<\/pre>/);
  assert.ok(body.includes(`>${ko('ai.parts.result')}</p>`), '결과 머리글');
  assert.ok(body.includes(esc('12000 !== 36000')) && body.includes(esc('file:///Users/me/real-shop/test/cart.test.js:18:10')), '출력 줄(긴 줄 포함)이 그대로');
  assert.ok(!body.includes(ko('mobile.aiParts.outputOnMac')), '출력이 있으면 Mac 안내는 없음');
});

test('명령 단계: 출력 칸이 없는 모양(옛 Mac·뺀 단계)으로도 펼친 안이 비지 않아요 — 명령과 "출력은 Mac 에서" 안내', () => {
  const html = turn([cmd()]);
  const open = openSteps(html);
  assert.equal(open.length, 1, '명령 줄이 펼쳐짐');
  assert.match(open[0], /class="ai-step-body"><pre class="ai-step-pre selectable cmd"><span class="ai-step-prompt" aria-hidden="true">\$ <\/span>npm test -- cart<\/pre><p class="ai-step-note">/);
  assert.ok(open[0].includes(ko('mobile.aiParts.outputOnMac')));
  assert.ok(en('mobile.aiParts.outputOnMac') && en('mobile.aiParts.outputOnMac') !== ko('mobile.aiParts.outputOnMac'), '영어 사전에도 있음');
  // 접힌 보통 보기에서도 명령 줄은 누를 수 있는 줄(펼칠 것이 있음)
  const compact = renderToStaticMarkup(React.createElement(steps.PartList, { parts: [cmd()], grouped: false }));
  assert.match(compact, /<button type="button" class="ai-step-head" aria-expanded="false">/);
});

test('펼쳐도 보일 것이 없는 줄(짧은 대상의 읽기·찾기·고친 파일)은 누르는 줄이 아니고, 펼친 채로 그려지지 않아요', () => {
  const parts = [
    { id: 'r1', kind: 'tool', group: 'read', label: '파일 읽기', target: 'src/cart.js', status: 'done' },
    { id: 's1', kind: 'tool', group: 'search', label: '검색', target: 'total(', status: 'done' },
    { id: 'd1', kind: 'diff', file: 'src/cart.js', added: 8, removed: 2, status: 'done' },
  ];
  // 자세히 보기(줄마다)와 보통 보기의 낱줄(묶지 않은 목록)
  for (const mode of ['verbose', 'flat']) {
    const html = mode === 'verbose' ? turn(parts, mode) : renderToStaticMarkup(React.createElement(steps.PartList, { parts, grouped: false }));
    assert.equal(openSteps(html).length, 0, `${mode}: 빈 줄을 펼쳐 두지 않음`);
    assert.doesNotMatch(html, /aria-expanded/, `${mode}: 펼침 단추가 없음`);
    assert.equal(html.split('class="ai-step-caret"').length - 1, 3, `${mode}: 펼침 표시 자리만 남겨 꼬리가 같은 끝에 섬`);
  }
  assert.match(css, /\.ai-step-caret \{ flex: none; width: 12px; \}/, '펼침 표시(12)와 같은 너비');
  // 펼친 줄은 언제나 안쪽 칸이 있음(명령·보조 에이전트 줄)
  const mixed = turn([...parts, cmd(), { id: 'g1', kind: 'tool', tool: 'Agent', group: 'agent', label: '보조 에이전트', target: '문서 링크 확인', status: 'done', note: '깨진 링크 2개를 찾음' }]);
  const open = openSteps(mixed);
  assert.equal(open.length, 2);
  for (const s of open) assert.match(s, /class="ai-step-(body|kids)"/, '펼친 줄 안이 비어 있지 않음');
});

test('펼친 명령 칸의 모양: 이름과 같은 선, 긴 줄은 접어 넘기고 높이는 화면 안에서 스크롤', () => {
  const rule = (sel) => css.match(new RegExp(`(?:^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`))?.[1] || '';
  const pre = rule('.ai-step-pre');
  assert.match(pre, /white-space: pre-wrap/);
  assert.match(pre, /overflow-wrap: anywhere/);
  assert.match(pre, /max-height: 18rem/);
  assert.match(pre, /overflow-y: auto/);
  assert.match(pre, /font-family: var\(--mono\)/);
  assert.match(rule('.ai-step-body'), /margin: 0 0 6px 22px/, '표시 아이콘 14 + 간격 8');
});

// 폰 입력칸의 공통 모양(mobile.css 의 input 규칙)에서 range 가 받으면 막대를 덮는 값들
const FIELD_PROPS = ['background-color', 'border', 'border-radius', 'padding', 'min-height'];
const props = (body) => Object.fromEntries(body.split(';').map((d) => d.trim()).filter(Boolean).map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()]));

test('추론 강도 막대: 폰 입력칸 모양을 range 에서 모두 걷어요(테두리·바탕·높이 48·여백·초점 고리)', () => {
  const field = props(css.match(/\ninput, textarea, select \{([^}]*)\}/)[1]);
  for (const k of FIELD_PROPS) assert.ok(k in field, `입력칸 규칙에 ${k}`);
  const reset = props(css.match(/\n\.step-range input\[type="range"\] \{([^}]*)\}/)?.[1] || '');
  assert.equal(reset['min-height'], '0', '입력칸 높이(48)를 받지 않음');
  assert.equal(reset.padding, '0');
  assert.equal(reset.border, '0');
  assert.equal(reset['border-radius'], '0');
  assert.equal(reset.background, 'transparent', '바탕은 비워 길·채움이 보임');
  assert.equal(reset['box-shadow'], 'none', '초점 고리를 덮지 않음(손잡이가 고리를 그림)');
  // 걷는 규칙(.step-range input[type="range"], 0-2-1)이 입력칸 규칙(input:focus·input:disabled, 0-1-1)보다 셈
  assert.match(css, /\ninput:focus, textarea:focus, select:focus \{/);
  // 어두운 화면의 시트 입력칸 바탕(:root[data-theme="dark"] :is(.sheet …) input…)도 range 는 빼요(시트 안 막대 위에 회색 상자가 덮였음)
  const dark = css.match(/:root\[data-theme="dark"\] :is\(\.sheet[^{]*\{ background-color: var\(--chip\); \}/)?.[0] || '';
  assert.ok(dark, '어두운 시트 입력칸 규칙');
  assert.match(dark, /input:not\(\[type="checkbox"\]\):not\(\[type="radio"\]\):not\(\[type="range"\]\)/);
  // 막대 높이와 길·손잡이 자리: 누르는 칸 28(위아래 -5) 안에서 길(위 7, 높이 4)이 가운데(공용 slide.css 18 기준)
  assert.match(chipCss, /\.effort-slider \.step-range input\[type=range\] \{ height: 28px; margin: -5px 0; \}/);
  assert.match(slideCss, /\.step-range input\[type=range\] \{[^}]*height: 18px;/);
  assert.match(slideCss, /\.step-track \{[^}]*top: 7px; height: 4px;/);
});

test('모델 시트: "기본 설정·기본 모델" 줄 없이 고르지 않았으면 맨 위 모델과 그 모델의 기본 단계가 골라져 보임(2026-12-18)', () => {
  const ais = [{ id: 'codex', choices: [{ id: 'a', name: 'Model A', efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' }, { id: 'b', name: 'Model B', efforts: ['low', 'high'] }] }];
  const html = renderToStaticMarkup(React.createElement(chip.ModelPane, { ai: 'codex', ais, opts: { model: '', effort: '' }, save: async () => true }));
  assert.doesNotMatch(html, /기본 설정|기본 모델|기본값/);
  const rows = html.split('<label').slice(1);
  assert.equal(rows.length, 2, '모델 두 줄뿐');
  assert.match(rows[0], /Model A/);
  assert.match(rows[0], /checked=""/, '맨 위 모델에 체크');
  assert.doesNotMatch(rows[1], /checked=""/);
  assert.match(html, new RegExp(`class="effort-now">${ko('main.aiOptions.effort.medium')}<`), '그 모델의 기본 단계 이름(보통)');
  assert.match(html, /<input type="range"[^>]*value="1"/);
  assert.equal(chip.modelText(ais, 'codex', { model: '', effort: '' }), `Model A · ${ko('main.aiOptions.effort.medium')}`);
});

test('모델 시트: 플랫폼이 쓰는 단계를 Mac 이 모르면(defaultEffort 없음) 강도를 지어내지 않음(첫 단계 "낮음" 아님, 손잡이 없이)', () => {
  const ais = [{ id: 'claude', choices: [{ id: 'opus', name: 'Opus', efforts: ['low', 'medium', 'high'] }] }];
  const html = renderToStaticMarkup(React.createElement(chip.ModelPane, { ai: 'claude', ais, opts: { model: '', effort: '' }, save: async () => true }));
  assert.match(html, /class="effort-now"><\/span>/, '이름 없음');
  assert.match(html, /class="step-range no-thumb"/, '손잡이 없음');
  assert.equal(chip.topChoice(ais[0].choices, { model: '', effort: '' }).effort, '');
  assert.equal(chip.modelText(ais, 'claude', { model: '', effort: '' }), 'Opus', '칩에는 모델만');
  assert.equal(chip.modelText([], 'claude', { model: 'claude-opus-4-5', effort: '' }), 'Opus 4.5', 'Mac 이 꺼져 목록이 없어도 읽을 수 있는 이름');
});

test('추론 강도 막대: 단계마다 눈금 하나, 양 끝 이름, 지금 값(기본값으로 단추 없음)', () => {
  const stepsList = ['low', 'medium', 'high'];
  const html = renderToStaticMarkup(React.createElement(chip.ModelPane, {
    ai: 'claude', ais: [{ id: 'claude', choices: [{ id: 'opus', name: 'Opus', efforts: stepsList, defaultEffort: 'high' }] }], opts: { model: 'opus', effort: 'medium' }, save: async () => true,
  }));
  assert.match(html, /<div class="effort-row">/);
  assert.match(html, /<input type="range"[^>]*min="0"[^>]*max="2"[^>]*value="1"/);
  assert.equal(html.split('<div class="effort-ticks" aria-hidden="true">')[1].split('</div>')[0].split('<i>').length - 1, 3, '눈금 3개');
  assert.match(html, /<div class="effort-ends"><span>[^<]+<\/span><span>[^<]+<\/span><\/div>/);
  assert.match(html, /<span class="effort-now">[^<]+<\/span>/);
  assert.doesNotMatch(html, /effort-reset/, '"기본값으로" 단추 없음(2026-12-18)');
});
