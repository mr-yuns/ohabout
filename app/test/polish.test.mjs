// 화면 확인(QA)과 재검토에서 나온 작은 결함·문구를 고친 것의 시험(순수 함수들).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plainPreview } from '../electron/plainText.mjs';
import { friendlyAiError } from '../electron/aiError.mjs';
import { keyAskText, keyChangedNotice, folderConfirmText } from '../electron/dialogText.mjs';
import { readTarget, hiddenHistory, lastPreview } from '../src/lib/roomItems.js';
import { knowsMember } from '../src/lib/spaces.js';
import { expiredNotice } from '../src/lib/notices.js';
import { keyWaitText } from '../src/lib/keyWait.js';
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
  assert.equal(friendlyAiError(new Error('Rate limit exceeded (429)'), 'codex'), 'Codex 사용 한도에 걸렸어요. 한도가 풀린 뒤 다시 시도해 주세요.');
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
  assert.equal(friendlyAiError(new Error('Claude가 일을 끝내지 못했어요 (error_during_execution).'), 'claude'), 'Claude가 일을 끝내지 못했어요 (error_during_execution).');
  assert.equal(friendlyAiError(new Error(''), 'claude'), 'Claude Code 작업을 끝내지 못했어요.');
});

test('구성원 확인 창: "~할까요?" 질문 한 줄, 방의 대화를 볼 수 있게 할 때만 흐린 보조 한 줄(지난 대화 전체가 열림). 부가 설명(detail)·단추 이름은 없음', () => {
  const base = { userId: 3, name: '다솜', email: 'dasom@example.com', kind: 'space', targetId: 1, targetName: '전체 공간', fingerprint: '64719 05750 57148 69338 74263 44249', others: 2, otherTargets: [] };
  for (const reason of ['new']) {
    const t = keyAskText({ ...base, type: 'grant', reason });
    assert.deepEqual(t, { title: '다솜 님이 ‘전체 공간’의 메시지를 볼 수 있게 할까요?', message: '다솜 님이 ‘전체 공간’의 메시지를 볼 수 있게 할까요?' });
  }
  // 방: 서버가 대화를 계속 보관하므로 승인하면 그 방의 지난 대화 전체가 열린다는 것을 보조 한 줄로 알림(목록에 쓰는 title 은 질문만)
  const room = keyAskText({ ...base, type: 'grant', reason: 'new', kind: 'room', targetName: '주문 취소 개선' });
  // 문구 규칙: "지난" 대신 "이전"(최종 디자인 검토 G12)
  assert.deepEqual(room, { title: '다솜 님이 ‘주문 취소 개선’의 메시지를 볼 수 있게 할까요?', message: '다솜 님이 ‘주문 취소 개선’의 메시지를 볼 수 있게 할까요? 이전 메시지도 모두 보여요.' });
  assert.deepEqual(splitConfirmTitle(room.message), { q: '다솜 님이 ‘주문 취소 개선’의 메시지를 볼 수 있게 할까요?', sub: '이전 메시지도 모두 보여요.' });
  assert.equal(keyAskText({ ...base, type: 'trust', reason: 'changed' }).message, '다솜 님이 계정 확인을 마치면 자동으로 처리돼요.');
  assert.equal(keyAskText({ ...base, type: 'trust', reason: 'seen', kind: null, targetName: '' }).message, '다솜 님이 계정 확인을 마치면 자동으로 처리돼요.');
  // 메일·지문·함께 건네는 곳은 질문에 넣지 않음
  const text = JSON.stringify(keyAskText({ ...base, type: 'grant', reason: 'changed' }));
  assert.ok(!text.includes('dasom@example.com') && !text.includes('64719') && !text.includes('다른'));
  // 방 서버가 알려 준 이름은 글자 방향을 뒤집는 문자를 지우고 길이를 잘라 보여 줌
  assert.equal(keyAskText({ ...base, type: 'grant', reason: 'new', name: '다‮솜'.padEnd(200, '가') }).message.length < 140, true);
  assert.ok(!keyAskText({ ...base, type: 'grant', reason: 'new', name: '다‮솜' }).message.includes('‮'));
  // 알림 줄: 첫 줄에 무슨 일인지, 다음 줄에 할 일
  assert.equal(keyChangedNotice('다솜'), '다솜 님이 새 기기에서 다시 로그인했어요.\n지난 메시지는 다솜 님이 원래 쓰던 기기에서 확인을 마치면 다시 볼 수 있어요.'); // 알림 문장은 마침표로 끝냄(용어집 문장 모양)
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
  assert.match(expiredNotice('locked'), /로그인이 풀렸어요/);
  assert.match(expiredNotice(undefined), /로그인한 지 오래되어/);
});

test('열쇠를 기다리는 방의 안내: 한 줄로 짧게', () => {
  assert.equal(keyWaitText(null), '다른 구성원이 접속하거나 승인하면 보여요. 비밀번호를 다시 정했다면 원래 쓰던 기기에서 확인해 주세요.');
  assert.equal(keyWaitText({ scope: 'room', making: true, review: false, names: [] }), '다른 구성원이 접속하거나 승인하면 보여요. 비밀번호를 다시 정했다면 원래 쓰던 기기에서 확인해 주세요.');
  assert.equal(keyWaitText({ scope: 'room', making: false, review: false, names: ['가온', '나래'] }), '가온, 나래 님 중 한 명이 접속하면 자동으로 보여요.');
  assert.equal(keyWaitText({ scope: 'room', making: false, review: true, names: ['가온', '나래'] }), '가온, 나래 님 중 한 명이 승인하면 보여요.');
  assert.equal(keyWaitText({ scope: 'space', making: false, review: true, names: ['가온'] }), '가온 님이 승인하면 보여요.');
  assert.match(keyWaitText({ scope: 'room', making: false, review: false, names: ['가', '나', '다', '라', '마'] }), /^가, 나, 다 님 외 2명 중 한 명이/);
});
