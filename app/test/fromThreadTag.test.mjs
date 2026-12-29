// 채널에 함께 보낸 스레드 답글의 [스레드 답글] 표시: 한 글에 하나만 뜨고, 누르면 그 스레드를 엶(폰은 mobile/test/from-thread-tag)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

const m = { id: 60, roomId: 7, kind: 'chat', authorId: 2, authorName: '박서준', body: '채널에도 올린 답글', createdAt: '2026-12-23T09:00:00Z', reactions: [], meta: { fromThread: 41 } };

test('Mac: [스레드 답글] 표시를 누르면 그 스레드가 열림', async () => {
  const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { default: Message } = await server.ssrLoadModule('/src/components/Message.jsx');
    const opened = [];
    const ctx = { user: { id: 1, name: '나주인' }, roomId: 7, members: [], canPost: true, onThread: (x) => { opened.push(x.id); } };
    // 다른 사람 글·이어 쓴 글·내 글·이어 쓴 내 글: 표시가 놓이는 자리가 달라도 모두 하나씩, 모두 눌림
    for (const [authorId, grouped] of [[2, false], [2, true], [1, false], [1, true]]) {
      seen.length = 0; opened.length = 0;
      const html = renderToStaticMarkup(React.createElement(Message, { m: { ...m, authorId }, ctx, grouped }));
      assert.equal(html.match(/<button type="button" class="from-thread"/g)?.length, 1, `글쓴이 ${authorId} 이어 씀 ${grouped}`);
      seen.at(-1)[1].onClick();
      assert.deepEqual(opened, [41]);
    }
    // 사본의 파일은 답글의 것을 그대로 그림: "파일 N개" 글 대신 사진·파일이 보이고, 답글이 지워지면 지운 글 한 줄
    const files = [{ id: 'f1', name: '현장.jpg', image: true, w: 400, h: 300, size: 10 }, { id: 'f2', name: '정리.pdf', image: false, size: 20 }];
    const copy = { ...m, body: '파일 2개', l10n: { key: 'notes.files.count', params: { n: 2 } }, meta: { fromThread: 41, fromThreadFiles: 2, threadFiles: { reply: 58, files } } };
    let hear;
    globalThis.window = { room: { api: async () => ({ message: { id: 58, authorId: 2, threadId: 41 } }), onEvent: (fn) => { hear = fn; } } };
    const draw = (x) => renderToStaticMarkup(React.createElement(Message, { m: x, ctx: { ...ctx, files: { key: 'room:7', thumb: () => new Promise(() => {}) } } }));
    // 글 없이 파일만 있는 사본도 네 자리 모두 표시가 하나씩
    for (const [authorId, grouped] of [[2, false], [2, true], [1, false], [1, true]]) {
      seen.length = 0; opened.length = 0;
      const html = renderToStaticMarkup(React.createElement(Message, { m: { ...copy, authorId }, ctx: { ...ctx, files: { key: 'room:7', thumb: () => new Promise(() => {}) } }, grouped }));
      assert.equal(html.match(/<button type="button" class="from-thread"/g)?.length, 1, `파일만, 글쓴이 ${authorId} 이어 씀 ${grouped}`);
      seen.at(-1)[1].onClick();
      assert.deepEqual(opened, [41]);
    }
    const shown = draw(copy);
    for (const s of ['class="attachments"', '현장.jpg', '정리.pdf', '스레드 답글']) assert.ok(shown.includes(s), s);
    assert.doesNotMatch(shown, /파일 2개/);
    const { threadFileBook } = await server.ssrLoadModule('/src/lib/threadFiles.js');
    threadFileBook(window.room).ask(copy); threadFileBook(window.room).ask({ ...copy, id: 61, body: '봐 주세요', l10n: undefined });
    hear({ type: 'event', roomId: 7, event: 'message.updated', data: { id: 58, deleted: true } });
    const lost = draw(copy);
    assert.match(lost, /삭제된 메시지/);
    assert.doesNotMatch(lost, /파일 2개|현장|정리/);
    const words = draw({ ...copy, id: 61, body: '봐 주세요', l10n: undefined });
    assert.match(words, /봐 주세요/);
    assert.doesNotMatch(words, /현장|정리|파일 2개|삭제된/);
  } finally { delete globalThis.window; await server.close(); }
});

test('Mac: 마우스를 올리면 뜨는 도구 막대가 내 글의 [스레드 답글] 표시를 덮지 않음', () => {
  const css = readFileSync(new URL('../src/chatFidelity.css', import.meta.url), 'utf8');
  // 막대는 말풍선 칸(표시 포함) 왼쪽 바깥이나 칸 위 끝보다 위에 있어 표시 자리에 오지 않아요. 표시 때문에 자리를 따로 옮기지 않음
  assert.match(css, / > \.msg-main > \.msg-actions \{[^}]*top: auto;[^}]*bottom: anchor\(top\);/);
  assert.doesNotMatch(css, /from-thread ~ \.msg-actions/);
});
