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

test('창(ko): 머리·범위 네 칸·두 파일·커밋에 담은 것과 아닌 것 두 묶음·묶음 동작·새 파일은 묶음 동작 없음', () => {
  const html = pane('ko');
  assert.match(html, /<aside class="review review-dock" aria-label="바뀐 파일"/);
  assert.match(html, /<h2>바뀐 파일 2개<\/h2>/);
  assert.match(html, /class="review-at">1\/2</, '몇째 파일인지와 앞뒤로 넘기기');
  // '스테이징' 대신 쉬운 말 '담기'(2026-12-23 소유자 확정 20번)
  assert.match(html, /class="review-scope" aria-haspopup="menu" aria-expanded="false" aria-label="무엇과 비교할까요: 커밋하지 않은 것"/, '무엇과 견주는지는 머리의 메뉴 하나');
  const src = fs.readFileSync(new URL('../src/components/ReviewPane.jsx', import.meta.url), 'utf8');
  assert.match(src, /\['turn', 'uncommitted', 'staged', 'branch'\]\.map\(\(x\) => <MenuItem key=\{x\} radio checked=\{scope === x\}/);
  for (const k of ['stageAll', 'unstageAll', 'openAll', 'closeAll', 'revertAll']) assert.match(src, new RegExp(`<MenuItem[^\\n]*t\\('review\\.${k}'\\)`), `⋯ 메뉴: ${k}`);
  assert.equal((html.match(/class="review-file open"/g) || []).length, 2);
  assert.match(html, /<span class="review-path"><b>cart\.js<\/b><small>src<\/small>/, '파일 이름 먼저, 폴더는 옆에 흐리게');
  assert.ok(html.includes('class="review-badge added">새 파일<'));
  assert.ok(html.includes('class="review-part-label">커밋하려고 담은 것<') && html.includes('class="review-part-label">아직 담지 않은 것<'));
  // 묶음 동작: 담은 것 → [빼기], 담지 않은 것 → [담기][되돌리기], 새 파일 → 없음
  const hunks = html.split('class="review-hunk"').slice(1);
  assert.equal(hunks.length, 3);
  assert.match(hunks[0], />빼기</);
  assert.doesNotMatch(hunks[0].split('class="diff-view')[0], />담기</);
  assert.ok(hunks[1].includes('>담기<') && hunks[1].includes('>되돌리기<'));
  assert.doesNotMatch(hunks[2].split('class="diff-view')[0], /담기|빼기|되돌리기/);
  assert.doesNotMatch(html, /스테이/);
  assert.ok(html.includes('class="review-hunk-ctx mono">export function total(lines) {<'));
  // 줄 번호 있는 diff 와 줄마다 의견 + 단추
  assert.match(html, /class="code-block part-pre diff-view selectable numbered commentable"/);
  assert.ok((html.match(/class="diff-note-add" aria-label="이 줄에 의견 달기"/g) || []).length >= 8);
  assert.doesNotMatch(html, /review-tray/, '의견이 없으면 모음 줄 없음');
  assert.match(html, /role="separator"/, '크기를 바꾸는 경계');
});

test('창(en)과 줄 의견: 줄 아래 의견, 모음 줄 "의견 N개 · 보내기", 커밋에 담은 변경 범위는 빼기만', () => {
  m.addReviewComment('render-c', { folder: 0, folderName: 'real-shop', path: 'src/cart.js', line: 11, side: 'new', text: 'Use Number(qty) here' });
  m.addReviewComment('render-c', { folder: 0, folderName: 'real-shop', path: 'src/cart.js', line: 11, side: 'old', text: 'keep' });
  const en = pane('en', { scopeKey: 'render-c' });
  assert.match(en, /aria-label="Changes"/);
  assert.match(en, /aria-label="Compare: Uncommitted"/);
  assert.ok(en.includes('<h2>2 changed files</h2>'));
  assert.equal((en.match(/class="review-note"/g) || []).length, 2);
  assert.ok(en.includes('Use Number(qty) here'));
  assert.match(en, /class="review-tray" role="region" aria-label="Comments to send"/);
  assert.ok(en.includes('>2 comments<') && en.includes('>Send<') && en.includes('>Clear all<'));
  const ko = pane('ko', { scopeKey: 'render-c' });
  assert.ok(ko.includes('>의견 2개<') && ko.includes('>보내기<'));
  m.setReviewComments('render-c', []);
  // 커밋에 담은 변경 범위: 모두 빼기만, 되돌리기 없음
  const stagedData = { ...data, groups: [{ ...data.groups[0], res: { ...data.groups[0].res, scope: 'staged', files: [{ ...files[0], staged: true, unstaged: false }] } }] };
  const staged = draw('ko', React.createElement(m.ReviewPane, { api: { reviewList() {}, reviewDiff() {}, reviewAct() {} }, scopeKey: 'render-s', mode: 'overlay', entries: [], onClose() {}, initial: { scope: 'staged', data: stagedData, open: [], diffs: [] } }));
  assert.match(staged, /class="review review-overlay"/);
  assert.doesNotMatch(staged, /되돌리기/);
});

test('git 이 아닐 때·기준 브랜치·폴더 여럿·시트: 안내와 이번 차례 목록(보기만), 기준 브랜치 고르기, 폴더 고르기 (ko·en)', () => {
  const entries = [{ type: 'me', text: 'x' }, { type: 'ai', parts: [diffPart('e1', 'notes.txt', '@@ -1,2 +1,2 @@\n line1\n-line2\n+LINE TWO')] }];
  const plain = { folders, groups: [{ folder: 0, name: 'real-shop', path: '/w/real-shop', res: { git: false } }] };
  const ko = draw('ko', React.createElement(m.ReviewPane, { api: {}, scopeKey: 'render-n', entries, mode: 'sheet', onClose() {}, initial: { scope: 'uncommitted', data: plain } }));
  assert.match(ko, /class="review review-sheet"/);
  assert.equal(ko.match(/class="review-hint/g)?.length, 1, '안내는 한 줄만(D-24)');
  assert.ok(ko.includes('git 저장소가 아니라 이번 차례에 바뀐 파일만 보여요.'));
  assert.match(ko, /<b>notes\.txt<\/b>/);
  assert.ok(ko.includes('LINE TWO'));
  assert.doesNotMatch(ko, />되돌리기<|>담기</, '보기만');
  assert.doesNotMatch(ko, /role="separator"/, '시트는 너비 경계 없음');
  const en = draw('en', React.createElement(m.ReviewPane, { api: {}, scopeKey: 'render-n', entries, mode: 'sheet', onClose() {}, initial: { scope: 'uncommitted', data: plain } }));
  assert.ok(en.includes('This isn’t a git repository, so only files changed in this turn show.'));
  const noTurn = draw('ko', React.createElement(m.ReviewPane, { api: {}, scopeKey: 'render-n0', entries: [], mode: 'sheet', onClose() {}, initial: { scope: 'uncommitted', data: plain } }));
  assert.ok(noTurn.includes('git 저장소가 아니라 변경을 비교할 수 없어요'));
  // 기준 브랜치와 비교: 고르기 칸만 있고 동작 단추가 없어요("보기만 할 수 있어요" 같은 안내는 두지 않아요, D-24)
  const branch = { folders, groups: [{ folder: 0, name: 'real-shop', path: '/w/real-shop', res: { git: true, scope: 'branch', base: 'main', bases: ['main', 'origin/main'], files: [files[0]], added: 2, removed: 1, more: 0 } }] };
  const b = draw('ko', React.createElement(m.ReviewPane, { api: {}, scopeKey: 'render-b', entries: [], onClose() {}, initial: { scope: 'branch', data: branch } }));
  assert.doesNotMatch(b, /class="review-hint/);
  assert.match(b, /class="review-scope"[^>]*><span>main 브랜치와 비교</);
  assert.doesNotMatch(b, />되돌리기<|>모두 스테이지</);
  // 폴더 여럿: 지금 폴더 이름이 머리에 보이고 같은 메뉴에서 골라요
  const two = { folders: [...folders, { name: 'api', path: '/w/api' }], groups: data.groups };
  const f = draw('ko', React.createElement(m.ReviewPane, { api: {}, scopeKey: 'render-f', entries: [], onClose() {}, initial: { scope: 'uncommitted', data: two } }));
  assert.match(f, /aria-label="무엇과 비교할까요: real-shop · 커밋하지 않은 것"/);
  // 폴더가 없을 때
  const none = draw('ko', React.createElement(m.ReviewPane, { api: {}, scopeKey: 'render-x', entries: [], onClose() {}, initial: { scope: 'uncommitted', data: { folders: [], groups: [{ folder: 0, res: { git: false, none: true } }] } } }));
  assert.ok(none.includes('연결된 작업 폴더가 없어요'));
});

test('바뀐 파일 카드의 [변경 보기]: 창을 열 수 있을 때만 (ko·en)', () => {
  const parts = [diffPart('e1', 'src/cart.js', '-a\n+b')];
  const card = (locale, review) => draw(locale, React.createElement(m.ReviewOpen.Provider, { value: review }, React.createElement(m.ChangedFiles, { parts, changed: [], sid: 's' })));
  assert.match(card('ko', () => {}), /<b>바뀐 파일 1개<\/b><button type="button" class="link-btn part-review">변경 보기</);
  assert.match(card('en', () => {}), />View changes</);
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

test('앞뒤 파일로 넘어가기와 다 본 표시: J·K 는 글을 쓰는 칸과 다른 칸에서는 안 먹고, 다 본 파일은 접히며 다시 바뀌면 풀림', () => {
  const src = fs.readFileSync(new URL('../src/components/ReviewPane.jsx', import.meta.url), 'utf8');
  assert.match(src, /e\.isComposing \|\| e\.metaKey \|\| e\.ctrlKey \|\| e\.altKey \|\| !\['KeyJ', 'KeyK'\]\.includes\(e\.code\)/, '한글 자판에서도 자리로 앎');
  assert.match(src, /stepsFiles\(e\.target, box\.current\)/);
  assert.match(src, /goRef\.current = escActive \? go : null;/, '나눈 칸에서는 지금 쓰는 칸만');
  const f = { path: 'a', added: 2, removed: 1, status: 'untracked', mark: 'one' };
  assert.equal(m.seenMark(f), m.seenMark({ ...f, status: 'added', sig: 'x' }), '담기만 하면 그대로');
  assert.notEqual(m.seenMark(f), m.seenMark({ ...f, mark: 'two' }), '줄 수가 같아도 내용이 바뀌면 풀림');
  // 다 본 파일은 그 범위를 다시 열어도 남음
  const key = '0:src/cart.js';
  assert.match(src, /seenBy\.set\(scopeKey, next\);/);
  const html = pane('ko');
  assert.match(html, new RegExp(`data-file="${key}"`));
});

// ---------- 쓰던 의견과 보이던 내용 지키기(MA5c-02·PF-04)

const box = () => { const map = new Map(); return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: (k) => map.delete(k) }; };
const at = (line, over = {}) => ({ folder: 0, folderName: '', path: 'src/cart.js', line, side: 'new', ...over });

test('쓰던 줄 의견: 다른 줄을 눌러도 글이 있으면 남고, 앱을 다시 켜도(저장한 자리에서) 단 의견과 함께 돌아옴', () => {
  const storage = box();
  m.keepReview('k1', 'draft:a:1:solo:x:ai:review', storage);
  m.openReviewDraft('k1', at(10));
  m.openReviewDraft('k1', at(11));
  assert.deepEqual(m.reviewDrafts('k1').map((d) => d.line), [11], '아무것도 쓰지 않은 칸은 닫힘');
  assert.equal(storage.map.size, 0);
  m.writeReviewDraft('k1', m.reviewLineKey(at(11)), '단위 확인');
  m.openReviewDraft('k1', at(12));
  m.openReviewDraft('k1', at(11));
  assert.deepEqual(m.reviewDrafts('k1').map((d) => [d.line, d.text]), [[11, '단위 확인']], '쓰던 줄을 다시 눌러도 글이 그대로');
  m.addReviewComment('k1', { ...at(3), text: '이름' });
  m.clearReviewNotes(); // 앱을 끔(메모리가 빔)
  assert.deepEqual([m.reviewComments('k1').length, m.reviewDrafts('k1').length], [0, 0]);
  m.keepReview('k1', 'draft:a:1:solo:x:ai:review', storage);
  assert.deepEqual([m.reviewComments('k1')[0].text, m.reviewDrafts('k1')[0].text], ['이름', '단위 확인']);
  // 다른 계정의 자리로 바뀌면 앞 사람의 의견이 보이지 않음
  m.keepReview('k1', 'draft:a:2:solo:x:ai:review', storage);
  assert.deepEqual([m.reviewComments('k1').length, m.reviewDrafts('k1').length], [0, 0]);
  m.keepReview('k1', 'draft:a:1:solo:x:ai:review', storage);
  m.closeReviewDraft('k1', m.reviewLineKey(at(11)));
  m.setReviewComments('k1', []);
  assert.equal(storage.map.size, 0, '모두 보내거나 지우면 남기지 않음');
  // 깨진 저장값은 버림
  storage.setItem('draft:a:1:7:ai:review', '{"comments":[{"path":3}],"drafts":"x"}');
  m.keepReview('k7', 'draft:a:1:7:ai:review', storage);
  assert.deepEqual([m.reviewComments('k7').length, m.reviewDrafts('k7').length], [0, 0]);
});

test('쓰던 의견 그리기: 그 줄 아래 쓰던 글이 든 칸, 그 줄이 화면에 없으면 맨 위에 경로·줄과 함께, 접은 파일이면 넣지 않음 (ko·en)', () => {
  assert.equal(m.diffHasLine(diffs[0][1], 'new', 11), true);
  assert.equal(m.diffHasLine(diffs[0][1], 'old', 11), true);
  assert.equal(m.diffHasLine(diffs[0][1], 'new', 40), false);
  m.openReviewDraft('drafting', at(11));
  m.writeReviewDraft('drafting', m.reviewLineKey(at(11)), '돌아와도 남는 글');
  let html = pane('ko', { scopeKey: 'drafting' });
  assert.equal(html.match(/돌아와도 남는 글<\/textarea>/g)?.length, 1);
  assert.doesNotMatch(html, /review-away/);
  m.openReviewDraft('drafting', at(40));
  m.writeReviewDraft('drafting', m.reviewLineKey(at(40)), '사라진 줄의 글');
  html = pane('ko', { scopeKey: 'drafting' });
  assert.match(html, /review-away"><div class="review-note-edit"><span class="review-away-line mono">src\/cart\.js 40번째 줄 의견<\/span><textarea[^>]*>사라진 줄의 글<\/textarea>/);
  assert.match(pane('en', { scopeKey: 'drafting' }), /review-away-line mono">[^<]*src\/cart\.js[^<]*40/);
  html = pane('ko', { scopeKey: 'drafting', initial: { scope: 'uncommitted', data, open: [], diffs: [] } });
  assert.doesNotMatch(html, /textarea/, '접은 파일의 글은 펼치면 보임');
  m.clearReviewNotes();
});

test('git 이 아닌 폴더의 이번 차례 파일: 줄 의견을 열어도 화면이 깨지지 않고 그 줄 아래에 칸이 열림, 그 파일·줄이 사라지면 맨 위에 (ko·en)', () => {
  const turn = (file, diff) => [{ type: 'me', text: 'x' }, { type: 'ai', parts: [diffPart('e1', file, diff)] }];
  const folder = { folders: [{ name: 'w', path: '/w' }], groups: [{ folder: 0, name: 'w', path: '/w', res: { git: false } }] };
  const html = (locale, file = 'src/cart.js', diff = '@@ -4,2 +4,2 @@\n a\n-b\n+c') => draw(locale, React.createElement(m.ReviewPane, { api: {}, scopeKey: 'no-git', entries: turn(file, diff), onClose() {}, initial: { scope: 'turn', data: folder } }));
  const line = { folder: -1, folderName: '', path: 'src/cart.js', line: 5, side: 'new' };
  assert.match(html('ko'), /diff-note-add/);
  assert.doesNotMatch(html('ko'), /textarea/);
  m.openReviewDraft('no-git', line);
  m.writeReviewDraft('no-git', m.reviewLineKey(line), '여기 확인');
  for (const locale of ['ko', 'en']) {
    const here = html(locale);
    assert.equal(here.match(/여기 확인<\/textarea>/g)?.length, 1, locale);
    assert.doesNotMatch(here, /review-away/, locale);
    for (const gone of [html(locale, 'src/other.js'), html(locale, 'src/cart.js', '@@ -40,1 +40,1 @@\n-b\n+c')]) assert.match(gone, /review-away[^]*여기 확인<\/textarea>/, locale);
  }
  m.clearReviewNotes();
});

test('다시 읽기: 창에 돌아와도 보이던 diff 를 비우지 않고, 표식이 그대로인 파일은 다시 읽지 않음', () => {
  const pane = fs.readFileSync(src('components/ReviewPane.jsx'), 'utf8');
  const load = pane.slice(pane.indexOf('const load = useCallback'), pane.indexOf('const toggleFile'));
  assert.doesNotMatch(load.slice(0, load.indexOf('const shown = useRef')), /setDiffs\(new Map\(\)\)/);
  assert.match(load, /const same = quiet && was\.get\(k\)\?\.parts && !was\.get\(k\)\.loading && now\.get\(k\) && sigs\.current\.get\(k\) === now\.get\(k\);/);
  assert.match(load, /last = Date\.now\(\); load\(\{ quiet: true \}\);/);
  for (const file of ['components/AiChat.jsx', 'components/Home.jsx']) assert.match(fs.readFileSync(src(file), 'utf8'), /<ReviewPane [^\n]*storeKey=\{draftKey \? `\$\{draftKey\}:review` : ''\}/);
});

test('펼친 파일: 다른 범위에 다녀와도 떠날 때 그대로이고, 접혀 있어도 쓰던 의견이 있는 파일은 펼쳐짐(쓰던 글이 사라진 것처럼 보이지 않게)', () => {
  const f = (o) => [...m.filesToOpen(o)];
  const all = ['0:a.js', '0:b.js'];
  assert.deepEqual(f({ all, open: new Set(), entered: true, first: true, few: 6 }), all, '처음 연 범위는 모두');
  assert.deepEqual(f({ all, open: new Set(['0:a.js']), entered: true, first: true, few: 1, drafts: ['0:b.js'] }), ['0:a.js', '0:b.js'], '파일이 많으면 펼친 것과 쓰던 것만');
  assert.deepEqual(f({ all: [], open: new Set(all), entered: true, first: true, few: 6 }), [], '담은 것이 없는 범위');
  assert.deepEqual(f({ all, open: new Set(), before: new Set(['0:a.js']), entered: true, few: 6, drafts: ['0:b.js', '0:gone.js'] }), ['0:a.js', '0:b.js'], '돌아오면 떠날 때 그대로 + 쓰던 파일');
  assert.deepEqual(f({ all, open: new Set(['0:a.js']), before: new Set(all), drafts: ['0:b.js'], few: 6 }), ['0:a.js'], '그 자리에서 다시 읽으면 사람이 접은 것은 접힌 채');
  const pane = fs.readFileSync(src('components/ReviewPane.jsx'), 'utf8');
  assert.match(pane, /if \(entered && opened\.current\.at\) openOf\.set\(opened\.current\.at, openRef\.current\);/);
});

test('J·K(정하신 것 69): [변경 보기]를 누른 바로 뒤 초점이 대화의 그 단추에 있어도 들어요. 글 칸·메뉴·다른 칸에서는 듣지 않아요', async () => {
  const { stepsFiles } = await import('../src/lib/review.js');
  const node = (parent, hit = '') => ({ parentElement: parent, closest: (sel) => (hit && sel.includes(hit) ? {} : null), contains(x) { for (let e = x; e; e = e.parentElement) if (e === this) return true; return false; } });
  const view = node(null), box = node(view), link = node(view), row = node(box), other = node(node(null));
  assert.equal(stepsFiles(row, box), true, '바뀐 파일 창 안');
  assert.equal(stepsFiles(link, box), true, '같은 대화의 [변경 보기]');
  assert.equal(stepsFiles(other, box), false, '나눈 화면의 다른 칸·왼쪽 목록');
  assert.equal(stepsFiles(node(view, 'textarea'), box), false, '입력칸');
  assert.equal(stepsFiles(node(box, '[role="menu"]'), box), false, '열린 메뉴(글자로 고르기)');
  assert.equal(stepsFiles(row, null), false);
});

// ---------- 긴 파일과 그림(2026-12-23 총괄 확인)

const bigDiff = (n) => ({ parts: [{ part: 'untracked', hunks: [{ hash: 'h1', header: `@@ -0,0 +1,${n} @@`, lines: Array.from({ length: n }, (_, i) => `+줄 ${i + 1}`) }] }] });
const onePane = (locale, file, diff, extra = {}) => draw(locale, React.createElement(m.ReviewPane, { api: {}, scopeKey: `big-${Math.random()}`, entries: [], onClose() {}, ...extra,
  initial: { scope: 'uncommitted', open: [`0:${file.path}`], diffs: [[`0:${file.path}`, diff]], data: { folders: [{ name: 'w', path: '/w' }], groups: [{ folder: 0, name: 'w', path: '/w', res: { git: true, files: [{ status: 'untracked', added: 1, removed: 0, unstaged: true, ...file }] } }] } } }));

test('긴 파일: 안쪽 스크롤 없이 다 보이고, 아주 긴 파일만 앞부분과 [더 보기]. 의견이 달린 줄은 접지 않음', () => {
  assert.deepEqual([m.rowsToShow(14), m.rowsToShow(400), m.rowsToShow(401), m.rowsToShow(5000, 1300), m.rowsToShow(5000, 300, 2500)], [14, 400, 300, 1300, 2500], '조금 넘는 것은 모두');
  assert.deepEqual(m.splitRows([200, 250, 90], 300), [200, 100, 0], '묶음마다 앞에서부터');
  const rows = (html) => (html.match(/class="diff-row diff-add"/g) || []).length;
  const short = onePane('ko', { path: 'a.md' }, bigDiff(14));
  assert.equal(rows(short), 14);
  assert.doesNotMatch(short, /review-rest/);
  const long = onePane('ko', { path: 'a.md' }, bigDiff(2000));
  assert.equal(rows(long), 300);
  assert.match(long, /class="link-btn review-rest"[^>]*>더 보기 · 1,700줄 남음</);
  // 화면 밖 파일은 그리기를 건너뛰므로(200개를 모두 펼쳐도 굴림이 끊기지 않게) 그리는 줄 수로 높이를 짐작해 둬요
  // 머리 줄까지 통째로 건너뛰어야 칸 폭이 움직이는 동안 안 보이는 머리 줄 200개를 장면마다 다시 놓지 않아요
  assert.match(long, /class="review-file open" data-file="0:a\.md" style="--rows:300;--hunks:1"/);
  const sheet = fs.readFileSync(src('components/review.css'), 'utf8');
  assert.match(sheet, /\.review-file-head \{[^}]*content-visibility: auto; contain-intrinsic-size: auto 32px; overflow-clip-margin: 4px; \}/);
  assert.match(sheet, /\.review-file-body \{[^}]*content-visibility: auto; contain-intrinsic-size: auto calc\(var\(--rows, 2\) \* 1\.55em \+ var\(--hunks, 0\) \* 40px\); overflow-clip-margin: 4px; \}/);
  // 파일 하나에 통째로 걸면 접은 뒤에도 펼쳤을 때 잰 높이가 남아 [모두 접기] 뒤에 빈 자리가 생겨요
  assert.doesNotMatch(sheet, /\.review-file(\.open)? \{[^}]*(content-visibility|contain-intrinsic-size)/);
  assert.match(onePane('en', { path: 'a.md' }, bigDiff(2000)), />Show more · 1,700 lines left</);
  const css = fs.readFileSync(new URL('../src/components/review.css', import.meta.url), 'utf8');
  assert.match(css, /\.review \.diff-view \{[^}]*max-height: none;[^}]*overflow: visible;/, '도구 결과의 높이 제한(240px)을 물려받지 않음');
});

test('그림 파일: 새로 만들거나 바뀐 그림은 그림으로(400KB 가 넘어도), 삭제한 그림·읽을 통로가 없는 것·그림이 아닌 것은 지금 글로', () => {
  const api = { folder: { key: 'f', preview: async () => ({ kind: 'image', src: 'data:,' }) } };
  const pic = (file, diff) => onePane('ko', file, diff, { api });
  assert.match(pic({ path: 'shots/a.png', binary: true }, { binary: true, parts: [] }), /class="review-image/);
  assert.match(pic({ path: 'shots/a.png', large: true }, { tooLarge: true, parts: [] }), /class="review-image/);
  for (const html of [pic({ path: 'shots/a.png', status: 'deleted', binary: true }, { binary: true, parts: [] }), pic({ path: 'a.zip', binary: true }, { binary: true, parts: [] }), onePane('ko', { path: 'a.png', binary: true }, { binary: true, parts: [] })]) {
    assert.doesNotMatch(html, /review-image/);
    assert.match(html, /이 종류의 파일은 비교할 수 없어요/);
  }
});

test('[변경 보기] 뒤 J·K 는 그 파일의 줄로 초점을 옮겨요(눌렀던 단추에 테두리가 남지 않고, 지금 파일이 보임)', () => {
  const src = fs.readFileSync(new URL('../src/components/ReviewPane.jsx', import.meta.url), 'utf8');
  assert.match(src, /querySelector\('\.review-file-btn'\)\?\.focus\(\{ preventScroll: true \}\)/);
});

test('앞뒤 파일로 미끄러지기: 가는 동안 위쪽 높이가 바뀌어도(어림한 줄·늦게 읽힌 diff) 그 파일 머리에 정확히 섬. 움직임 줄이기면 바로', () => {
  const frames = [];
  let clock = 0;
  const env = { raf: (f) => frames.push(f), clock: () => clock };
  const run = (n) => { for (let i = 0; i < n && frames.length; i += 1) { clock += 16; frames.shift()(clock); } };
  const el = { scrollTop: 0, scrollHeight: 9000, clientHeight: 600 };
  let top = 3000;
  let ended = 0;
  m.glideTo(el, () => top, { ms: 200, ...env, onEnd: () => { ended += 1; } });
  run(6);
  assert.ok(el.scrollTop > 0 && el.scrollTop < 3000);
  top = 3420; // 어림하던 줄이 실제로 그려져 높아짐
  run(40);
  assert.equal(el.scrollTop, 3420);
  assert.deepEqual([frames.length, ended], [0, 1], '끝나면 멈춤');
  el.scrollHeight = 3500; // 맨 끝 파일은 갈 수 있는 데까지만
  m.glideTo(el, () => 3420, { ms: 200, ...env });
  run(40);
  assert.equal(el.scrollTop, 2900);
  m.glideTo(el, () => 100, { ms: 0, ...env });
  assert.equal(el.scrollTop, 100, '바로 섬');
  // 손으로 굴리면 놓아줌
  const stop = m.glideTo(el, () => 2000, { ms: 200, ...env });
  run(3);
  const at = el.scrollTop;
  stop();
  run(10);
  assert.equal(el.scrollTop, at);
});

test('이번 차례의 저장소 밖 파일도 답 카드의 수와 같게 세고, 그 차례의 기록으로 보여요(S2A-13)', () => {
  const file = (path, name, diff) => ({ kind: 'diff', id: path, status: 'done', file: name, path, added: 1, removed: 0, diff });
  const entries = [{ type: 'ai', parts: [file('/w/real-shop/src/cart.js', 'cart.js', '+안'), file('/ref/note.md', 'note.md', '@@ -0,0 +1,1 @@\n+저장소 밖의 글')] }];
  const res = { git: true, branch: 'main', head: true, scope: 'turn', files: [files[0]], added: 2, removed: 1, more: 0, outside: ['/ref/note.md'] };
  const at = (extra) => ({ scope: 'turn', data: { folders, groups: [{ ...data.groups[0], res: { ...res, ...extra } }] }, open: [], diffs: [] });
  const html = pane('ko', { entries, initial: at() });
  assert.match(html, /<h2>바뀐 파일 2개<\/h2>/);
  assert.match(html, /note\.md[\s\S]*저장소 밖의 글/);
  const only = pane('ko', { entries, initial: at({ files: [], added: 0, removed: 0 }) });
  assert.match(only, /<h2>바뀐 파일 1개<\/h2>[\s\S]*note\.md/);
  assert.doesNotMatch(only, /review-empty/);
});
