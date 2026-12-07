import test from 'node:test';
import assert from 'node:assert/strict';
import { inviteTokenFromUrl, makeInviteLink, pendingInvite } from '../core/inviteLinks.mjs';

const token = 'a'.repeat(43);

test('공식 웹 링크와 기기의 초대 링크만 같은 토큰으로 읽는다', () => {
  assert.equal(makeInviteLink(token), 'https://www.ohabout.com/invite#' + token);
  assert.equal(makeInviteLink(token, 'https://www.ohabout.com/'), 'https://www.ohabout.com/invite#' + token);
  assert.equal(makeInviteLink(token, 'https://www.ohabout.com.example'), makeInviteLink(token));
  assert.equal(inviteTokenFromUrl(makeInviteLink(token)), token);
  assert.equal(inviteTokenFromUrl(makeInviteLink(token, 'https://www.ohabout.com')), token);
  assert.equal(inviteTokenFromUrl('ohabout://invite/' + token), token);
  for (const href of [
    'https://www.ohabout.com.example/invite#' + token,
    'https://someone@www.ohabout.com/invite#' + token,
    'ohabout://invite/' + token + '?from=elsewhere',
    'previous://invite/' + token,
    'https://old.example.com/invite#' + token,
    'oldapp://invite/' + token,
    'http://www.ohabout.com/invite#' + token,
    'https://www.ohabout.com.evil.invalid/invite#' + token,
    'https://www.ohabout.com/other#' + token,
    'https://www.ohabout.com/invite?token=ignored#' + token,
    'ohabout://someone@invite/' + token,
    'ohabout://invite/' + token.slice(1),
    'ohabout://invite/' + '%61' + token.slice(1),
  ]) assert.equal(inviteTokenFromUrl(href), null, href);
  assert.throws(() => makeInviteLink('unexpected'));
});

test('대기 초대는 만료되거나 현재 시각 이후면 기록에서 사라진다', () => {
  const now = 1000000000;
  const week = 7 * 24 * 60 * 60 * 1000;
  assert.equal(pendingInvite({ token, at: now - 1 }, now), token);
  assert.equal(pendingInvite({ token, at: now - week }, now), null);
  assert.equal(pendingInvite({ token, at: now + 1 }, now), null);
  assert.equal(pendingInvite({ token: 'bad', at: now - 1 }, now), null);
});
