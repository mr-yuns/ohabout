// 방 전환을 즉시로(묶음 2): 화면 쪽 방 캐시·이벤트 반영·합치기·스크롤 자리·입력칸 기억·비우기 규칙
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ROOM_CACHE_MAX, WINDOW, WINDOW_SLACK, createRoomCache, applyRoomEvent, applyThreadEvent, withMemberStatus, freshQuery, mergeFresh,
  reopenMarker, scrollPlan, freezeOrder, createDraftMemo,
} from '../src/lib/roomCache.js';

const msg = (id, extra = {}) => ({ id, roomId: 1, kind: 'chat', authorId: 2, body: `글 ${id}`, createdAt: '2026-11-15T00:00:00Z', ...extra });
const snapOf = (ids, extra = {}) => ({ room: { id: 1, title: '방' }, me: { userId: 9, lastReadId: 0 }, members: [{ userId: 2, name: '김' }], messages: ids.map((id) => msg(id)), hasMore: false, hasNewer: false, ...extra });
const entry = (id) => ({ snap: { ...snapOf([1]), room: { id } }, local: null, marker: null, thread: null });

test('캐시: 최근에 연 방 10개까지, 오래 안 본 방부터 버리고 꺼내 쓰면 최근으로 올림', () => {
  const c = createRoomCache();
  for (let i = 1; i <= ROOM_CACHE_MAX; i++) c.put(i, entry(i));
  c.setView(1, { stick: false, anchorId: 3 });
  assert.ok(c.get(1)); // 1을 최근으로
  c.put(11, entry(11)); // 넘치면 가장 오래 안 본 2를 버림
  assert.equal(c.size, ROOM_CACHE_MAX);
  assert.equal(c.has(2), false);
  assert.equal(c.has(1), true);
  c.put(12, entry(12));
  assert.equal(c.has(3), false);
  // 버린 방의 스크롤 자리도 함께 버림
  c.setView(4, { stick: true });
  for (let i = 13; i <= 30; i++) c.put(i, entry(i));
  assert.equal(c.view(4), null);
});

test('캐시 비우기: 계정·서버가 바뀌면 통째로, 나간 방은 다시 넣지 않고(다시 열면 풀림), 목록에서 사라진 방은 버림', () => {
  const c = createRoomCache();
  c.scope('https://a|1');
  c.put(1, entry(1));
  c.scope('https://a|1');
  assert.equal(c.has(1), true); // 같은 계정이면 그대로
  c.scope('https://a|2'); // 계정 바뀜
  assert.equal(c.size, 0);
  c.put(1, entry(1));
  c.scope('https://b|2'); // 서버 주소 바뀜
  assert.equal(c.size, 0);
  c.scope('https://b|'); // 로그아웃
  assert.equal(c.size, 0);

  // 방 나감·1:1 나감·비공개로 바뀜: 버린 방은 화면이 닫으며 다시 넣으려 해도 받지 않음
  c.put(5, entry(5));
  c.setView(5, { stick: true });
  c.drop(5);
  c.put(5, entry(5));
  assert.equal(c.has(5), false);
  assert.equal(c.view(5), null);
  c.allow(5); // 그 방을 다시 열면 다시 기억함
  c.put(5, entry(5));
  assert.equal(c.has(5), true);

  // 방 목록에서 사라진 방(공간에서 빠짐 등)
  c.put(6, entry(6));
  c.put(7, entry(7));
  c.keep((id) => id !== 6);
  assert.deepEqual(c.ids().sort(), [5, 7]);
  c.put(6, entry(6));
  assert.equal(c.has(6), false);

  // 연결이 끊겼다 붙음: 다음에 열 때 통째로 맞춤
  c.markAllStale();
  assert.equal(c.peek(7).stale, true);
  // 자료 지우기·열쇠 바뀜: 모두 비우고, 막아 둔 것도 풂
  c.clear();
  assert.equal(c.size, 0);
  c.put(6, entry(6));
  assert.equal(c.has(6), true);
});

test('캐시는 메모리에만: 방 캐시·입력칸 기억 코드에 localStorage·파일 쓰기가 없음', () => {
  const src = readFileSync(new URL('../src/lib/roomCache.js', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(src, /localStorage|sessionStorage|indexedDB|writeFile/);
});

test('App 이 비우는 때: 로그아웃(resetSession)·서버 바꿈·자료 지우기·1:1 나감·방 나감·방 삭제·열쇠 바뀜·다른 기기에서 나감', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const after = (marker, pat) => {
    const i = app.indexOf(marker);
    assert.ok(i >= 0, marker);
    assert.match(app.slice(i, i + 1800), pat, marker);
  };
  after('const resetSession = useCallback', /roomCache\.current\.clear\(\);[\s\S]*composerMemo\.drop\(\);[\s\S]*clearThumbs\(\)/);
  after('onWiped={() => {', /roomCache\.current\.clear\(\);[\s\S]*composerMemo\.drop\(\);/);
  after("msg.type === 'room.cleared'", /forgetRoom\(msg\.roomId\)/);
  after("overlay?.type === 'leave' && (overlay.roomId || snap)", /forgetRoom\(leaving\.id\)/);
  after("overlay?.type === 'leaveDm'", /forgetRoom\(overlay\.roomId\)/);
  after('if (msg.removed && msg.deleted) {', /forgetRoom\(msg\.removed\)/);
  after('window.room.onKeysChanged?.(() => {', /roomCache\.current\.clear\(\)/);
  after('const cacheEvent = ', /=== user\.id\) return cache\.drop\(roomId\)/);
  after("if (st === 'connected') {", /roomCache\.current\.markAllStale\(\)/);
  // 계정·서버마다 범위를 정함(바뀌면 비움)
  assert.match(app, /roomCache\.current\.scope\(`\$\{config\.serverUrl\}\|\$\{user\?\.id \?\? ''\}`\)/);
});

test('이벤트 반영: 새 글은 끝에 붙이고(겹침·옛 글을 보는 중이면 그대로), 너무 쌓이면 맨 아래일 때만 위쪽을 덜어 냄', () => {
  const s = snapOf([1, 2]);
  assert.deepEqual(applyRoomEvent(s, 'message.created', msg(3)).messages.map((m) => m.id), [1, 2, 3]);
  assert.equal(applyRoomEvent(s, 'message.created', msg(2)), s);
  const old = { ...s, hasNewer: true };
  assert.equal(applyRoomEvent(old, 'message.created', msg(3)), old);
  const big = snapOf(Array.from({ length: WINDOW + WINDOW_SLACK }, (_, i) => i + 1));
  const trimmed = applyRoomEvent(big, 'message.created', msg(10000), { atBottom: true });
  assert.equal(trimmed.messages.length, WINDOW);
  assert.equal(trimmed.hasMore, true);
  assert.equal(applyRoomEvent(big, 'message.created', msg(10000), { atBottom: false }).messages.length, WINDOW + WINDOW_SLACK + 1);
});

test('게시 후 질문 수정은 같은 질문의 옛 AI 답과 판정만 과거 기준으로 표시한다', () => {
  const question = { id: 1, kind: 'question', bodyRev: 0, meta:{needsDecision:true}, questionDecisions:[{requestId:3,targetUserId:2,questionRev:0,outcome:null}] };
  const answer = { id: 2, kind:'ai_draft', parentId:1, meta:{questionRev:0}, body:'금요일 답' };
  const request = { id: 3, kind:'decision_request', meta:{questionId:1,questionRev:0} };
  const unrelated = { ...request,id:4,meta:{questionId:8,questionRev:0} };
  const s = snapOf([], { hasNewer:true, messages:[question,answer,request,unrelated], openRequests:[{id:3,questionId:1,questionRev:0}] });
  const edited = { ...question, bodyRev:1, editedAt:'2026-11-19T12:00:00Z' };
  delete edited.questionDecisions;
  const out = applyRoomEvent(s,'message.updated',edited);
  assert.equal(out.messages[0].questionDecisions[0].outdatedQuestion,true);
  assert.deepEqual(out.messages.slice(1,3).map(m=>m.meta.outdatedQuestion),[true,true]);
  assert.equal(out.openRequests[0].outdatedQuestion,true);
  assert.equal(out.messages[1].body,'금요일 답');
  assert.equal(out.messages[3],unrelated);
});

test('사람이 직접 답해 생긴 판정 요청도 원문 수정 이벤트에서 과거 기준으로 표시한다', () => {
  const question = { id: 11, kind: 'question', bodyRev: 0, meta: { needsDecision: true } };
  const direct = { id: 12, kind: 'chat', threadId: 11, body: '금요일이면 가능합니다.', meta: { replyTo: 11, direct: true, questionRev: 0 } };
  const request = { id: 13, kind: 'decision_request', targetUserId: 2, meta: { questionId: 11, direct: true, questionRev: 0 } };
  const s = snapOf([], { hasNewer: true, messages: [question, direct, request], openRequests: [{ id: 13, questionId: 11, questionRev: 0 }] });
  const edited = { ...question, bodyRev: 1, editedAt: '2026-11-19T12:00:00Z' };
  const out = applyRoomEvent(s, 'message.updated', edited);
  assert.equal(out.messages[1].meta.outdatedQuestion, true);
  assert.equal(out.messages[2].meta.outdatedQuestion, true);
  assert.equal(out.openRequests[0].outdatedQuestion, true);
  assert.equal(out.messages[1].body, '금요일이면 가능합니다.');
});

test('열려 있는 스레드의 직접 답글도 출처 판이 오래된 경우에만 과거 기준으로 표시한다', () => {
  const root={id:5,kind:'question',meta:{needsDecision:true},bodyRev:0};
  const human={id:7,threadId:5,kind:'chat',meta:{questionId:5,direct:true,questionRev:0}};
  const other={id:8,threadId:5,kind:'chat',meta:{}};
  const fresh={...human,id:9,meta:{...human.meta,questionRev:1}};
  const view=applyThreadEvent({rootId:5,root,replies:[human,other,fresh]},'message.updated',{...root,bodyRev:1,editedAt:'2026-11-19T00:00:00Z'});
  assert.deepEqual(view.replies.map(m=>!!m.meta.outdatedQuestion),[true,false,false]);
  assert.equal(view.root.bodyRev,1);
});

test('과거 페이지를 보고 있을 때도 새 판정 요청과 결과를 해당 질문에서 갱신한다', () => {
  const question = { id: 5, kind: 'question', questionDecisions: [] };
  const original = snapOf([], { hasNewer: true, messages: [question] });
  const request = { id: 75, kind: 'decision_request', targetUserId: 8, meta: { questionId: 5 } };
  const open = applyRoomEvent(original, 'message.created', request);
  assert.deepEqual(open.messages, [{ ...question, questionDecisions: [{ requestId: 75, targetUserId: 8, outcome: null }] }]);
  const done = applyRoomEvent(open, 'decision.created', { id: 3, requestId: 75, outcome: 'conditional' });
  assert.equal(done.messages[0].questionDecisions[0].outcome, 'conditional');
  const duplicate = applyRoomEvent(done, 'message.created', request);
  assert.deepEqual(duplicate.messages, done.messages);
  const replacement = applyRoomEvent(done, 'message.created', { ...request, id: 78 });
  const replay = applyRoomEvent(replacement, 'decision.created', { id: 3, requestId: 75, outcome: 'conditional' });
  assert.deepEqual(replay.messages[0].questionDecisions, [{ requestId: 78, targetUserId: 8, outcome: null }]);
});

test('이벤트 반영: 고침·지움·반응·댓글 요약·구성원·판정·공지', () => {
  const s = snapOf([1, 2]);
  s.messages[0].thread = { count: 1, unread: 2 };
  const del = applyRoomEvent(s, 'message.updated', { id: 2, deleted: true, body: '' });
  assert.equal(del.messages[1].deleted, true);
  assert.equal(applyRoomEvent(s, 'message.updated', { id: 1, body: 'x', thread: { count: 3 } }).messages[0].thread.unread, 2); // 내 안 읽은 댓글 수는 지킴
  assert.deepEqual(applyRoomEvent(s, 'message.reactions', { messageId: 1, reactions: [{ emoji: '👍' }] }).messages[0].reactions, [{ emoji: '👍' }]);
  const reply = applyRoomEvent(s, 'message.created', { id: 5, threadId: 1, threadRoot: { thread: { count: 2 } } }, { counts: true });
  assert.deepEqual(reply.messages[0].thread, { count: 2, unread: 3 });
  assert.equal(reply.messages.length, 2); // 댓글은 본문에 붙이지 않음
  assert.deepEqual(applyRoomEvent(s, 'member.changed', { left: 2 }).members, []);
  assert.equal(applyRoomEvent(s, 'member.changed', { member: { userId: 3, name: '박' } }).members.length, 2);
  assert.equal(applyRoomEvent(s, 'member.status', { userId: 2, aiStatus: 'busy' }).members[0].aiStatus, 'busy');
  const d = applyRoomEvent({ ...s, decisions: [], openRequests: [{ id: 2 }] }, 'decision.created', { id: 7, requestId: 2, outcome: 'yes' });
  assert.deepEqual([d.decisions.length, d.openRequests.length, d.messages[1].decision.id], [1, 0, 7]);
  // 판정 뒤 답글을 고쳐 같은 판정이 다시 오면 그 자리의 기록과 카드가 바뀜(덧붙이지 않음)
  const edited = applyRoomEvent(d, 'decision.created', { id: 7, requestId: 2, outcome: 'yes', answerEdited: true });
  assert.deepEqual([edited.decisions.length, edited.decisions[0].answerEdited, edited.messages[1].decision.answerEdited], [1, true, true]);
  assert.deepEqual(applyRoomEvent(s, 'pins.changed', [{ messageId: 1 }]).pins, [{ messageId: 1 }]);
  assert.equal(applyRoomEvent(s, 'typing', {}), s);
});

test('기억해 둔 스레드: 새 댓글·고침·반응', () => {
  const t = { roomId: 1, rootId: 1, root: msg(1), replies: [msg(4)] };
  assert.deepEqual(applyThreadEvent(t, 'message.created', { ...msg(6), threadId: 1 }).replies.map((m) => m.id), [4, 6]);
  assert.equal(applyThreadEvent(t, 'message.created', { ...msg(6), threadId: 2 }), t);
  assert.equal(applyThreadEvent(t, 'message.updated', { id: 4, body: '고침' }).replies[0].body, '고침');
  assert.equal(applyThreadEvent(t, 'message.updated', { id: 1, deleted: true }).root.deleted, true);
  assert.deepEqual(applyThreadEvent({ ...t, replies: null }, 'message.created', { ...msg(7), threadId: 1 }).late.map((m) => m.id), [7]);
});

test('다시 받기 질의: 옛 글을 보던 방은 그 가운데 앞뒤, 아니면 최신 쪽', () => {
  assert.equal(freshQuery(snapOf([1, 2, 3])), '?latest=1');
  assert.equal(freshQuery(snapOf([10, 20, 30], { hasNewer: true })), '?around=20');
});

test('합치기: 겹치는 구간은 새로 받은 것으로, 불러 둔 옛 글과 받는 사이 붙은 새 글은 지킴', () => {
  const cur = snapOf([1, 2, 3, 4, 5, 6, 7], { hasMore: true });
  cur.messages[5] = { ...cur.messages[5], body: '낡음' };
  const fresh = { ...snapOf([5, 6]), members: [{ userId: 3 }], hasMore: true };
  fresh.messages[1] = { ...fresh.messages[1], body: '고침', deleted: true };
  const m = mergeFresh(cur, fresh);
  assert.deepEqual(m.messages.map((x) => x.id), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(m.messages[5].deleted, true); // 떠나 있던 사이 지운 글이 맞춰짐
  assert.deepEqual(m.members, [{ userId: 3 }]); // 방 정보·구성원은 새 것
  assert.equal(m.hasMore, true);
  // 사이가 빔(그동안 글이 아주 많이 옴): 새로 받은 것으로 통째로
  const gap = mergeFresh(snapOf([1, 2]), { ...snapOf([50, 51]), hasMore: true });
  assert.deepEqual(gap.messages.map((x) => x.id), [50, 51]);
  // 처음 글부터 받은 경우는 사이가 비지 않음
  assert.deepEqual(mergeFresh(snapOf([]), snapOf([1])).messages.map((x) => x.id), [1]);
  // 끊긴 뒤(stale): 앞쪽 옛 글은 지키지 않음(지운 글이 남지 않게)
  assert.deepEqual(mergeFresh(cur, fresh, { stale: true, before: snapOf([1, 2, 3, 4, 5, 6]) }).messages.map((x) => x.id), [5, 6, 7]);
  // 방이 비었음
  assert.deepEqual(mergeFresh(cur, snapOf([])).messages, []);
  // 다른 방 응답이면 그대로 새 것
  const other = { ...snapOf([9]), room: { id: 2 } };
  assert.equal(mergeFresh(cur, other), other);
});

test('백업 복원 뒤 다시 읽기: 응답 범위 밖의 이전 글을 지우고 기다리는 동안 도착한 글만 지킴', () => {
  const before = snapOf([3, 4, 5]);
  const current = snapOf([3, 4, 5, 1000006]);
  const restored = snapOf([3, 4]);

  assert.deepEqual(mergeFresh(current, restored, { stale: true, before }).messages.map((m) => m.id), [3, 4, 1000006]);
  assert.deepEqual(mergeFresh(before, restored, { stale: true, before }).messages.map((m) => m.id), [3, 4]);
});

test('합치기: 옛 글을 보던 방은 보던 글을 지키고 같은 번호만 새로, 너무 많으면 맨 아래일 때만 덜어 냄', () => {
  const cur = snapOf([10, 11, 12], { hasNewer: true, hasMore: true });
  const fresh = snapOf([11, 12, 13], { hasNewer: true, hasMore: true });
  fresh.messages[0].body = '고침';
  const m = mergeFresh(cur, fresh);
  assert.deepEqual(m.messages.map((x) => x.id), [10, 11, 12]);
  assert.equal(m.messages[1].body, '고침');
  assert.equal(m.hasNewer, true);
  assert.equal(mergeFresh(cur, fresh, { stale: true }), fresh);
  const many = snapOf(Array.from({ length: WINDOW + WINDOW_SLACK + 10 }, (_, i) => i + 1), { hasMore: true });
  const page = snapOf(Array.from({ length: 120 }, (_, i) => WINDOW + WINDOW_SLACK - 100 + i), { hasMore: true });
  assert.equal(mergeFresh(many, page, { atBottom: true }).messages.length, WINDOW);
  assert.ok(mergeFresh(many, page, { atBottom: false }).messages.length > WINDOW);
});

test('다시 연 방의 새 메시지 줄: 떠나 있던 사이 남이 쓴 글이 있으면 그 첫 글, 없으면 떠날 때의 자리', () => {
  const s = snapOf([1, 2, 3, 4]);
  s.messages[2] = { ...s.messages[2], authorId: 9 }; // 내 글
  s.messages[3] = { ...s.messages[3], kind: 'system' };
  assert.equal(reopenMarker(s, { marker: null, readTo: 2, unread: 0, meId: 9 }), null); // 안 읽은 것 없음
  assert.equal(reopenMarker(s, { marker: 1, readTo: 2, unread: 1, meId: 9 }), 1); // 남이 쓴 일반 글이 없음
  s.messages.push(msg(5));
  assert.equal(reopenMarker(s, { marker: 1, readTo: 2, unread: 1, meId: 9 }), 5);
  assert.equal(reopenMarker({ ...s, me: { lastReadId: 5 } }, { marker: 1, readTo: 0, unread: 1, meId: 9 }), 1);
  assert.equal(reopenMarker({ ...s, me: null }, { marker: 3, unread: 4, meId: 9 }), 3); // 들어가지 않은 방
});

test('스크롤 자리: 처음은 새 글 줄/맨 아래, 맨 아래였으면 맨 아래(새 글이 왔으면 새 글 줄), 읽던 중이면 보던 글', () => {
  assert.equal(scrollPlan(null, { hasLine: false }), 'bottom');
  assert.equal(scrollPlan(null, { hasLine: true, marker: 5 }), 'new');
  assert.equal(scrollPlan({ stick: true, lastId: 10 }, { hasLine: true, marker: 5 }), 'bottom'); // 떠나기 전부터 있던 줄
  assert.equal(scrollPlan({ stick: true, lastId: 10 }, { hasLine: true, marker: 11 }), 'new'); // 떠난 뒤 새 글
  assert.equal(scrollPlan({ stick: false, anchorId: 3, lastId: 10 }, { hasLine: true, marker: 11, hasAnchor: true }), 'anchor');
  assert.equal(scrollPlan({ stick: false, anchorId: 3 }, { hasLine: false, hasAnchor: false }), 'bottom'); // 보던 글이 사라짐
});

test('사이드바 순서 고정: 마우스를 올린 동안 순서를 지키고 새로 생긴 방은 뒤에', () => {
  const list = [{ id: 3 }, { id: 1 }, { id: 2 }];
  assert.equal(freezeOrder(list, null), list);
  assert.deepEqual(freezeOrder([{ id: 2 }, { id: 3 }, { id: 9 }, { id: 1 }], [3, 1, 2]).map((r) => r.id), [3, 1, 2, 9]);
  assert.deepEqual(freezeOrder([{ id: 2 }, { id: 3 }], [3, 1, 2]).map((r) => r.id), [3, 2]); // 사라진 방은 빠짐
});

test('입력칸 기억: 질문 모드·받는 사람·첨부를 방마다, 빈 상태는 지우고, 올리는 사이 방을 옮겨도 그 방 칩으로', () => {
  const m = createDraftMemo();
  m.save('k1', { asking: true, targets: [3], files: [] });
  m.save('k2', { asking: false, targets: [], files: [] });
  assert.deepEqual(m.take('k1').targets, [3]);
  assert.equal(m.take('k2'), null);
  m.save('k1', { asking: false, targets: [], files: [] });
  assert.equal(m.take('k1'), null);

  // 올리는 중: 화면에 그 입력칸이 있으면 바로 칩으로, 없으면 기억해 둠
  const got = [];
  const busy = [];
  const off = m.listen('a', { file: (f) => got.push(f.id), pending: (n) => busy.push(n) });
  const t1 = m.begin('a');
  assert.equal(m.pending('a'), 1);
  off(); // 다른 방으로 옮김
  assert.equal(m.end(t1, [{ id: 'f1' }]), true);
  assert.deepEqual(got, []);
  assert.deepEqual(m.take('a').files.map((f) => f.id), ['f1']);
  m.listen('a', { file: (f) => got.push(f.id), pending: (n) => busy.push(n) });
  const t2 = m.begin('a');
  m.end(t2, [{ id: 'f2' }]);
  assert.deepEqual(got, ['f2']);
  assert.deepEqual(busy, [1, 1, 0]); // 처음 올리기(옮기기 전) 1, 돌아와서 올리기 1 → 끝 0

  // 방 나감: 그 방의 기억을 지우고, 그 전에 시작한 올리기는 받지 않음(파일은 버림)
  const t3 = m.begin('a');
  m.begin('b');
  m.drop((k) => k === 'a');
  assert.equal(m.take('a'), null);
  assert.equal(m.end(t3, [{ id: 'f3' }]), false);
  assert.equal(m.pending('b'), 1);
  // 로그아웃: 모두 지움
  const t4 = m.begin('c');
  m.save('c', { asking: true });
  m.drop();
  assert.deepEqual(m.keys(), []);
  assert.equal(m.end(t4, [{ id: 'f4' }]), false);
  assert.equal(m.pending('b'), 0);
});

test('목록에서 빠졌지만 칸에 보여 남긴 방: 그 칸이 닫히면 글도 버리고, 다시 열거나 목록에 돌아오면 남김', () => {
  const c = createRoomCache();
  const fill = () => { for (const id of [1, 2, 3]) { c.allow(id); c.put(id, { snap: { id } }); } };
  fill();
  c.hold([2, 3]);
  c.keep((id) => id === 1); // 2·3 이 목록에서 빠짐(내보내졌거나 보관)
  assert.deepEqual(c.ids(), [1, 2, 3]);
  c.hold([3]); // 2 의 칸을 닫음
  assert.deepEqual(c.ids(), [1, 3]);
  c.put(2, { snap: {} }); // 닫으며 다시 넣으려 해도 받지 않음
  assert.equal(c.has(2), false);
  c.allow(3); // 3 의 칸에 초점: 미리보기에서는 빠지지만 보고 있는 방
  c.hold([]);
  assert.equal(c.has(3), true);
  fill();
  c.hold([2]);
  c.keep((id) => id !== 2);
  c.keep(() => true); // 목록에 돌아옴
  c.hold([]);
  assert.equal(c.has(2), true);
});

test('member.status: 값이 그대로거나 받아 둔 줄에 없는 사람이면 같은 상태를 돌려줘 다시 그리지 않고, 바뀌면 그 사람의 줄만', () => {
  const s = snapOf([1], { members: [{ userId: 2, name: '김', aiStatus: 'online', aiMentionStatus: 'online' }, { userId: 3, name: '이', aiStatus: 'offline', aiMentionStatus: 'offline', aiWhy: 'folder' }] });
  assert.equal(withMemberStatus(s, { userId: 2, aiStatus: 'online', aiMentionStatus: 'online' }), s);
  assert.equal(withMemberStatus(s, { userId: 3, aiStatus: 'offline', aiWhy: 'folder' }), s);
  assert.equal(withMemberStatus(s, { userId: 9, aiStatus: 'online' }), s);
  assert.equal(withMemberStatus(null, { userId: 2 }), null);
  assert.equal(withMemberStatus({ root: {} }, { userId: 2 }).members, undefined, '스레드에는 구성원이 없음');
  const next = applyRoomEvent(s, 'member.status', { userId: 3, aiStatus: 'offline' });
  assert.deepEqual(next.members[1], { userId: 3, name: '이', aiStatus: 'offline', aiMentionStatus: 'offline', aiWhy: '' });
  assert.equal(next.members[0], s.members[0]);
  assert.match(readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8'), /setSnap\(\(s\) => \(s && s\.room\.id === roomId \? withMemberStatus\(s, data\) : s\)\);/);
});
