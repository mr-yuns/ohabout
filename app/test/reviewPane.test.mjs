// 변경 사항 창(PR 3): 이번 차례 파일·줄 의견 글(ko·en)·창 열림과 의견 기억(lib/review.js), 단축키(⌘⌥B),
// 그리고 그린 모양(ko·en): 두 파일과 묶음, 묶음 동작, 줄 의견과 모음 줄, git 이 아닐 때, 기준 브랜치, 바뀐 파일 카드의 [검토].
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { updateTranslator } from '../electron/ai/acp.mjs';
import { finalParts, liveFeed } from '../electron/ai/feed.mjs';
import { sessionKey, SESSION_SHORTCUTS } from '../src/lib/sessionKeys.js';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-review-pane-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, [
  `export { I18nProvider } from ${JSON.stringify(src('lib/i18n.jsx'))};`,
  `export { default as ReviewPane } from ${JSON.stringify(src('components/ReviewPane.jsx'))};`,
  `export { ChangedFiles, ReviewOpen, DiffText } from ${JSON.stringify(src('components/AiParts.jsx'))};`,
  `export * from ${JSON.stringify(src('lib/review.js'))};`,
  `export { setLocale, t } from ${JSON.stringify(new URL('../core/i18n/index.mjs', import.meta.url).pathname)};`,
].join('\n'));
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
const m = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');
const draw = (locale, node) => {
  m.setLocale(locale);
  try { return renderToStaticMarkup(React.createElement(m.I18nProvider, { locale }, node)); } finally { m.setLocale('ko'); }
};
const tIn = (locale) => { m.setLocale(locale); const fn = (k, p) => m.t(k, p); return fn; };

const diffPart = (id, file, diff, extra = {}) => ({ id, kind: 'diff', status: 'done', path: `/w/${file}`, file, added: 1, removed: 1, diff, ...extra });

// ---------- 순수 계산

test('turnFiles: 마지막 차례(진행이 있으면 그것)의 고친 파일과 폴더 견줌, 내 말 앞 차례는 보지 않음, ACP 차례도 같은 모양', () => {
  const entries = [
    { type: 'me', text: 'a' },
    { type: 'ai', parts: [diffPart('e1', 'old.js', '+x')] },
    { type: 'me', text: 'b' },
    { type: 'ai', parts: [diffPart('e2', 'src/cart.js', '-a\n+b'), diffPart('e3', 'src/cart.js', '+c')], changed: [{ id: 'scan:1', kind: 'diff', status: 'done', path: '/w/build.sh', file: 'build.sh', added: 2, removed: 0, diff: '+1\n+2' }] },
  ];
  const files = m.turnFiles(entries);
  assert.deepEqual(files.map((f) => [f.path, f.file, f.added]), [['/w/src/cart.js', 'src/cart.js', 2], ['/w/build.sh', 'build.sh', 2]]);
  assert.deepEqual(m.turnFiles([...entries, { type: 'me', text: 'c' }]), [], '새 요청 뒤에는 이번 차례 파일이 아직 없음');
  assert.deepEqual(m.turnFiles(entries, { parts: [diffPart('l1', 'live.js', '+l')] }).map((f) => f.file), ['live.js']);
  // ACP(Kiro 의 실제 갱신)로 만든 차례
  const feed = liveFeed();
  const tr = updateTranslator(feed, { cwd: '/WORK' });
  for (const u of JSON.parse(fs.readFileSync(new URL('./fixtures/acp-kiro-tools.json', import.meta.url), 'utf8'))) tr(u);
  const acp = m.turnFiles([{ type: 'me', text: 'x' }, { type: 'ai', text: '다 고쳤어요.', parts: finalParts(feed.parts(), '다 고쳤어요.') }]);
  assert.equal(acp.length, 1);
  assert.equal(acp[0].path, '/WORK/notes.txt');
  assert.match(acp[0].diff, /LINE TWO/);
});

test('reviewRequestText: 첫 줄 안내 + "- 경로:줄 — 의견", 지운 줄·여러 폴더·줄바꿈 (ko·en)', () => {
  const comments = [
    { folder: 0, folderName: 'shop', path: 'src/cart.js', line: 12, side: 'new', text: '수량이 0이면\n  건너뛰어 주세요' },
    { folder: 1, folderName: 'api', path: 'a.js', line: 3, side: 'old', text: '이 줄은 남겨 주세요' },
  ];
  try {
    assert.equal(m.reviewRequestText(comments, tIn('ko')), '다음 의견대로 고쳐 주세요:\n- src/cart.js:12 — 수량이 0이면 건너뛰어 주세요\n- a.js:3(지운 줄) — 이 줄은 남겨 주세요');
    assert.equal(m.reviewRequestText(comments, tIn('ko'), { folders: 2 }).split('\n')[1], '- shop/src/cart.js:12 — 수량이 0이면 건너뛰어 주세요');
    assert.equal(m.reviewRequestText(comments, tIn('en')), 'Please make these changes:\n- src/cart.js:12 — 수량이 0이면 건너뛰어 주세요\n- a.js:3 (removed line) — 이 줄은 남겨 주세요');
  } finally { m.setLocale('ko'); }
});

test('창 열림·⌘⌥B·줄 의견 기억: 범위마다, 닫아도 의견은 남고 보내거나 지울 때까지', () => {
  assert.equal(m.reviewPaneOpen('s1'), null);
  m.openReviewPane('s1', { scope: 'turn', files: [{ path: '/w/a.js' }] });
  assert.equal(m.reviewPaneOpen('s1').scope, 'turn');
  m.openReviewPane('s1', { scope: 'nope' });
  assert.equal(m.reviewPaneOpen('s1').scope, 'uncommitted', '모르는 범위는 기본으로');
  m.toggleReviewPane('s1');
  assert.equal(m.reviewPaneOpen('s1'), null);
  m.toggleReviewPane('s1');
  assert.ok(m.reviewPaneOpen('s1'));
  m.closeReviewPane('s1');
  m.openReviewPane('', {});
  assert.equal(m.reviewPaneOpen(''), null);
  m.addReviewComment('s1', { folder: 0, path: 'a.js', line: 1, side: 'new', text: 'x' });
  m.addReviewComment('s2', { folder: 0, path: 'b.js', line: 2, side: 'new', text: 'y' });
  assert.equal(m.reviewComments('s1').length, 1);
  assert.equal(m.reviewComments('s2')[0].path, 'b.js');
  m.removeReviewComment('s1', m.reviewComments('s1')[0].id);
  assert.deepEqual(m.reviewComments('s1'), []);
  m.setReviewComments('s2', []);
  assert.deepEqual(m.reviewComments('s2'), []);
  // 너비는 이 Mac 에 기억(범위 밖이면 기본)
  const box = new Map();
  const storage = { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => box.set(k, v) };
  assert.equal(m.readReviewWidth(storage), m.REVIEW_W.def);
  m.writeReviewWidth(storage, 640.4);
  assert.equal(m.readReviewWidth(storage), 640);
  storage.setItem('review.paneWidth', '20');
  assert.equal(m.readReviewWidth(storage), m.REVIEW_W.def);
  assert.equal(m.clampReviewWidth(5000), m.REVIEW_W.max);
  // ⌘⌥B 는 작업대 단축키 지도와 목록에 있고, ⌘⌥ 방향키·⌘⌥T 와 겹치지 않음
  assert.equal(sessionKey({ code: 'KeyB', metaKey: true, altKey: true }), 'review');
  assert.equal(sessionKey({ code: 'KeyB', metaKey: true, altKey: true, shiftKey: true }), null);
  assert.equal(sessionKey({ code: 'KeyT', metaKey: true, altKey: true }), 'shell');
  assert.ok(SESSION_SHORTCUTS.some(([k, label]) => k === '⌘⌥B' && label === '변경 사항 창 열기·닫기'));
  assert.equal(m.splitPath('src/deep/a.js').name, 'a.js');
  assert.deepEqual(m.fileBadges({ status: 'untracked', binary: true }), ['added', 'binary']);
  // 파일 줄의 동작 차례: 좁은 칸에서는 첫 동작만 보이고 나머지는 ⋯ 메뉴
  const all = m.REVIEW_CAN.uncommitted;
  assert.deepEqual(m.fileActions({ unstaged: true, staged: true, status: 'modified' }, all, true), ['stage', 'unstage', 'revert', 'open']);
  assert.deepEqual(m.fileActions({ unstaged: false, staged: true, status: 'modified' }, all, true), ['unstage', 'revert', 'open']);
  assert.deepEqual(m.fileActions({ unstaged: true, status: 'deleted' }, all, true), ['stage', 'revert'], '삭제된 파일은 열 수 없음');
  assert.deepEqual(m.fileActions({ staged: true, status: 'modified' }, m.REVIEW_CAN.staged, false), ['unstage']);
  assert.deepEqual(m.fileActions({ unstaged: true, status: 'modified' }, m.REVIEW_CAN.branch, true), ['open']);
});

// ---------- 그린 모양

const hunk = (header, lines, hash) => ({ header, lines, hash, oldStart: 1, oldLines: 1, newStart: 1, newLines: 1 });
const files = [
  { path: 'src/cart.js', status: 'modified', added: 2, removed: 1, staged: false, unstaged: true },
  { path: 'src/cart.test.js', status: 'untracked', added: 3, removed: 0, staged: false, unstaged: true },
];
const folders = [{ name: 'real-shop', path: '/w/real-shop' }];
const data = { folders, groups: [{ folder: 0, name: 'real-shop', path: '/w/real-shop', res: { git: true, branch: 'fix/cart-total', head: true, scope: 'uncommitted', files, added: 5, removed: 1, more: 0 } }] };
const diffs = [
  ['0:src/cart.js', { path: 'src/cart.js', status: 'modified', parts: [
    { part: 'staged', hunks: [hunk('@@ -1,2 +1,2 @@ export function total', [' a', '-b', '+B'], 'aaaaaaaaaaaaaaaa')] },
    { part: 'unstaged', hunks: [hunk('@@ -10,3 +10,4 @@ export function total(lines) {', ['   const s = 0;', '-  return lines.reduce((s, l) => s + l.price, 0);', '+  return lines.reduce((s, l) => s + l.price * l.qty, 0);', '+  // qty'], 'bbbbbbbbbbbbbbbb')] },
  ] }],
  ['0:src/cart.test.js', { path: 'src/cart.test.js', status: 'untracked', parts: [{ part: 'untracked', hunks: [hunk('@@ -0,0 +1,3 @@', ['+test("qty", () => {', '+  expect(1).toBe(1);', '+});'], 'cccccccccccccccc')] }] }],
];
const pane = (locale, props = {}) => draw(locale, React.createElement(m.ReviewPane, {
  api: { key: 'shot', reviewList() {}, reviewDiff() {}, reviewAct() {}, chat() {} }, scopeKey: props.scopeKey || 'render', entries: [], live: null, mode: 'dock', onClose() {}, onToast() {},
  initial: { scope: 'uncommitted', data, open: ['0:src/cart.js', '0:src/cart.test.js'], diffs }, ...props,
}));

test('창(ko): 머리·범위 네 칸·두 파일·스테이징 두 묶음·묶음 동작·새 파일은 묶음 동작 없음', () => {
  const html = pane('ko');
  assert.match(html, /<aside class="review review-dock" aria-label="변경 사항"/);
  assert.match(html, /<h2>변경 사항<\/h2>/);
  assert.match(html, /파일 2개/);
  for (const label of ['커밋하지 않은 변경', '스테이징됨', '이번 차례', '기준 브랜치와 비교']) assert.ok(html.includes(`>${label}</button>`), label);
  assert.match(html, /role="radio" aria-checked="true"[^>]*>커밋하지 않은 변경</);
  assert.ok(html.includes('>모두 스테이지<') && html.includes('>모두 되돌리기<'));
  assert.equal((html.match(/class="review-file open"/g) || []).length, 2);
  assert.match(html, /<span class="review-dir">src\/<\/span><b>cart\.js<\/b>/);
  assert.ok(html.includes('class="review-badge added">새 파일<'));
  assert.ok(html.includes('class="review-part-label">스테이징됨<') && html.includes('class="review-part-label">스테이징 안 됨<'));
  // 묶음 동작: 스테이징됨 → [스테이지 취소], 스테이징 안 됨 → [스테이지][되돌리기], 새 파일 → 없음
  const hunks = html.split('class="review-hunk"').slice(1);
  assert.equal(hunks.length, 3);
  assert.match(hunks[0], />스테이지 취소</);
  assert.ok(hunks[1].includes('>스테이지<') && hunks[1].includes('>되돌리기<'));
  assert.doesNotMatch(hunks[2].split('class="diff-view')[0], /스테이지|되돌리기/);
  assert.ok(html.includes('class="review-hunk-ctx mono">export function total(lines) {<'));
  // 줄 번호 있는 diff 와 줄마다 의견 + 단추
  assert.match(html, /class="code-block part-pre diff-view selectable numbered commentable"/);
  assert.ok((html.match(/class="diff-note-add" aria-label="이 줄에 의견 달기"/g) || []).length >= 8);
  assert.doesNotMatch(html, /review-tray/, '의견이 없으면 모음 줄 없음');
  assert.match(html, /role="separator"/, '크기를 바꾸는 경계');
});

test('창(en)과 줄 의견: 줄 아래 의견, 모음 줄 "의견 N개 · 보내기", 스테이징됨 범위는 스테이지 취소만', () => {
  m.addReviewComment('render-c', { folder: 0, folderName: 'real-shop', path: 'src/cart.js', line: 11, side: 'new', text: 'Use Number(qty) here' });
  m.addReviewComment('render-c', { folder: 0, folderName: 'real-shop', path: 'src/cart.js', line: 11, side: 'old', text: 'keep' });
  const en = pane('en', { scopeKey: 'render-c' });
  assert.match(en, /aria-label="Changes"/);
  for (const label of ['Uncommitted', 'Staged', 'This turn', 'Base branch', 'Stage all', 'Revert all']) assert.ok(en.includes(`>${label}<`), label);
  assert.ok(en.includes('>2 files<'));
  assert.equal((en.match(/class="review-note"/g) || []).length, 2);
  assert.ok(en.includes('Use Number(qty) here'));
  assert.match(en, /class="review-tray" role="region" aria-label="Comments to send"/);
  assert.ok(en.includes('>2 comments<') && en.includes('>Send<') && en.includes('>Clear all<'));
  const ko = pane('ko', { scopeKey: 'render-c' });
  assert.ok(ko.includes('>의견 2개<') && ko.includes('>보내기<'));
  m.setReviewComments('render-c', []);
  // 스테이징됨 범위: 모두 스테이지 취소만, 되돌리기 없음
  const stagedData = { ...data, groups: [{ ...data.groups[0], res: { ...data.groups[0].res, scope: 'staged', files: [{ ...files[0], staged: true, unstaged: false }] } }] };
  const staged = draw('ko', React.createElement(m.ReviewPane, { api: { reviewList() {}, reviewDiff() {}, reviewAct() {} }, scopeKey: 'render-s', mode: 'overlay', entries: [], onClose() {}, initial: { scope: 'staged', data: stagedData, open: [], diffs: [] } }));
  assert.match(staged, /class="review review-overlay"/);
  assert.ok(staged.includes('>모두 스테이지 취소<'));
  assert.doesNotMatch(staged, /되돌리기/);
});

test('git 이 아닐 때·기준 브랜치·폴더 여럿·시트: 안내와 이번 차례 목록(보기만), 기준 브랜치 고르기, 폴더 고르기 (ko·en)', () => {
  const entries = [{ type: 'me', text: 'x' }, { type: 'ai', parts: [diffPart('e1', 'notes.txt', '@@ -1,2 +1,2 @@\n line1\n-line2\n+LINE TWO')] }];
  const plain = { folders, groups: [{ folder: 0, name: 'real-shop', path: '/w/real-shop', res: { git: false } }] };
  const ko = draw('ko', React.createElement(m.ReviewPane, { api: {}, scopeKey: 'render-n', entries, mode: 'sheet', onClose() {}, initial: { scope: 'uncommitted', data: plain } }));
  assert.match(ko, /class="review review-sheet"/);
  assert.ok(ko.includes('git 저장소가 아니라 변경을 비교할 수 없어요.'));
  assert.ok(ko.includes('이번 차례에 바뀐 파일만 보여 줘요.'));
  assert.match(ko, /<b>notes\.txt<\/b>/);
  assert.ok(ko.includes('LINE TWO'));
  assert.doesNotMatch(ko, />되돌리기<|>스테이지</, '보기만');
  assert.doesNotMatch(ko, /role="separator"/, '시트는 너비 경계 없음');
  const en = draw('en', React.createElement(m.ReviewPane, { api: {}, scopeKey: 'render-n', entries, mode: 'sheet', onClose() {}, initial: { scope: 'uncommitted', data: plain } }));
  assert.ok(en.includes('This isn’t a git repository, so changes can’t be compared.'));
  // 기준 브랜치와 비교: 고르기 칸과 "보기만" 안내, 동작 없음
  const branch = { folders, groups: [{ folder: 0, name: 'real-shop', path: '/w/real-shop', res: { git: true, scope: 'branch', base: 'main', bases: ['main', 'origin/main'], files: [files[0]], added: 2, removed: 1, more: 0 } }] };
  const b = draw('ko', React.createElement(m.ReviewPane, { api: {}, scopeKey: 'render-b', entries: [], onClose() {}, initial: { scope: 'branch', data: branch } }));
  assert.ok(b.includes('기준 브랜치와 비교는 보기만 해요.'));
  assert.match(b, /aria-label="기준 브랜치"/);
  assert.doesNotMatch(b, />되돌리기<|>모두 스테이지</);
  // 폴더 여럿: 폴더 고르기 칸
  const two = { folders: [...folders, { name: 'api', path: '/w/api' }], groups: data.groups };
  const f = draw('ko', React.createElement(m.ReviewPane, { api: {}, scopeKey: 'render-f', entries: [], onClose() {}, initial: { scope: 'uncommitted', data: two } }));
  assert.match(f, /aria-label="폴더"/);
  // 폴더가 없을 때
  const none = draw('ko', React.createElement(m.ReviewPane, { api: {}, scopeKey: 'render-x', entries: [], onClose() {}, initial: { scope: 'uncommitted', data: { folders: [], groups: [{ folder: 0, res: { git: false, none: true } }] } } }));
  assert.ok(none.includes('연결된 작업 폴더가 없어요.'));
});

test('바뀐 파일 카드의 [검토]: 창을 열 수 있을 때만 (ko·en)', () => {
  const parts = [diffPart('e1', 'src/cart.js', '-a\n+b')];
  const card = (locale, review) => draw(locale, React.createElement(m.ReviewOpen.Provider, { value: review }, React.createElement(m.ChangedFiles, { parts, changed: [], sid: 's' })));
  assert.match(card('ko', () => {}), /class="link-btn part-open part-review" title="변경 사항 검토">검토</);
  assert.match(card('en', () => {}), />Review</);
  assert.doesNotMatch(card('ko', null), /part-review/);
});

test('보기만 하는 항목(하위 저장소·묶인 폴더·이름을 읽을 수 없는 파일): 표시 하나, 펼치기·동작 없음 (ko·en)', () => {
  const inert = [{ path: 'nested/', status: 'untracked', added: 0, removed: 0, nested: true, staged: false, unstaged: false }, { path: 'build/', status: 'untracked', added: 0, removed: 0, dir: true, staged: false, unstaged: false }, { path: 'x�.txt', status: 'modified', added: 1, removed: 0, unreadable: true, staged: false, unstaged: true }];
  const d = { folders, groups: [{ folder: 0, name: 'real-shop', path: '/w/real-shop', res: { git: true, scope: 'uncommitted', files: inert, added: 1, removed: 0, more: 0 } }] };
  const ko = draw('ko', React.createElement(m.ReviewPane, { api: {}, scopeKey: 'render-i', entries: [], onClose() {}, initial: { scope: 'uncommitted', data: d, open: ['0:nested/'] } }));
  for (const label of ['하위 저장소예요', '폴더', '이름을 읽을 수 없어요']) assert.ok(ko.includes(`>${label}</span>`), label);
  assert.equal((ko.match(/class="review-file-btn"[^>]*disabled=""/g) || []).length, 3);
  assert.doesNotMatch(ko, /review-file-tools|review-file-body/);
  const en = draw('en', React.createElement(m.ReviewPane, { api: {}, scopeKey: 'render-i', entries: [], onClose() {}, initial: { scope: 'uncommitted', data: d } }));
  for (const label of ['Nested repository', 'Folder', 'Name can’t be read']) assert.ok(en.includes(`>${label}</span>`), label);
});
