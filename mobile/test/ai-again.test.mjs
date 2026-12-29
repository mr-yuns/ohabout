// 폰의 [다시 하기]와 로그인이 풀린 오류(전체 QA PA5-25): 마지막 내 요청의 답·실패에만 두고, 다른 일의 실패에서 엉뚱한 요청을 다시 보내지 않아요.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { commandRequest } from '../../app/electron/aiCommands.mjs';
import { myFilesNote, quotesNote } from '../../app/electron/prompts.mjs';
import { slimEntry } from '../../app/electron/remoteAi.mjs';
import { codexHistory } from '../../app/electron/soloSessions.mjs';

const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { againText } = await server.ssrLoadModule('/src/ui/aiState.js');
const { AiEntry } = await server.ssrLoadModule('/src/ui/AiParts.jsx');

const me = (text, over = {}) => ({ id: `m${text}`, type: 'me', text, ...over });
const ai = (over = {}) => ({ id: 'a', type: 'ai', text: '답', ...over });
const bad = (over = {}) => ({ id: 'e', type: 'error', text: '끝내지 못했어요', ...over });
const again = (list, room = false) => againText(list, list.at(-1), room);

test('마지막 내 요청의 답과 실패에는 그 요청을 다시 보내요', () => {
  assert.equal(again([me('가'), ai()]), '가');
  assert.equal(again([me('가'), bad()]), '가');
  assert.equal(again([me('가'), bad({ stopped: true })], true), '가');
  assert.equal(again([me('가'), me('더', { steered: true }), ai()]), '가', '일하는 중에 끼워 넣은 말이 아니라 처음 요청');
  assert.equal(again([me('가'), me('요약', { compact: true }), ai()]), '가');
});

test('그대로 다시 보낼 수 없는 요청과 한도로 멈춘 줄에는 두지 않아요', () => {
  for (const over of [{ cut: true }, { files: [{ name: 'a' }] }, { quotes: 2 }, { failed: true }, { handoff: { title: 'x' } }, { scheduled: true }, { aside: true }]) assert.equal(again([me('앞'), me('가', over), ai()], true), '', JSON.stringify(over));
  assert.equal(again([me('가'), bad({ limit: { resetAt: null } })]), '');
  assert.equal(again([me('가')]), '');
  assert.equal(again([]), '');
});

test('Mac 의 기록에서 다시 읽은 Codex 스킬(글 없이 파일·고른 글만 붙임)에는 앱의 안내를 내 말로 다시 보내지 않아요', () => {
  const note = myFilesNote('/var/folders/x/req', [{ name: '기획.md', file: '01.md' }]), quotes = quotesNote([{ id: 1, authorId: 2, author: '가온', text: '남의 글', kind: 'chat', at: '2026-12-01T01:02:00Z' }], 'me');
  for (const extra of [note, quotes, `${note}\n\n${quotes}`]) for (const args of ['', '이거']) {
    const { prompt } = commandRequest('codex', { kind: 'skill', name: 'review', path: '/s' }, args, extra);
    const list = codexHistory([{ id: 'T', status: 'completed', startedAt: 1, completedAt: 2, items: [{ type: 'userMessage', id: 'q', content: [{ type: 'text', text: prompt }] }, { type: 'agentMessage', id: 'm', text: '봤어요', phase: 'final_answer' }] }]).map((e) => slimEntry(e));
    assert.equal(list[0].text, ['/review', args].filter(Boolean).join(' '));
    assert.equal(again(list), '');
  }
});

test('흐름 작업·요약처럼 내 요청이 아닌 일의 답과 실패에는 두지 않고, 플랫폼 기록에서 온 작업의 실패에는 그대로 둬요', () => {
  assert.equal(again([me('가'), ai(), ai({ aside: true })], true), '');
  assert.equal(again([me('가'), ai(), bad({ aside: true })], true), '');
  assert.equal(again([me('가'), bad({ aside: true })], false), '가');
});

test('로그인이 풀려 난 오류는 폰에서 할 수 없는 명령 대신 Mac 에서 로그인하라고 말해요', () => {
  const draw = (e) => renderToStaticMarkup(React.createElement(AiEntry, { e, ai: 'grok', onAgain() {} }));
  const text = '작업을 끝내지 못했어요. Grok에 로그인이 필요해요. 터미널에서 `grok login`를 실행해 로그인한 뒤 다시 보내 주세요.';
  const html = draw(bad({ login: 'grok', text }));
  assert.match(html, /Grok 로그인이 필요해요\. Mac에서 로그인해 주세요\./);
  assert.doesNotMatch(html, /터미널|grok login/);
  assert.match(html, /다시 하기/);
  assert.match(draw(bad({ text })), /터미널/, '옛 Mac 이 보낸 줄은 글 그대로');
});
