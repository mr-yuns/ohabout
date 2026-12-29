// 폰에서 번역 칸(l10n)이 있는 글: 말풍선(Message)과 대화 목록 줄(Rooms)이 en 은 영어, ko 는 보낸 글, 모르는 키는 text(Task 3.2).
// 게임 글의 목록 미리보기도 en 은 한글 없이, ko 는 저장된 한 줄 그대로예요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const here = fileURLToPath(new URL('..', import.meta.url));
const hangul = /[가-힣]/;
const textOf = (html) => html.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');
const KO_TEXT = 'Dana 님이 방금 둔 수를 무르자고 해요';
const EN_TEXT = 'Dana asked to undo the last move';
const l10n = { key: 'games.omok.note.undoOther', params: { name: 'Dana' } };

test('폰 번역 칸 글(Message·RoomRow): en 은 영어, ko 는 보낸 글, 모르는 키는 text', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { I18nProvider } = await server.ssrLoadModule('/@fs' + new URL('../../app/src/lib/i18n.jsx', import.meta.url).pathname);
    const { setLocale } = await server.ssrLoadModule('/@fs' + new URL('../../app/core/i18n/index.mjs', import.meta.url).pathname);
    const { default: Message } = await server.ssrLoadModule('/src/ui/Message.jsx');
    const { RoomRow } = await server.ssrLoadModule('/src/ui/Rooms.jsx');
    const draw = (locale, element) => { setLocale(locale); try { return renderToStaticMarkup(React.createElement(I18nProvider, { locale }, element)); } finally { setLocale('ko'); } };
    const people = new Map([[1, { name: 'Mina' }], [2, { name: 'Dana' }]]);
    const note = { id: 4, roomId: 10, kind: 'chat', authorId: 2, authorName: 'Dana', body: KO_TEXT, l10n, meta: {}, createdAt: '2026-12-08T01:06:00Z' };
    const bubble = (m) => React.createElement(Message, { m, me: { id: 1, name: 'Mina' }, people, names: ['Mina', 'Dana'], onMenu() {}, roomId: 10 });
    const room = (last, dm = null) => React.createElement(RoomRow, { r: { id: 3, title: 'general', dm, last }, onOpen() {} });

    const en = draw('en', React.createElement(React.Fragment, null, bubble(note), room(note)));
    assert.equal(textOf(en).split(EN_TEXT).length - 1 >= 2, true, textOf(en));
    assert.ok(!en.includes('무르자고'));
    const ko = draw('ko', React.createElement(React.Fragment, null, bubble(note), room(note)));
    assert.equal(textOf(ko).split(KO_TEXT).length - 1 >= 2, true, textOf(ko));
    const unknown = draw('en', bubble({ ...note, l10n: { key: 'games.fromNewerApp' } }));
    assert.ok(textOf(unknown).includes(KO_TEXT));

    const game = { id: 9, kind: 'chat', authorId: 2, authorName: 'Dana', body: '🎲 주사위: lunch', meta: { game: { type: 'dice', title: 'lunch' } }, createdAt: '2026-12-08T01:06:00Z' };
    const gameEn = draw('en', room(game, {}));
    assert.ok(textOf(gameEn).includes('🎲 Dice: lunch'));
    assert.doesNotMatch(gameEn, hangul);
    assert.ok(textOf(draw('ko', room(game, {}))).includes('🎲 주사위: lunch'));

    // 방 안 찾기: 찾는 글은 한국어 그대로, 조각은 번역이 질의와 맞을 때만 번역
    const { findRoomMessageHit } = await server.ssrLoadModule('/src/ui/roomSearch.js');
    const snippetOf = (locale, msg, q) => { setLocale(locale); try { return findRoomMessageHit(msg, q)?.snippet; } finally { setLocale('ko'); } };
    assert.ok(String(snippetOf('en', game, 'lunch')).includes('Dice'));
    assert.ok(String(snippetOf('en', game, '주사위')).includes('주사위'));
    assert.ok(String(snippetOf('ko', game, 'lunch')).includes('주사위'));
    assert.equal(snippetOf('en', game, 'Dice'), undefined); // 번역 글로만 찾아지지는 않음(찾는 글은 한국어)
  } finally { await server.close(); }
});
