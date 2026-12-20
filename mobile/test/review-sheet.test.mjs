// 폰의 변경 사항 시트(ui/Review.jsx): 다리(remote.review)의 요청 모양, 파일 목록·diff·의견 칸·상태 안내의 그림(ko·en), 이번 차례 파일 이름, 의견 → 보낼 글.
// 화면 모듈은 vite 로 불러 서버 쪽에서 한 번 그려 봅니다(누르기·열림 흐름은 촬영 도구 장면으로 눌러 봄: scripts/shots/agent-flow-scenes.json ph-review-*).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { e2ee, openSigned as openFromSelf } from '@core/index.mjs';
import { RemoteAi } from '../src/bridge/remote.js';
import { ko, en } from './support/dict.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const pair = e2ee.generateKeyPair();
const ME = { userId: 4, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
const MAC1 = '1'.repeat(24);
const h = React.createElement;

async function withUi(fn) {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const ui = await server.ssrLoadModule('/src/ui/Review.jsx');
    const { I18nProvider } = await server.ssrLoadModule('/@fs/' + fileURLToPath(new URL('../../app/src/lib/i18n.jsx', import.meta.url)));
    const core = await server.ssrLoadModule('@core/i18n/index.mjs');
    const review = await server.ssrLoadModule('/@fs/' + fileURLToPath(new URL('../../app/src/lib/review.js', import.meta.url)));
    const draw = (lang, node) => { core.setLocale(lang); try { return renderToStaticMarkup(h(I18nProvider, { locale: lang }, node)); } finally { core.setLocale('ko'); } };
    await fn({ ui, draw, core, review });
  } finally { await server.close(); }
}

const FILES = [
  { path: 'src/cart.js', status: 'modified', added: 8, removed: 2, staged: true, unstaged: true },
  { path: 'src/새 메모.md', status: 'untracked', added: 14, removed: 0, staged: false, unstaged: true },
  { path: 'old.txt', status: 'deleted', added: 0, removed: 3, staged: false, unstaged: true },
  { path: 'vendor/lib/', status: 'modified', added: 0, removed: 0, nested: true, staged: false, unstaged: true },
];
const LIST = { folders: [{ name: 'real-shop' }], git: true, branch: 'ai/deploy-check', head: 'abc1234', scope: 'uncommitted', files: FILES, added: 22, removed: 5, more: 0 };
const DIFF = { path: 'src/cart.js', status: 'modified', parts: [{ part: 'unstaged', hunks: [{ header: '@@ -10,4 +10,5 @@ function total(items) {', lines: [' const rows = items;', '-  return rows.reduce((n, r) => n + r.price, 0);', '+  // 수량을 곱해요', '+  return rows.reduce((n, r) => n + r.price * r.qty, 0);', ' }'] }] }] };

test('다리: remote.review.list·diff 는 범위(key | roomId)와 요청 값을 review.* 로 잠가 보내고, 쓰는 요청 이름은 없어요', async () => {
  const sent = [];
  const remote = new RemoteAi({ send: (m) => sent.push(m), me: () => ME });
  remote.onMessage({ type: 'mac_status', macs: [{ sid: MAC1, device: 'MacBook', online: true, lastSeen: '2026-11-22T01:00:00Z' }] });
  const opened = (m) => openFromSelf(m.body, ME, { id: m.id, dir: 'p2m' }).value;
  remote.review.list({ kind: 'solo', key: 'claude:k1' }, { folder: 0, scope: 'turn', turn: 'h2' }).catch(() => {});
  remote.review.diff({ kind: 'room', roomId: 12 }, { folder: 1, scope: 'branch', base: 'main', path: 'x/y.md' }).catch(() => {});
  assert.deepEqual(opened(sent[0]), { op: 'review.list', args: { key: 'claude:k1', folder: 0, scope: 'turn', turn: 'h2' } });
  assert.deepEqual(opened(sent[1]), { op: 'review.diff', args: { roomId: 12, folder: 1, scope: 'branch', base: 'main', path: 'x/y.md' } });
  assert.deepEqual(Object.keys(remote.review), ['list', 'diff'], '읽기 둘뿐');
});

test('파일 목록(ko·en): 범위 고르개 하나(⌄, 옵션 4개), 파일 줄의 +/−·새 파일·삭제됨·스테이징됨, 하위 저장소는 눌리지 않는 보기 전용', async () => {
  await withUi(async ({ ui, draw }) => {
    const node = (sc) => h('div', null, h(ui.ScopeBar, { sc, onScope() {}, folders: [{ name: 'real-shop' }], folder: 0, onFolder() {}, bases: [], base: '', onBase() {} }), h(ui.ListView, { list: { res: LIST }, sc, onOpen() {}, onRetry() {} }));
    const k = draw('ko', node('uncommitted'));
    for (const s of ['uncommitted', 'staged', 'turn', 'branch']) assert.ok(k.includes(`>${ko(`review.scope.${s}`)}</option>`), s);
    assert.match(k, /<select aria-label="견줄 범위">/);
    assert.match(k, /<option value="uncommitted" selected="">커밋하지 않은 변경/);
    assert.doesNotMatch(k, /chat-chip|aria-pressed/, '칸 나눔 없음(B7)');
    assert.match(k, /<b>cart\.js<\/b><span class="rv-dir">src\/<\/span>/);
    assert.match(k, /rv-badge staged">스테이징됨/);
    assert.match(k, /rv-badge added">새 파일/);
    assert.match(k, /rv-badge deleted">삭제됨/);
    assert.match(k, /<span class="add">\+8<\/span> <span class="del">−2<\/span>/);
    assert.match(k, /<button type="button" class="rv-file" disabled="" title="vendor\/lib\/">[\s\S]*하위 저장소예요/, '하위 저장소는 비활성');
    assert.match(k, /파일 4개/);
    assert.match(k, /ai\/deploy-check/);
    assert.doesNotMatch(k, /폰에서는/, '보기만 설명 줄 없음(B7)');
    assert.doesNotMatch(k, /스테이지<|되돌리기/, '쓰는 단추 없음');
    const e = draw('en', node('uncommitted'));
    assert.ok(e.includes(`>${en('review.scope.uncommitted')}</option>`));
    assert.match(e, /rv-badge added">New file/);
    assert.match(e, /4 files/);
    assert.doesNotMatch(e.replace(/새 메모\.md/g, ''), /[가-힣]/, '영어 화면에 한글 없음(파일 이름 제외)');
  });
});

test('파일 목록 상태(ko·en): 저장소 아님·폴더 없음·빈 범위·기준 브랜치 없음·잘린 목록·불러오는 중', async () => {
  await withUi(async ({ ui, draw }) => {
    const view = (list, sc = 'uncommitted') => h(ui.ListView, { list, sc, onOpen() {}, onRetry() {} });
    assert.match(draw('ko', view({ res: { folders: [{ name: 'x' }], git: false } })), /git 저장소가 아니라 변경을 비교할 수 없어요/);
    assert.ok(draw('en', view({ res: { folders: [{ name: 'x' }], git: false } })).includes(en('review.notGit')));
    assert.match(draw('ko', view({ res: { folders: [], git: false, none: true } })), /연결된 작업 폴더가 없어요/);
    for (const sc of ['uncommitted', 'staged', 'turn']) {
      assert.ok(draw('ko', view({ res: { ...LIST, files: [], added: 0, removed: 0 } }, sc)).includes(ko(`review.empty.${sc}`)), sc);
      assert.ok(draw('en', view({ res: { ...LIST, files: [], added: 0, removed: 0 } }, sc)).includes(en(`review.empty.${sc}`)), sc);
    }
    assert.match(draw('ko', view({ res: { ...LIST, scope: 'branch', files: [], base: '', bases: [] } }, 'branch')), /견줄 기준 브랜치가 없어요/);
    assert.match(draw('ko', view({ res: { ...LIST, more: 7 } })), /파일 7개는 목록에 다 싣지 못했어요/);
    assert.match(draw('ko', view({ res: { ...LIST, files: [], reason: 'turn_unknown' } }, 'turn')), /이 차례의 기록을 Mac에서 찾지 못했어요/);
    assert.match(draw('en', view({ res: { ...LIST, files: [], reason: 'turn_unknown' } }, 'turn')), /Couldn&#x27;t find this turn/);
    assert.match(draw('ko', view({ res: { folders: [], git: false, none: true, why: 'unconfirmed' } })), /Mac에서 이 작업의 폴더를 한 번 열어 확인하면/);
    assert.match(draw('en', view({ res: { folders: [], git: false, none: true } })), new RegExp(en('review.noFolder').slice(0, 12)));
    assert.match(draw('ko', view({ loading: true })), /role="status" aria-busy="true"/, '300ms 뒤부터 보이는 불러오는 표시 자리');
  });
});

test('오류(ko·en): Mac 꺼짐·폰 다리의 코드 글·옛 Mac(bad_op)은 업데이트 안내, 화면은 중립 빈 화면 + 앱 맨 위 안내 띠(↻)', async () => {
  await withUi(async ({ ui, draw, core }) => {
    const err = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra });
    const view = (e) => h(ui.ListView, { list: { error: e }, sc: 'uncommitted', onOpen() {}, onRetry() {} });
    const off = draw('ko', view(err('offline', ko('mobile.bridge.macOffline'))));
    assert.match(off, /class="empty error-state"/);
    assert.doesNotMatch(off, /role="alert"|다시 시도/, '붉은 글 + [다시 시도] 대신 띠(2026-12-15)');
    // 띠에 올리는 한 줄(problemText): 폰 언어로
    const line = (lang, e) => { core.setLocale(lang); try { return ui.problemText(e, core.t); } finally { core.setLocale('ko'); } };
    assert.match(line('ko', err('offline', ko('mobile.bridge.macOffline'))), /켜져 있는 내 Mac이 없어요/);
    assert.equal(line('ko', err('bad_op', '이 Mac 이 모르는 요청이에요.')), ko('mobile.review.macOld'));
    assert.equal(line('en', err('bad_op', 'x')), en('mobile.review.macOld'));
    // Mac 이 번역 열쇠를 실어 보낸 오류(저장소 아님 등)는 폰 언어로
    assert.match(line('en', err('review_not_git', '한글 원문', { key: 'review.error.notGit' })), new RegExp(en('review.error.notGit')));
    // 홈 폴더 전체 세션·나간 방: Mac 이 번역 열쇠를 실어 보내 폰 언어로
    assert.match(line('en', err('review_protected', '한글 원문', { key: 'review.error.protected' })), /reviewed on the phone/);
    assert.match(line('ko', err('review_gone', 'x', { key: 'review.error.gone' })), /더 이상 쓸 수 없어요/);
    assert.match(line('ko', err('remote_off', 'Mac 설정에서 폰의 내 AI 사용을 껐어요.')), /Mac 설정에서/);
  });
});

test('파일 diff(ko·en): 옛·새 줄 번호, +/− 줄, 줄마다 누르는 칸(의견 달기 이름), 의견과 쓰는 칸이 그 줄 아래에', async () => {
  await withUi(async ({ ui, draw }) => {
    const base = { file: { path: 'src/cart.js' }, path: 'src/cart.js', folderName: '', folder: 0, comments: [], draft: null, setDraft() {}, commentKey: 'solo:claude:k1', onRetry() {} };
    const plain = draw('ko', h(ui.FileDiff, { ...base, state: { res: DIFF } }));
    assert.match(plain, /role="table" aria-label="고친 내용"/);
    assert.match(plain, /<span class="rv-gut" aria-hidden="true">10<\/span><span class="rv-gut" aria-hidden="true">10<\/span>/, '같은 줄은 옛·새 번호');
    assert.match(plain, /rv-row del[\s\S]*aria-label="src\/cart\.js 11번째 줄 의견"[\s\S]*<span class="rv-mark" aria-hidden="true">−<\/span>/);
    assert.match(plain, /rv-row add[\s\S]*<span class="rv-mark" aria-hidden="true">\+<\/span><span class="rv-text">\s*\/\/ 수량을 곱해요/);
    assert.doesNotMatch(plain, /rv-quiet|줄을 누르면/, '누르기 안내 줄 없음(B7)');
    assert.match(plain, /function total\(items\)/, '묶음 머리 글');
    const withNote = draw('ko', h(ui.FileDiff, { ...base, state: { res: DIFF }, comments: [{ id: 'c1', folder: 0, path: 'src/cart.js', line: 12, side: 'new', text: '수량이 0일 때도 확인해 주세요' }], draft: { path: 'src/cart.js', line: 13, side: 'new' } }));
    assert.match(withNote, /rv-note-text selectable">수량이 0일 때도 확인해 주세요/);
    assert.match(withNote, /aria-label="의견 삭제"/);
    assert.match(withNote, /<textarea[^>]*aria-label="src\/cart\.js 13번째 줄 의견"[^>]*placeholder="고칠 점을 입력해 주세요"/);
    assert.match(withNote, /disabled=""[^>]*>의견 달기</, '글이 없으면 [의견 달기] 꺼짐');
    const e = draw('en', h(ui.FileDiff, { ...base, state: { res: DIFF }, draft: { path: 'src/cart.js', line: 12, side: 'new' } }));
    assert.doesNotMatch(e, /Tap a line/);
    assert.match(e, /placeholder="Describe what to change"/);
    assert.match(e, /Comment on line 12 of src\/cart\.js|src\/cart\.js/);
  });
});

test('파일 diff 상태(ko·en): 너무 커요(폰 120KB)·바이너리·바뀐 줄 없음·불러오는 중·오류·두 묶음 이름', async () => {
  await withUi(async ({ ui, draw }) => {
    const base = { file: { path: 'a' }, path: 'a', folderName: '', folder: 0, comments: [], draft: null, setDraft() {}, commentKey: 'k', onRetry() {} };
    const view = (state) => h(ui.FileDiff, { ...base, state });
    assert.match(draw('ko', view({ res: { path: 'a', status: 'modified', tooLarge: true, parts: [] } })), /너무 커서 폰에서는 바뀐 내용을 볼 수 없어요\. Mac에서 확인해 주세요/);
    assert.match(draw('en', view({ res: { path: 'a', status: 'modified', tooLarge: true, parts: [] } })), new RegExp(en('mobile.review.tooLargePhone')));
    assert.match(draw('ko', view({ res: { path: 'a', status: 'modified', binary: true, parts: [] } })), /바이너리 파일이라/);
    assert.match(draw('ko', view({ res: { path: 'a', status: 'modified', parts: [] } })), /보여 줄 바뀐 줄이 없어요/);
    assert.match(draw('ko', view({ loading: true })), /role="status" aria-busy="true"/);
    assert.match(draw('ko', view({ error: Object.assign(new Error('x'), { code: 'offline' }) })), /class="empty error-state"/, '오류: 중립 빈 화면(까닭은 안내 띠)');
    const two = { res: { ...DIFF, parts: [{ part: 'staged', hunks: DIFF.parts[0].hunks }, { part: 'unstaged', hunks: DIFF.parts[0].hunks }] } };
    const k = draw('ko', view(two));
    assert.match(k, /rv-part-label">스테이징됨/);
    assert.match(k, /rv-part-label">스테이징 안 됨/);
    assert.match(draw('en', view(two)), /rv-part-label">Staged/);
  });
});

test('의견 칸(ko·en): 의견 N개 · 보내기, 열면 줄 위치와 글, 보낼 수 없으면(Mac 꺼짐) [보내기] 꺼짐', async () => {
  await withUi(async ({ ui, draw }) => {
    const comments = [{ id: 'a', folder: 0, folderName: '', path: 'src/cart.js', line: 12, side: 'new', text: '수량이 0일 때' }, { id: 'b', folder: 0, folderName: 'infra', path: 'ci.yml', line: 3, side: 'old', text: '이 줄은 남겨 주세요' }];
    const tray = (lang, o = {}) => draw(lang, h(ui.Tray, { comments, ready: true, onSend() {}, onClear() {}, onRemove() {}, ...o }));
    const k = tray('ko');
    assert.match(k, /role="region" aria-label="보낼 의견"/);
    assert.match(k, /의견 2개/);
    assert.match(k, /class="rv-tray-count" aria-expanded="false"/);
    assert.match(k, />모두 지우기<\/button>/);
    assert.match(k, /class="btn sm primary"[^>]*>보내기</);
    assert.doesNotMatch(k, /class="btn sm primary"[^>]*disabled/);
    assert.match(tray('ko', { ready: false }), /class="btn sm primary"[^>]*disabled=""/);
    // 꺼진 까닭 한 줄(C-007): Mac 이 꺼져 있을 때만
    assert.match(tray('ko', { ready: false }), /<p class="rv-tray-off" role="status">Mac이 켜지면 할 수 있어요\.<\/p>/);
    assert.match(tray('en', { ready: false }), /rv-tray-off[^>]*>You can do this when your Mac is on\./);
    assert.doesNotMatch(k, /rv-tray-off/);
    const e = tray('en');
    assert.match(e, /2 comments|2 notes|Comments? ?\(?2/i);
    assert.match(e, />Send</);
  });
});

test('의견 → 보낼 글: Mac 과 같은 reviewRequestText(폴더가 여럿이면 폴더 이름, 지운 줄은 옛 줄 표시, 줄바꿈은 한 칸), ko·en', async () => {
  await withUi(async ({ review }) => {
    const c = [
      { path: 'src/cart.js', line: 12, side: 'new', text: '수량이 0일 때\n확인해 주세요', folderName: 'shop' },
      { path: 'ci.yml', line: 3, side: 'old', text: '이 줄은 남겨 주세요', folderName: 'infra' },
    ];
    assert.equal(review.reviewRequestText(c, ko, { folders: 1 }), '다음 의견대로 고쳐 주세요:\n- src/cart.js:12 — 수량이 0일 때 확인해 주세요\n- ci.yml:3(지운 줄) — 이 줄은 남겨 주세요');
    assert.equal(review.reviewRequestText(c, ko, { folders: 2 }), '다음 의견대로 고쳐 주세요:\n- shop/src/cart.js:12 — 수량이 0일 때 확인해 주세요\n- infra/ci.yml:3(지운 줄) — 이 줄은 남겨 주세요');
    const e = review.reviewRequestText(c, en, { folders: 2 });
    assert.match(e, /^[A-Za-z]/);
    assert.match(e, /- shop\/src\/cart\.js:12 — /);
    assert.doesNotMatch(e.split('\n')[0], /[가-힣]/);
    // 의견 저장소는 범위 키마다 따로: 홈 대화와 채널이 섞이지 않음
    review.setReviewComments('solo:a', []);
    review.addReviewComment('solo:a', { path: 'x', line: 1, side: 'new', text: 't' });
    assert.equal(review.reviewComments('solo:a').length, 1);
    assert.equal(review.reviewComments('room:1').length, 0);
    review.setReviewComments('solo:a', []);
  });
});

test('[검토] 줄: 시트를 열 수 있는 자리에서만 [검토], 누르는 칸 44px', async () => {
  await withUi(async ({ ui, draw }) => {
    const parts = [{ id: 'd1', kind: 'diff', file: 'src/cart.js', status: 'done' }];
    assert.equal(ui.turnPathsOf, undefined, '파일 이름은 폰이 정하지 않음(기록 줄 번호만 보냄)');
    const row = (lang, open) => draw(lang, h(ui.ReviewContext.Provider, { value: open }, h(ui.ChangedRow, { e: { id: 'h2', changed: 2, parts } })));
    const k = row('ko', () => {});
    assert.match(k, /<span>파일 2개를 바꿨어요<\/span><button type="button" class="link-btn ai-changed-go" aria-label="변경 사항 검토">검토<\/button>/);
    assert.doesNotMatch(row('ko', null), /<button/, '시트가 없는 자리에서는 글만');
    assert.match(row('en', () => {}), />Review<\/button>/);
  });
  const css = read('src/ui/review.css');
  assert.match(css, /\.rv-text \{[^}]*white-space: pre-wrap; overflow-wrap: anywhere/, '긴 코드 줄은 줄바꿈');
  assert.doesNotMatch(read('src/ui/Review.jsx'), /paths/, '이번 차례 파일 이름 목록을 보내지 않음');
  for (const sel of ['.rv-select select', '.rv-file', '.rv-back', '.rv-x', '.rv-tray-count', '.ai-changed-go']) {
    const rule = css.split('\n').find((l) => l.startsWith(`${sel} {`));
    assert.ok(rule && /(min-height|height): ?(var\(--tap\)|3\.25rem)/.test(rule), `${sel} 은 44px 이상`);
  }
  // 범위 고르기는 고르개 하나(B7: 칸 나눔이 화면 밖으로 잘렸음)
  assert.match(read('src/ui/Review.jsx'), /<select value=\{sc\} aria-label=\{t\('review\.scope\.label'\)\}/);
  assert.doesNotMatch(css, /rv-seg|rv-chip/);
});

test('연결: 바뀐 파일 줄과 ⋯ 메뉴가 시트를 열고, 쓰는 길(스테이지·되돌리기)은 폰 소스 어디에도 없어요', () => {
  const parts = read('src/ui/AiParts.jsx');
  // 차례 사이 편집은 이 줄에 합쳐요(설계 agent-activity D2): 폰은 보기만, 되돌리기는 Mac 에서
  // 이미 이 답의 수에 든 파일 이름(Mac 이 실어 보낸 changedNames)은 빼요(Mac ChangedFiles 의 bgSummary except 와 같은 셈)
  assert.match(parts, /<ChangedRow e=\{e\} between=\{e\.bgEdits \? bgSummary\(e\.bgEdits, Array\.isArray\(e\.changedNames\) \? e\.changedNames : \[\]\)\.n : 0\} more=\{e\.bgEdits \? <BgEditList items=\{e\.bgEdits\} \/> : null\} \/>/);
  assert.match(parts, /<ReviewSheet req=\{review\}/);
  assert.match(parts, /<SheetAction icon="Doc" onClick=\{\(\) => openReview\(\{ scope: 'uncommitted' \}\)\}>\{t\('review\.open'\)\}<\/SheetAction>/);
  for (const f of ['src/ui/Review.jsx', 'src/bridge/remote.js']) assert.doesNotMatch(read(f), /reviewAct|review\.act|stageHunk|revertHunk|stageAll|revertAll/, f);
  assert.match(read('src/main.jsx'), /import '\.\/ui\/review\.css'/);
});
