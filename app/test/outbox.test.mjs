// 보내자마자 보이기(낙관적 표시, 묶음 4): 임시 식별자, 진짜 글과 합치기, 실패·줄 서기, 앱을 끄면 초안으로
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bodyText, failState, matchPending, newCid, outItem, pendingFor, pendingMessage, queuedInOrder, restoreUnsentDrafts, tagCid, unsentKey, unsentTexts } from '../src/lib/outbox.js';
import { buildItems, buildReplyItems } from '../src/lib/roomItems.js';

const me = { id: 1, name: '나' };
const item = (over = {}) => outItem({ roomId: 10, body: { kind: 'chat', body: '안녕하세요', mentions: [] }, text: '안녕하세요', me, cid: 'c-test-0001', now: 1000, ...over });

test('AI 호출이 거절되면 당시의 상태를 안내하고 재연결돼도 자동으로 다시 보내지 않는다', () => {
  const row = item({body: {kind:'chat', body:'질문', meta:{aiMentions:[2]}}});
  for (const [code, message] of [
    ['ai_mention_not_ready', '보낼 때 이 채널에서 AI 호출을 받을 기기를 확인하지 못했어요.'],
    ['ai_mention_unavailable', '상대방의 AI가 꺼져 있어요. 호출 가능 상태가 되면 다시 보내 주세요.'],
  ]) {
    const failed = applyFail([row], row.cid, {code, message}, false);
    assert.deepEqual(queuedInOrder(failed), []);
    assert.equal(pendingMessage(failed[0]).pending, 'failed');
    assert.match(pendingMessage(failed[0]).pendingError, /보낼 때.*기기를 확인하지 못했어요.*부를 수 있음/);
    assert.equal(failed[0].body.clientId, row.cid);
  }
  const other = {code:'ai_mention_unavailable', message:'이 스레드를 볼 수 있는 구성원의 AI만 부를 수 있어요.'};
  assert.equal(pendingMessage(applyFail([row], row.cid, other, true)[0]).pendingError, other.message);
});

test('임시 식별자는 서버가 받는 모양(영문·숫자 8~64자)이고 겹치지 않음', () => {
  const seen = new Set();
  for (let i = 0; i < 500; i++) {
    const c = newCid();
    assert.match(c, /^[A-Za-z0-9_-]{8,64}$/);
    seen.add(c);
  }
  assert.equal(seen.size, 500);
});

test('보낼 글: 서버로 보낼 본문에 clientId·스레드를 싣고, 끊겨 있으면 줄을 섬', () => {
  const a = item();
  assert.equal(a.state, 'sending');
  assert.equal(a.body.clientId, 'c-test-0001');
  assert.equal(a.body.threadId, undefined);
  const t = item({ threadId: 77, connected: false });
  assert.equal(t.state, 'queued');
  assert.equal(t.body.threadId, 77);
  // 첨부만 보낸 글의 본문은 메인 프로세스가 정하는 것과 같게
  assert.equal(bodyText('', [{ name: 'a.png' }]), 'a.png');
  assert.equal(bodyText('', [{ name: 'a.png' }, { name: 'b.png' }]), '파일 2개');
  assert.equal(bodyText('  글  ', [{ name: 'a.png' }]), '글');
});

test('그리기용 글: 번호 없이 cid·상태를 들고, 첨부 이름을 보임', () => {
  const m = pendingMessage(item({ files: [{ id: 'f1', name: '캡처.png', size: 10, image: true, extra: 'x' }] }));
  assert.equal(m.id, null);
  assert.equal(m.cid, 'c-test-0001');
  assert.equal(m.pending, 'sending');
  assert.deepEqual(m.meta.files, [{ id: 'f1', name: '캡처.png', size: 10, image: true }]);
});

test('보이는 보내는 중 글: 그 방 본문·그 스레드만, 진짜 글로 바뀐 것은 빼요', () => {
  const list = [item(), item({ cid: 'c-test-0002', threadId: 5 }), item({ cid: 'c-test-0003', roomId: 11 }), { ...item({ cid: 'c-test-0004' }), state: 'sent' }, item({ cid: 'c-test-0005' })];
  assert.deepEqual(pendingFor(list, 10).map((m) => m.cid), ['c-test-0001', 'c-test-0005']);
  assert.deepEqual(pendingFor(list, 10, 5).map((m) => m.cid), ['c-test-0002']);
  // 진짜 글에 cid 가 이미 붙었으면(이벤트가 먼저 옴) 보내는 중 줄은 그리지 않음
  assert.deepEqual(pendingFor(list, 10, null, [{ id: 3, cid: 'c-test-0001' }]).map((m) => m.cid), ['c-test-0005']);
});

test('이벤트로 온 진짜 글과 맞추기: 내 글·같은 방과 스레드·같은 본문의 가장 오래된 것', () => {
  const list = [item({ cid: 'c-a', now: 3 }), item({ cid: 'c-b', now: 1 }), item({ cid: 'c-t', threadId: 5, now: 0 }), { ...item({ cid: 'c-s', now: 0 }), state: 'sent' }];
  const msg = { id: 50, roomId: 10, threadId: null, kind: 'chat', authorId: 1, body: '안녕하세요' };
  assert.equal(matchPending(list, msg, 1), 'c-b');
  assert.equal(matchPending(list, { ...msg, threadId: 5 }, 1), 'c-t');
  assert.equal(matchPending(list, { ...msg, authorId: 2 }, 1), null); // 남의 글
  assert.equal(matchPending(list, { ...msg, body: '다른 글' }, 1), null);
  assert.equal(matchPending(list, { ...msg, kind: 'question' }, 1), null);
  assert.equal(matchPending(list, { ...msg, roomId: 11 }, 1), null);
});

test('일반 답장 대기 줄은 같은 원문 답장 이벤트에만 연결된다', () => {
  const base = item({ cid: 'c-chat', body: { body: '같은 내용', meta: { replyTo: 10 } }, text: '같은 내용' });
  const other = item({ cid: 'c-other', body: { body: '같은 내용' }, text: '같은 내용', now: 1 });
  const list = [base, other];
  assert.equal(matchPending(list, { id: 77, roomId: 10, threadId: null, kind: 'chat', authorId: 1, body: '같은 내용', meta: { replyTo: 10 } }, 1), 'c-chat');
  assert.equal(matchPending(list, { id: 78, roomId: 10, threadId: null, kind: 'chat', authorId: 1, body: '같은 내용', meta: {} }, 1), 'c-other');
});

test('진짜 글에 cid 붙이기: 줄의 key 가 보내는 중 줄과 같아 같은 자리에서 바뀜(방 본문·스레드)', () => {
  const real = [{ id: 1, kind: 'chat', authorId: 2, body: 'a', createdAt: '2026-11-15T01:00:00Z' }, { id: 2, kind: 'chat', authorId: 1, body: '안녕하세요', createdAt: '2026-11-15T01:00:30Z' }];
  const pend = pendingMessage(item({ now: Date.parse('2026-11-15T01:00:29Z') }));
  const before = buildItems([real[0], pend]);
  const after = buildItems(tagCid(real, 2, 'c-test-0001'));
  assert.equal(before.at(-1).key, 'c:c-test-0001');
  assert.equal(after.at(-1).key, 'c:c-test-0001');
  assert.equal(before.at(-1).grouped, after.at(-1).grouped);
  assert.equal(before.length, after.length); // 날짜 줄이 더 생기거나 빠지지 않음
  const replies = buildReplyItems(null, [pend]);
  assert.equal(replies.at(-1).key, 'c:c-test-0001');
  // 없는 번호면 그대로(같은 배열)
  assert.equal(tagCid(real, 99, 'c-x'), real);
});

test('실패 상태: 연결 끊김은 줄 서기, 권한·열쇠 등은 실패', () => {
  assert.equal(failState({ code: 'offline' }, true), 'queued');
  assert.equal(failState({ code: 'forbidden' }, false), 'queued');
  assert.equal(failState({ code: 'key_waiting' }, true), 'failed');
  assert.equal(failState({ code: 'archived' }, true), 'failed');
  const list = [{ ...item({ cid: 'c2', now: 5 }), state: 'queued' }, { ...item({ cid: 'c1', now: 2 }), state: 'queued' }, { ...item({ cid: 'c3', now: 1 }), state: 'failed' }];
  assert.deepEqual(queuedInOrder(list).map((x) => x.cid), ['c1', 'c2']);
});

test('앱을 끄면 보내지 못한 글은 입력칸 초안으로(이미 초안에 있는 글은 되풀이하지 않음)', () => {
  const base = 'draft:http://s:1:10';
  assert.equal(unsentKey(base), `${base}:unsent`);
  const list = [item({ cid: 'c1', now: 2, body: { body: '둘째' } }), item({ cid: 'c0', now: 1, body: { body: '첫째' } }), { ...item({ cid: 'c9' }), state: 'sent' }, item({ cid: 'ct', threadId: 4, body: { body: '댓글' } })];
  assert.deepEqual(unsentTexts(list, 10), ['첫째', '둘째']);
  assert.deepEqual(unsentTexts(list, 10, 4), ['댓글']);
  const store = { [`${base}:unsent`]: JSON.stringify(['첫째', '둘째']), [base]: '쓰던 글', 'draft:http://s:1:11:t4:unsent': JSON.stringify(['댓글']), 'draft:http://s:1:12:unsent': JSON.stringify(['이미 있음']), 'draft:http://s:1:12': '이미 있음', 'draft:http://s:1:13:unsent': 'not json' };
  const got = restoreUnsentDrafts(Object.keys(store), (k) => store[k]);
  const by = Object.fromEntries(got.map((x) => [x.key, x.text]));
  assert.equal(by[base], '쓰던 글\n\n첫째\n\n둘째');
  assert.equal(by['draft:http://s:1:11:t4'], '댓글');
  assert.equal(by['draft:http://s:1:12'], '이미 있음');
  assert.equal(by['draft:http://s:1:13'], '');
  assert.ok(got.every((x) => x.unsent === `${x.key}:unsent`));
});

test('서로 다른 원문에 답장하던 미전송 글은 한 원문으로 합치지 않는다', () => {
  const base = 'draft:http://s:1:10';
  const list = [
    item({ cid: 'r1', body: { body: '첫 답장', meta: { replyTo: 11 } }, text: '첫 답장', now: 1 }),
    item({ cid: 'r2', body: { body: '둘째 답장', meta: { replyTo: 12 } }, text: '둘째 답장', now: 2 }),
  ];
  const storage = { [`${base}:unsent`]:JSON.stringify(unsentRecords(list, 10)) };
  const read = key => storage[key];
  const first = restoreUnsentDrafts(Object.keys(storage), read)[0];
  assert.deepEqual([first.text, first.replyTo], ['첫 답장', 11]);
  assert.deepEqual(first.recovered.map(x => [x.text, x.replyTo]), [['둘째 답장',12]]);
  storage[base] = '다른 할 일의 초안';
  storage[`${base}:unsent:reply`] = '30';
  const restored = restoreUnsentDrafts(Object.keys(storage), read)[0];
  assert.deepEqual([restored.text, restored.replyTo], ['다른 할 일의 초안', 30]);
  assert.deepEqual(restored.recovered.map(x => [x.text, x.replyTo]), [['첫 답장',11], ['둘째 답장',12]]);
  delete storage[`${base}:unsent:reply`];
  assert.deepEqual(restoreUnsentDrafts(Object.keys(storage), read)[0].replyTo, null);
});

test('보낼 글이 없으면 늘 같은 빈 배열(방 화면이 줄을 다시 만들지 않게)', () => {
  assert.equal(pendingFor([], 1), pendingFor([item({ roomId: 2 })], 1));
  assert.equal(pendingFor([], 1).length, 0);
});

test('끊겨 있어도 일반 글은 줄을 세우고, 질문은 막음', async () => {
  const { sendBlockReason, composerWarnings } = await import('../src/lib/sendBlock.js');
  const base = { connected: false, over: false, uploading: false, asking: false, targetCount: 0, anyTargetDisabled: false };
  assert.equal(sendBlockReason(base), 'offline');
  assert.equal(sendBlockReason({ ...base, queueOffline: true }), '');
  assert.equal(sendBlockReason({ ...base, queueOffline: true, asking: true, targetCount: 1 }), 'offline');
  assert.deepEqual(composerWarnings({ connected: false, queued: true }), [], '끊김은 입력칸이 아니라 앱 맨 위 안내 띠가 알림(2026-12-15), 줄 세우기는 그대로');
});

test('긴 방 첫 그림: 끝쪽 150줄만 먼저, 보던 글·새 메시지 줄·찾아간 글은 들어가게', async () => {
  const { buildItems, firstWindow } = await import('../src/lib/roomItems.js');
  const msgs = Array.from({ length: 720 }, (_, i) => ({ id: i + 1, kind: 'chat', authorId: (i % 3) + 1, body: String(i), createdAt: new Date(Date.UTC(2026, 10, 15, 0, 0, i * 30)).toISOString() }));
  const items = buildItems(msgs);
  const tail = firstWindow(items);
  assert.equal(items.length - tail, 150);
  const anchored = firstWindow(items, { anchorId: 100 });
  assert.ok(items.slice(anchored).some((it) => it.m?.id === 100));
  assert.ok(items.slice(anchored).some((it) => it.m?.id === 80)); // 앞쪽 여유 20줄
  const withLine = buildItems(msgs, 300);
  const s = firstWindow(withLine);
  assert.ok(withLine.slice(s).some((it) => it.type === 'new'));
  assert.ok(withLine.slice(firstWindow(withLine, { focusId: 5 })).some((it) => it.m?.id === 5));
  assert.equal(firstWindow(buildItems(msgs.slice(0, 160))), 0); // 줄이 적으면 모두
});

test('위로 불러온 옛 글은 나눠 그림: 받은 그림에는 붙이지 않고, 다음 프레임부터 보던 맨 앞 글 바로 위에 40항목씩 늘리고, 다 그리면 끝', async () => {
  const { buildItems, olderFrom, olderNext, OLDER_STEP } = await import('../src/lib/roomItems.js');
  const msgs = Array.from({ length: 480 }, (_, i) => ({ id: i + 1, kind: 'chat', authorId: (i % 3) + 1, body: String(i), createdAt: new Date(Date.UTC(2026, 10, 15, 0, 0, i * 30)).toISOString() }));
  const items = buildItems(msgs);
  const top = items.findIndex((it) => it.m?.id === 241); // 불러오기 전 맨 앞 글
  // 받은 그림(n: 0): 보던 맨 앞 글부터만 그림 → 위에 새로 그리는 줄이 없음(상한이면 이 그림에서 최신 쪽 덜어 내기만)
  let older = { top: 241, n: 0 };
  assert.equal(olderFrom(items, older), top);
  assert.equal(olderFrom(items, { top: 241, n: OLDER_STEP }), top - OLDER_STEP);
  assert.equal(olderFrom(items, null), 0);
  assert.equal(olderFrom(items, { top: 9999, n: OLDER_STEP }), 0); // 맨 앞 글이 사라졌으면 모두 그림
  const added = [];
  let frames = 1; // 받은 그림
  let shown = olderFrom(items, older);
  while ((older = olderNext(older, olderFrom(items, older)))) { frames++; added.push(shown - olderFrom(items, older)); shown = olderFrom(items, older); }
  frames++; added.push(shown); // 마지막(null): 남은 앞쪽을 모두 그림
  assert.ok(added.every((n) => n > 0 && n <= OLDER_STEP), added.join(',')); // 그림마다 40항목 이하
  assert.equal(added.reduce((a, b) => a + b, 0), top); // 빠짐없이
  assert.equal(frames, 1 + Math.ceil(top / OLDER_STEP)); // 받은 그림 + 240건이면 7 프레임
  // 방 화면: 나눠 그리는 동안 위쪽 이어 불러오기는 쉬고, 붙일 때마다 화면 위쪽 글을 같은 높이에 맞춤. content-visibility 는 쓰지 않음
  const { readFileSync } = await import('node:fs');
  const room = readFileSync(new URL('../src/components/Room.jsx', import.meta.url), 'utf8');
  assert.match(room, /olderAnchor\.current = el \? viewportAnchor\(el\) : null;\n\s*setOlder\(\(cur\) => \(cur !== older \? cur : olderNext\(cur, olderStart\)\)\);/);
  assert.match(room, /if \(node\) el\.scrollTop \+= node\.getBoundingClientRect\(\)\.top - el\.getBoundingClientRect\(\)\.top - a\.anchorOff;\n\s*\}, \[older\]\);/);
  assert.match(room, /snap\.hasMore && !loadingOlder && !older && !prepend\.current\) \{/);
  assert.match(room, /setOlder\(prepend\.current && whole && seenFirst != null && !older \? \{ top: seenFirst, n: 0 \} : null\);/);
  assert.doesNotMatch(room, /content-visibility|contentVisibility/);
});

// ---------- 코드 검토·실제 앱 확인 뒤 고침
import { applyFail, dropRoom, markSent, maybeSentKey, retryDelay, unsentRecords } from '../src/lib/outbox.js';
import { sessionKeys } from '../src/lib/draftKey.js';
import { draftRooms } from '../src/lib/aiRooms.js';

test('늦게 실패해도 이미 진짜 글로 맞춘 줄(sent)은 덮어쓰지 않음, 끊김은 줄 서고 까닭 코드를 들고 있음', () => {
  const list = [{ ...item({ cid: 'c1' }), state: 'sent', realId: 9 }, item({ cid: 'c2' })];
  const a = applyFail(list, 'c1', { code: 'offline' }, true);
  assert.equal(a[0].state, 'sent');
  assert.equal(a[0].realId, 9);
  const b = applyFail(list, 'c2', { code: 'offline', message: '끊김' }, true);
  assert.equal(b[1].state, 'queued'); // 연결은 붙어 있어도 요청이 닿지 못했으면 줄을 섬(화면이 스스로 다시 보냄)
  assert.equal(b[1].error, '');
  assert.equal(b[1].tries, 1);
  const c = applyFail(list, 'c2', { code: 'server_busy', message: '바빠요' }, true);
  assert.equal(c[1].state, 'failed');
  assert.equal(c[1].code, 'server_busy');
});

test('스스로 다시 보내기 간격: 2초·5초·15초, 그 뒤로는 15초', () => {
  assert.deepEqual([1, 2, 3, 4, 9].map(retryDelay), [2000, 5000, 15000, 15000, 15000]);
  assert.equal(retryDelay(0), 2000);
});

test('이벤트로 진짜 글이 오면: 응답 기다리는 줄은 sent, 줄 섬·실패 줄은 바로 뺌(서버 바쁨으로 실패했지만 만들어진 글)', () => {
  const list = [item({ cid: 's' }), { ...item({ cid: 'q' }), state: 'queued' }, { ...item({ cid: 'f' }), state: 'failed' }];
  assert.deepEqual(markSent(list, 's', 5).map((x) => [x.cid, x.state]), [['s', 'sent'], ['q', 'queued'], ['f', 'failed']]);
  assert.deepEqual(markSent(list, 'q', 5).map((x) => x.cid), ['s', 'f']);
  assert.deepEqual(markSent(list, 'f', 5).map((x) => x.cid), ['s', 'q']);
  // 실패 줄도 이벤트와 맞춤
  const msg = { id: 50, roomId: 10, threadId: null, kind: 'chat', authorId: 1, body: '안녕하세요' };
  assert.equal(matchPending([{ ...item({ cid: 'f' }), state: 'failed' }], msg, 1), 'f');
});

test('같은 cid 가 다른 글에 붙어 있으면 떼어 냄(같은 계정의 다른 기기가 같은 본문을 보냄)', () => {
  const msgs = [{ id: 1, cid: 'c-x', body: '같은 글' }, { id: 2, body: '같은 글' }];
  const out = tagCid(msgs, 2, 'c-x');
  assert.equal(out[0].cid, undefined);
  assert.equal(out[1].cid, 'c-x');
  assert.equal(out.filter((m) => m.cid === 'c-x').length, 1);
});

test('방·1:1 대화에서 나가면 그 방의 보낼 줄을 모두 뺌', () => {
  const list = [item({ cid: 'a' }), item({ cid: 'b', roomId: 11 }), item({ cid: 'c', threadId: 3 })];
  assert.deepEqual(dropRoom(list, 10).map((x) => x.cid), ['b']);
});

test('앱이 꺼질 때 보내는 중이던 글은 "이미 보냈을 수 있음"으로 적고, 되살리면 표시를 돌려줌(예전 글자 목록도 읽음)', () => {
  const list = [item({ cid: 'a', now: 1 }), { ...item({ cid: 'b', now: 2, body: { body: '거절됨' } }), state: 'failed', tries: 1, code: 'forbidden' }, { ...item({ cid: 'c', now: 3, body: { body: '안 보냄' } }), state: 'queued' }];
  assert.deepEqual(unsentRecords(list, 10).map((r) => r.maybe), [true, false, false]);
  const base = 'draft:http://s:1:10';
  const store = { [`${base}:unsent`]: JSON.stringify(unsentRecords(list, 10)), 'draft:http://s:1:11:unsent': JSON.stringify(['예전']) };
  const got = Object.fromEntries(restoreUnsentDrafts(Object.keys(store), (k) => store[k]).map((r) => [r.key, r]));
  assert.equal(got[base].maybeSent, true);
  assert.equal(got[base].text, '안녕하세요\n\n거절됨\n\n안 보냄');
  assert.equal(got['draft:http://s:1:11'].maybeSent, false);
  assert.equal(got['draft:http://s:1:11'].text, '예전');
  // 표시 키는 "쓰던 글"로 세지 않고, 되살리기 대상도 아님
  assert.equal(maybeSentKey(base), `${base}:unsent:maybe`);
  assert.deepEqual([...draftRooms([maybeSentKey(base)], 'http://s', 1, () => '1')], []);
  assert.equal(restoreUnsentDrafts([maybeSentKey(base)], () => '1').length, 0);
});

test('로그아웃 때 지울 사용자별 키: 초안·마지막 방·공간·접기, 화면 설정은 남김', () => {
  const keys = ['draft:http://s:1:10', 'lastRoom', 'lastRoom:3', 'lastSpace', 'spaceFold:3', 'infoOpen:10', 'infoOpen', 'aiOpen', 'aiWidth', 'whatsNew'];
  assert.deepEqual(sessionKeys(keys), ['draft:http://s:1:10', 'lastRoom', 'lastRoom:3', 'lastSpace', 'spaceFold:3', 'infoOpen:10']);
});


test('같은 본문으로 연달아 답장하면 원문 번호가 일치하는 대기 글만 확정한다', () => {
  const plain = item({ cid: 'plain' });
  const reply = item({ cid: 'reply', body: { body: plain.text, meta: { replyTo: 12 } } });
  const event = { id: 50, roomId: 10, kind:'chat', authorId:1, body:plain.text, meta:{replyTo:12} };
  assert.equal(matchPending([plain, reply], event, 1), 'reply');
  assert.equal(matchPending([plain, reply], { ...event, meta: {} }, 1), 'plain');
  assert.equal(pendingMessage(reply).meta.replyTo, 12);
});
