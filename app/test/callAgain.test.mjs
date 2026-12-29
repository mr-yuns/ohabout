// 답하지 못한 봇 줄 끝의 ↻(Message.jsx CallAgain): 이 글로 더 부를 수 없게 됐으면 조용히 사라지고, 곧 달라질 수 있는 일이면 까닭을 알리고 남아요. 폰은 mobile/test/call-again.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bundle, screen } from './botScreen.mjs';

const UI = await bundle({ CallAgain: ['components/Message.jsx', 'CallAgain'] });

test('다시 부르기: 봇이나 대화가 바뀌어 받지 않으면 ↻ 가 사라지고, 주인의 Mac 이 꺼져 있으면 까닭과 함께 남아요', async (t) => {
  for (const [code, stays] of [['ai_mention_unavailable', false], ['dm_unavailable', false], ['game_thread_closed', false], ['no_message', false], ['not_found', false], ['ai_mention_not_ready', true], ['offline', true]]) {
    const toasts = [];
    const ui = await screen(t, { api: async () => { throw Object.assign(new Error('까닭'), { code }); } });
    await ui.show(UI.CallAgain, { roomId: 3, messageId: 5, userId: 8, onToast: (...a) => toasts.push(a) });
    await ui.press('다시 부르기');
    assert.deepEqual(ui.calls.filter((c) => c[0] === 'api')[0], ['api', 'POST', '/api/rooms/3/messages/5/bot-again', { userId: 8 }]);
    assert.equal(ui.all((n) => n.tagName === 'BUTTON').length, stays ? 1 : 0, code);
    assert.deepEqual(toasts, stays ? [['까닭', null, 'error']] : [], code);
    await ui.hide();
  }
});

test('다시 부르기: 그사이 보내기 허용을 거뒀으면 먼저 묻고, 보내지 않기로 하면 부르지 않아요', async (t) => {
  const grants = [];
  const ui = await screen(t, { api: async (method, path, body) => {
    if (path !== '/api/me/ai-consents') return {};
    if (method === 'PUT') for (const g of body.changes || [body]) grants.push(g);
    return { grants, tells: true };
  } });
  const posts = () => ui.calls.filter((c) => c[1] === 'POST');
  await ui.show(UI.CallAgain, { roomId: 3, messageId: 5, userId: 8, meId: 1, members: [{ userId: 8, name: '이동료', ai: 'claude' }], onToast: assert.fail });
  await ui.press('다시 부르기');
  assert.match(ui.text(), /Claude[^?]*보낼까요\?/);
  await ui.press('보내지 않기');
  assert.deepEqual(posts(), []);
  for (let i = 0; i < 50 && ui.button('다시 부르기').attrs['aria-busy']; i++) await ui.act(() => new Promise((r) => setTimeout(r, 20))); // 처리 중 표시는 최소 시간 동안 남아요
  assert.ok(ui.button('다시 부르기'), '줄은 그대로');
  await ui.press('다시 부르기');
  await ui.press('보내기');
  assert.ok(grants.some((g) => g.provider === 'claude' && g.scope === 'bot' && g.roomId === 3 && g.allowed === true));
  assert.deepEqual(posts(), [['api', 'POST', '/api/rooms/3/messages/5/bot-again', { userId: 8 }]]);
  await ui.hide();
});

// 재검토 P3-3: 파일 허용을 거둔 뒤의 다시 부르기는 파일도 묻고, 파일만 빼고도 부를 수 있어요
test('다시 부르기: 붙인 파일의 허용도 물어요', async (t) => {
  const allow = (scope, roomId) => ({ provider: 'claude', scope, roomId, version: 1, allowed: true });
  const grants = [allow('bot', 3), allow('context', 3)];
  const puts = [];
  const ui = await screen(t, { api: async (method, path, body) => {
    if (path === '/api/me/ai-consents' && method === 'PUT') { puts.push(body); grants.push(body); }
    return path === '/api/me/ai-consents' ? { grants, tells: true } : {};
  } });
  const again = (more) => ['api', 'POST', '/api/rooms/3/messages/5/bot-again', { userId: 1, ...more }];
  const posts = () => ui.calls.filter((c) => c[1] === 'POST');
  const settle = async () => { for (let i = 0; i < 50 && ui.button('다시 부르기').attrs['aria-busy']; i++) await ui.act(() => new Promise((r) => setTimeout(r, 20))); };
  await ui.show(UI.CallAgain, { roomId: 3, messageId: 5, userId: 1, meId: 1, files: [{ id: 4, name: '배포 순서.md', size: 9 }], members: [{ userId: 1, name: '나', ai: 'claude' }], onToast: assert.fail });
  await ui.press('다시 부르기');
  assert.match(ui.text(), /첨부한 파일을 보낼까요\?/);
  assert.deepEqual(posts(), []);
  await ui.press('파일 빼고 보내기');
  await settle();
  assert.deepEqual([posts(), puts], [[again({ files: false })], []], '끈 것을 그 글에 남겨, 나중에 파일을 허용해도 읽지 않게');
  await ui.press('다시 부르기');
  await ui.press('보내기');
  assert.deepEqual([posts()[1], posts().length, puts], [again(), 2, [allow('files', null)]]);
  await ui.hide();
});
