// 채널 안내 줄: Mac 화면(Message.jsx)과 목록 미리보기(roomItems·homeBoard)를 en 과 ko 로 그려요. 글 규칙은 i18nSystemText.test.mjs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const HANGUL = /[가-힣]/;
const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-i18n-system-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, [
  `export { I18nProvider } from ${JSON.stringify(src('lib/i18n.jsx'))};`,
  `export { default as Message } from ${JSON.stringify(src('components/Message.jsx'))};`,
  `export { lastPreview } from ${JSON.stringify(src('lib/roomItems.js'))};`,
  `export { roomPreview } from ${JSON.stringify(src('lib/homeBoard.js'))};`,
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
const text = (html) => html.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');
const ctxOf = (name) => ({ user: { id: 1, name }, members: [{ userId: 1, name }, { userId: 2, name: 'Dana' }], names: [name, 'Dana'], room: { id: 7, title: 'general', dm: false }, onToast() {} });

test('Mac 안내 줄(Message.jsx): en 은 한글 없이 이름이 들어간 영어 문장, ko 는 원래 글', () => {
  const join = { id: 5, kind: 'system', authorId: 2, authorName: 'Dana', body: '채널에 들어왔어요.', meta: { event: 'member_join' }, createdAt: new Date().toISOString() };
  const enHtml = draw('en', { m: join, ctx: ctxOf('Mina') });
  assert.match(text(enHtml), /Dana\|? ?joined the channel\./);
  assert.doesNotMatch(enHtml, HANGUL);
  const koHtml = draw('ko', { m: join, ctx: ctxOf('Mina') });
  assert.match(text(koHtml), /Dana\|? ?님이 채널에 들어왔어요\./);
  const stage = { ...join, id: 6, body: '진행 단계를 ‘Design’(으)로 넘겼어요.', meta: { event: 'stage', to: { label: 'Design' } } };
  const stageEn = draw('en', { m: stage, ctx: ctxOf('Mina') });
  assert.match(text(stageEn), /advanced the stage to “Design”\./);
  assert.doesNotMatch(stageEn, HANGUL);
  assert.match(text(draw('ko', { m: stage, ctx: ctxOf('Mina') })), /Dana\|? ?님이 진행 단계를 ‘Design’\(으\)로 넘겼어요\./);
  const admin = { ...join, id: 7, body: '서버 관리자가 막아 최근 메시지 참고가 꺼졌어요.', meta: { event: 'question_context', by: 'admin' } };
  assert.match(text(draw('en', { m: admin, ctx: ctxOf('Mina') })), /Using recent messages when researching a question was turned off because a server admin blocked it\./);
  assert.match(text(draw('ko', { m: admin, ctx: ctxOf('Mina') })), /서버 관리자가 막아 최근 메시지 참고가 꺼졌어요\./);
  const stop = { ...join, id: 8, body: 'Dana 님이 봇끼리 대화를 멈췄어요.', meta: { event: 'bot_chain_stop', chain: 3 } };
  assert.match(text(draw('en', { m: stop, ctx: ctxOf('Mina') })), /Dana stopped the bot-to-bot conversation\./);
  assert.match(text(draw('ko', { m: stop, ctx: ctxOf('Mina') })), /Dana 님이 봇끼리 대화를 멈췄어요\./);
});

test('목록 미리보기(roomItems·homeBoard): en 은 영어 문장, ko 는 원래 글', () => {
  const last = { kind: 'system', authorName: 'Dana', body: '채널에서 나갔어요.', meta: { event: 'member_leave' }, createdAt: new Date().toISOString() };
  const nameless = { ...last, authorName: undefined };
  for (const [fn, wrap] of [[m.lastPreview, (l) => l], [m.roomPreview, (l) => ({ last: l, dm: null })]]) {
    m.setLocale('en');
    try {
      assert.equal(fn(wrap(last)), 'Dana left the channel.');
      assert.equal(fn(wrap(nameless)), 'Left the channel.');
    } finally { m.setLocale('ko'); }
    assert.equal(fn(wrap(last)), 'Dana 님이 채널에서 나갔어요.');
    assert.equal(fn(wrap(nameless)), '채널에서 나갔어요.');
  }
});
