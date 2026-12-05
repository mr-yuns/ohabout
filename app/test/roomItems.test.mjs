// 방 화면·스레드 창에 그릴 줄 만들기(src/lib/roomItems.js)와, 이 Mac 에 없는 글을 화면에서 걸러 내는 함수들(src/lib/locked.js, myTurn.js).
// 이 Mac 에 내용이 없는 글(메인 프로세스가 locked: 'gone' 을 붙여 줌)은 화면에 그리지 않습니다: 빈 줄도, 안내 문구도 없습니다.
// 날짜 줄, "여기부터 새 메시지" 줄, 같은 사람이 이어 쓴 글 묶기가 그 때문에 어긋나지 않아야 합니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildItems, buildReplyItems, lastPreview, quotable, shownMessages } from '../src/lib/roomItems.js';
import { LOCKED_LONG, LOCKED_SHORT, isGone, lockedText, withoutGone } from '../src/lib/locked.js';
import { turnLists } from '../src/lib/myTurn.js';

const at = (day, minute = 0) => new Date(2026, 10, day, 9, minute).toISOString();
const msg = (id, day, extra = {}) => ({ id, kind: 'chat', authorId: 1, authorName: '가온', authorIsAi: false, body: `글 ${id}`, createdAt: at(day, id), meta: {}, ...extra });
const gone = (id, day, extra = {}) => msg(id, day, { body: '', locked: 'gone', ...extra });
// 줄을 짧게 적습니다: 날짜 줄 D<날짜>, 새 메시지 줄 N, 글 m<번호>(앞 글에 이어 붙으면 뒤에 +)
const shape = (items) => items.map((it) => (it.type === 'day' ? `D${new Date(it.at).getDate()}` : it.type === 'new' ? 'N' : `m${it.m.id}${it.grouped ? '+' : ''}`)).join(' ');

test('이 Mac 에 없는 글은 줄을 그리지 않음: 방 화면', () => {
  const items = buildItems([gone(1, 1), gone(2, 1, { authorId: 2, authorName: '나래' }), msg(3, 1), gone(4, 1), msg(5, 1), msg(6, 1, { authorId: 2, authorName: '나래' })]);
  assert.equal(shape(items), 'D1 m3 m5+ m6');
  assert.ok(items.every((it) => it.type !== 'msg' || !isGone(it.m)));
  // 모두 없는 글이면 아무 줄도 없음(빈 날짜 줄도 없음)
  assert.deepEqual(buildItems([gone(1, 1), gone(2, 2), gone(3, 3)]), []);
  assert.deepEqual(buildItems([]), []);
  // 댓글이 달린 글이어도 이 Mac 에 없으면 그리지 않음. 지운 글·열쇠를 기다리는 글·열 수 없는 글은 지금처럼 그림
  const mixed = buildItems([gone(1, 1, { thread: { count: 2 } }), msg(2, 1, { body: '', locked: 'waiting' }), msg(3, 1, { body: '', locked: 'failed' }), msg(4, 1, { deleted: true, locked: 'gone', body: '' })]);
  assert.equal(shape(mixed), 'D1 m2 m3 m4');
  assert.deepEqual(shownMessages([gone(1, 1), msg(2, 1), null]).map((m) => m.id), [2]);
});

test('날짜 줄: 그날 보이는 글이 있을 때만, 그날의 첫 보이는 글 앞에', () => {
  // 2일의 글은 모두 없는 글: 2일 날짜 줄이 남지 않음
  assert.equal(shape(buildItems([msg(1, 1), gone(2, 2), gone(3, 2), msg(4, 3)])), 'D1 m1 D3 m4');
  // 그날의 첫 글이 없는 글이어도 날짜 줄은 그날의 첫 보이는 글 앞에 한 번
  assert.equal(shape(buildItems([gone(1, 1), msg(2, 1), gone(3, 2), gone(4, 2), msg(5, 2), msg(6, 2)])), 'D1 m2 D2 m5 m6+');
  // 맨 앞이 없는 글들이어도 첫 보이는 글 앞에 날짜 줄
  assert.equal(shape(buildItems([gone(1, 1), gone(2, 2), msg(3, 2)])), 'D2 m3');
});

test('"여기부터 새 메시지" 줄: 읽지 않은 첫 글이 없는 글이면 그 뒤의 처음 보이는 글 앞에, 보이는 글이 없으면 넣지 않음', () => {
  const list = [msg(1, 1), gone(2, 1), gone(3, 1), msg(4, 1), msg(5, 1)];
  assert.equal(shape(buildItems(list, 4)), 'D1 m1 N m4 m5+');
  assert.equal(shape(buildItems(list, 2)), 'D1 m1 N m4 m5+'); // 읽지 않은 첫 글(2)이 없는 글
  assert.equal(shape(buildItems(list, 3)), 'D1 m1 N m4 m5+');
  assert.equal(shape(buildItems(list, 5)), 'D1 m1 m4+ N m5');
  assert.equal(shape(buildItems(list, null)), 'D1 m1 m4+ m5+');
  // 읽지 않은 글이 모두 없는 글이면 줄을 넣지 않음
  assert.equal(shape(buildItems([msg(1, 1), gone(2, 1), gone(3, 1)], 2)), 'D1 m1');
  // 날짜가 바뀌는 자리와 겹치면 날짜 줄 다음에 새 메시지 줄. 줄은 한 번만
  const items = buildItems([msg(1, 1), gone(2, 2), msg(3, 2), msg(4, 2)], 2);
  assert.equal(shape(items), 'D1 m1 D2 N m3 m4+');
  assert.equal(items.filter((it) => it.type === 'new').length, 1);
});

test('같은 사람이 이어 쓴 글 묶기는 보이는 글끼리 봄', () => {
  // 사이의 없는 글(다른 사람의 것이어도)은 없는 것으로 치고 이어 붙임
  assert.equal(shape(buildItems([msg(1, 1), gone(2, 1, { authorId: 2 }), msg(3, 1)])), 'D1 m1 m3+');
  // 다른 사람의 보이는 글이 끼면 끊김, 5분이 넘으면 끊김, 새 메시지 줄 뒤는 끊김
  assert.equal(shape(buildItems([msg(1, 1), msg(2, 1, { authorId: 2 }), msg(3, 1)])), 'D1 m1 m2 m3');
  assert.equal(shape(buildItems([msg(1, 1), gone(2, 1), msg(9, 1)])), 'D1 m1 m9');
  assert.equal(shape(buildItems([msg(1, 1), msg(2, 1)], 2)), 'D1 m1 N m2');
  // 질문 같은 다른 종류의 글, 풀지 못해 한 줄로 그리는 글(열쇠를 기다리는 중)과는 이어 붙이지 않음
  assert.equal(shape(buildItems([msg(1, 1, { kind: 'question' }), msg(2, 1)])), 'D1 m1 m2');
  assert.equal(shape(buildItems([msg(1, 1, { body: '', locked: 'waiting' }), msg(2, 1), msg(3, 1)])), 'D1 m1 m2 m3+');
});

test('일반 답장은 원문 바로 아래에 시간순으로 붙고 깊이를 표시한다', () => {
  const root = msg(1, 1, { authorId: 1 });
  const other = msg(2, 1, { authorId: 2 });
  const replyLate = msg(4, 1, { authorId: 3, meta: { replyTo: 1 } });
  const replyEarly = msg(3, 1, { authorId: 2, meta: { replyTo: 1 } });
  const nested = msg(5, 1, { authorId: 4, meta: { replyTo: 3 } });
  const rows = buildItems([root, other, replyLate, replyEarly, nested]).filter((x) => x.type === 'msg');
  assert.deepEqual(rows.map((x) => [x.m.id, x.replyDepth]), [[1, undefined], [3, 1], [5, 2], [4, 1], [2, undefined]]);
  assert.equal(rows.some((x) => x.grouped), false);
});

test('답장 원문이 없거나 날짜·읽음 경계를 넘으면 원래 순서를 유지한다', () => {
  const root = msg(1, 1);
  const missing = msg(2, 1, { meta: { replyTo: 99 } });
  const nextDay = msg(3, 2, { meta: { replyTo: 1 } });
  const crossed = msg(5, 1, { meta: { replyTo: 1 } });
  assert.deepEqual(buildItems([root, missing, nextDay]).filter(x => x.type === 'msg').map(x => [x.m.id, x.replyDepth]), [[1, undefined], [2, undefined], [3, undefined]]);
  assert.deepEqual(buildItems([root, msg(4, 1), crossed], 4).filter(x => x.type === 'msg').map(x => [x.m.id, x.replyDepth]), [[1, undefined], [4, undefined], [5, undefined]]);
});

test('스레드 답글·AI 답·직접 답 업무 카드는 본문 답장 정렬 대상이 아니다', () => {
  const root = msg(1, 1);
  const thread = msg(2, 1, { threadId: 1, meta: { replyTo: 1 } });
  const ai = msg(3, 1, { authorIsAi: true, meta: { replyTo: 1 } });
  const direct = msg(4, 1, { meta: { replyTo: 1, direct: true } });
  assert.deepEqual(buildItems([root, thread, ai, direct]).filter(x => x.type === 'msg').map(x => x.replyDepth), [undefined, undefined, undefined, undefined]);
});

test('사용할 수 없는 원문에는 답장을 묶지 않고, 답장 다음의 다른 글은 작성자를 표시한다', () => {
  const reply = msg(3, 1, {meta:{replyTo:1}});
  for (const parent of [gone(1,1), msg(1,1,{deleted:true}), msg(1,1,{locked:'waiting'}), msg(1,1,{threadId:9})]) {
    const items=buildItems([parent,msg(2,1),reply]).filter(x=>x.m);
    assert.equal(items.at(-1).m,reply);
    assert.equal(items.at(-1).replyDepth,undefined);
  }
  const items=buildItems([msg(1,1),msg(2,1),reply]).filter(x=>x.m);
  assert.deepEqual(items.map(i=>[i.m.id,i.grouped]),[[1,false],[3,false],[2,false]]);
});

test('이전 글과 작성자가 같아도 답장이 붙는 원문에는 작성자를 표시한다', () => {
  const items = buildItems([msg(1, 1), msg(2, 1), msg(3, 1, {authorId:2, meta:{replyTo:2}})]);
  const parent = items.find(item => item.m?.id === 2);
  assert.equal(parent.grouped, false);
});

test('전송 대기 답장은 서버 확인 후에도 원문 아래 같은 키로 한 번만 표시한다', () => {
  const shown=[msg(1,1),msg(2,1)];
  const pending=msg(3,1,{id:null,cid:'pending-id',pending:'sending',meta:{replyTo:1}});
  const sent={...pending,id:3,pending:undefined};
  for (const value of [pending,sent]) {
    const items=buildItems([...shown,value]).filter(x=>x.m);
    assert.deepEqual(items.map(x=>x.key),[1,'c:pending-id',2]);
    assert.equal(items[1].replyDepth,1);
  }
});

test('판정 요청 바로 아래의 판정 결과 줄은 생략(평소 규칙). 요청이 이 Mac 에 없으면 결과 줄은 보여 줌', () => {
  const request = msg(1, 1, { kind: 'decision_request' });
  const decision = msg(2, 1, { kind: 'decision', parentId: 1 });
  assert.equal(shape(buildItems([request, decision, msg(3, 1)])), 'D1 m1 m3');
  assert.equal(shape(buildItems([{ ...request, locked: 'gone', body: '' }, decision, msg(3, 1)])), 'D1 m2 m3');
  assert.equal(shape(buildItems([{ ...request, locked: 'gone', body: '' }, { ...decision, locked: 'gone', body: '' }, msg(3, 1)])), 'D1 m3');
});

test('스레드 창: 없는 댓글은 빼고, 원글이 없는 글이면 원글 없이 댓글만(첫 댓글 앞에 날짜 줄 없음)', () => {
  const root = msg(1, 1);
  const replies = [gone(2, 1), msg(3, 1), gone(4, 2), gone(5, 2), msg(6, 3), msg(7, 3)];
  assert.equal(shape(buildReplyItems(root, replies)), 'm3 D3 m6 m7');
  assert.ok(buildReplyItems(root, replies).every((it) => it.grouped !== true));
  // 원글과 첫 보이는 댓글의 날짜가 다르면 날짜 줄부터
  assert.equal(shape(buildReplyItems(root, [gone(2, 1), msg(3, 2)])), 'D2 m3');
  // 원글이 이 Mac 에 없는 글: 원글은 그리지 않으므로 첫 댓글 앞에 날짜 줄을 넣지 않음
  assert.equal(shape(buildReplyItems(gone(1, 1), [msg(3, 2), msg(4, 3)])), 'm3 D3 m4');
  assert.deepEqual(buildReplyItems(root, null), []);
  assert.deepEqual(buildReplyItems(root, [gone(2, 1)]), []);
});

test('답장 인용·고정된 글·내 차례·미리보기에서도 없는 글은 빠지고, 그 문구는 어디에도 없음', () => {
  // 답장 인용: 대상이 없는 글이면 인용 부분만 생략
  assert.equal(quotable(gone(1, 1)), undefined);
  assert.equal(quotable(undefined), undefined);
  assert.equal(quotable(msg(1, 1)).id, 1);
  assert.equal(quotable(msg(1, 1, { deleted: true, locked: 'gone' })).id, 1); // 지운 글은 "지운 메시지"로 인용
  // 고정된 글 목록
  assert.deepEqual(withoutGone([{ messageId: 1, locked: 'gone' }, { messageId: 2 }, { messageId: 3, locked: 'waiting' }]).map((p) => p.messageId), [2, 3]);
  assert.deepEqual(withoutGone(null), []);
  // 내 차례: 목록에서도 수에서도 빠짐
  const turn = turnLists({ decisions: [{ messageId: 1, locked: 'gone' }, { messageId: 2, title: '판정' }], questions: [{ messageId: 3, locked: 'gone' }], waiting: [{ messageId: 4, locked: 'gone' }, { messageId: 5, locked: 'waiting' }] });
  assert.deepEqual([turn.mine.map((x) => x.messageId), turn.waiting.map((x) => x.messageId), turn.count], [[2], [5], 1]);
  // 방 목록의 마지막 글 미리보기: 없는 글이면 비워 둠
  assert.equal(lastPreview({ authorName: '가온', body: '', locked: 'gone' }), '');
  assert.equal(lastPreview({ authorName: '가온', body: '안녕하세요' }), '가온: 안녕하세요');
  assert.equal(lastPreview(null), null);
  // 보여 줄 말이 없음: 짧은 말·긴 말 어디에도 없는 글의 문구가 없고, lockedText 는 빈 글자
  assert.equal(lockedText({ locked: 'gone' }), '');
  assert.deepEqual([lockedText({ locked: 'waiting' }), lockedText({ locked: 'failed' }), lockedText({})], ['아직 볼 수 없는 메시지', '열 수 없는 메시지', '']);
  assert.deepEqual([Object.keys(LOCKED_SHORT), Object.keys(LOCKED_LONG)], [['waiting', 'failed'], ['waiting', 'failed']]);
  assert.deepEqual([isGone({ locked: 'gone' }), isGone({ locked: 'gone', deleted: true }), isGone({ locked: 'waiting' }), isGone(null)], [true, false, false, false]);
});

test('방 본문(nestReplies: false)은 답장도 원문 아래로 모으지 않고 시간순 그대로 둔다', () => {
  const root = { id: 1, roomId: 1, kind: 'chat', authorId: 1, body: 'a', meta: {}, createdAt: '2026-01-01T00:00:00Z' };
  const other = { id: 2, roomId: 1, kind: 'chat', authorId: 2, body: 'b', meta: {}, createdAt: '2026-01-01T00:01:00Z' };
  const reply = { id: 3, roomId: 1, kind: 'chat', authorId: 2, body: 'c', meta: { replyTo: 1 }, createdAt: '2026-01-01T00:02:00Z' };
  const rows = buildItems([root, other, reply], null, { nestReplies: false }).filter((x) => x.type === 'msg');
  assert.deepEqual(rows.map((x) => [x.m.id, x.replyDepth]), [[1, undefined], [2, undefined], [3, undefined]]);
});
