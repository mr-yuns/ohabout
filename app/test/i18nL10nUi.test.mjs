// 번역 칸(l10n)이 있는 글을 Mac 화면에서 보는 사람 언어로: 말풍선(Message.jsx)·목록 미리보기(roomItems·homeBoard)·공지 줄(notice.js).
// 보낸 기기는 한국어 text 를 함께 잠가요. en 으로 보면 영어 문장(한글 없음), ko 로 보면 보낸 글 그대로, 모르는 키면 text.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const HANGUL = /[가-힣]/;
const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-i18n-l10n-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, [
  `export { I18nProvider } from ${JSON.stringify(src('lib/i18n.jsx'))};`,
  `export { default as Message } from ${JSON.stringify(src('components/Message.jsx'))};`,
  `export { lastPreview, liveLast } from ${JSON.stringify(src('lib/roomItems.js'))};`,
  `export { threadPreview } from ${JSON.stringify(src('lib/unreadThreads.js'))};`,
  `export { messageReport } from ${JSON.stringify(src('lib/reports.js'))};`,
  `export { hitSnippet } from ${JSON.stringify(src('dialogs/SearchPalette.jsx'))};`,
  `export { createI18n } from ${JSON.stringify(new URL('../core/i18n/index.mjs', import.meta.url).pathname)};`,
  `export { roomPreview } from ${JSON.stringify(src('lib/homeBoard.js'))};`,
  `export { noticeLine } from ${JSON.stringify(src('lib/notice.js'))};`,
  `export { setLocale } from ${JSON.stringify(new URL('../core/i18n/index.mjs', import.meta.url).pathname)};`,
].join('\n'));
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
const m = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');
const draw = (locale, props) => {
  m.setLocale(locale);
  try { return renderToStaticMarkup(React.createElement(m.I18nProvider, { locale }, React.createElement(m.Message, props))); } finally { m.setLocale('ko'); }
};
const inLocale = (locale, fn) => { m.setLocale(locale); try { return fn(); } finally { m.setLocale('ko'); } };

const KO_TEXT = 'Dana 님이 방금 둔 수를 무르자고 해요';
const EN_TEXT = 'Dana asked to undo the last move';
const l10n = { key: 'games.omok.note.undoOther', params: { name: 'Dana' } };
const note = { id: 5, roomId: 7, kind: 'ai_note', authorId: 2, authorName: 'Dana', authorIsAi: true, body: KO_TEXT, l10n, meta: {}, createdAt: new Date().toISOString() };
const ctx = { user: { id: 1, name: 'Mina' }, members: [{ userId: 1, name: 'Mina' }, { userId: 2, name: 'Dana' }], names: ['Mina', 'Dana'], room: { id: 7, title: 'general', dm: false }, onToast() {} };

test('Mac 말풍선: 한국어로 보낸 번역 칸 글이 en 에서는 영어, ko 에서는 보낸 글, 모르는 키는 text', () => {
  const en = draw('en', { m: note, ctx });
  assert.ok(en.includes(EN_TEXT), en.slice(0, 400));
  assert.ok(!en.includes('무르자고'));
  const ko = draw('ko', { m: note, ctx });
  assert.ok(ko.includes(KO_TEXT));
  const unknown = draw('en', { m: { ...note, l10n: { key: 'games.fromNewerApp', params: {} } }, ctx });
  assert.ok(unknown.includes(KO_TEXT));
  // 말풍선 본문은 Markdown 을 그대로 지나요(params 는 사용자 자료라 같은 방식으로 이스케이프)
  const tricky = draw('en', { m: { ...note, body: 'X', l10n: { key: l10n.key, params: { name: '<b>x</b>' } } }, ctx });
  assert.ok(tricky.includes('&lt;b&gt;x&lt;/b&gt;'));
  assert.ok(!tricky.includes('<b>x</b>'));
});

test('목록 미리보기(homeBoard.roomPreview, lastPreview 는 화면이 부르지 않는 시험용)와 공지 줄: en 은 영어, ko 는 지금과 같은 글', () => {
  const last = { ...note, body: KO_TEXT };
  const en = inLocale('en', () => [m.lastPreview(last), m.roomPreview({ last, dm: null }), m.noticeLine({ body: KO_TEXT, full: KO_TEXT, l10n })]);
  assert.ok(en[0].endsWith(`: ${EN_TEXT}`), en[0]);
  assert.ok(en[1].endsWith(`: ${EN_TEXT}`), en[1]);
  assert.equal(en[2], EN_TEXT);
  for (const s of en) assert.ok(!s.includes('무르자고'), s);
  assert.ok(m.lastPreview(last).endsWith(`: ${KO_TEXT}`));
  assert.ok(m.roomPreview({ last, dm: null }).endsWith(`: ${KO_TEXT}`));
  assert.equal(m.noticeLine({ body: KO_TEXT, full: KO_TEXT, l10n }), KO_TEXT);
  // 모르는 키는 text
  assert.ok(inLocale('en', () => m.lastPreview({ ...last, l10n: { key: 'games.fromNewerApp' } })).endsWith(`: ${KO_TEXT}`));
});

test('게임 글 목록 미리보기: en 은 한글 없이, ko 는 저장된 한 줄 그대로', () => {
  const last = { id: 9, kind: 'chat', authorId: 2, authorName: 'Dana', body: '🎲 주사위: lunch', meta: { game: { type: 'dice', title: 'lunch' } }, createdAt: new Date().toISOString() };
  const en = inLocale('en', () => [m.lastPreview(last), m.roomPreview({ last, dm: {} })]);
  assert.equal(en[0], 'Dana: 🎲 Dice: lunch');
  assert.equal(en[1], '🎲 Dice: lunch');
  for (const s of en) assert.doesNotMatch(s, HANGUL);
  assert.equal(m.lastPreview(last), 'Dana: 🎲 주사위: lunch');
  assert.equal(m.roomPreview({ last, dm: {} }), '🎲 주사위: lunch');
});

test('실시간 목록 미리보기(App.jsx 의 liveLast): 받은 글을 바로 그려도 en 은 영어·한글 없이, ko 는 지금과 같은 글', () => {
  const live = { ...note, roomId: 7, authorIsAi: false };
  const game = { id: 9, roomId: 7, kind: 'chat', authorId: 2, authorName: 'Dana', body: '🎲 주사위: lunch', meta: { game: { type: 'dice', title: 'lunch' } }, createdAt: new Date().toISOString() };
  const lastNote = m.liveLast(live);
  const lastGame = m.liveLast(game);
  assert.equal(lastNote.body, KO_TEXT); // 저장되는 미리보기 글은 한국어 그대로
  assert.deepEqual(lastNote.l10n, l10n);
  assert.deepEqual(lastGame.meta, { game: { type: 'dice', title: 'lunch' } });
  const en = inLocale('en', () => [m.roomPreview({ last: lastNote, dm: {} }), m.roomPreview({ last: lastGame, dm: {} })]);
  assert.deepEqual(en, [EN_TEXT, '🎲 Dice: lunch']);
  for (const s of en) assert.doesNotMatch(s, HANGUL);
  assert.deepEqual([m.roomPreview({ last: lastNote, dm: {} }), m.roomPreview({ last: lastGame, dm: {} })], [KO_TEXT, '🎲 주사위: lunch']);
  // 번역 칸이 없는 글은 예전 모양 그대로(키가 늘지 않음)
  const plain = m.liveLast({ ...live, l10n: undefined, body: '안녕' });
  assert.ok(!('l10n' in plain) && !('meta' in plain));
});

test('찾기 결과 조각·스레드 미리보기·신고 발췌: 보는 사람 언어', () => {
  const en = m.createI18n('en').t;
  const ko = m.createI18n('ko').t;
  const hit = { body: '🎲 주사위: lunch', game: { type: 'dice', title: 'lunch' } };
  assert.ok(m.hitSnippet(hit, 'lunch', en).includes('Dice'));
  assert.ok(m.hitSnippet(hit, '주사위', en).includes('주사위')); // 한국어로만 맞으면 지금 조각
  assert.ok(m.hitSnippet(hit, '주', en).includes('주사위')); // 한 글자로 찾아도 같아요
  assert.ok(m.hitSnippet(hit, 'lunch', ko).includes('주사위'));
  assert.ok(m.hitSnippet({ body: KO_TEXT, l10n }, 'undo', en).includes('undo'));
  assert.equal(m.hitSnippet({ body: '그냥 글' }, '글', en), m.hitSnippet({ body: '그냥 글' }, '글', ko));
  assert.ok(m.threadPreview({ root: note, body: KO_TEXT }, en).includes(EN_TEXT));
  assert.ok(m.threadPreview({ root: note, body: KO_TEXT }, ko).includes(KO_TEXT));
  assert.equal(m.threadPreview({ body: 'x' }, en), 'x');
  assert.equal(m.messageReport(note, 7, en).text, EN_TEXT);
  assert.equal(m.messageReport(note, 7, ko).text, KO_TEXT);
});

test('찾기 결과 조각: 영어로 저장된 번역 칸 글(lang en)은 저장된 언어로 견줘요', () => {
  const en = m.createI18n('en').t;
  const ko = m.createI18n('ko').t;
  const hit = { body: EN_TEXT, l10n: { ...l10n, lang: 'en' } };
  assert.ok(m.hitSnippet(hit, 'Dana', en).includes('undo')); // 저장된 글과 같으면 색인 조각
  assert.ok(m.hitSnippet(hit, 'Dana', ko).includes(KO_TEXT)); // 한국어로 보는 사람은 한국어 조각
  assert.ok(m.hitSnippet(hit, 'undo', ko).includes('undo')); // 한국어 글에 없는 말은 색인(영어) 조각
});
