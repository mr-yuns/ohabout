// 폰의 남은 자리(답장 머리·알림 화면의 북마크 목록·새 답글 스레드·메시지 메뉴 머리)도 번역 칸(l10n)이 있는 글을 보는 사람 언어로 그려요(Task 5.3).
// en 은 영어, ko 는 지금과 같은 글, 모르는 키·고친 글(칸 없음)은 text 예요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const here = fileURLToPath(new URL('..', import.meta.url));
const hangul = /[가-힣]/;
const textOf = (html) => html.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');
const KO_TEXT = 'Dana 님이 방금 둔 수를 무르자고 해요';
const EN_TEXT = 'Dana asked to undo the last move';
const l10n = { key: 'games.omok.note.undoOther', params: { name: 'Dana' } };
const note = { id: 4, roomId: 10, kind: 'chat', authorId: 2, authorName: 'Dana', body: KO_TEXT, l10n, meta: {}, createdAt: '2026-12-08T01:06:00Z' };
const edited = { ...note, l10n: undefined, body: '제가 고친 글' };
const unknown = { ...note, l10n: { key: 'games.fromNewerApp' } };
const game = { id: 9, kind: 'chat', authorId: 2, authorName: 'Dana', body: '🎲 주사위: lunch', meta: { game: { type: 'dice', title: 'lunch' } }, createdAt: '2026-12-08T01:06:00Z' };

test('답장 머리·메시지 메뉴 머리·입력창 답장 막대: en 은 영어, ko 는 보낸 글, 모르는 키·고친 글은 text', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { createI18n } = await server.ssrLoadModule('/@fs' + new URL('../../app/core/i18n/index.mjs', import.meta.url).pathname);
    const { replyHead } = await server.ssrLoadModule('/src/ui/replyHead.js');
    const en = createI18n('en').t;
    const ko = createI18n('ko').t;
    assert.equal(replyHead(note, '', null, null, en).text, EN_TEXT);
    assert.equal(replyHead(note, '', null, null, ko).text, KO_TEXT);
    assert.equal(replyHead(note).text, KO_TEXT, 't 를 안 주면 지금 언어(ko)');
    assert.equal(replyHead(unknown, '', null, null, en).text, KO_TEXT);
    assert.equal(replyHead(edited, '', null, null, en).text, '제가 고친 글');
    assert.equal(replyHead(game, '', null, null, en).text, '🎲 Dice: lunch');
    assert.doesNotMatch(replyHead(game, '', null, null, en).text, hangul);
    assert.equal(replyHead(game, '', null, null, ko).text, '🎲 주사위: lunch');
    // 길게 눌러 복사하는 글(messageText → activityPlainText): en 은 영어, ko 는 지금과 같은 한국어
    const { messageText } = await server.ssrLoadModule('/@fs' + new URL('../../app/core/l10n.mjs', import.meta.url).pathname);
    const { activityPlainText } = await server.ssrLoadModule('/@fs' + new URL('../../app/core/activityRequest.mjs', import.meta.url).pathname);
    const copied = (m, t) => activityPlainText(messageText(m, t), t);
    assert.equal(copied(note, en), EN_TEXT);
    assert.equal(copied(note, ko), KO_TEXT);
    assert.equal(copied(unknown, en), KO_TEXT);
    assert.equal(copied(edited, en), '제가 고친 글');
    // 잠긴 글의 안내는 그대로
    assert.equal(replyHead({ ...note, locked: 'waiting' }, 'waiting', null, null, en).text, 'waiting');

    // 북마크 저장소가 목록 줄에 번역 칸을 함께 실어요
    const { createBookmarks } = await server.ssrLoadModule('/src/bridge/bookmarks.js');
    const store = new Map([['bookmarks:s', JSON.stringify([{ roomId: 1, messageId: 4 }, { roomId: 1, messageId: 9 }, { roomId: 1, messageId: 5 }, { roomId: 1, messageId: 6 }])]]);
    const messages = { 4: note, 5: unknown, 6: edited, 9: game };
    const list = await createBookmarks({ prefs: { get: (k) => store.get(k) ?? null, set() {} }, scope: () => 's', api: async (method, path) => {
      if (path.startsWith('/api/rooms?') || path === '/api/rooms') return { rooms: path === '/api/rooms' ? [{ id: 1, title: 'general', joined: true }] : [] };
      return { messages: path.split('ids=')[1].split(',').map((id) => ({ ...messages[id], id: +id })) };
    } }).list();
    assert.equal(list[0].body, KO_TEXT, '저장 본문은 한국어 그대로');
    assert.deepEqual(list[0].l10n, l10n);
    assert.equal('l10n' in list[3], false, '고친 글은 번역 칸이 없어요');
    // 칸은 정리된 값만 실려요(잘못된 칸은 버림)
    const bad = await createBookmarks({ prefs: { get: () => JSON.stringify([{ roomId: 1, messageId: 4 }]), set() {} }, scope: () => 's', api: async (m, path) => (path === '/api/rooms' ? { rooms: [{ id: 1, title: 'g', joined: true }] } : path.startsWith('/api/rooms?') ? { rooms: [] } : { messages: [{ ...note, id: 4, l10n: { key: 'Bad Key' } }] }) }).list();
    assert.equal('l10n' in bad[0], false);
  } finally { await server.close(); }
});

test('북마크 목록 줄과 새 답글 스레드 줄이 쓰는 글: en 은 영어(게임은 한글 없이), ko 는 지금과 같음', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { createI18n } = await server.ssrLoadModule('/@fs' + new URL('../../app/core/i18n/index.mjs', import.meta.url).pathname);
    const { messageText } = await server.ssrLoadModule('/@fs' + new URL('../../app/core/l10n.mjs', import.meta.url).pathname);
    const { threadPreview } = await server.ssrLoadModule('/@fs' + new URL('../../app/src/lib/unreadThreads.js', import.meta.url).pathname);
    const en = createI18n('en').t;
    const ko = createI18n('ko').t;
    const { createBookmarks } = await server.ssrLoadModule('/src/bridge/bookmarks.js');
    const rows = await createBookmarks({ prefs: { get: () => JSON.stringify([{ roomId: 1, messageId: 4 }, { roomId: 1, messageId: 9 }, { roomId: 1, messageId: 5 }, { roomId: 1, messageId: 6 }]), set() {} }, scope: () => 's', api: async (m, path) => {
      if (path === '/api/rooms') return { rooms: [{ id: 1, title: 'general', joined: true }] };
      if (path.startsWith('/api/rooms?')) return { rooms: [] };
      return { messages: path.split('ids=')[1].split(',').map((id) => ({ ...{ 4: note, 5: unknown, 6: edited, 9: game }[id], id: +id })) };
    } }).list();
    const shown = (t) => rows.map((r) => messageText(r, t));
    assert.deepEqual(shown(en), [EN_TEXT, '🎲 Dice: lunch', KO_TEXT, '제가 고친 글']);
    assert.deepEqual(shown(ko), [KO_TEXT, '🎲 주사위: lunch', KO_TEXT, '제가 고친 글']);
    assert.doesNotMatch(shown(en)[1], hangul);

    const th = (root) => ({ roomId: 1, threadId: root.id, root, body: 'stale' });
    assert.equal(threadPreview(th(note), en), EN_TEXT);
    assert.equal(threadPreview(th(note), ko), KO_TEXT);
    assert.equal(threadPreview(th(unknown), en), KO_TEXT);
    assert.equal(threadPreview(th(edited), en), '제가 고친 글');
    assert.equal(threadPreview(th(game), en), '🎲 Dice: lunch');
    assert.equal(threadPreview(th(game), ko), '🎲 주사위: lunch');
  } finally { await server.close(); }
});

test('소스: 메시지 메뉴 머리·북마크 줄·스레드 줄·답장 머리가 보는 사람의 t 로 그려요, 복사는 보이는 글, AI 로 가는 글은 저장된 본문', () => {
  const read = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
  const room = read('ui/RoomScreen.jsx');
  assert.doesNotMatch(room, /messageText\(menu, t\)/, '길게 누르기 시트에는 메시지 미리보기 상자가 없어요(B5)');
  assert.match(room, /copyText\(activityPlainText\(messageText\(m, t\), t\)\)/, '복사는 보이는 글');
  assert.match(room, /askBotQuote\(authorOf\(m, people\.get\(m\.authorId\)\), activityPlainText\(String\(m\.body/, 'AI 로 가는 인용은 저장된 본문');
  assert.match(read('ui/Notices.jsx'), /messageText\(item, t\)/);
  assert.match(read('ui/Activity.jsx'), /threadTitle\(th, t\)/);
  assert.match(read('ui/Message.jsx'), /people\?\.get\(source\.authorId\) : null, t\);/);
  assert.match(read('ui/Composer.jsx'), /replyHead\(replyTo, '', null, null, t\)/);
});
