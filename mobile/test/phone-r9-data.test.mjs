// 2026-12 r9 소유자 결정(폰에서 보는 데이터)을 다시 어긋나지 않게 지키는 검사예요.
//   1. 명령 출력: Mac 이 명령 단계에 명령과 앞뒤만 남긴 출력을 보내요(app/electron/remoteAi.mjs commandIO). 폰은 펼친 명령 칸에 출력을 그리고,
//      "명령 출력은 Mac에서 볼 수 있어요."는 출력 칸을 받지 못한 단계(옛 Mac·기록 쪽의 자리가 모자라 뺀 오래된 단계)에만 보여요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ko } from './support/dict.mjs';
import { StreamView } from '../src/bridge/remote.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const css = read('../src/mobile.css');

let vite;
let steps;
let mac;
test.before(async () => {
  vite = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  steps = await vite.ssrLoadModule('/src/ui/AiSteps.jsx');
  mac = await import('../../app/electron/remoteAi.mjs');
});
test.after(() => vite?.close());

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const turn = (parts) => renderToStaticMarkup(React.createElement(steps.TurnParts, { id: `r9-${Math.random()}`, parts, took: 0, answer: true, mode: 'verbose' }));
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
