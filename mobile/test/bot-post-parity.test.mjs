// 채널 봇 글·판정을 Mac 과 같게(agent-parity WP5): 조사한 곳 칩, "○○ 질문에 대한 답", 할 일 완료 글과 [할 일 상세 보기],
// 질문이 바뀌기 전의 답, 확인하고 공유함, 서비스 주소 카드, 판정 글 한 줄과 중복 숨기기, 판정 카드의 결과·접기·티켓 초안, 조건부 메모 필수, 직접 쓴 답의 판 번호.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { ko } from './support/dict.mjs';

// 그린 단추의 누름 함수를 받아 둠(DOM 없이 누름까지 봄). 화면을 불러오기 전에 바꿔야 해요.
const seen = [];
const rt = createRequire(import.meta.url)('react/jsx-dev-runtime');
const real = rt.jsxDEV;
rt.jsxDEV = (type, props, ...rest) => { if (props?.className) seen.push([props.className, props]); return real(type, props, ...rest); };
const { createServer } = await import('vite');
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const noop = () => {};
const me = { id: 1, name: '나주인' };
const at = '2027-01-02T09:00:00Z';
const question = { id: 10, roomId: 7, kind: 'question', authorId: 2, authorName: '박서준', body: '배포 일정 괜찮을까요?', createdAt: at, reactions: [], meta: {} };

const withMessage = async (fn) => {
  const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { default: Message, DecisionForm } = await server.ssrLoadModule('/src/ui/Message.jsx');
    const { setDecisionView } = await server.ssrLoadModule('@app/lib/decisionView.js');
    const draw = (m, extra = {}) => {
      seen.length = 0;
      const html = renderToStaticMarkup(React.createElement(Message, {
        m: { roomId: 7, createdAt: at, reactions: [], ...m }, room: { blockedUserIds: null }, roomId: 7, me, names: [], byId: new Map([[question.id, question]]), people: new Map(),
        onMenu: noop, onReply: noop, onReact: noop, onFile: noop, onThread: noop, onJump: noop, ...extra,
      }));
      return html;
    };
    await fn({ draw, DecisionForm, setDecisionView, server });
  } finally { await server.close(); }
};
const press = (cls) => seen.filter(([c]) => String(c).split(' ').includes(cls)).map(([, p]) => p);

test('봇 답: 조사한 곳 칩(웹 주소만 누르면 열림, 파일·찾아본 말은 보기만), 답한 질문 "○○ 질문에 대한 답"', async () => {
  await withMessage(async ({ draw }) => {
    const html = draw({ id: 20, kind: 'ai_draft', authorId: 3, authorName: '이도윤', authorIsAi: true, parentId: 10, body: '괜찮아요.', meta: { sources: 'https://example.com/spec, src/deploy.js, 채널의 최근 글 3개 참고' } });
    assert.match(html, new RegExp(ko('chat.msg.answerTo', { name: '박서준' })));
    assert.match(html, /class="reply-head-text">배포 일정 괜찮을까요\?/);
    assert.match(html, new RegExp(`<span class="src-label">${ko('chat.msg.sources')}</span>`));
    assert.match(html, /<button type="button" class="src-chip link" aria-label="https:\/\/example.com\/spec">/);
    assert.match(html, /<span class="src-chip"><svg[^>]*>.*?<\/svg><span>src\/deploy.js<\/span><\/span>/, '파일을 여는 Mac 이 없으면 보기만(있으면 채널의 참고 폴더에서 열림, channel-bot-ask-parity.test.mjs)');
    assert.match(html, new RegExp(ko('misc.sources.context', { posts: 3, replies: 0 })));
    const opened = [];
    globalThis.window = { room: { openExternal: (u) => opened.push(u) } };
    try { press('src-chip')[0].onClick(); } finally { delete globalThis.window; }
    assert.deepEqual(opened, ['https://example.com/spec']);
  });
});

test('질문이 바뀌기 전의 답: 답장 머리·"질문에 대한 답" 대신 그 사실과 [현재 질문 보기]', async () => {
  await withMessage(async ({ draw }) => {
    const jumped = [];
    const html = draw({ id: 21, kind: 'ai_draft', authorId: 3, authorName: '이도윤', authorIsAi: true, parentId: 10, body: '옛 답', meta: { outdatedQuestion: true, replyTo: 10 } }, { onJump: (id) => jumped.push(id) });
    assert.doesNotMatch(html, new RegExp(ko('chat.msg.answerTo', { name: '박서준' })));
    assert.doesNotMatch(html, /class="reply-head"/);
    assert.match(html, new RegExp(ko('chat.msg.oldAnswer')));
    press('link-btn').find((p) => p.children === ko('chat.msg.currentQuestion')).onClick();
    assert.deepEqual(jumped, [10]);
  });
});

test('할 일 완료 글: "✓ ○○님의 작업 공간에서 ‘할 일’ 할 일을 끝냈어요." + 요약, 지금 있는 할 일이면 [할 일 상세 보기]', async () => {
  await withMessage(async ({ draw }) => {
    const opened = [];
    const m = { id: 22, kind: 'ai_note', authorId: 3, authorName: '이도윤', authorIsAi: true, body: '「로그인 고치기」 할 일을 끝냈어요.\n\n버튼을 고쳤어요.', l10n: { key: 'notes.flow.done', params: { title: '로그인 고치기', summary: '버튼을 고쳤어요.' } }, meta: { completedTaskId: 5 } };
    const html = draw(m, { taskIds: new Set([5]), onOpenTask: (id) => opened.push(id) });
    assert.match(html, /class="flow-done-title">/);
    assert.match(html, /<b>‘로그인 고치기’<\/b>/);
    assert.match(html, /버튼을 고쳤어요\./);
    assert.doesNotMatch(html, /할 일을 끝냈어요\.<\/p>\s*<p>버튼/, '원문 본문을 다시 그리지 않음');
    press('todo-detail')[0].onClick();
    assert.deepEqual(opened, [5]);
    assert.doesNotMatch(draw(m, { taskIds: new Set([6]), onOpenTask: noop }), /todo-detail/, '없어진 할 일이면 단추 없음');
  });
});

test('확인하고 공유한 봇 메모와 글 속 서비스 주소 카드(주소에서 알 수 있는 것만)', async () => {
  await withMessage(async ({ draw }) => {
    const shared = draw({ id: 23, kind: 'ai_note', authorId: 3, authorName: '이도윤', authorIsAi: true, body: '정리했어요.', meta: { shared: true } });
    assert.match(shared, new RegExp(ko('chat.msg.reviewedShared', { name: '이도윤' }).replace('.', '\\.')));
    const html = draw({ id: 24, kind: 'chat', authorId: 2, authorName: '박서준', body: 'MR https://git.example.com/team/app/-/merge_requests/12 봐 주세요', meta: {} });
    assert.match(html, /<button type="button" class="service-card gitlab">/);
    assert.match(html, /class="service-title">!12</);
    assert.doesNotMatch(draw({ id: 25, kind: 'chat', authorId: 2, authorName: '박서준', body: 'https://example.com 보세요', meta: {} }), /service-card/, '서비스가 아닌 주소는 카드 없음');
  });
});

test('판정 글은 가운데 한 줄(Mac 과 같은 글), 판정 요청 카드는 메모 · 판정한 사람 · 티켓 초안, 접으면 결과만', async () => {
  await withMessage(async ({ draw, setDecisionView }) => {
    const line = draw({ id: 31, kind: 'decision', authorId: 2, authorName: '박서준', parentId: 30, body: '', meta: { outcome: 'approve', decisionKind: 'tech', title: '배포 일정', note: '좋아요', requestId: 30 } });
    assert.match(line, /class="msg-center"/);
    assert.match(line, /<b>박서준<\/b>/);
    assert.match(line, /배포 일정/);
    assert.doesNotMatch(line, /msg-card/);
    const request = { id: 30, kind: 'decision_request', authorId: 2, authorName: '박서준', targetUserId: 2, body: '괜찮아요', meta: { decisionKind: 'tech', questionId: 10 },
      decision: { outcome: 'approve', note: '조건 없이 좋아요', decidedBy: 2, decidedByName: '박서준', createdAt: at, title: '괜찮아요' } };
    const tickets = [];
    const open = draw(request, { onTicket: async (m, mode) => { tickets.push(mode); }, hasAi: true });
    assert.match(open, /class="decision-result"/);
    assert.match(open, /조건 없이 좋아요/);
    assert.match(open, /class="decision-by">박서준 · /);
    assert.match(open, new RegExp(ko('chat.msg.ticketDraft')));
    assert.match(open, new RegExp(ko('chat.msg.copyDraft')));
    assert.match(open, new RegExp(ko('chat.msg.dkDone')));
    setDecisionView(7, 30, 'folded');
    const folded = draw(request, { onTicket: noop, hasAi: true });
    assert.doesNotMatch(folded, /decision-result/);
    assert.match(folded, new RegExp(ko('chat.msg.expand')));
    setDecisionView(7, 30, '');
  });
});

test('판정 요청: 남은 판정을 기다리는 줄, 직접 쓴 답이 바뀌어 대신된 옛 요청은 보이지 않음', async () => {
  await withMessage(async ({ draw }) => {
    const waiting = draw({ id: 32, kind: 'decision_request', authorId: 2, authorName: '박서준', targetUserId: 2, body: '답', meta: { decisionKind: 'tech' } });
    assert.match(waiting, new RegExp(ko('chat.msg.waitingDecision', { name: ko('chat.msg.ownerMid') }).replace('.', '\\.')));
    assert.equal(draw({ id: 33, kind: 'decision_request', authorId: 1, authorName: '나주인', targetUserId: 1, body: '답', meta: { direct: true, draftId: 9 }, decision: { outcome: 'superseded' } }), '');
  });
});

test('조건부는 메모 없이 보내지 않고 조건 칸을 열어요(Mac 과 같음)', async () => {
  await withMessage(async ({ DecisionForm }) => {
    const sent = [];
    seen.length = 0;
    renderToStaticMarkup(React.createElement(DecisionForm, { m: { id: 40, meta: { decisionKind: 'tech' } }, onDecide: async (...a) => { sent.push(a); } }));
    const btn = seen.find(([c]) => String(c).includes('decide-btn conditional'));
    assert.ok(btn);
    await btn[1].onClick();
    assert.deepEqual(sent, [], '조건 없이 보내지 않음');
    const ok = seen.find(([c]) => String(c).includes('decide-btn approve'));
    await ok[1].onClick();
    assert.equal(sent.length, 1);
  });
});

test('방 화면: 판정 글 중복 숨기기·직접 쓴 답의 판 번호·티켓 초안이 Mac 과 같은 길', () => {
  const screen = read('../src/ui/RoomScreen.jsx');
  assert.match(screen, /shown\.filter\(\(m, i\) => !repeatsRequest\(shown\[i - 1\], m\) \|\| dayKey\(shown\[i - 1\]\.createdAt\) !== dayKey\(m\.createdAt\)\)/);
  assert.match(screen, /if \(m\.meta\?\.direct\) \{\n\s*const \{ message \} = await room\.api\('GET', `\/api\/rooms\/\$\{roomId\}\/messages\/\$\{m\.meta\.draftId\}`\);/);
  assert.match(screen, /expectedAnswerRev !== undefined \? \{ expectedAnswerRev \} : \{\}/);
  assert.match(screen, /aiDraft\(room, me\.id, `room:\$\{roomId\}`\)\.set\('text', links \? reflectPrompt\(facts, links\) : ticketPrompt\(facts\)\);/, '작업 공간 입력칸을 채우기만(보내지 않음)');
  assert.match(screen, /decisions\/export\?requestId=\$\{m\.id\}/);
});
