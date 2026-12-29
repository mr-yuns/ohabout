// 방 핵심(core)의 확인 안내·오류 문구를 보는 사람의 언어로: ko 는 오늘 글 그대로(오류의 message 도 한국어), en 에는 한글이 없어요.
// 기기를 떠나는 글(옛 앱이 읽는 본문 등)은 늘 한국어예요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createI18n } from '../core/i18n/index.mjs';
import { ladderIssue, ladderProblem, ladderText } from '../core/ladder.mjs';
import { pollIssue, pollProblem, pollText } from '../core/poll.mjs';
import { cleanLink, cleanLinks } from '../core/roomLink.mjs';
import { quoteIssue, quoteProblem, quoteTail } from '../core/quotes.mjs';
import { MEMO_MAX, memoText, memoAddBody } from '../core/memos.mjs';
import { SWITCH_TEXT, switchLine, switchText } from '../core/workspaceSwitch.mjs';
import { ACTIVITY_ELSEWHERE_NOTE, activityLabel, activityPlainText } from '../core/activityRequest.mjs';
import { cleanSetting } from '../core/settings.mjs';
import { makeInviteLink } from '../core/inviteLinks.mjs';
import { Content } from '../core/content.mjs';
import { E2eeError, checkPassword } from '../core/e2ee.mjs';
import * as electronE2ee from '../electron/e2ee.mjs';
import { ipcErrorKey } from '../electron/ipcErrorKey.mjs';
import { signup } from '../core/account.mjs';

const tKo = createI18n('ko').t;
const tEn = createI18n('en').t;
const HANGUL = /[가-힣]/;
const noHangul = (...texts) => texts.forEach((x) => assert.ok(!HANGUL.test(x), x));

test('사다리·투표: en 안내에 한글이 없고, ko 는 기본 글과 같아요', () => {
  const ladder = { players: ['a', 'b'], results: ['x', 'x'] };
  assert.equal(ladderProblem(ladder, { fresh: true }), '결과가 모두 같아요. 다른 결과를 하나 이상 입력해 주세요.');
  assert.equal(ladderProblem(ladder, { fresh: true }, tKo), ladderProblem(ladder, { fresh: true }));
  assert.equal(ladderProblem(ladder, { fresh: true }, tEn), 'All the results are the same. Enter at least one different result.');
  assert.equal(ladderProblem({ players: ['a'], results: ['x'] }, {}, tEn), 'Enter at least 2 players, with no blanks.');
  assert.deepEqual(ladderIssue(null), { key: 'core.ladder.invalid' });
  const poll = { question: 'q', options: ['a'] };
  assert.equal(pollProblem(poll), '선택지를 2개 이상 입력해 주세요.');
  assert.equal(pollProblem(poll, {}, tEn), 'Enter at least 2 options.');
  assert.equal(pollProblem({ question: 'q'.repeat(201), options: ['a', 'b'] }, {}, tEn), 'The poll question can be up to 200 characters.');
  assert.deepEqual(pollIssue({ question: 'q' }), { key: 'core.poll.optionsMin' });
  noHangul(ladderProblem(null, {}, tEn), pollProblem(null, {}, tEn));
});

test('옛 앱·찾기가 읽는 본문은 화면 언어와 상관없이 한국어예요', () => {
  assert.match(pollText({ question: 'q', options: ['a', 'b'] }), /^📊 투표: q\n1\. a\n2\. b$/);
  assert.match(ladderText({ title: 't', players: ['a', 'b'], results: ['x', 'y'] }), /사다리 게임: t\n참가: a, b\n결과: x · y\n\(새 Mac 앱에서/);
  assert.equal(quoteTail(2), '\n\n(고른 글 2개는 새 앱에서 보여요)');
});

test('링크: en 안내와 몇째 주소, 오류 열쇠', () => {
  assert.equal(cleanLink('ftp://a').problem, '링크는 http:// 나 https:// 로 시작하는 주소로 넣어 주세요.');
  assert.equal(cleanLink('ftp://a', tEn).problem, 'Enter a link that starts with http:// or https://.');
  const two = cleanLinks('https://a.com\nhttp://u:p@a.com');
  assert.equal(two.problem, '2번째 주소: 아이디·비밀번호가 든 주소는 넣을 수 없어요.');
  assert.deepEqual(two.issue, { key: 'core.link.credentialsNth', params: { n: 2 } });
  assert.equal(tEn(two.issue.key, two.issue.params), "Link 2: Links that contain a username or password aren't allowed.");
  assert.equal(cleanLinks('https://a.com\nzzz', tEn).problem, 'Link 2: Enter a link that starts with http:// or https://.');
  assert.equal(cleanLinks('x'.repeat(2001), tEn).problem, 'A link can be up to 2,000 characters.');
  assert.deepEqual(cleanLinks('https://a.com'), { value: 'https://a.com', list: ['https://a.com'], problem: '' });
});

test('인용·메모·설정·초대: 한국어 message 와 열쇠, en 은 한글 없음', () => {
  assert.equal(quoteProblem('x'), '선택한 메시지의 모양이 맞지 않아요.');
  assert.equal(quoteProblem('x', tEn), "The selected messages aren't in a valid format.");
  assert.deepEqual(quoteIssue('x'), { key: 'core.quotes.shape' });
  assert.equal(quoteProblem([]), '');
  assert.throws(() => memoText('가'.repeat(MEMO_MAX + 1)), (e) => e.code === 'too_long' && e.message === '메모는 10,000자까지 쓸 수 있어요.' && e.key === 'core.memo.tooLong' && tEn(e.key, e.params) === 'A note can be up to 10,000 characters.');
  assert.throws(() => memoAddBody({}, ' '), (e) => e.code === 'empty' && e.message === '메모를 적어 주세요.' && tEn(e.key, e.params) === 'Write a note.');
  const bad = cleanSetting('theme', 3);
  assert.deepEqual([bad.ok, bad.message, bad.key], [false, '요청을 처리하지 못했어요.', 'errors.bad_setting']);
  assert.equal(tEn(bad.key), "Couldn't process the request.");
  assert.equal(tKo(bad.key), bad.message);
  assert.throws(() => makeInviteLink('x'), (e) => e.message === '초대 링크를 만들지 못했어요.' && tEn(e.key) === "Couldn't create the invite link.");
});

test('작업 공간 플랫폼 전환 글: ko 는 오늘 글, en 은 한글 없음', () => {
  assert.equal(SWITCH_TEXT.busy, '작업이 끝난 뒤에 바꿀 수 있어요.');
  assert.equal(SWITCH_TEXT.changed('Claude'), 'Claude로 바꿨어요');
  assert.equal(switchLine({ name: 'Codex', count: 3 }), 'Codex로 바꿨어요 · 그사이 한 일 3개를 넘겨요');
  const en = switchText(tEn);
  assert.equal(en.busy, 'You can change this after the task finishes.');
  assert.equal(en.pickLabel, 'Work area platform');
  assert.equal(en.notReady('로그인하지 않아서'), "You can't change it right now.");
  assert.equal(en.changed('Claude'), 'Switched to Claude');
  assert.equal(switchLine({ name: 'Claude', count: 1 }, tEn), 'Switched to Claude · Handing over 1 item of what happened meanwhile');
  assert.equal(switchLine({ name: 'Claude', count: 3 }, tEn), 'Switched to Claude · Handing over 3 items of what happened meanwhile');
  for (const k of ['pickLabel', 'pickHelp', 'busy', 'failed', 'elsewhere', 'cardTitle', 'cardCancelled']) noHangul(en[k]);
  noHangul(en.notReady('Not ready.'));
});

test('투표·사다리 제안 이름: en 은 한글 없음, 채널로 나가는 안내 글은 한국어', () => {
  assert.equal(activityLabel('poll'), '투표 제안');
  assert.equal(activityLabel('poll', tEn), 'Poll suggestion');
  assert.equal(activityLabel('x', tEn), 'Poll or ladder suggestion');
  assert.equal(activityPlainText('a\n```ohabout-activity\n{"kind":"ladder"}\n```', tEn), 'a\n\n[Ladder suggestion]');
  assert.equal(ACTIVITY_ELSEWHERE_NOTE, tKo('core.activity.elsewhereNote'));
  assert.equal(tEn('core.activity.elsewhereNote'), 'You can create polls and ladders in the channel body.');
});

test('콘텐츠 오류: message 는 한국어, key·params 로 en 문구', async () => {
  const content = new Content({ vault: { generation: 1, current: () => null }, api: async () => ({}) });
  await assert.rejects(content.seal('POST', '/api/rooms/1/messages', { kind: 'chat', body: 'x'.repeat(20001) }), (e) => {
    assert.equal(e.code, 'too_long');
    assert.equal(e.message, '한 번에 20,000자까지 보낼 수 있어요. 지금은 20,001자예요.');
    assert.equal(tEn(e.key, e.params), 'You can send up to 20,000 characters at a time. This one is 20,001.');
    return true;
  });
  const en = createI18n('en');
  for (const key of ['notSealed', 'noFileKey', 'seedMismatch', 'empty', 'badPoll']) noHangul(en.t(`core.content.${key}`));
  assert.ok(!/\bkey\b/i.test(en.t('core.content.noFileKey')), 'en 은 열쇠를 말하지 않아요');
});

test('계정·비밀번호·잠금 오류: message 는 한국어, key 로 en 은 한글도 암호 말도 없음', async () => {
  const CRYPTO = /\b(key|keys|fingerprint|signature|encrypt\w*|decrypt\w*|security number)\b/i;
  for (const E of [{ checkPassword, E2eeError }, electronE2ee]) {
    assert.throws(() => E.checkPassword('five5', '', 'newPassword'), (e) => e.message === '새 비밀번호는 6자 이상이어야 해요.' && e.key === 'core.password.newTooShort' && tEn(e.key, e.params) === 'Your new password must be at least 6 characters.');
    assert.throws(() => E.checkPassword('x'.repeat(201)), (e) => e.message === '비밀번호는 200자까지 입력할 수 있어요.' && tEn(e.key, e.params) === 'Your password can be up to 200 characters.');
    assert.throws(() => E.checkPassword('me@example.com', 'me@example.com'), (e) => e.key === 'core.password.sameAsEmail');
    assert.throws(() => E.checkPassword('abc', '', '옛 이름'), (e) => e.code === 'weak_password' && e.key === undefined, '옛 이름표는 열쇠 없이 한국어 그대로');
    for (const code of ['bad_format', 'decrypt_failed', 'bad_key', 'login_mismatch', 'bad_replacement_proof', 'trust_version']) {
      const e = new E.E2eeError(code, 'detail');
      assert.equal(tKo(e.key), e.message, code);
      noHangul(tEn(e.key));
      assert.ok(!CRYPTO.test(tEn(e.key)), tEn(e.key));
    }
  }
  assert.equal(tEn('core.e2ee.loginMismatch'), "Your sign-in details don't match. Enter your password again.");
  const api = async () => ({ kdfN: 1, kdfSalt: '00' });
  await assert.rejects(signup(api, { email: 'a@b.co', password: 'abc', name: 'n', title: 't' }), (e) => e.key === 'core.password.tooShort' && e.params.n === 6);
  for (const k of ['waiting', 'lost', 'rollback']) { noHangul(tEn(`core.keys.${k}`)); assert.ok(!CRYPTO.test(tEn(`core.keys.${k}`))); }
});

test('IPC 오류 열쇠: 안전한 열쇠와 단순한 params 만 화면으로 가요', () => {
  assert.deepEqual(ipcErrorKey({ key: 'core.memo.tooLong', params: { max: 10000, x: { a: 1 }, y: 's'.repeat(400), z: 'ok' } }), { key: 'core.memo.tooLong', params: { max: 10000, y: 's'.repeat(300), z: 'ok' } });
  assert.deepEqual(ipcErrorKey({ key: new Uint8Array(32) }), {});
  assert.deepEqual(ipcErrorKey({ key: 'has space' }), {});
  assert.deepEqual(ipcErrorKey({ key: 'a'.repeat(81) }), {});
  assert.deepEqual(ipcErrorKey(null), {});
  assert.deepEqual(ipcErrorKey({ key: 'errors.empty', params: [1] }), { key: 'errors.empty' });
});

test('중복이던 core 열쇠는 errors.* 와 같은 글을 써요', () => {
  assert.equal(tEn('errors.no_task'), 'To-do not found.');
  assert.equal(tEn('errors.bad_target'), 'Please select an owner.');
});

test('세는 수는 천이 넘으면 어디서나 쉼표로(구성원 1,000명). 번호·코드와 글로 준 값, 천 아래는 그대로예요', () => {
  const [k, e] = [createI18n('ko').t, createI18n('en').t];
  assert.equal(k('room.share.members', { n: 1000 }), '구성원 1,000명');
  assert.equal(k('nav.rail.onlineHeadAll', { n: 28, total: 12345 }), '접속 중 28명 · 전체 12,345명');
  assert.equal(e('nav.rail.onlineHeadAll', { n: 28, total: 12345 }), '28 online · 12,345 total');
  assert.equal(k('room.share.members', { n: 999 }), '구성원 999명');
  assert.equal(k('report.history.userId', { id: 12345 }), '사용자 12345');
  assert.equal(k('room.share.members', { n: '1000' }), '구성원 1000명');
  assert.equal(k('time.year', { y: 2026 }), '2026년');
});
