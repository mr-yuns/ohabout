// 전체 언급(@ALL): 후보 걸러 내기, 본문 찾기(강조), 읽는 쪽의 판단, 보낼 때 붙는 meta.mentionAll (src/lib/mentions.js, 보내기는 content.mjs)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as e2ee from '../electron/e2ee.mjs';
import { KeyVault } from '../electron/keys.mjs';
import { Content } from '../electron/content.mjs';
import { MENTION_ALL, MENTION_ALL_SOURCE, callsEveryone, draftMentionRanges, hasMentionAll, matchesMentionAll, mentionSource, mentionsMe } from '../src/lib/mentions.js';

test('후보: @ 만 치거나 all·ALL·전체·모두 로 시작하면 걸러지고, 그 밖의 글자는 걸러짐', () => {
  for (const q of ['', 'a', 'al', 'all', 'ALL', 'All', '전', '전체', '모', '모두']) assert.equal(matchesMentionAll(q), true, q);
  for (const q of ['alll', '김', 'b', '전체모두', '모두에게']) assert.equal(matchesMentionAll(q), false, q);
  assert.deepEqual([MENTION_ALL.name, MENTION_ALL.role, MENTION_ALL.all], ['ALL', '이 채널의 모든 사람', true]);
});

test('본문 찾기: @ALL(대소문자 무시)·@전체·@모두 만, 낱말 경계에서', () => {
  for (const t of ['@ALL', '@all 확인해 주세요', '안녕하세요 @All!', '@전체 공지예요', '내일 @모두 모여요', '줄\n@ALL\n줄', '(@ALL)', '@ALL, @전체']) assert.equal(hasMentionAll(t), true, t);
  for (const t of ['@ALLY', '@allow', '@전체회의', '@모두의견', '@전체가능', '@ALLY', 'a@all.com', '@@ALL', 'ALL', '전체', '@ 전체']) assert.equal(hasMentionAll(t), false, t);
  // 강조에 쓰는 정규식은 글 안의 모든 자리를 찾음
  const found = '@ALL 그리고 @전체 와 @모두 그리고 @allow'.match(new RegExp(MENTION_ALL_SOURCE, 'gu'));
  assert.deepEqual(found, ['@ALL', '@전체', '@모두']);
});

test('읽는 쪽: 전체 언급이거나 내 번호가 있으면 나를 부른 글, 내가 쓴 글은 아님', () => {
  assert.equal(mentionsMe({ mentionAll: true }, 5, 9), true);
  assert.equal(mentionsMe({ mentions: [5] }, 5, 9), true);
  assert.equal(mentionsMe({ mentions: [6] }, 5, 9), false);
  assert.equal(mentionsMe({}, 5, 9), false);
  assert.equal(mentionsMe(undefined, 5, 9), false);
  assert.equal(mentionsMe({ mentionAll: true }, 5, 5), false); // 내가 쓴 글
  assert.equal(mentionsMe({ mentionAll: false }, 5, 9), false);
  assert.equal(mentionsMe({ mentions: [5] }, 5), true); // 글쓴이를 모르면 판단만
});

test('영어 목록에 보이는 이름(Everyone)을 그대로 쳐도 모두를 불러요', () => {
  for (const q of ['e', 'ev', 'every', 'Every', 'everyone', 'EVERYONE']) assert.equal(matchesMentionAll(q), true, q);
  for (const q of ['everyones', 'everybody', 'eve ']) assert.equal(matchesMentionAll(q), false, q);
  for (const t of ['@Everyone', '@everyone, please check', 'hi @EVERYONE!', '(@Everyone)', '@everyone에게 알려요']) assert.equal(hasMentionAll(t), true, t);
  for (const t of ['@everyonex', '@everyones', 'a@everyone.com', '@@everyone', 'everyone', '@every one']) assert.equal(hasMentionAll(t), false, t);
});

test('전체 언급 낱말과 이름이 겹치는 구성원: 그 이름을 부르면 그 사람만, "@ALL" 은 언제나 모두', () => {
  const P = (...names) => names.map((name, i) => ({ userId: i + 2, name }));
  assert.equal(callsEveryone('@everyone 확인', P('everyone', '가나')), false);
  assert.equal(callsEveryone('@Everyone Kim 확인', P('Everyone Kim')), false);
  assert.equal(callsEveryone('@Everyone Kim 그리고 @everyone', P('Everyone Kim')), true);
  assert.equal(callsEveryone('@Everyone 확인', P('everyone')), true, '대소문자가 다르면 그 사람의 이름이 아니에요');
  assert.equal(callsEveryone('@ALL 확인', P('ALL')), true, '목록에서 고른 모두');
  // 짧은 이름이 낱말을 가로채지 않아요: 부르기와 칠하기가 같아요
  assert.equal(callsEveryone('@Everyone 확인', P('Eve', 'Every')), true);
  // 쓸 수 없게 된 사람·봇 별칭·서비스 봇의 이름도 모두 부르기가 아니에요
  assert.equal(callsEveryone('@Everyone Kim 확인', [{ userId: 2, name: 'Everyone Kim', disabled: true }]), false);
  assert.equal(callsEveryone('@Everyone Helper 요약', [{ userId: 2, name: '가나', botAlias: 'Everyone Helper' }]), false);
  assert.equal(callsEveryone('@Everyone Digest 요약', [], [{ name: 'Everyone Digest' }]), false);
  assert.equal(callsEveryone('@전체 알림 요약', [], [{ name: '전체 알림' }]), false);
  assert.equal(callsEveryone('@전체 알림 요약, @모두', [], [{ name: '전체 알림' }]), true);
  const text = '@Everyone 과 @Eve 와 @Everyone Kim';
  assert.deepEqual(draftMentionRanges(text, mentionSource(['Eve', 'Everyone Kim'])).map(([a, b]) => text.slice(a, b)), ['@Everyone', '@Eve', '@Everyone Kim']);
});

// 서버로 가는 글 모양: meta.mentionAll 이 그대로 실리고, 사람 번호는 풀어 넣지 않음
function sealer() {
  const pair = e2ee.generateKeyPair();
  const sign = e2ee.generateSignKeyPair();
  const vault = new KeyVault({ api: async () => { throw new Error('서버 없음'); } });
  vault.open({ userId: 1, publicKey: pair.publicKey, privateKey: pair.privateKey, ...sign });
  vault.roomKeys.set(7, new Map([[1, e2ee.newKey()]]));
  vault.rooms.set(7, { version: 1, stale: false, spaceId: 1, visibility: 'private', joined: true });
  return new Content({ vault, api: async () => ({ members: [{ userId: 1, name: '가나' }, { userId: 2, name: '다라' }] }) });
}

test('보내기: meta.mentionAll 이 글에 실리고 mentions 에는 사람이 늘지 않음', async () => {
  const content = sealer();
  const all = await content.seal('POST', '/api/rooms/7/messages', { kind: 'chat', body: '@ALL 모여 주세요', mentions: [], meta: { mentionAll: true } });
  assert.deepEqual(all.meta, { mentionAll: true });
  assert.deepEqual(all.mentions, []);
  const named = await content.seal('POST', '/api/rooms/7/messages', { kind: 'chat', body: '@다라 확인해 주세요', mentions: [2] });
  assert.equal(named.meta, undefined);
  assert.deepEqual(named.mentions, [2]);
});

test('입력 멘션 범위는 긴 이름을 먼저 고르고 공백·조사·일반 글은 보존한다', async () => {
  const {mentionSource, draftMentionRanges} = await import('../src/lib/mentions.js');
  const text = '😀 @가나에게 @가, @이[봄] @긴 이름 @ALL은 @등록안됨';
  const names = ['가','가나','이[봄]','긴 이름','가'];
  const matches = all => draftMentionRanges(text, mentionSource(names, all)).map(([start,end]) => text.slice(start,end));
  assert.deepEqual(matches(true), ['@가나','@가','@이[봄]','@긴 이름','@ALL']);
  assert.deepEqual(matches(false), ['@가나','@가','@이[봄]','@긴 이름']);
});

test('이메일·URL·코드의 이름은 입력 멘션으로 칠하지 않는다', async () => {
  const {mentionSource, draftMentionRanges} = await import('../src/lib/mentions.js');
  const text = ['info@sam.org https://example.test/@sam `@sam`', '```', '@sam', '```', '@sam, 확인', '```txt', '@sam'].join('\n');
  assert.deepEqual(draftMentionRanges(text, mentionSource(['sam'])), [[text.indexOf('@sam, 확인'),text.indexOf('@sam, 확인')+4]]);
});
