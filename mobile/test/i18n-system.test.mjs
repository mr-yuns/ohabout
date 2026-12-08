// 폰의 채널 안내 줄(Task 4.1): 말풍선(Message)과 대화 목록 줄(Rooms)이 en 은 한글 없는 영어 문장, ko 는 원래 글이에요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const here = fileURLToPath(new URL('..', import.meta.url));
const hangul = /[가-힣]/;
const textOf = (html) => html.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');

test('폰 안내 줄(Message·RoomRow): en 은 영어, ko 는 원래 글', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { I18nProvider } = await server.ssrLoadModule('/@fs' + new URL('../../app/src/lib/i18n.jsx', import.meta.url).pathname);
    const { setLocale } = await server.ssrLoadModule('/@fs' + new URL('../../app/core/i18n/index.mjs', import.meta.url).pathname);
    const { default: Message } = await server.ssrLoadModule('/src/ui/Message.jsx');
    const { RoomRow } = await server.ssrLoadModule('/src/ui/Rooms.jsx');
    const draw = (locale, element) => { setLocale(locale); return renderToStaticMarkup(React.createElement(I18nProvider, { locale }, element)); };
    const members = new Map([[1, { name: 'Mina' }], [2, { name: 'Dana' }]]);
    const line = (extra) => ({ id: 4, kind: 'system', authorId: 2, authorName: 'Dana', createdAt: '2026-11-23T01:06:00Z', ...extra });
    const row = (m) => React.createElement(Message, { m, me: { id: 1 }, members, rooms: [], onOpen() {}, onProfile() {}, roomId: 10 });
    const room = (last) => React.createElement(RoomRow, { r: { id: 3, title: 'general', last }, onOpen() {} });

    const join = line({ body: '채널에 들어왔어요.', meta: { event: 'member_join' } });
    const stage = line({ id: 5, body: '진행 단계를 ‘Design’(으)로 넘겼어요.', meta: { event: 'stage', to: { label: 'Design' } } });
    const stop = line({ id: 6, body: 'Dana 님이 봇끼리 대화를 멈췄어요.', meta: { event: 'bot_chain_stop', chain: 2 } });
    const en = draw('en', React.createElement(React.Fragment, null, row(join), row(stage), row(stop), room(join), room(stage)));
    assert.ok(textOf(en).includes('Dana joined the channel.'));
    assert.ok(textOf(en).includes('Dana advanced the stage to &quot;Design&quot;.'));
    assert.ok(textOf(en).includes('Dana stopped the bot-to-bot conversation.'));
    assert.match(en, /aria-label="[^"]*Dana joined the channel\./);
    assert.doesNotMatch(en, hangul);

    const ko = draw('ko', React.createElement(React.Fragment, null, row(join), row(stage), row(stop), room(join)));
    assert.ok(textOf(ko).includes('Dana 님이 채널에 들어왔어요.'));
    assert.ok(textOf(ko).includes('Dana 님이 진행 단계를 ‘Design’(으)로 넘겼어요.'));
    assert.ok(textOf(ko).includes('Dana 님이 봇끼리 대화를 멈췄어요.'));
    assert.match(ko, /aria-label="[^"]*Dana 님이 채널에 들어왔어요\./);
    setLocale('ko');
  } finally { await server.close(); }
});
