// 답하지 못한 봇 줄 끝의 ↻(ui/Message.jsx CallAgain): Mac 과 같은 규칙(app/test/callAgain.test.mjs)
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { mount, server } from './support/stage.mjs';

after(() => server.close());
const { CallAgain, default: Message } = await server.ssrLoadModule('/src/ui/Message.jsx');

test('다시 부르기: 봇이나 대화가 바뀌어 받지 않으면 ↻ 가 사라지고, 주인의 Mac 이 꺼져 있으면 까닭과 함께 남아요', async (t) => {
  for (const [code, stays] of [['ai_mention_unavailable', false], ['dm_unavailable', false], ['not_found', false], ['ai_mention_not_ready', true]]) await t.test(code, async (one) => {
    const errors = [];
    const calls = [];
    let out;
    const room = { api: async (...a) => { calls.push(a); throw Object.assign(new Error('까닭'), { code }); } };
    await mount(one, () => { out = CallAgain({ room, roomId: 3, messageId: 5, userId: 8, onError: (e) => errors.push(e.message) }); return null; });
    assert.equal(out.props.label, '다시 부르기');
    await act(async () => { await out.props.onClick(); });
    assert.deepEqual(calls, [['POST', '/api/rooms/3/messages/5/bot-again', { userId: 8 }]]);
    assert.equal(!!out, stays);
    assert.deepEqual(errors, stays ? ['까닭'] : []);
  });
});

test('다시 부르기: 앱이 채널 화면에 넘기는 나에게 서버의 기능이 들어 있고, 그 기능이 없는 서버면 보이지 않아요', () => {
  // 앱(MobileApp.jsx)이 화면에 넘기는 값을 그 소스에서 그대로 만들어요: 여기서 기능이 빠지면 폰에서만 ↻ 가 사라져요
  const made = /\n    me: (\{[^\n]*\}),\n/.exec(readFileSync(new URL('../src/ui/MobileApp.jsx', import.meta.url), 'utf8'))[1];
  const draw = (features) => renderToStaticMarkup(React.createElement(Message, {
    m: { id: 5, roomId: 3, kind: 'chat', authorId: 1, authorName: '나', body: '@이동료 봐 줘', createdAt: '2026-12-24T01:00:00Z', reactions: [], meta: { aiMentions: [8], aiMentionStates: { 8: 'failed' } } },
    room: {}, roomId: 3, me: new Function('user', `return ${made}`)({ id: 1, name: '나', features }), names: [], byId: new Map(), people: new Map([[8, { userId: 8, name: '이동료', ai: 'claude', aiMentionStatus: 'online' }]]), canPost: true,
  }));
  assert.match(draw({ botAgain: true }), /답변을 받지 못했어요\.<\/span><button[^>]*aria-label="다시 부르기"/);
  const old = draw({});
  assert.match(old, /답변을 받지 못했어요\./);
  assert.doesNotMatch(old, /다시 부르기/);
});

test('다시 부르기: 그사이 보내기 허용을 거뒀으면 먼저 묻고, 보내지 않기로 하면 조용히 그대로예요', async (t) => {
  // 파일만 빼고 부르면(aiFiles false) 그 글에 남기게 서버에 알려요(Mac 과 같음)
  for (const [name, ok, meta] of [['보내지 않기', false], ['보내기', true, { aiMentions: [8] }], ['파일 빼고 보내기', true, { aiMentions: [8], aiFiles: false }]]) await t.test(name, async (one) => {
    const asked = [];
    const calls = [];
    let out;
    const members = [{ userId: 8, name: '이동료', ai: 'codex' }];
    const room = { api: async (...a) => { calls.push(a); }, authorizeBotCalls: async (x) => { asked.push(x); if (!ok) throw Object.assign(new Error('보내지 않았어요.'), { code: 'consent_declined' }); return meta; } };
    await mount(one, () => { out = CallAgain({ room, roomId: 3, messageId: 5, userId: 8, files: [{ id: 4, name: '배포 순서.md' }], members, meId: 1, onError: (e) => assert.fail(e.message) }); return null; });
    await act(async () => { await out.props.onClick(); });
    assert.deepEqual(asked, [{ userId: 1, roomId: 3, meta: { aiMentions: [8] }, files: [{ id: 4, name: '배포 순서.md' }], members }], '붙인 파일도 다시 물어요');
    assert.deepEqual(calls, ok ? [['POST', '/api/rooms/3/messages/5/bot-again', { userId: 8, ...(meta.aiFiles === false ? { files: false } : {}) }]] : []);
    assert.ok(out, '줄은 그대로');
  });
});
