// 질문을 받은 사람이 탈퇴하면 받는 사람 이름이 지운 계정의 저장 이름(한국어)이 돼요. 폰도 그 이름을 보는 사람의 언어로 그려요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const here = fileURLToPath(new URL('..', import.meta.url));

test('질문 말풍선의 받는 사람', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { default: Message } = await server.ssrLoadModule('/src/ui/Message.jsx');
    const { I18nProvider } = await server.ssrLoadModule('@app/lib/i18n.jsx');
    const { setLocale } = await server.ssrLoadModule('@core/i18n/index.mjs');
    const m = { id: 5, roomId: 7, kind: 'question', authorId: 2, authorName: 'Dana', body: 'Ship it?', targetUserId: null, targetName: null, createdAt: new Date().toISOString(),
      meta: { targets: [{ userId: 9, name: '삭제된 계정' }, { userId: 3, name: 'Kim' }] } };
    const draw = (locale) => { setLocale(locale); try { return renderToStaticMarkup(React.createElement(I18nProvider, { locale }, React.createElement(Message, { m, me: { id: 1, name: 'Mina' }, roomId: 7, canPost: true, people: new Map(), names: [] }))); } finally { setLocale('ko'); } };
    assert.match(draw('en'), /→ Deleted account, Kim/);
    assert.doesNotMatch(draw('en'), /삭제된/);
    assert.match(draw('ko'), /→ 삭제된 계정, Kim/);
  } finally {
    await server.close();
  }
});
