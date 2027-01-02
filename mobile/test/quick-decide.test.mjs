// 폰 질문 카드에서 판정과 사유를 한 번에(@app/lib/quickDecision.js, Mac Message.jsx QuickDecision 과 같은 길):
//   · 판정할 사람의 아직 답하지 않은 질문에 칸이 붙고, RoomScreen 의 quickDecide 가 Mac 과 같은 함수로 같은 판정 요청을 보냄
//   · 카드에는 판정 단추 한 줄만, 사유는 누른 판정의 시트에서(DP-25)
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

test('질문 카드의 빠른 판정: 내 차례면 단추가 붙고, 응답을 못 받은 시도는 까닭 한 줄과 [취소]가 있으며, 판정된 시도는 거둔다', async () => {
  await withServer(async (server) => {
    const { default: Message, QuickDecideForm } = await server.ssrLoadModule('/src/ui/Message.jsx');
    const quick = await server.ssrLoadModule('@app/lib/quickDecision.js');
    const render = (m, extra = {}) => renderToStaticMarkup(React.createElement(Message, {
      m, room: {}, roomId: 7, me, names: [], byId: new Map(), people: new Map(), mine: { question: true }, canPost: true,
      onMenu: noop, onReply: noop, onThread: noop, onReact: noop, onFile: noop, onDecide: noop, onQuickDecide: noop, onAnswer: noop, onClose: noop, ...extra,
    }));
    const decide = /<div class="decide-btns">(<button type="button" class="btn decide-btn"[^>]*><span>[^<]+<\/span><\/button>){3}<\/div>/;
    // 처음: 판정 단추 세 개만, [취소]·잠금 줄은 없음. 판정 함수가 없으면(쓸 수 없는 채널) 단추도 없음
    const fresh = render(question(80));
    assert.match(fresh, decide);
    assert.doesNotMatch(fresh.match(decide)[0], /disabled/);
    assert.doesNotMatch(fresh, /<textarea class="decide-note"|decide-add-note/, '사유 칸은 누른 뒤 시트에서');
    assert.doesNotMatch(fresh, new RegExp(ko('chat.msg.quickReasonLocked')));
    assert.doesNotMatch(render(question(80), { onQuickDecide: null }), decide);
    assert.doesNotMatch(render(question(80), { mine: {} }), decide, 'not my turn and no attempt: nothing');

    // 답글 응답을 받지 못함: 한 줄 안내 + [취소](사유 칸은 시트에서 잠김), 내 차례에서 빠져도(답글이 올라갔을 수 있음) 칸이 남음
    const lost = async () => { throw Object.assign(new Error('network'), { code: 'network' }); };
    await assert.rejects(quick.sendQuickDecision({ api: lost, decide: noop, roomId: 7, question: question(81), basis, outcome: 'approve', reason: '좋아요' }));
    const locked = render(question(81), { mine: {} });
    assert.match(locked, decide);
    assert.match(locked, new RegExp(ko('chat.msg.quickReasonLocked')));
    assert.match(locked, new RegExp(`<button type="button" class="link-btn decide-add-note">${ko('common.cancel')}</button>`));
    quick.forgetQuickAttempt(7, 81);
    assert.doesNotMatch(render(question(81), { mine: {} }), decide, 'cancelled: the card is back to normal');

    // 답글은 올라갔고 판정만 실패: 그 요청이 판정되기 전에는 칸이 남고, 판정되면(요청 글에 decision) 거둠
    const reply = async () => ({ messages: [{ id: 91, kind: 'chat', bodyRev: 0 }, { id: 92, kind: 'decision_request', meta: { questionId: 90, direct: true, draftId: 91 } }] });
    await assert.rejects(quick.sendQuickDecision({ api: reply, decide: lost, roomId: 7, question: question(90), basis, outcome: 'reject', reason: '이번 주는 안 돼요' }));
    const open = render(question(90), { mine: {}, byId: new Map([[92, { id: 92, kind: 'decision_request' }]]) });
    assert.match(open, decide);
    assert.match(open, new RegExp(ko('chat.msg.quickPartial')));
    const decided = render(question(90), { mine: {}, byId: new Map([[92, { id: 92, kind: 'decision_request', decision: { outcome: 'approve' } }]]) });
    assert.doesNotMatch(decided, decide);
    assert.equal(renderToStaticMarkup(React.createElement(QuickDecideForm, { m: question(90), roomId: 7, waiting: false, request: { id: 92, decision: { outcome: 'approve' } }, onQuickDecide: noop })), '');
    quick.forgetQuickAttempt(7, 90);
  });
});

test('협의 질문(선택지): 받는 사람은 카드에서 골라 답해요. 글로 [답하기]만 있으면 답으로 세지 않아 묻는 사람이 계속 기다렸어요', async () => {
  await withServer(async (server) => {
    const { default: Message } = await server.ssrLoadModule('/src/ui/Message.jsx');
    const render = (m, extra = {}) => renderToStaticMarkup(React.createElement(Message, { m, room: {}, roomId: 7, me, names: [], byId: new Map(), people: new Map(), mine: { question: true }, canPost: true, onConsult: noop, onMenu: noop, onReply: noop, onThread: noop, onReact: noop, onFile: noop, onDecide: noop, onQuickDecide: noop, onAnswer: noop, onClose: noop, ...extra }));
    const consult = { issue: '환불 기한', options: [{ label: 'A', text: '7일', impact: '문의가 줄어요' }, { label: 'B', text: '14일' }] };
    const q = { ...question(70), body: '환불 기한을 정해 주세요.\nA. 7일 — 문의가 줄어요\nB. 14일', meta: { needsDecision: true, consult } };
    const html = render(q);
    for (const s of [`>${ko('flow.consult.option', { label: 'A' })}<`, `>${ko('flow.consult.option', { label: 'B' })}<`, `>${ko('flow.consult.other')}<`]) assert.ok(html.includes(s), s);
    assert.doesNotMatch(html, /ask-answer/, '글로 답하기는 ⋯ 안에만');
    assert.match(read('ui/Message.jsx'), /onClose=\{m\.meta\?\.consult \? null : onClose\}/, '서버가 거절하는 [답하지 않기]는 두지 않음');
    for (const [m, extra] of [[q, { mine: {} }], [q, { canPost: false }], [{ ...q, meta: { ...q.meta, closed: true } }, {}]]) assert.ok(!render(m, extra).includes(`>${ko('flow.consult.other')}<`));
  });
  const screen = read('ui/RoomScreen.jsx');
  assert.match(screen, /consults\/\$\{m\.id\}\/answer`, \{ choice, note, expectedRev: m\.bodyRev \}\)/);
});

test('판정 카드: 무엇을 물었는지가 제목, 답은 한 번만, 세 단추는 같은 모양(MA4b-11·13, Mac 과 같음)', async () => {
  await withServer(async (server) => {
    const { default: Message } = await server.ssrLoadModule('/src/ui/Message.jsx');
    const render = (m, byId) => renderToStaticMarkup(React.createElement(Message, { m, room: {}, roomId: 7, me, names: [], byId, people: new Map(), mine: { decision: true }, canPost: true, onMenu: noop, onReply: noop, onThread: noop, onReact: noop, onFile: noop, onDecide: noop, onQuickDecide: noop, onAnswer: noop, onClose: noop }));
    const card = (over) => ({ id: 95, roomId: 7, kind: 'decision_request', authorId: 2, authorName: '한지수', targetUserId: 2, body: '오늘은 괜찮아요', createdAt: '2026-12-19T10:00:00Z', reactions: [], meta: { questionId: 90, decisionKind: 'review' }, ...over });
    const asked = new Map([[90, question(90)]]);
    const done = render(card({ decision: { outcome: 'approve', note: '오늘은 괜찮아요', decidedBy: 2, decidedByName: '한지수', createdAt: '2026-12-19T10:00:00Z' } }), asked);
    assert.match(done, /<p class="msg-title">배포해도 될까요\?<\/p>/);
    assert.equal(done.split('오늘은 괜찮아요').length - 1, 1, '답은 한 번만');
    const record = (byId) => render({ id: 96, roomId: 7, kind: 'decision', authorId: 2, authorName: '한지수', body: '', createdAt: '2026-12-19T10:00:00Z', reactions: [], meta: { questionId: 90, decisionKind: 'review', outcome: 'approve', title: '오늘은 괜찮아요', note: '오늘은 괜찮아요' } }, byId);
    // 판정 글은 Mac 과 같은 가운데 한 줄(agent-parity WP5): 제목은 무엇을 물었는지, 사유가 제목과 같으면 한 번만
    assert.ok(record(asked).includes('‘배포해도 될까요?’'));
    assert.match(record(asked), /class="msg-center"/);
    assert.equal(record(new Map()).split('오늘은 괜찮아요').length - 1, 1, '제목과 사유가 같으면 한 번만');
    const open = render(card(), asked);
    assert.ok(open.includes(ko('chat.msg.answerLine', { text: '오늘은 괜찮아요' })));
    assert.match(open, /class="btn decide-btn approve"/);
    assert.match(render(card(), new Map()), /<p class="msg-title">오늘은 괜찮아요<\/p>/, '질문이 화면에 없으면 지금처럼');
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
  assert.match(form, /<QuickDecideForm key=\{`\$\{roomId\}:\$\{m\.id\}`\} m=\{m\} roomId=\{roomId\} names=\{names\} me=\{me\.name\} waiting=\{!!mine\.question\} request=\{byId\.get\(quickAttemptOf\(roomId, m\.id\)\?\.request\?\.id\) \|\| null\} onQuickDecide=\{onQuickDecide\} \/>/);
  // 사유 시트: 묻는 글 → 사유(필수) → [보내기]. 응답을 못 받은 시도는 사유가 잠기고, 사유가 비면 보낼 수 없어요
  const sheet = form.slice(form.indexOf('<Sheet open={!!picked} onClose={close}'), form.indexOf('function ImagePreview('));
  assert.match(sheet, /className="decide-note"[^>]*aria-label=\{t\('chat\.msg\.quickReasonAria'\)\}\n\s*value=\{reason\} disabled=\{quickReasonLocked\(saved\) \|\| sending\}/);
  assert.match(sheet, /disabled=\{sending \|\| !reason\.trim\(\)\} onClick=\{\(\) => send\(picked\)\.then\(\(\) => setPicked\(''\)\)\}/);
  assert.match(sheet, /t\(unconfirmed \? 'chat\.msg\.quickReasonLocked' : 'chat\.msg\.quickHint'\)/);
  assert.match(form, /useEffect\(\(\) => \{ if \(settled\) forgetQuickAttempt\(roomId, m\.id\); \}/);
});

test('판정 기록 알림(decision.created): 방 내용의 판정 목록과 요청 글의 decision 을 함께 고침(스레드 화면에서는 목록을 건드리지 않음)', () => {
  const screen = read('ui/RoomScreen.jsx');
  const on = screen.slice(screen.indexOf("} else if (msg.event === 'decision.created') {"), screen.indexOf('const onKeys = () => reload();'));
  assert.match(on, /setSnap\(s => s && !s\.root \? \{ \.\.\.s, decisions: \[d, \.\.\.\(s\.decisions \|\| \[\]\)\.filter\(x => x\.requestId !== d\.requestId\)\] \} : s\);/);
  assert.match(on, /change\(\(x\) => \(x\.id === d\.requestId \? \{ \.\.\.x, decision: d \} : x\)\);/);
  // 방 내용을 처음 읽을 때 판정 목록을 함께 받아 둬요(알림이 고칠 바탕)
  assert.match(screen, /setSnap\(\{ room: shownRoom\(out\.room, tNow\), members: out\.members, membersLite: out\.membersLite, membersTotal: out\.membersTotal, tasks: out\.tasks, passes: out\.passes \|\| \[\], artifacts: out\.artifacts, decisions: out\.decisions,/);
});
