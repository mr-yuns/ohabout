// Mac 화면(채팅): 영어로 그리면 영어 글이 나오고 한글이 남지 않으며, 한국어로 그리면 그대로다.
// i18nNavUi.test.mjs 와 같은 방식(esbuild 로 묶어 renderToStaticMarkup). 사용자·봇이 쓴 글(메시지 본문, 이름)은 번역하지 않으므로 견본 자료는 영어로 둔다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-i18n-chat-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, [
  `export { I18nProvider } from ${JSON.stringify(src('lib/i18n.jsx'))};`,
  `export { PollCard } from ${JSON.stringify(src('components/Poll.jsx'))};`,
  `export { LadderCard } from ${JSON.stringify(src('components/Ladder.jsx'))};`,
  `export { default as MemoConflict } from ${JSON.stringify(src('components/MemoConflict.jsx'))};`,
  `export { InviteLinkList } from ${JSON.stringify(src('dialogs/InviteLinkForm.jsx'))};`,
  `export { default as MyTurnDialog } from ${JSON.stringify(src('dialogs/MyTurnDialog.jsx'))};`,
  `export { default as ApprovalDialog } from ${JSON.stringify(src('dialogs/ApprovalDialog.jsx'))};`,
  `export { default as ThreadsDialog } from ${JSON.stringify(src('dialogs/ThreadsDialog.jsx'))};`,
  `export { default as Composer } from ${JSON.stringify(src('components/Composer.jsx'))};`,
  `export { RoomSkeleton } from ${JSON.stringify(src('components/Room.jsx'))};`,
  `export { default as ShareBox } from ${JSON.stringify(src('components/ShareBox.jsx'))};`,
  `export { default as Message } from ${JSON.stringify(src('components/Message.jsx'))};`,
  `export { setLocale } from ${JSON.stringify(new URL('../core/i18n/index.mjs', import.meta.url).pathname)};`,
].join('\n'));
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
const m = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');

const HANGUL = /[가-힣]/;
// 모듈 단계의 t(core)도 같은 언어를 따르도록 core 언어를 함께 맞춘다.
const draw = (locale, Comp, props = {}) => {
  m.setLocale(locale);
  try { return renderToStaticMarkup(React.createElement(m.I18nProvider, { locale }, React.createElement(Comp, props))); } finally { m.setLocale('ko'); }
};
const noHangul = (html, what) => assert.deepEqual(html.match(/.{0,30}[가-힣]+.{0,20}/g), null, what);

test('투표 카드: 영어로는 영어 글, 한국어로는 그대로', () => {
  const props = { m: { id: 10, roomId: 7, authorId: 1, poll: { votes: [] } }, ctx: { user: { id: 1 }, canPost: true }, poll: { question: 'Lunch?', options: ['Soup', 'Pizza'], closesAt: new Date(Date.now() + 3600000).toISOString() } };
  const en = draw('en', m.PollCard, props);
  assert.match(en, /Poll/);
  assert.match(en, /Close poll/);
  assert.match(en, /No one has voted yet/);
  noHangul(en, 'poll en');
  const ko = draw('ko', m.PollCard, props);
  assert.match(ko, /마감하기/);
  assert.match(ko, /아직 참여한 사람이 없어요/);
});

test('사다리 카드: 영어로는 영어 글, 한국어로는 그대로', () => {
  const ladder = { players: ['Ann', 'Bob'], results: ['Win', 'Miss'], rows: 4, rungs: [[0], [], [0], []] };
  const en = draw('en', m.LadderCard, { ladder });
  assert.match(en, /Ladder game<\/span>/);
  assert.match(en, /Press a name to ride the ladder/);
  noHangul(en, 'ladder en');
  assert.match(draw('ko', m.LadderCard, { ladder }), /사다리<\/span>/);
});

test('메모 충돌·초대 링크 목록', () => {
  const en = draw('en', m.MemoConflict, { base: { rev: 1 }, latest: { rev: 2, text: 'Note', locked: false }, onMine() {}, onOther() {}, onReload() {} });
  assert.match(en, /Saved from another device/);
  assert.match(en, /Which version should stay\?[\s\S]*Use the other version[\s\S]*Save mine/);
  noHangul(en, 'memo en');
  const invites = [{ id: 'a', email: 'a@x.com', status: 'active', role: 'QA', expiresAt: new Date(Date.now() + 86400000).toISOString() }];
  const list = draw('en', m.InviteLinkList, { invites, issued: new Map([['a', 'u']]), onCopy() {}, onRevoke() {} });
  assert.match(list, />Copy</);
  assert.match(list, /QA · <time[^>]*>Until /);
  noHangul(list, 'invite en');
  assert.match(draw('ko', m.InviteLinkList, { invites, issued: new Map(), onCopy() {}, onRevoke() {} }), /QA · <time[^>]*>[^<]+까지</);
});

test('내 차례·스레드 창: 빈 상태가 영어로 나옴', () => {
  const base = { flowChecks: {}, rooms: [], onClose() {}, onOpen() {}, onRetry() {} };
  const turn = { mine: [], waiting: [] };
  const en = draw('en', m.MyTurnDialog, { ...base, turn: { decisions: [], questions: [], waiting: [] }, loading: false });
  assert.match(en, /Your turn/);
  noHangul(en, 'my turn en');
  const threads = draw('en', m.ThreadsDialog, { threads: { items: [], error: '', retry() {}, hide() {} }, onClose() {}, onOpen() {} });
  assert.match(threads, /Threads/);
  noHangul(threads, 'threads en');
  assert.match(draw('ko', m.ThreadsDialog, { threads: { items: [], error: '', retry() {}, hide() {} }, onClose() {}, onOpen() {} }), /스레드/);
  void turn;
  const rows = [{ roomId: 'r1', threadId: 1, unread: 1, lastAt: null, body: 'a' }, { roomId: 'r2', threadId: 2, unread: 5, lastAt: null, body: 'b' }, { roomId: 'r3', threadId: 3, unread: 120, lastAt: null, body: 'c' }];
  const plural = draw('en', m.ThreadsDialog, { threads: { items: rows, error: '', retry() {}, hide() {} }, onClose() {}, onOpen() {} });
  assert.match(plural, /1 new reply</);
  assert.match(plural, /5 new replies</);
  assert.match(plural, /99\+ new replies</);
  assert.match(draw('ko', m.ThreadsDialog, { threads: { items: rows, error: '', retry() {}, hide() {} }, onClose() {}, onOpen() {} }), /새 답글 99\+/);
  // 내가 낀 스레드 모두(D-34 13): 새 답글이 있는 줄만 굵고(unread), 읽은 줄은 답글 수, 지운 글·차단한 사람의 글은 그렇다고만
  const mine = draw('ko', m.ThreadsDialog, { threads: { items: [{ roomId: 1, threadId: 1, unread: 1, count: 4, roomTitle: '배포 준비', root: { kind: 'chat', body: '원글' } }, { roomId: 1, threadId: 2, unread: 0, count: 3, gone: true, root: null }, { roomId: 1, threadId: 3, unread: 0, count: 1, root: { body: '', concealed: true } }], all: true, more: true, error: null, retry() {}, hide() {}, loadMore() {} }, onClose() {}, onOpen() {} });
  assert.equal(mine.split('bookmark-row unread').length, 2);
  for (const part of ['배포 준비', '새 답글 1', '답글 3개', '삭제된 메시지', '차단한 사용자의 메시지', 'fold-end']) assert.ok(mine.includes(part), part);
  const none = (all) => draw('ko', m.ThreadsDialog, { threads: { items: [], all, error: null, retry() {}, hide() {} }, onClose() {}, onOpen() {} });
  assert.match(none(true), /스레드가 없어요/);
  assert.doesNotMatch(none(true), /새 답글이 있는 스레드가 없어요/);
  assert.match(none(false), /새 답글이 있는 스레드가 없어요/, '옛 서버');
});

test('승인 창(공유 답장): 영어로는 한글이 없고, 공유 단추가 영어', () => {
  const req = { id: 'q1', kind: 'mentionReply', dm: false, roomId: 7, roomTitle: 'general', detail: 'Reply text', tool: 'mentionReply' };
  const en = draw('en', m.ApprovalDialog, { req, more: 0, onAnswer() {}, onDismiss() {} });
  assert.match(en, /Share to channel|Share/);
  noHangul(en.replace(/<[^>]*>/g, ' '), 'approval mentionReply en');
  assert.match(draw('ko', m.ApprovalDialog, { req, more: 0, onAnswer() {}, onDismiss() {} }), /채널에 공유/);
});

test('입력 상자: 영어로는 영어 자리 글·단추, 한국어로는 그대로', () => {
  const props = { roomId: 7, draftKey: 'r7', user: { id: 1, name: 'Mina' }, members: [{ userId: 1, name: 'Mina' }, { userId: 2, name: 'Joon' }], connected: true, onToast() {}, onSend() {} };
  const en = draw('en', m.Composer, props);
  assert.match(en, /placeholder="Message"/);
  noHangul(en, 'composer en');
  assert.match(draw('ko', m.Composer, props), /메시지 입력/);
});

test('대화 불러오는 중 골격', () => {
  const en = draw('en', m.RoomSkeleton, { roomId: 7, title: 'general', room: { id: 7, title: 'general', dm: false } });
  noHangul(en, 'skeleton en');
});

test('메시지 줄: 영어로는 영어 글, 본문은 그대로', () => {
  const msg = { id: 5, kind: 'chat', authorId: 2, authorName: 'Joon', body: 'Hello there', createdAt: new Date().toISOString() };
  const members = [{ userId: 1, name: 'Mina' }, { userId: 2, name: 'Joon' }];
  const props = { m: msg, ctx: { user: { id: 1, name: 'Mina' }, members, names: ['Mina', 'Joon'], room: { id: 7, title: 'general', dm: false }, onToast() {} } };
  const en = draw('en', m.Message, props);
  assert.match(en, /Hello there/);
  noHangul(en, 'message en');
});

test('decision request review is visible to the intended recipient and the sender previews the public audience', () => {
  const members = [{ userId: 1, name: 'Mina' }, { userId: 2, name: 'Joon' }];
  const msg = { id: 20, roomId: 7, kind: 'question', targetUserId: 1, authorId: 2, authorName: 'Joon', body: 'Which policy applies?', meta: { needsDecision: true, decisionKind: 'review' }, createdAt: new Date().toISOString() };
  const ctx = { members, names: ['Mina', 'Joon'], room: { id: 7, dm: false }, onDecisionWork() {} };
  const recipient = draw('en', m.Message, { m: msg, ctx: { ...ctx, user: { id: 1, name: 'Mina' } } });
  assert.match(recipient, /Review in your work area/);
  assert.doesNotMatch(draw('en', m.Message, { m: msg, ctx: { ...ctx, user: { id: 2, name: 'Joon' } } }), /Review in your work area/);
  const box = draw('en', m.ShareBox, { mode: 'decision', roomId: 7, members, initial: 'Which policy applies?' });
  assert.match(box, /Who decides/);
  assert.match(box, /Which policy applies/);
  assert.match(box, /disabled=""[^>]*>Send to channel/); // the button says where it goes, and stays off until a person is selected
  const quick = draw('ko', m.ShareBox, { mode: 'reply', roomId: 7, canDecideReply: true, replyQuestion: {questionId:20,questionRev:2}, initial: 'Allow it' });
  assert.match(quick, /결정 목록에도 남기기/);
  assert.match(quick, /채널에 보내기/);
  const reply = draw('ko', m.ShareBox, { mode: 'reply', roomId: 7, replyQuestion: {questionId:20,questionRev:2}, initial: 'Allow it' });
  assert.match(reply, /채널에 보내기/);
  assert.doesNotMatch(reply, /결정 목록에도 남기기/);
});

test('chat 사전: 같은 층에 같은 이름의 묶음이 두 번 나오지 않음(뒤의 것이 앞의 것을 덮어씀)', () => {
  for (const loc of ['ko', 'en']) {
    const text = fs.readFileSync(new URL(`../core/i18n/${loc}/chat.mjs`, import.meta.url), 'utf8');
    const seen = new Map();
    for (const [, key] of text.matchAll(/^  ([A-Za-z0-9_]+): /gm)) seen.set(key, (seen.get(key) || 0) + 1);
    assert.deepEqual([...seen].filter(([, n]) => n > 1).map(([k]) => k), [], `${loc}/chat.mjs`);
  }
});
