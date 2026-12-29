// 화면 확인(QA)과 재검토에서 나온 작은 결함·문구를 고친 것의 시험(순수 함수들).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plainPreview } from '../electron/plainText.mjs';
import { friendlyAiError } from '../electron/aiError.mjs';
import { viewAskText, folderConfirmText } from '../electron/dialogText.mjs';
import { readTarget, hiddenHistory, lastPreview } from '../src/lib/roomItems.js';
import { knowsMember } from '../src/lib/spaces.js';
import { expiredNotice } from '../src/lib/notices.js';
import { keyWaitText, keyWaitTitle, needsIdentity, unopenedIn } from '../src/lib/keyWait.js';
import { splitConfirmTitle } from '../src/lib/confirmText.js';
import { WS_ROOM_TEXT } from '../core/workspaceText.mjs';

test('미리보기: Markdown 기호를 걷어 낸 글자를 보여 줌(고정된 글, 방 목록, 알림, 찾기 결과, 내 차례)', () => {
  assert.equal(plainPreview('안녕하세요, 주문 취소 정책부터 정리해요. **7일 이내 전액 환불**이 기준입니다.'), '안녕하세요, 주문 취소 정책부터 정리해요. 7일 이내 전액 환불이 기준입니다.');
  assert.equal(plainPreview('~~예전 안~~ 대신 *새 안*과 `refund()` 를 [문서](https://example.com/a)에서 봐요'), '예전 안 대신 새 안과 refund() 를 문서에서 봐요');
  assert.equal(plainPreview('## 제목\n> 인용\n- 하나\n* 둘\n```js\nconst a = 1;\n```'), '제목\n인용\n하나\n둘\nconst a = 1;\n');
  // 기호처럼 보이지만 글의 일부인 것은 그대로 둡니다.
  assert.equal(plainPreview('2 * 3 * 4 는 24, snake_case_name, a*b'), '2 * 3 * 4 는 24, snake_case_name, a*b');
  assert.equal(plainPreview(null), '');
  assert.equal(lastPreview({ authorName: '가온', body: '**굵게** 쓴 글' }), '가온: 굵게 쓴 글');
});

test('AI 실패 알림: 흔한 경우는 우리말 안내로 바꾸고, 모르는 오류만 원문을 뒤에 붙임', () => {
  const limit = friendlyAiError(new Error("Claude Code returned an error result: You've hit your session limit · resets 12:20pm"), 'claude');
  assert.equal(limit, 'Claude Code 사용 한도에 걸렸어요. 오후 12:20 이후에 다시 할 수 있어요.');
  assert.equal(friendlyAiError(new Error('Rate limit exceeded (429)'), 'codex'), 'Codex 사용 한도에 걸렸어요.');
  assert.equal(friendlyAiError(new Error('usage limit reached, resets at 9am'), 'claude'), 'Claude Code 사용 한도에 걸렸어요. 오전 9:00 이후에 다시 할 수 있어요.');
  assert.match(friendlyAiError(new Error('Invalid API key · Please run /login'), 'claude'), /^Claude Code 로그인이 필요해요\./);
  assert.match(friendlyAiError(new Error('fetch failed: getaddrinfo ENOTFOUND api.anthropic.com'), 'claude'), /^Claude Code에 연결하지 못했어요\. 인터넷 연결을 확인/);
  assert.match(friendlyAiError(new Error('spawn claude ENOENT'), 'claude'), /^Claude Code를 실행하지 못했어요\./);
  for (const text of [limit, friendlyAiError(new Error('fetch failed'), 'codex')]) assert.ok(!/[a-z]{4,}/.test(text.replace(/Claude|Codex/g, '')), text); // 영어 원문이 섞이지 않음
  // 모르는 오류: 우리말 안내 뒤에 원문
  assert.equal(friendlyAiError(new Error('Unexpected   token <\n in JSON'), 'codex'), 'Codex가 알려 준 오류를 그대로 옮겨요: Unexpected token < in JSON');
  // 이미 우리말로 쓴 안내는 그대로
  const own = Object.assign(new Error('이 방에서는 AI를 쓰지 않도록 되어 있어요.'), { friendly: true });
  assert.equal(friendlyAiError(own, 'claude'), own.message);
  assert.equal(friendlyAiError(new Error('Claude가 일을 끝내지 못했어요.'), 'claude'), 'Claude가 일을 끝내지 못했어요.');
  assert.equal(friendlyAiError(new Error(''), 'claude'), 'Claude Code 작업을 끝내지 못했어요.');
});

test('메시지 보기 요청 창: "~할까요?" 질문 한 줄. 메일·열쇠에 관한 값은 질문에 넣지 않음', () => {
  const person = { userId: 3, name: '다솜', email: 'dasom@example.com', places: [{ id: 'a', target: '주문 취소 개선', kind: 'room' }] };
  // 문구 규칙: "지난" 대신 "이전"(최종 디자인 검토 G12)
  assert.deepEqual(splitConfirmTitle(viewAskText(person)), { q: '다솜 님이 ‘주문 취소 개선’의 이전 메시지를 볼 수 있게 할까요?', sub: '' });
  assert.ok(!viewAskText(person).includes('dasom@example.com'));
  // 방 서버가 알려 준 이름은 글자 방향을 뒤집는 문자를 지우고 길이를 잘라 보여 줌
  assert.equal(viewAskText({ ...person, name: '다\u202e솜'.padEnd(200, '가') }).length < 140, true);
  assert.ok(!viewAskText({ ...person, name: '다\u202e솜' }).includes('\u202e'));
});

test('폴더 연결 확인 창: 마지막 폴더 이름만 묻고, 보조 문장이 이어진다', () => {
  const long = '/private/tmp/claude-501/-Users-me/scratchpad/qa/work/order-policy';
  const t = folderConfirmText(long, { level: 'ok' }, false);
  assert.deepEqual(Object.keys(t), ['message']);
  // 폰 폴더 선택 시트(WS_ROOM_TEXT.pickSheetHelp)와 같은 말: "이 채널의 작업 폴더로 연결", "폴더 내용이 답으로 채널에 나갈 수 있어요"
  assert.equal(t.message, '‘order-policy’ 폴더를 이 채널의 작업 폴더로 연결할까요? 폴더 내용이 답으로 채널에 나갈 수 있어요.');
  assert.equal(folderConfirmText(long, { level: 'ok' }, { kind: 'dm', dm: true }).message, '‘order-policy’ 폴더를 이 다이렉트 메시지의 작업 폴더로 연결할까요? 폴더 내용이 답으로 다이렉트 메시지에 나갈 수 있어요.');
  assert.ok(WS_ROOM_TEXT.pickSheetHelp(true).includes(WS_ROOM_TEXT.folderOut(true)), '폰 시트와 같은 보조 문장');
  assert.match(folderConfirmText('/Users/me/work/shop/', { level: 'ok' }).message, /^‘shop’ 폴더를 이곳의 작업 폴더로 연결할까요\?/, '방 종류를 모르면 종류 없는 말');
  assert.equal(folderConfirmText('/Volumes/Data', { level: 'warn', reason: '디스크 전체예요. 모든 파일이 답으로 공유될 수 있어요.' }, false).message, '‘Data’ 폴더를 이 채널의 작업 폴더로 연결할까요? 디스크 전체예요. 모든 파일이 답으로 공유될 수 있어요.');
});

test('읽음 위치: 이 Mac 에 없어 보이지 않는 글에 걸린 안 읽음도, 보이는 글을 끝까지 봤으면 함께 지움', () => {
  const me = { userId: 1, lastReadId: 0 };
  const gone = (id, extra = {}) => ({ id, locked: 'gone', body: '', ...extra });
  const msg = (id, extra = {}) => ({ id, body: '글', ...extra });
  // 평소: 받은 쪽의 마지막 글 번호까지
  assert.deepEqual(readTarget({ me, messages: [msg(3), msg(4)] }, 2), { lastId: 4, threads: [], all: false });
  // 마지막 글이 이 Mac 에 없는 글이어도 그 번호까지 읽음으로 알림(보이는 마지막 글까지만 알리면 안 읽은 수가 남음)
  assert.deepEqual(readTarget({ me, messages: [msg(3), gone(4), gone(5)] }, 2), { lastId: 5, threads: [], all: false });
  // 원글이 이 Mac 에 없어 열 수 없는 스레드의 안 읽은 댓글: 그 스레드의 마지막 댓글까지 읽음으로 알림. 보이는 원글의 스레드는 사람이 열어서 읽음
  assert.deepEqual(readTarget({ me, messages: [gone(3, { thread: { unread: 2, lastId: 9 } }), msg(4, { thread: { unread: 1, lastId: 8 } })] }, 3), { lastId: 4, threads: [{ rootId: 3, lastId: 9 }], all: false });
  // 보이는 글이 하나도 없고 더 불러올 것도 없는데 안 읽은 수가 남은 방: 방 전체를 읽음으로
  assert.deepEqual(readTarget({ me, messages: [] }, 1), { lastId: 0, threads: [], all: true });
  assert.deepEqual(readTarget({ me, messages: [gone(7)] }, 1), { lastId: 7, threads: [], all: true });
  // 안 읽은 수가 없거나, 아직 불러올 글이 남았거나, 보이는 글이 있으면 방 전체로 알리지 않음
  assert.equal(readTarget({ me, messages: [] }, 0), null);
  assert.equal(readTarget({ me, messages: [gone(7)], hasMore: true }, 1).all, false);
  assert.equal(readTarget({ me, messages: [msg(7)] }, 1).all, false);
  // 참여하지 않은 방은 읽음으로 알리지 않음
  assert.equal(readTarget({ me: null, messages: [msg(1)] }, 0), null);
});

test('빈 방 안내: 방에 글이 있었지만 이 Mac 에서 볼 수 없는 경우를 가려 냄', () => {
  const me = { userId: 1, lastReadId: 0 };
  assert.equal(hiddenHistory({ me, messages: [] }, { last: null }), false); // 정말 빈 방
  assert.equal(hiddenHistory({ me, messages: [{ id: 3, locked: 'gone', body: '' }] }, null), true); // 이 Mac 에 받아 두지 않은 글
  assert.equal(hiddenHistory({ me: { ...me, lastReadId: 12 }, messages: [] }, null), true); // 들어오기 전의 글(들어올 때의 마지막 글 번호가 읽음 위치로 적힘)
  // 새 서버는 들어오기 전에 사람이 쓴 글이 있었는지를 알려 줘요: 안내 줄만 있던 채널은 정말 빈 방이에요(안내 줄도 읽음 위치를 올림)
  assert.equal(hiddenHistory({ me: { ...me, lastReadId: 2, hiddenBefore: false }, messages: [] }, null), false);
  assert.equal(hiddenHistory({ me: { ...me, lastReadId: 12, hiddenBefore: true }, messages: [] }, null), true);
  assert.equal(hiddenHistory({ me: { ...me, hiddenBefore: false }, messages: [{ id: 3, locked: 'gone', body: '' }] }, null), true);
  assert.equal(hiddenHistory({ me, messages: [] }, { last: { authorName: '가온', body: '', locked: 'gone' } }), true);
  assert.equal(hiddenHistory({ me, messages: [{ id: 3, body: '보이는 글' }, { id: 4, locked: 'gone', body: '' }] }, null), false); // 보이는 글이 있으면 빈 방 안내가 아님
});

test('접속 중 N명: 내가 아는 구성원 목록에 없는 사람이 접속하면 공간 목록을 다시 읽어야 함', () => {
  const spaces = [{ id: 1, isDefault: true, memberIds: [1, 2] }, { id: 2, memberIds: [1] }];
  assert.equal(knowsMember(spaces, 2), true);
  assert.equal(knowsMember(spaces, 3), false); // 방금 승인된 사람
  assert.equal(knowsMember([], 1), false);
});

test('로그인 화면 안내: 직접 로그아웃했으면 안내를 띄우지 않음', () => {
  assert.equal(expiredNotice('logout'), '');
  assert.match(expiredNotice('expired'), /로그인한 지 오래되어 로그아웃됐어요/);
  assert.match(expiredNotice('password_reset'), /관리자가 비밀번호를 재설정했어요/);
  assert.equal(expiredNotice('locked'), '다시 로그인해 주세요.');
  assert.match(expiredNotice(undefined), /로그인한 지 오래되어/);
});

test('열쇠를 기다리는 방의 안내: 한 줄이고, 누가 접속해야 하는지 같은 속사정은 말하지 않아요', () => {
  const line = (wait, dm = false) => [keyWaitTitle(wait, dm), keyWaitText(wait)].filter(Boolean).join(' ');
  for (const wait of [null, { scope: 'room', making: true, review: false, names: [] }, { scope: 'room', making: false, review: false, names: ['가온', '나래'] },
    { scope: 'room', making: false, review: false, names: [], later: true, restore: null, unopenedAt: 0 }]) assert.equal(line(wait), '메시지를 기다리는 중이에요.');
  // 다른 구성원의 승인을 기다리는 때만 다르게 말해요(누구인지는 말하지 않음).
  assert.equal(line({ scope: 'room', making: false, review: true, names: ['가온', '나래'] }), '승인을 기다리는 중이에요.');
  // 비밀번호를 새로 정한 뒤: 이메일로 확인됐으면 여는 중이라고만. 새로 초대받은 채널처럼 승인이 필요하면 승인을 기다린다고 해요.
  const back = { scope: 'room', making: false, review: false, names: ['가온'], restore: { how: 'mail' } };
  assert.deepEqual([line(back), line(back, true), line({ ...back, review: true })], ['채널을 여는 중이에요.', '다이렉트 메시지를 여는 중이에요.', '승인을 기다리는 중이에요.']);
  // 본인인지 모르는 때: 이메일로 할 수 있으면 옆의 [본인 확인하기]가 말해 주고, 할 수 없는 서버면 무엇을 해야 하는지 한 문장이에요.
  const ask = { ...back, review: true, restore: { how: 'ask' } };
  assert.equal(line({ ...ask, byMail: true }), '본인 확인이 필요해요.');
  assert.equal(line(ask), '본인 확인이 필요해요. 관리자에게 임시 비밀번호를 받아 주세요.');
});

test('상대가 못 여는 대화의 안내: 이메일로 확인하지 않은 만든 사람에게만, 잠깐이 아닐 때, 채널이면 누구인지 밝히지 않고', () => {
  const at = 1_000_000, own = { scope: 'room', making: true, review: false, names: [], later: false, unopenedAt: at, restore: null, byMail: true };
  assert.deepEqual([unopenedIn(own, at), unopenedIn(own, at + 59_000), unopenedIn(own, at + 60_000), unopenedIn(own, at + 1e9)], [60_000, 1000, 0, 0]);
  assert.deepEqual([unopenedIn({ ...own, unopenedAt: 0 }, at), unopenedIn(null, at)], [-1, -1]);
  assert.equal(needsIdentity(own), true);
  assert.deepEqual([keyWaitTitle(own, true), keyWaitText(own)], ['상대가 아직 이 다이렉트 메시지를 볼 수 없어요.', '']);
  assert.equal(keyWaitTitle(own, false), '아직 이 채널을 볼 수 없는 구성원이 있어요.');
  assert.equal(keyWaitText({ ...own, byMail: false }), '관리자에게 임시 비밀번호를 받아 주세요.');
});
