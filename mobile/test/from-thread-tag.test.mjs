// 채널에 함께 보낸 스레드 답글의 [스레드 답글] 표시: 폰에서도 누르면 그 스레드를 엶(Mac 은 app/test/fromThreadTag)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// 그린 표시의 누름 함수를 받아 둠(DOM 없이 누름까지 봄). 화면을 불러오기 전에 바꿔야 해요.
const seen = [];
const rt = createRequire(import.meta.url)('react/jsx-dev-runtime');
const real = rt.jsxDEV;
rt.jsxDEV = (type, props, ...rest) => { if (props?.className === 'from-thread') seen.push([type, props]); return real(type, props, ...rest); };
const { createServer } = await import('vite');
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');

test('폰: [스레드 답글] 표시를 누르면 그 스레드가 열림', async () => {
  const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { default: Message } = await server.ssrLoadModule('/src/ui/Message.jsx');
    const noop = () => {}; const opened = [];
    const html = renderToStaticMarkup(React.createElement(Message, {
      m: { id: 60, roomId: 7, kind: 'chat', authorId: 2, authorName: '박서준', body: '채널에도 올린 답글', createdAt: '2026-12-23T09:00:00Z', reactions: [], meta: { fromThread: 41 } },
      room: {}, roomId: 7, me: { id: 1, name: '나주인' }, names: [], byId: new Map(), people: new Map(), onMenu: noop, onReply: noop, onReact: noop, onFile: noop, onThread: (x) => { opened.push(x.id); },
    }));
    assert.match(html, /<button type="button" class="from-thread"[^>]*>.*?스레드 답글<\/button>/);
    seen.at(-1)[1].onClick();
    assert.deepEqual(opened, [41]);
  } finally { await server.close(); }
});
