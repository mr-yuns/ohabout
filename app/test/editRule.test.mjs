// 메시지 수정 규칙(사용자 결정 A·C·D): AI 가 쓴 글은 고칠 수 없음, 보낸 뒤 5분까지만, 답이 달린 글은 저장 전 확인과 "원문이 수정됨" 표시.
// 규칙 값은 core/editRule.mjs(서버와 같은 사본), 화면 판단은 src/lib/msgEdit.js(Mac·폰이 같이 씀).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EDIT_WINDOW_MS, EDIT_WINDOW_TEXT, AI_EDIT_TEXT, editWindowOpen, editWindowLeft } from '../core/editRule.mjs';
import koErrors from '../core/i18n/ko/errors.mjs';
import enErrors from '../core/i18n/en/errors.mjs';
import { sourceEdited, canEditMessage, editAnswers, editConfirmText, editableKind, sourceEditedAfter } from '../src/lib/msgEdit.js';
import { messageActions } from '../src/lib/msgActions.js';
import { splitConfirmTitle, confirmAction } from '../src/lib/confirmText.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const NOW = Date.parse('2026-11-29T03:00:00.000Z');
const ago = (ms) => new Date(NOW - ms).toISOString();
const mine = (extra = {}) => ({ id: 10, kind: 'chat', authorId: 7, body: '원문', createdAt: ago(60e3), meta: {}, ...extra });

test('정책 상수는 한 곳: 앱(core/editRule.mjs)과 서버(server/src/editRule.mjs)가 같은 사본', () => {
  assert.equal(read('../server/src/editRule.mjs'), read('core/editRule.mjs'));
  assert.equal(EDIT_WINDOW_MS, 5 * 60 * 1000);
  // 서버가 사전 키로 거절합니다(ko 문구는 이 상수와 같음).
  const server = read('../server/src/server.js');
  assert.match(server, /import \{ editWindowOpen \} from '\.\/editRule\.mjs';/);
  assert.match(server, /'ai_not_editable', 'errors\.ai_not_editable'/);
  assert.match(server, /'edit_window_passed', 'errors\.edit_window_passed'/);
  // 문구는 사전의 같은 문장(ko)이고, 영어도 있음
  assert.equal(koErrors.ai_not_editable, AI_EDIT_TEXT);
  assert.equal(koErrors.edit_window_passed, EDIT_WINDOW_TEXT);
  assert.ok(enErrors.ai_not_editable && enErrors.edit_window_passed);
  // 안내 문구는 알림 기준(50자·두 문장) 안
  for (const t of [EDIT_WINDOW_TEXT, AI_EDIT_TEXT]) assert.ok([...t].length <= 50, t);
});

test('5분 판단: 보낸 시각에서 5분 미만만, 보낸 시각을 모르면 안 됨', () => {
  assert.equal(editWindowOpen(ago(0), NOW), true);
  assert.equal(editWindowOpen(ago(EDIT_WINDOW_MS - 1), NOW), true);
  assert.equal(editWindowOpen(ago(EDIT_WINDOW_MS), NOW), false);
  assert.equal(editWindowOpen(undefined, NOW), false);
  assert.equal(editWindowLeft(ago(60e3), NOW), EDIT_WINDOW_MS - 60e3);
  assert.equal(editWindowLeft(ago(EDIT_WINDOW_MS * 2), NOW), 0);
});

test('고칠 수 있는 글: 내가 쓴 사람 글(일반 글·질문)이고 5분 안, AI 글(AI 일반 글·AI 노트)·투표·사다리·남의 글은 아님', () => {
  assert.equal(canEditMessage(mine(), 7, NOW), true);
  assert.equal(canEditMessage(mine({ kind: 'question' }), 7, NOW), true);
  assert.equal(canEditMessage(mine(), 8, NOW), false);
  for (const extra of [
    { authorIsAi: true }, { kind: 'ai_note', authorIsAi: true }, { kind: 'ai_note' }, { kind: 'ai_draft', authorIsAi: true },
    { meta: { poll: { options: 2 } } }, { meta: { ladder: { players: 2 } } }, { deleted: true }, { locked: 'waiting' }, { pending: 'sending' }, { id: null },
    { createdAt: ago(EDIT_WINDOW_MS + 1) },
  ]) assert.equal(canEditMessage(mine(extra), 7, NOW), false, JSON.stringify(extra));
  assert.equal(editableKind(mine({ authorIsAi: true })), false);
  // now 는 서버 시각으로 맞춘 값: 이 Mac 시계가 늦어 아직 1분으로 보여도, 서버 기준 6분이면 감춥니다.
  assert.equal(canEditMessage(mine(), 7, NOW + 5 * 60e3), false);
});

test('메뉴: [수정]은 고칠 수 있을 때만, [삭제]는 AI 글·5분 지난 글에도 남음', () => {
  const ids = (o) => messageActions({ canPost: true, ...o }).list.map((a) => a.id).filter((id) => ['pin', 'edit', 'delete'].includes(id));
  assert.deepEqual(ids({ canEdit: true, canDelete: true }), ['pin', 'edit', 'delete']);
  assert.deepEqual(ids({ canEdit: false, canDelete: true }), ['pin', 'delete']);
  assert.deepEqual(ids({ canEdit: true }), ['pin', 'edit', 'delete']); // canDelete 를 주지 않으면 예전처럼 canEdit 을 따름
  // Message.jsx 가 이 판단을 씀: 지우기는 예전 조건 그대로, 고치기는 canEditMessage 와 서버 시각(roomNow)
  const src = read('src/components/Message.jsx');
  assert.match(src, /const canDelete = mine && ctx\.canPost && \['chat', 'question', 'ai_note'\]\.includes\(m\.kind\) && !poll && !ladder;/);
  // 게임 카드(meta.game)는 고칠 수 없어 [수정]을 빼요(지우기는 그대로, 지우면 게임도 취소). 대화방 게임 틀 기초.
  assert.match(src, /const canEdit = canDelete && !game && canEditMessage\(m, user\.id, roomNow\(\)\);/);
  assert.match(src, /canEdit, canDelete, askBot: !!ctx\.onAskBot && !!ctx\.canPost && taskable\(m\), canReport:/);
  assert.doesNotMatch(src, /aiTask: !!ctx\.onAiTask/, '3b: 작업 맡기기 메뉴는 없음');
  // ↑ 수정도 서버 시각으로(대화·스레드)
  assert.match(read('src/components/Room.jsx'), /upEditTarget\(messages, user\.id, roomNow\(\)\)/);
  assert.match(read('src/components/ThreadPanel.jsx'), /upEditTarget\(replies, user\.id, roomNow\(\)\)/);
});

test('원문이 수정됨: 답을 쓴 뒤에 원문이 고쳐졌을 때만', () => {
  const reply = { id: 11, createdAt: ago(30e3) };
  assert.equal(sourceEditedAfter({ ...mine(), editedAt: ago(10e3) }, reply), true);
  assert.equal(sourceEditedAfter({ ...mine(), editedAt: ago(40e3) }, reply), false); // 고친 뒤에 단 답
  assert.equal(sourceEditedAfter(mine(), reply), false); // 고친 적 없음
  assert.equal(sourceEditedAfter({ ...mine(), editedAt: ago(10e3), deleted: true }, reply), false); // 지운 원문은 "삭제된 메시지"로 보임
  assert.equal(sourceEditedAfter(null, reply), false);
  assert.equal(sourceEdited(), '원문이 수정됨');
  // Mac 의 인용 머리(Quote·ReplySource)가 답 글(by)을 받아 표시를 붙입니다.
  const src = read('src/components/Message.jsx');
  assert.match(src, /function SourceEdited\(\{ source, reply \}\) \{\n  return sourceEditedAfter\(source, reply\) \? <span className="quote-edited">\{sourceEdited\(\)\}<\/span> : null;/);
  // 2026-11 대화 화면 개편: 원문이 바로 위에 있으면 답장 머리를 한 줄로 줄이고(compact), 그때도 '원문이 수정됨'은 그대로 붙입니다.
  assert.match(src, /<Quote target=\{quoted\} onJump=\{ctx\.onJump\} reply by=\{m\} compact=\{followsTarget\} members=\{members\} \/>/);
  assert.match(src, /if \(compact\) return <button type="button" className="quote compact"[^\n]*<SourceEdited source=\{target\} reply=\{by\} \/>/);
  assert.match(src, /<ReplySource key=\{`\$\{m\.roomId\}:\$\{m\.meta\.replyTo\}`\} id=\{m\.meta\.replyTo\} roomId=\{m\.roomId\} ctx=\{ctx\} reply by=\{m\} \/>/);
  assert.match(read('src/styles.css'), /\.quote-edited \{/);
});

test('답이 달렸는지: 답장·부른 AI 의 답·스레드 답글·질문의 답·판정 요청', () => {
  const m = mine();
  const list = (extra) => [m, { id: 11, kind: 'chat', authorId: 8, createdAt: ago(1), meta: {}, ...extra }];
  assert.equal(editAnswers(m, [m]).answered, false);
  assert.equal(editAnswers(m, list({ meta: { replyTo: 10 } })).answered, true);
  assert.equal(editAnswers(m, list({ authorIsAi: true, meta: { aiMentionReplyTo: 10 } })).answered, true);
  assert.equal(editAnswers(m, list({ meta: { replyTo: 10 }, deleted: true })).answered, false); // 지운 답은 세지 않음
  assert.equal(editAnswers({ ...m, thread: { count: 2 } }, [m]).answered, true);
  assert.equal(editAnswers({ ...m, meta: { aiMentionStates: { 8: 'answered' } } }, [m]).answered, true);
  assert.equal(editAnswers({ ...m, meta: { aiMentionStates: { 8: 'pending' } } }, [m]).answered, false);
  const q = mine({ kind: 'question' });
  assert.equal(editAnswers(q, [q, { id: 12, kind: 'ai_draft', parentId: 10, meta: {} }]).answered, true);
  assert.equal(editAnswers(q, [q, { id: 13, kind: 'decision_request', meta: { questionId: 10 } }]).answered, true);
  assert.equal(editAnswers(q, [q], { qstate: [{ userId: 8, state: 'answered' }] }).answered, true);
  assert.equal(editAnswers(q, [q], { qstate: [{ userId: 8, state: 'waiting' }] }).answered, false);
  // 질문이 아니면 parentId 만으로는 답으로 보지 않음
  assert.equal(editAnswers(m, list({ parentId: 10 })).answered, false);
});

test('진행 중인 투표: 이 글에 답한 AI 가 바로 앞에 올린 투표(마감·남의 글·다른 원문 것은 아님)', () => {
  const m = mine();
  const activity = (id, poll, extra = {}) => ({ id, kind: 'chat', authorId: 8, authorIsAi: true, body: '', meta: { poll }, ...extra });
  const answer = (id) => ({ id, kind: 'chat', authorId: 8, authorIsAi: true, body: '요청하신 투표를 올렸어요.', meta: { aiMentionReplyTo: 10, replyTo: 10 } });
  assert.deepEqual(editAnswers(m, [m, activity(20, { options: 2 }), answer(21)], { now: NOW }).openPolls, [{ id: 20, ownerId: 8 }]);
  assert.deepEqual(editAnswers(m, [m, activity(20, { options: 2, closedAt: ago(1) }), answer(21)], { now: NOW }).openPolls, []);
  assert.deepEqual(editAnswers(m, [m, activity(20, { options: 2, closesAt: ago(1) }), answer(21)], { now: NOW }).openPolls, []); // 마감 시각이 지남
  // AI 의 바로 앞 글이 투표가 아니면(그냥 답) 더 앞의 투표는 이 답의 것이 아님
  assert.deepEqual(editAnswers(m, [m, activity(20, { options: 2 }), { id: 21, authorId: 8, authorIsAi: true, meta: {} }, answer(22)], { now: NOW }).openPolls, []);
  // 원문보다 앞의 투표는 이 원문에서 만든 것이 아님
  assert.deepEqual(editAnswers(m, [activity(5, { options: 2 }), m, answer(21)], { now: NOW }).openPolls, []);
});

test('저장 전 확인 창: 답이 있으면 묻고, 다시 부르는 AI 의 진행 중인 투표가 있으면 마감·새 투표를 함께 알림(앱 확인 창 길이 기준)', () => {
  assert.equal(editConfirmText({ answered: false, openPolls: [] }), null);
  const plain = editConfirmText({ answered: true, openPolls: [] });
  assert.match(plain, /^수정한 내용을 저장할까요\?/);
  assert.match(plain, /원문이 수정됨/);
  assert.doesNotMatch(plain, /투표/);
  assert.deepEqual(confirmAction(plain), { label: '저장', danger: false });
  // 다시 부르지 않는 AI 의 투표면(고친 글이 그 AI 를 부르지 않음) 투표는 그대로라 알리지 않음
  assert.doesNotMatch(editConfirmText({ answered: true, openPolls: [{ id: 20, ownerId: 8 }] }, [9]), /투표/);
  const replaced = editConfirmText({ answered: true, openPolls: [{ id: 20, ownerId: 8 }] }, [8]);
  assert.match(replaced, /투표가 진행 중이에요/);
  assert.match(replaced, /마감/);
  assert.match(replaced, /봇이 다시 답하고 새 투표를 만들어요/);
  // 이미 답한 봇을 다시 부르면 다시 답한다고 알림(S2B-07). 투표를 새로 만드는 줄과 겹쳐 말하지 않고, 더 부르지 않는 봇은 말하지 않음
  const done = { id: 10, kind: 'chat', authorId: 1, meta: { aiMentions: [8, 9], aiMentionStates: { 8: 'answered', 9: 'failed' } } };
  const again = editConfirmText(editAnswers(done, [done]), [8]);
  assert.match(again, /\n봇이 다시 답해요\.$/);
  assert.doesNotMatch(editConfirmText(editAnswers(done, [done]), [9]), /다시 답해요/, '답하지 못한 봇은 처음 답하는 것');
  assert.doesNotMatch(editConfirmText(editAnswers(done, [done]), []), /다시 답해요/, '@봇을 지우면 답하지 않음');
  assert.doesNotMatch(editConfirmText({ answered: true, bots: [8], openPolls: [{ id: 20, ownerId: 8 }] }, [8]), /봇이 다시 답해요/);
  // 확인 창 길이 기준(copyLength.test.mjs): 질문 40자, 보조 글 한 줄 30자
  for (const t of [plain, replaced, again]) {
    const { q, sub } = splitConfirmTitle(t);
    assert.ok([...q].length <= 40, q);
    for (const line of sub.split('\n')) assert.ok([...line].length <= 30, line);
  }
  // EditBox 가 저장 전에 이 글로 확인 창을 띄우고, 5분이 지나 서버가 거절하면 고친 글자를 둔 채 안내를 보임
  const src = read('src/components/Message.jsx');
  assert.match(src, /const title = answersOf \? editConfirmText\(answersOf\(m\), picks\.aiMentions \|\| \[\]\) : null;/);
  assert.match(src, /\{ask && <Confirm title=\{ask\.title\}/);
  assert.match(src, /\['edit_window_passed', 'ai_not_editable'\]\.includes\(e\?\.code\)\) setError\(e\.message\)/);
  assert.match(src, /answersOf=\{\(msg\) => editAnswers\(msg, ctx\.msgs\?\.\(\) \|\| \[\], \{ qstate, now: roomNow\(\) \}\)\}/);
  assert.match(read('src/components/Room.jsx'), /msgs: \(\) => \[\.\.\.latest\.current\.byId\.values\(\)\]/);
  assert.match(read('src/components/ThreadPanel.jsx'), /msgs: \(\) => \{ const \{ snap, thread \} = latest\.current;/);
});
