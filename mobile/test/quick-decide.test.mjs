// 폰 질문 카드에서 판정과 사유를 한 번에(@app/lib/quickDecision.js, Mac Message.jsx QuickDecision 과 같은 길):
//   · 판정할 사람의 아직 답하지 않은 질문에 칸이 붙고, RoomScreen 의 quickDecide 가 Mac 과 같은 함수로 같은 판정 요청을 보냄
//   · 답글 응답을 받지 못한 시도는 사유가 잠기고 한 줄로 알리며 [취소]가 있음
//   · 시도에 든 판정 요청이 판정되면(판정 카드·다른 기기) 칸을 거둠
//   · 판정 기록 알림(decision.created)이 방 내용의 판정 목록(snap.decisions)과 요청 글의 decision 을 함께 고침
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ko } from './support/dict.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
const noop = () => {};
async function withServer(fn) {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try { await fn(server); } finally { await server.close(); }
}
const me = { id: 2, name: '한지수' };
const question = (id) => ({ id, roomId: 7, kind: 'question', authorId: 1, authorName: '박검증', targetUserId: 2, bodyRev: 0, body: '배포해도 될까요?', createdAt: '2026-12-19T09:00:00Z', reactions: [], meta: { needsDecision: true, decisionKind: 'review' } });
const basis = { expectedQuestionRev: 0, questionBasis: '배포해도 될까요?' };

test('질문 카드의 빠른 판정 칸: 내 차례면 붙고, 응답을 못 받은 시도는 사유를 잠그고 [취소]가 있으며, 판정된 시도는 거둔다', async () => {
  await withServer(async (server) => {
    const { default: Message, QuickDecideForm } = await server.ssrLoadModule('/src/ui/Message.jsx');
    const quick = await server.ssrLoadModule('@app/lib/quickDecision.js');
    const render = (m, extra = {}) => renderToStaticMarkup(React.createElement(Message, {
      m, room: {}, roomId: 7, me, names: [], byId: new Map(), people: new Map(), mine: { question: true }, canPost: true,
      onMenu: noop, onReply: noop, onThread: noop, onReact: noop, onFile: noop, onDecide: noop, onQuickDecide: noop, onAnswer: noop, onClose: noop, ...extra,
    }));
    const reasonBox = /<textarea class="decide-note"[^>]*aria-label="판정 사유"[^>]*>/;
    // 처음: 사유 칸이 열려 있고 [취소]·잠금 줄은 없음. 판정 함수가 없으면(쓸 수 없는 채널) 칸도 없음
    const fresh = render(question(80));
    assert.match(fresh, reasonBox);
    assert.doesNotMatch(fresh.match(reasonBox)[0], /disabled/);
    assert.doesNotMatch(fresh, new RegExp(ko('chat.msg.quickReasonLocked')));
    assert.doesNotMatch(render(question(80), { onQuickDecide: null }), reasonBox);
    assert.doesNotMatch(render(question(80), { mine: {} }), reasonBox, 'not my turn and no attempt: nothing');

    // 답글 응답을 받지 못함: 사유 칸 잠금 + 한 줄 안내 + [취소], 내 차례에서 빠져도(답글이 올라갔을 수 있음) 칸이 남음
    const lost = async () => { throw Object.assign(new Error('network'), { code: 'network' }); };
    await assert.rejects(quick.sendQuickDecision({ api: lost, decide: noop, roomId: 7, question: question(81), basis, outcome: 'approve', reason: '좋아요' }));
    const locked = render(question(81), { mine: {} });
    assert.match(locked.match(reasonBox)[0], /disabled/);
    assert.match(locked, new RegExp(ko('chat.msg.quickReasonLocked')));
    assert.match(locked, new RegExp(`<button type="button" class="link-btn decide-add-note">${ko('common.cancel')}</button>`));
    quick.forgetQuickAttempt(7, 81);
    assert.doesNotMatch(render(question(81), { mine: {} }), reasonBox, 'cancelled: the card is back to normal');

    // 답글은 올라갔고 판정만 실패: 그 요청이 판정되기 전에는 칸이 남고, 판정되면(요청 글에 decision) 거둠
    const reply = async () => ({ messages: [{ id: 91, kind: 'chat', bodyRev: 0 }, { id: 92, kind: 'decision_request', meta: { questionId: 90, direct: true, draftId: 91 } }] });
    await assert.rejects(quick.sendQuickDecision({ api: reply, decide: lost, roomId: 7, question: question(90), basis, outcome: 'reject', reason: '이번 주는 안 돼요' }));
    const open = render(question(90), { mine: {}, byId: new Map([[92, { id: 92, kind: 'decision_request' }]]) });
    assert.match(open, reasonBox);
    assert.match(open, new RegExp(ko('chat.msg.quickPartial')));
    const decided = render(question(90), { mine: {}, byId: new Map([[92, { id: 92, kind: 'decision_request', decision: { outcome: 'approve' } }]]) });
    assert.doesNotMatch(decided, reasonBox);
    assert.equal(renderToStaticMarkup(React.createElement(QuickDecideForm, { m: question(90), roomId: 7, waiting: false, request: { id: 92, decision: { outcome: 'approve' } }, onQuickDecide: noop })), '');
    quick.forgetQuickAttempt(7, 90);
  });
});

test('RoomScreen: 쓸 수 있는 채널에서만 quickDecide 를 넘기고, Mac 과 같은 함수로 판정 요청에 판정을 보낸다(조건부 메모 포함)', () => {
  const screen = read('ui/RoomScreen.jsx');
  assert.match(screen, /onQuickDecide=\{canWrite \? quickDecideStable : null\}/);
  const quickDecide = screen.slice(screen.indexOf('const quickDecide = async'), screen.indexOf('// 북마크(나만 볼 수 있음)'));
  assert.match(quickDecide, /await sendQuickDecision\(\{/);
  // 판정 길은 판정 카드(decide)와 같은 API, 메모(note)·답글 판(expectedAnswerRev)을 그대로 넘김
  assert.match(quickDecide, /decide: \(request, picked, note, expectedAnswerRev\) => room\.api\('POST', `\/api\/rooms\/\$\{roomId\}\/decisions`, \{ requestId: request\.id, outcome: picked, note, expectedAnswerRev \}\)/);
  assert.match(quickDecide, /basis: directBasis\(m, me\.id\)/);
  const form = read('ui/Message.jsx');
  assert.match(form, /<QuickDecideForm key=\{`\$\{roomId\}:\$\{m\.id\}`\} m=\{m\} roomId=\{roomId\} waiting=\{!!mine\.question\} request=\{byId\.get\(quickAttemptOf\(roomId, m\.id\)\?\.request\?\.id\) \|\| null\} onQuickDecide=\{onQuickDecide\} \/>/);
  assert.match(form, /useEffect\(\(\) => \{ if \(settled\) forgetQuickAttempt\(roomId, m\.id\); \}/);
});

test('판정 기록 알림(decision.created): 방 내용의 판정 목록과 요청 글의 decision 을 함께 고침(스레드 화면에서는 목록을 건드리지 않음)', () => {
  const screen = read('ui/RoomScreen.jsx');
  const on = screen.slice(screen.indexOf("} else if (msg.event === 'decision.created') {"), screen.indexOf('const onKeys = () => reload();'));
  assert.match(on, /setSnap\(s => s && !s\.root \? \{ \.\.\.s, decisions: \[d, \.\.\.\(s\.decisions \|\| \[\]\)\.filter\(x => x\.requestId !== d\.requestId\)\] \} : s\);/);
  assert.match(on, /setMessages\(\(list\) => list\.map\(\(x\) => \(x\.id === d\.requestId \? \{ \.\.\.x, decision: d \} : x\)\)\);/);
  // 방 내용을 처음 읽을 때 판정 목록을 함께 받아 둬요(알림이 고칠 바탕)
  assert.match(screen, /setSnap\(\{ room: out\.room, members: out\.members, membersLite: out\.membersLite, membersTotal: out\.membersTotal, tasks: out\.tasks, artifacts: out\.artifacts, decisions: out\.decisions,/);
});
