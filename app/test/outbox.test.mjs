// 보내자마자 보이기(낙관적 표시, 묶음 4): 임시 식별자, 진짜 글과 합치기, 실패·줄 서기, 앱을 끄면 초안으로
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bodyText, copyBody, failReason, failState, fillRows, keptAtt, matchPending, newCid, outItem, pendingFor, pendingMessage, queuedInOrder, restoreUnsentDrafts, savedAtt, tagCid, unsentKey, unsentTexts, withoutLostReply } from '../src/lib/outbox.js';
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
    assert.match(pendingMessage(failed[0]).pendingError, /^지금 이 봇을 부를 수 없어 보내지 못했어요\.$/);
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

test('파일만 보낸 글은 본문이 모두 "파일 N개"라 첨부 번호로 가림: 다른 기기의 같은 장수, 올리는 중인 줄과는 짝짓지 않음', () => {
  const two = (a, b) => [{ id: a, name: 'a.png' }, { id: b, name: 'b.png' }];
  const row = item({ cid: 'c-files', text: '', files: two(1, 2) });
  const event = (files, body = '파일 2개') => ({ id: 60, roomId: 10, threadId: null, kind: 'chat', authorId: 1, body, meta: { files } });
  assert.equal(matchPending([row], event(two('8', '9')), 1), null);
  assert.equal(matchPending([row], event(two('2', '1')), 1), 'c-files', '번호가 글자로 와도, 차례가 달라도');
  assert.equal(matchPending([row], { ...event([]), meta: { fromThread: 3, fromThreadFiles: 2 } }, 1), null, '스레드 답글의 채널 사본');
  assert.equal(matchPending([item({ cid: 'c-text' })], event(two(1, 2), '안녕하세요'), 1), null);
  const up = { ...row, uploads: [{}, {}] };
  assert.equal(matchPending([up], event(two('1', '2')), 1), null, '아직 글을 보낸 적이 없음');
  assert.equal(matchPending([{ ...up, posting: true }], event(two('1', '2')), 1), 'c-files');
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

const old = (list) => JSON.stringify(unsentRecords(list, 10).map(({ row, ...rest }) => rest)); // 줄을 모르던 옛 앱이 적던 모양

test('옛 앱이 적어 둔 보내지 못한 글은 입력칸 초안으로(이미 초안에 있는 글은 되풀이하지 않음)', () => {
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
  const storage = { [`${base}:unsent`]:old(list) };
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

// 긴 방을 나눠 그리는 시험은 test/itemFill.test.mjs

// ---------- 코드 검토·실제 앱 확인 뒤 고침
import { addRows, applyFail, askSame, dropRoom, failedRecords, markSent, retryDelay, unsentRecords, unsentRows } from '../src/lib/outbox.js';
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

test('이벤트로 진짜 글이 오면: 보내는 중 줄만 짝이 되어 숨고, 같은 말인 줄 섬·실패 줄은 보이던 그대로 번호로 물음(서버 바쁨으로 실패했지만 만들어진 글)', () => {
  const list = [item({ cid: 's' }), { ...item({ cid: 'q' }), state: 'queued' }, { ...item({ cid: 'f' }), state: 'failed' }];
  assert.deepEqual(markSent(list, 's', 5).map((x) => [x.cid, x.state]), [['s', 'sent'], ['q', 'queued'], ['f', 'failed']]);
  const msg = { id: 50, roomId: 10, threadId: null, kind: 'chat', authorId: 1, body: '안녕하세요' };
  assert.equal(matchPending(list, msg, 1), 's');
  assert.equal(matchPending(list.slice(1), msg, 1), null);
  const tried = list.map((x) => ({ ...x, tries: 1 }));
  assert.deepEqual(askSame(tried, msg, 1).map((x) => [x.state, x.back]), [['sending', undefined], ['queued', true], ['failed', true]]);
  assert.equal(askSame(list, msg, 1)[1].back, undefined, '한 번도 보내지 않은 줄은 물을 것이 없음');
  assert.equal(askSame(tried, { ...msg, body: '다른 말' }, 1), tried);
  assert.equal(askSame(tried, { ...msg, authorId: 2 }, 1), tried);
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

test('옛 앱이 적어 둔 글: 보내는 중이던 글은 "이미 보냈을 수 있음"으로 적고, 되살리면 입력칸 글로 돌려줌(예전 글자 목록도 읽음)', () => {
  const list = [item({ cid: 'a', now: 1 }), { ...item({ cid: 'b', now: 2, body: { body: '거절됨' } }), state: 'failed', tries: 1, code: 'forbidden' }, { ...item({ cid: 'c', now: 3, body: { body: '안 보냄' } }), state: 'queued' }];
  assert.deepEqual(unsentRecords(list, 10).map((r) => r.maybe), [true, false, false]);
  const base = 'draft:http://s:1:10';
  const store = { [`${base}:unsent`]: old(list), 'draft:http://s:1:11:unsent': JSON.stringify(['예전']) };
  const got = Object.fromEntries(restoreUnsentDrafts(Object.keys(store), (k) => store[k]).map((r) => [r.key, r]));
  assert.equal(got[base].text, '안녕하세요\n\n거절됨\n\n안 보냄');
  assert.equal(got['draft:http://s:1:11'].text, '예전');
  // 예전 앱이 남긴 표시 키는 "쓰던 글"로 세지 않고, 되살리기 대상도 아님
  assert.deepEqual([...draftRooms([`${base}:unsent:maybe`], 'http://s', 1, () => '1')], []);
  assert.equal(restoreUnsentDrafts([`${base}:unsent:maybe`], () => '1').length, 0);
});

test('로그아웃 때 지울 사용자별 키: 초안·마지막 방·공간·접기, 화면 설정은 남김', () => {
  const keys = ['draft:http://s:1:10', 'lastRoom', 'lastRoom:3', 'lastSpace', 'lastSpaceName', 'spaceFold:3', 'infoOpen:10', 'infoOpen', 'aiOpen', 'aiWidth', 'whatsNew'];
  assert.deepEqual(sessionKeys(keys), ['draft:http://s:1:10', 'lastRoom', 'lastRoom:3', 'lastSpace', 'lastSpaceName', 'spaceFold:3', 'infoOpen:10']);
});


test('같은 본문으로 연달아 답장하면 원문 번호가 일치하는 대기 글만 확정한다', () => {
  const plain = item({ cid: 'plain' });
  const reply = item({ cid: 'reply', body: { body: plain.text, meta: { replyTo: 12 } } });
  const event = { id: 50, roomId: 10, kind:'chat', authorId:1, body:plain.text, meta:{replyTo:12} };
  assert.equal(matchPending([plain, reply], event, 1), 'reply');
  assert.equal(matchPending([plain, reply], { ...event, meta: {} }, 1), 'plain');
  assert.equal(pendingMessage(reply).meta.replyTo, 12);
});

test('보내지 못한 까닭은 사람이 할 일이 있을 때만 한 줄이고, 원문이 없어진 답장은 원문 없이 다시 보냄(D-19)', () => {
  const t = (k) => k;
  for (const code of ['offline', 'server_busy', 'server_error', 'timeout', 'too_fast', '']) assert.equal(failReason({ code, error: '무엇' }, t), '', code);
  assert.equal(failReason({ code: 'archived', error: '보관한 채널이에요.\n자세히' }, t), '보관한 채널이에요.');
  assert.equal(failReason({ code: 'reply_unavailable', error: '원문' }, t), 'chat.msg.sendNoOriginal');
  const reply = item({ body: { kind: 'chat', body: '네', meta: { replyTo: 3 } } });
  assert.equal(withoutLostReply({ ...reply, state: 'failed', code: 'offline' }).body.meta.replyTo, 3);
  assert.equal(withoutLostReply({ ...reply, state: 'failed', code: 'reply_unavailable' }).body.meta?.replyTo, undefined);
});

test('앱을 껐다 켜면 보내지 못한 글이 대화의 줄로 돌아옴: 답장·번호는 그대로, 붙인 파일은 남겨 둔 것으로 채워 말풍선에 다시 보임', () => {
  const list = [
    { ...item({ cid: 'c-reply-01', now: 1, body: { kind: 'chat', body: '답장', mentions: [3], files: [], meta: { replyTo: 11 } }, text: '답장' }), state: 'failed', tries: 2, code: 'offline', error: '끊김' },
    item({ cid: 'c-files-01', now: 2, body: { kind: 'chat', body: '이거 봐 주세요', files: ['f1', 'f2'] }, text: '이거 봐 주세요', files: [{ id: 'f1', keep: 'k1', name: '표.png', size: 10, image: true, w: 4, h: 3 }, { id: 'f2', keep: 'k2', name: '견적.pdf', size: 20 }] }),
    item({ cid: 'c-files-02', now: 3, body: { kind: 'chat', body: '', files: ['f3'] }, text: '', files: [{ id: 'f3', keep: 'k3', name: '사진.png', size: 10, image: true }] }),
    { ...item({ cid: 'c-sent-001', now: 4 }), state: 'sent' },
  ];
  const text = JSON.stringify(unsentRecords(list, 10));
  assert.doesNotMatch(text, /표\.png|견적|사진/, '파일 이름은 적지 않음(메인이 잠가 둠)');
  assert.deepEqual(savedAtt(text), ['k1', 'k2', 'k3']);
  const rows = unsentRows(text);
  assert.deepEqual(rows.map((x) => [x.cid, x.state, x.back, !!x.filling]), [['c-reply-01', 'failed', true, false], ['c-files-01', 'failed', true, true], ['c-files-02', 'failed', true, true], ['c-sent-001', 'sent', true, false]]);
  assert.deepEqual(failedRecords(text).map((x) => [x.roomId, x.text, x.state]), [[10, '답장', 'failed']], '다른 창의 대화 목록에는 보내지 못한 것만 알림(보내는 중·이미 온 글은 빼고)');
  assert.deepEqual([rows[0].body.meta, rows[0].body.mentions, rows[0].body.clientId], [{ replyTo: 11 }, [3], 'c-reply-01'], '같은 번호로 다시 보내 두 번 가지 않음');
  assert.deepEqual(pendingFor(rows, 10).map((m) => m.body), ['답장'], '파일을 읽는 동안 빈 말풍선을 보이지 않음');
  assert.deepEqual(rows.flatMap(keptAtt), ['k1', 'k2', 'k3']);
  // 메인이 알려 준 파일로 채움. 그사이 다시 올라가 번호가 바뀌었으면 새 번호로 보냄
  const kept = new Map([['k1', { id: 'f1', keep: 'k1', name: '표.png', size: 10, image: true, w: 4, h: 3 }], ['k2', { id: 'f9', keep: 'k2', name: '견적.pdf', size: 20 }], ['k3', { id: 'f3', keep: 'k3', name: '사진.png', size: 10, image: true }]]);
  const full = fillRows(rows, kept);
  assert.deepEqual(full.map((x) => [x.body.files || [], x.files.map((f) => f.name), !!x.filling, !!x.lost]), [[[], [], false, false], [['f1', 'f9'], ['표.png', '견적.pdf'], false, false], [['f3'], ['사진.png'], false, false], [[], [], false, false]]);
  assert.deepEqual(pendingFor(full, 10).map((m) => [m.pendingId || m.cid, m.meta?.files?.length || 0]).map(([, n]) => n), [0, 2, 1]);
  assert.equal(fillRows(full, kept), full, '채울 것이 없으면 그대로');
  // 다시 적어도 그대로(또 껐다 켬), 입력칸에는 붙이지 않음
  assert.deepEqual(unsentRows(JSON.stringify(unsentRecords(rows, 10))), rows, '채우기 전에 또 꺼져도 번호가 남음');
  assert.deepEqual(unsentRows(JSON.stringify(unsentRecords(full, 10))), rows);
  assert.deepEqual(restoreUnsentDrafts(['draft:http://s:1:10:unsent'], (k) => (k.endsWith(':unsent') ? text : null)), []);
  // 줄을 모르는 옛 앱도 글은 읽음(파일만 보낸 글은 글이 없어 빠짐)
  assert.deepEqual(JSON.parse(text).map((r) => [r.text, r.maybe, r.replyTo]), [['답장', true, 11], ['이거 봐 주세요', true, undefined], ['', true, undefined], ['안녕하세요', true, undefined]]);
  assert.deepEqual(unsentRows('깨진 글'), []);
  assert.deepEqual(unsentRows(JSON.stringify(['예전', { text: '예전 둘' }])), []);
});

test('첨부를 남기지 못한 글(옛 판이 적은 것, 잠글 수 없는 Mac, 남긴 것을 찾지 못함)은 lost: 남은 파일의 번호와 빠진 파일의 이름을 적어 둠', () => {
  const lone = item({ cid: 'c-files-01', body: { kind: 'chat', body: '이거 봐 주세요', files: ['f1', 'f2'] }, files: [{ id: 'f1', keep: 'k1', name: '표.png', size: 10 }, { id: 'f2', name: '견적.pdf', size: 20 }] });
  const [row] = unsentRows(JSON.stringify(unsentRecords([lone], 10)));
  assert.deepEqual([row.lost, row.att, row.gone, row.files], [true, ['k1'], ['견적.pdf'], []]);
  assert.deepEqual(fillRows([row], new Map([['k1', { id: 'f1', keep: 'k1', name: '표.png', size: 10 }]])).map((x) => [x.lost, x.files.map((f) => f.name), x.body.files]), [[true, ['표.png'], undefined]], '하나라도 남기지 못했으면 일부만 보내지 않음');
  const [m] = pendingFor(fillRows([row], new Map()), 10);
  assert.deepEqual([m.pendingLost, failReason({ code: m.pendingCode, error: m.pendingError })], [undefined, '']);
  const good = item({ cid: 'c-files-03', body: { kind: 'chat', body: '둘', files: ['f1'] }, files: [{ id: 'f1', keep: 'k1', name: '표.png', size: 10 }] });
  const [gone] = fillRows(unsentRows(JSON.stringify(unsentRecords([good], 10))), new Map());
  assert.deepEqual([gone.lost, !!gone.filling, gone.body.body], [true, false, '둘']);
});

test('돌아온 줄은 같은 본문의 글로 짐작해 빼지 않고, 다시 보내는 중일 때만 맞춤', () => {
  const [row] = unsentRows(JSON.stringify(unsentRecords([item()], 10)));
  const event = { id: 50, roomId: 10, kind: 'chat', authorId: 1, body: '안녕하세요', meta: {} };
  assert.equal(matchPending([row], event, 1), null);
  assert.equal(matchPending([row, item({ cid: 'c-new-0001' })], event, 1), 'c-new-0001');
  assert.equal(matchPending([{ ...row, back: false }], event, 1), null);
  assert.equal(matchPending([{ ...row, back: false, state: 'sending' }], event, 1), row.cid);
});

test('어제 보내지 못한 글이 오늘 글 아래에 날짜 줄을 거꾸로 만들지 않음', () => {
  const at = (d) => new Date(2026, 0, d, 12).toISOString();
  const shown = [{ id: 1, kind: 'chat', body: '오늘 글', authorId: 2, createdAt: at(6) }];
  const [old] = pendingFor([item({ now: Date.parse(at(5)) })], 10, null, shown);
  assert.equal(old.createdAt, at(6));
  assert.equal(buildItems([...shown, old]).filter((x) => x.type === 'day').length, 1);
  const [next] = pendingFor([item({ now: Date.parse(at(7)) })], 10, null, shown);
  assert.equal(next.createdAt, at(7));
});

test('줄 더하기: 이미 있는 번호는 그대로 두고 만든 순서로', () => {
  const now = [item({ cid: 'b', now: 2 })];
  assert.equal(addRows(now, [{ ...item({ cid: 'b', now: 2 }), state: 'failed' }]), now);
  assert.deepEqual(addRows(now, [item({ cid: 'c', now: 3 }), item({ cid: 'a', now: 1 })]).map((x) => x.cid), ['a', 'b', 'c']);
});

test('글을 쓸 때의 이름(names)은 줄과 채널 사본에도 남아, 나중에 가도 이름을 바꾼 사람을 알아봐요', () => {
  const body = { kind: 'chat', body: '@가온 봐요', mentions: [1], names: { 1: '가온' }, files: [] };
  const item = outItem({ roomId: 3, threadId: 9, body, text: body.body, me: { id: 2, name: '나래' }, also: { rootId: 9, body: body.body, files: 0 } });
  assert.deepEqual(item.body.names, body.names);
  assert.deepEqual(copyBody(item.also, item.cid).names, body.names);
});
