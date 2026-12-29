// 답 아래 "말로 바꾼 내 할 일" 줄(Mac·폰): 같은 글과 같은 단추
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

let vite; let phone; let mac;
before(async () => {
  vite = await createServer({ root: new URL('..', import.meta.url).pathname, server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'silent' });
  phone = (await vite.ssrLoadModule('/src/ui/TaskChangeNote.jsx')).default;
  mac = (await vite.ssrLoadModule('@app/components/TaskChangeNote.jsx')).default;
});
after(() => vite?.close());

const text = (html) => html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const both = (taskChange) => {
  const e = { id: 'a', type: 'ai', taskChange };
  return [renderToStaticMarkup(React.createElement(phone, { e, roomId: 1, remote: { ws: { taskChange: async () => ({}) } }, toast() {} })), renderToStaticMarkup(React.createElement(mac, { e, roomId: 1, onToast() {} }))].map(text);
};
const item = (id, to, more = {}) => ({ id, to, title: `일 ${id}`, ...more });

test('바꾼 것·물을 것·못 바꾼 것·되돌린 것이 Mac 과 폰에서 같은 글로 보임', () => {
  for (const [change, want] of [
    [{ state: 'done', items: [item(1, 'dropped')] }, '‘일 1’ 할 일을 안 함으로 바꿨어요. 되돌리기'],
    [{ state: 'ask', items: [item(1, 'done')] }, '‘일 1’ 할 일을 끝낼까요? 바꾸기'],
    [{ state: 'undone', items: [item(1, 'done')] }, '‘일 1’ 할 일을 되돌렸어요.'],
    [{ state: 'none', items: [item(2, 'done', { why: 'notMine' })] }, '다른 사람의 할 일은 바꿀 수 없어요.'],
    [{ state: 'ask', items: [item(1, 'done'), item(3, 'dropped')] }, '내 할 일 2개를 바꿀까요? 일 1 완료 일 3 안 함 바꾸기'],
  ]) {
    const [p, m] = both(change);
    assert.equal(p, want);
    assert.equal(m, p);
  }
});
