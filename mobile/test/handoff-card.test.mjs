// 폰의 넘기기 카드(3b, docs/ACP.md "봇 → 작업 공간 넘기기"): Mac HandoffCard.jsx 와 같은 글·단추 차례(@core/botHandoff.mjs).
//   단추는 봇 주인에게만(글을 쓸 수 있을 때), 다른 구성원은 상태만, 남이 부른 요청이면 강조 단추 없음, 결과를 공유하면 [결과 보기].
//   작업 공간 기록의 넘겨받은 요청 줄: 요청한 사람·[다시 하기](끝내지 못했을 때)·[채팅에 공유](공유했으면 표시만).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HANDOFF_ROOM_TEXT, HANDOFF_TEXT } from '../../app/core/botHandoff.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const noop = () => {};

test('넘기기 카드: 주인에게만 [넘기기]·[아니요], 다른 구성원은 상태만, 상태가 바뀌면 단추 자리에 상태 줄', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { default: Message } = await server.ssrLoadModule('/src/ui/Message.jsx');
    const people = new Map([[3, { userId: 3, name: '김담당', ai: 'kiro' }], [8, { userId: 8, name: '박동료', ai: 'kiro' }]]);
    const render = (meta, { me = 3, canPost = true, place = 'channel', byId = new Map() } = {}) => renderToStaticMarkup(React.createElement(Message, {
      m: { id: 51, roomId: 7, kind: 'chat', authorId: 3, authorName: '김담당', authorIsAi: true, body: '작업 공간으로 넘길지 확인이 필요해요.', createdAt: '2026-12-01T09:00:00Z', reactions: [], meta },
      room: {}, roomId: 7, place, me: { id: me, name: me === 3 ? '김담당' : '박동료' }, names: [], byId, people, canPost, onMenu: noop, onReply: noop, onThread: noop, onReact: noop, onFile: noop,
    }));
    const h = { state: 'ask', title: '로그인 버그 고치기', summary: '토큰 만료 처리' };
    const owner = render({ aiMentionReplyTo: 50, botHandoff: h });
    assert.ok(owner.includes(HANDOFF_TEXT.askTitle) && owner.includes('「로그인 버그 고치기」') && owner.includes('토큰 만료 처리'));
    assert.match(owner, /<button[^>]*class="btn sm primary"[^>]*>넘기기<\/button>/);
    assert.match(owner, />아니요<\/button>/);
    const byOther = render({ aiMentionReplyTo: 50, botRequestBy: 8, botHandoff: h });
    assert.ok(byOther.includes('박동료님의 요청'));
    assert.doesNotMatch(byOther, /class="btn sm primary"[^>]*>넘기기/, '남의 요청이면 강조 없음');
    const viewer = render({ aiMentionReplyTo: 50, botHandoff: h }, { me: 8 });
    assert.ok(viewer.includes('김담당 님이 넘길지 정하기를 기다려요.'));
    assert.doesNotMatch(viewer, />넘기기<\/button>/, '다른 구성원에게는 단추 없음');
    assert.doesNotMatch(render({ aiMentionReplyTo: 50, botHandoff: h }, { canPost: false }), />넘기기<\/button>/, '글을 쓸 수 없는 방');
    const done = render({ aiMentionReplyTo: 50, botHandoff: { ...h, state: 'done', result: 60 } });
    assert.ok(done.includes(HANDOFF_TEXT.done) && done.includes('「로그인 버그 고치기」'), '머리·제목은 그대로, 아래 줄만 상태');
    assert.doesNotMatch(done, />넘기기<\/button>/);
    // 제목·안내는 카드가 있는 곳의 종류로(RoomScreen 이 방 종류를 place 로 넘김)
    assert.ok(render({ aiMentionReplyTo: 50, botHandoff: { ...h, open: true } }).includes('이 채널에서 작업 공간을 열까요?'));
    const dmOpen = render({ aiMentionReplyTo: 50, botHandoff: { ...h, open: true } }, { place: 'dm' });
    assert.ok(dmOpen.includes(HANDOFF_ROOM_TEXT.openTitle('dm')) && dmOpen.includes('열면 이 요청으로 바로 작업을 시작해요.'));
    assert.ok(render({ aiMentionReplyTo: 50, botHandoff: h }, { place: 'dm' }).includes('결과는 나에게만 보여요.'));
    // 부른 글을 카드 뒤에 고쳤으면 단추 대신 그 말만
    const changed = render({ aiMentionReplyTo: 50, botHandoff: h }, { byId: new Map([[50, { id: 50, authorId: 3, body: '고친 요청', editedAt: '2026-12-01T09:05:00Z' }]]) });
    assert.ok(changed.includes(HANDOFF_TEXT.changed));
    assert.doesNotMatch(changed, />넘기기<\/button>/);
    assert.ok(render({ aiMentionReplyTo: 50, botHandoff: { ...h, open: true } }, { place: null }).includes('이곳에서 작업 공간을 열까요?'), '종류를 모르면 종류 없는 말');
    assert.doesNotMatch(render({ aiMentionReplyTo: 50, botHandoff: { state: 'ask' } }), /handoff-card/, '제목 없는(풀지 못한) 카드는 그리지 않음');
  } finally { await server.close(); }
});

test('작업 공간 기록의 넘겨받은 요청: 요청한 사람·[다시 하기], 답의 [채널에 공유]/[다이렉트 메시지에 공유](공유했으면 표시만)', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { HandoffEntry } = await server.ssrLoadModule('/src/ui/HandoffCard.jsx');
    const r = (e, place = 'channel') => renderToStaticMarkup(React.createElement(HandoffEntry, { e, remote: {}, roomId: 7, place, toast: noop }));
    assert.ok(r({ id: 'a', type: 'me', handoff: { title: '로그인', requester: '박동료', state: 'done' } }).includes('박동료님의 요청'));
    assert.ok(r({ id: 'a', type: 'me', handoff: { title: '로그인', requester: '', state: 'failed' } }).includes('다시 하기'));
    assert.equal(r({ id: 'a', type: 'me', handoff: { title: '로그인', requester: '', state: 'done' } }), '');
    assert.ok(r({ id: 'b', type: 'ai', text: '고쳤어요', handoff: { card: 9 } }).includes('>채널에 공유<'));
    assert.ok(r({ id: 'b', type: 'ai', text: '고쳤어요', handoff: { card: 9 } }, 'dm').includes('>다이렉트 메시지에 공유<'));
    const posted = r({ id: 'b', type: 'ai', text: '고쳤어요', handoff: { card: 9, posted: 31 } });
    assert.ok(posted.includes(HANDOFF_ROOM_TEXT.postedChip('channel')) && !posted.includes(`>${HANDOFF_ROOM_TEXT.postButton('channel')}<`));
    assert.ok(r({ id: 'b', type: 'ai', text: '고쳤어요', handoff: { card: 9, posted: 31 } }, 'dm').includes('다이렉트 메시지에 공유함'));
  } finally { await server.close(); }
});
