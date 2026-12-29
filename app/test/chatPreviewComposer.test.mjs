// 분할 화면에서 포커스가 없는 칸(ChatPreview)은 실제 대화(Room)와 같은 모습이어야 해요: 칸을 눌러 실제 대화가 되어도 흔들리지 않게.
// 입력칸은 실제 입력칸과 같은 틀(ComposerShell: composer-wrap > composer > textarea.composer-input + composer-row + send)이고, 예전 점선 안내 상자는 없어요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-preview-composer-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, [
  `export { I18nProvider } from ${JSON.stringify(src('lib/i18n.jsx'))};`,
  `export { ComposerShell } from ${JSON.stringify(src('components/Composer.jsx'))};`,
  `export { default as ChatPreview } from ${JSON.stringify(src('components/ChatPreview.jsx'))};`,
  `export { EmptyRoom } from ${JSON.stringify(src('components/Room.jsx'))};`,
  `export { setLocale } from ${JSON.stringify(new URL('../core/i18n/index.mjs', import.meta.url).pathname)};`,
].join('\n'));
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const m = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');
const draw = (locale, props) => {
  m.setLocale(locale);
  try { return renderToStaticMarkup(React.createElement(m.I18nProvider, { locale }, React.createElement(m.ComposerShell, props))); } finally { m.setLocale('ko'); }
};

test('미리보기 입력칸: 실제 입력칸과 같은 틀·안내 글·도구 줄·보내기 단추, 누를 수 없음', () => {
  const html = draw('ko', { draftKey: 'k1', botChip: React.createElement('span', { className: 'bot-chip-slot' }) });
  assert.match(html, /^<div class="composer-wrap" inert="" aria-hidden="true" data-composer-shell="">/);
  assert.match(html, /<div class="composer"><textarea rows="1" class="composer-input" readOnly="" tabindex="-1" placeholder="메시지 입력" style="field-sizing:content;min-height:36px;max-height:200px">/);
  assert.match(html, /<div class="composer-row">.*class="tool-btn icon composer-plus".*<span class="grow"><\/span><span class="bot-chip-slot"><\/span>.*<button type="button" class="send" tabindex="-1"/);
  assert.doesNotMatch(html, /dashed|chat-preview-composer/);
  assert.doesNotMatch(draw('en', {}), /[가-힣]/);
});

test('미리보기 입력칸: 이 Mac 의 초안을 그대로 보이고 보내기 단추도 실제처럼 켜짐', () => {
  localStorage.setItem('draft-x', '쓰던 글');
  const html = draw('ko', { draftKey: 'draft-x' });
  assert.match(html, />쓰던 글<\/textarea>/);
  assert.match(html, /class="send ready"/);
  assert.match(draw('ko', { draftKey: 'draft-x', connected: false }), /class="send ready queued"/);
});

test('미리보기의 질문 카드: 이 Mac 에만 적힌 실패·확인을 기다리는 답·차례도 실제 대화와 같게 보여요(F9)', () => {
  const at = new Date().toISOString();
  const member = { userId: 1, name: '윤답변', ai: 'claude', aiStatus: 'online', aiFromId: 0 };
  const snap = { room: { id: 7, title: '방' }, members: [member, { userId: 2, name: '김질문', ai: 'none' }], me: member, pins: [], tasks: [],
    messages: [{ id: 10, kind: 'question', authorId: 2, authorName: '김질문', targetUserId: 1, targetName: '윤답변', createdAt: at, body: '언제 배포하나요?', meta: {} }] };
  const show = (props, more = {}) => renderToStaticMarkup(React.createElement(m.I18nProvider, { locale: 'ko' }, React.createElement(m.ChatPreview, { snap: { ...snap, ...more }, user: { id: 1, name: '윤답변' }, title: '방', local: { roomId: 7, agentAi: 'claude' }, ...props })));
  assert.doesNotMatch(show({}), /조사하지 못했어요/);
  const failed = show({ askMarks: { failedQuestions: new Set([10]), pendingQuestions: new Set() } });
  assert.match(failed, /내 에이전트가 조사하지 못했어요\./);
  assert.match(failed, /다시 조사/);
  assert.match(show({ askMarks: { failedQuestions: new Set(), pendingQuestions: new Set([10]) } }), /q-state my-draft/);
  assert.match(show({ local: { roomId: 7, queuedQuestions: [10] } }), /q-state queued/);
});

test('글이 없는 채널: 초점이 없는 칸도 실제 대화와 같은 그림·안내·[초대하기]를 그려 칸을 오갈 때 글자가 움직이지 않아요(S2A 6b-11)', () => {
  const me = { userId: 1, name: '윤답변', ai: 'claude', aiStatus: 'online', aiFromId: 0 };
  const snap = { room: { id: 7, title: '방' }, members: [me], me, pins: [], tasks: [], messages: [] };
  const html = (el) => renderToStaticMarkup(React.createElement(m.I18nProvider, { locale: 'ko' }, el));
  const empty = (s) => html(React.createElement(m.EmptyRoom, { snap: s, onInvite() {} }));
  const preview = (s) => html(React.createElement(m.ChatPreview, { snap: s, user: { id: 1, name: '윤답변' }, title: '방', local: { roomId: 7, agentAi: 'claude' } }));
  assert.match(empty(snap), /<svg.*<button type="button" class="btn">/);
  for (const s of [snap, { ...snap, room: { ...snap.room, dm: { userId: 2, name: '김질문' } } }, { ...snap, room: { ...snap.room, archived: true } }]) assert.ok(preview(s).includes(empty(s)), JSON.stringify(s.room));
  // 실제 대화의 입력칸 위에는 아직 빈 알림 줄(GameTurnBar)이 있어요. 그 줄이 간격 8px 을 차지하면 칸을 오갈 때마다 글이 움직여요
  assert.match(read('src/components/GameTurnBar.jsx'), /<div role="status">/);
  assert.match(read('src/styles.css'), /\.dock > \[role="status"\]:empty \{ position: absolute; \}/);
});

test('실제 입력칸과 미리보기 입력칸은 같은 클래스·높이 규칙을 써요', () => {
  const composer = read('src/components/Composer.jsx');
  const live = composer.slice(0, composer.indexOf('export function ComposerShell'));
  const shell = composer.slice(composer.indexOf('export function ComposerShell'));
  for (const cls of ['className="composer-wrap"', 'className={`composer-row${chipClass(folded)}`} ref={toolRow}', 'className="tool-sep"', 'className="grow"']) {
    assert.ok(live.includes(cls) && shell.includes(cls), cls);
  }
  assert.match(live, /className="composer-input"[^\n]*list min=\{36\} max=\{200\}/);
  assert.match(shell, /className="composer-input" readOnly tabIndex=\{-1\} list min=\{36\} max=\{200\} placeholder=\{t\('composer\.ph\.message'\)\}/);
  assert.match(live, /className=\{`send\$\{sendable \? ' ready' : ''\}/);
  assert.match(shell, /className=\{`send\$\{ready \? ' ready' : ''\}/);
});

test('미리보기 칸은 같은 입력칸·상태 줄 자리·공지 줄·진행 줄을 그리고, 점선 안내 상자와 그 글은 없어요', () => {
  const preview = read('src/components/ChatPreview.jsx');
  assert.match(preview, /import \{ ComposerShell \} from '\.\/Composer\.jsx';/);
  assert.match(preview, /<div className="dock">\n\s*<div className="status-line" aria-hidden="true" \/>/);
  assert.match(preview, /\{canPost && <ComposerShell draftKey=\{draftKey\} connected=\{online !== null\} botChip=\{botChip\} \/>\}/);
  assert.match(preview, /<NoticeBar list=\{notices\}/);
  assert.match(preview, /<FlowBar line=\{flowLine\}/);
  assert.match(preview, /buildItems\(messages, marker,/);
  assert.match(preview, /scrollPlan\(view, \{ marker, hasLine: !!line, hasAnchor: !!anchor \}\)/);
  for (const f of ['src/components/ChatPreview.jsx', 'src/chatDesk.css', 'src/shell.css']) assert.doesNotMatch(read(f), /chat-preview-composer|chat\.preview\.tap/, f);
  for (const lang of ['ko', 'en']) assert.doesNotMatch(read(`core/i18n/${lang}/chat.mjs`), /^\s+tap: /m, lang);
  // 실제 대화와 머리 줄 간격이 달라지던 미리보기 전용 규칙도 없어요
  assert.doesNotMatch(read('src/shell.css') + read('src/chatDesk.css'), /\.chat-preview \.room-heading \{/);
});

test('입력칸 자리를 누르면 칸이 실제 대화가 된 뒤 실제 입력칸이 커서를 받아요', () => {
  const desk = read('src/components/ChatDesk.jsx');
  assert.match(desk, /const toInput = !focused && onShell\(e\);\n[^\n]*pressThrough\([^\n]*\n\s*focusPane\(pid\);\n\s*if \(toInput && !pressed\) \{ e\.preventDefault\(\); caretInto\(index\); \}/);
  assert.match(desk, /if \(input && !input\.closest\('\[data-composer-shell\]'\)\) \{\n(?:\s*input\.setSelectionRange[^\n]*\n)?\s*focusOrWait\(input, topModal\(\), \{ preventScroll: true \}\);/);
  assert.match(desk, /\{\.\.\.\(previewChat\?\.\(pane\.active\) \|\| \{\}\)\}/);
  assert.match(read('src/App.jsx'), /previewChat=\{previewChat\}/);
});
