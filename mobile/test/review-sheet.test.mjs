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
    await fn({ ui, draw, core, review, load: (p) => server.ssrLoadModule(p) });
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

test('다리: remote.review.list·diff·act 는 범위(key | roomId)와 요청 값을 review.* 로 잠가 보내요(diff 는 쪽으로 받기 paged)', async () => {
  const sent = [];
  const remote = new RemoteAi({ send: (m) => sent.push(m), me: () => ME });
  remote.onMessage({ type: 'mac_status', macs: [{ sid: MAC1, device: 'MacBook', online: true, lastSeen: '2026-11-22T01:00:00Z' }] });
  const opened = (m) => openFromSelf(m.body, ME, { id: m.id, dir: 'p2m' }).value;
  remote.review.list({ kind: 'solo', key: 'claude:k1' }, { folder: 0, scope: 'turn', turn: 'h2' }).catch(() => {});
  remote.review.diff({ kind: 'room', roomId: 12 }, { folder: 1, scope: 'branch', base: 'main', path: 'x/y.md' }).catch(() => {});
  assert.deepEqual(opened(sent[0]), { op: 'review.list', args: { key: 'claude:k1', folder: 0, scope: 'turn', turn: 'h2', ask: true } });
  assert.deepEqual(opened(sent[1]), { op: 'review.diff', args: { roomId: 12, folder: 1, scope: 'branch', base: 'main', path: 'x/y.md', paged: true } });
  remote.review.act({ kind: 'solo', key: 'claude:k1' }, { folder: 0, scope: 'uncommitted', action: 'revertHunk', path: 'a.js', hunk: 2, hash: 'abcdabcdabcdabcd', confirm: '0123456789abcdef' }).catch(() => {});
  assert.deepEqual(opened(sent[2]), { op: 'review.act', args: { key: 'claude:k1', folder: 0, scope: 'uncommitted', action: 'revertHunk', path: 'a.js', hunk: 2, hash: 'abcdabcdabcdabcd', confirm: '0123456789abcdef' } });
  assert.deepEqual(Object.keys(remote.review), ['list', 'diff', 'act']);
});

test('파일 목록(ko·en): "N개"(제목이 이미 바뀐 파일)와 범위 단추 하나(누르면 범위 4개의 시트), 폴더·브랜치 한 줄, 파일 줄의 +/−·새 파일·삭제됨·담음, 하위 저장소는 눌리지 않는 보기 전용', async () => {
  await withUi(async ({ ui, draw }) => {
    const node = (sc) => h('div', null, h(ui.ScopeBar, { res: LIST, sc, onScope() {}, folders: [{ name: 'real-shop' }], folder: 0, onFolder() {}, bases: [], base: '', onBase() {} }), h(ui.ListView, { list: { res: LIST }, sc, onOpen() {}, onRetry() {} }));
    const k = draw('ko', node('uncommitted'));
    assert.match(k, /<button type="button" class="rv-scope" aria-haspopup="dialog" aria-expanded="false" aria-label="무엇과 비교할까요: 커밋하지 않은 것"><span>커밋하지 않은 것<\/span>/);
    // 고르는 범위 네 가지는 시트 안에(닫혀 있어 서버 그리기에는 없음), 저마다 무엇을 보여 주는지 한 줄
    assert.match(read('src/ui/Review.jsx'), /REVIEW_SCOPES\.map\(\(x\) => <Choice key=\{x\} name="rv-scope" checked=\{x === sc\} label=\{t\(`review\.scope\.\$\{x\}`\)\} hint=\{t\(`mobile\.review\.scopeHint\.\$\{x\}`\)\}/);
    for (const d of [ko, en]) for (const s of ['uncommitted', 'staged', 'turn', 'branch']) assert.notEqual(d(`mobile.review.scopeHint.${s}`), `mobile.review.scopeHint.${s}`, s);
    assert.doesNotMatch(k, /chat-chip|aria-pressed/, '칸 나눔 없음(B7)');
    assert.match(k, /<b>cart\.js<\/b><span class="rv-dir">src\/<\/span>/);
    assert.match(k, /rv-badge staged">담음/);
    assert.match(k, /rv-badge added">새 파일/);
    assert.match(k, /rv-badge deleted">삭제됨/);
    assert.match(k, /<span class="add">\+8<\/span> <span class="del">−2<\/span>/);
    assert.match(k, /<button type="button" class="rv-file" disabled="" title="vendor\/lib\/">[\s\S]*하위 저장소예요/, '하위 저장소는 비활성');
    assert.match(k, /<span class="rv-total">4개<span class="ai-diff-n"><span class="add">\+22<\/span> <span class="del">−5<\/span>/);
    assert.match(k, /<p class="rv-where"><svg[\s\S]*?<\/svg><span>ai\/deploy-check<\/span><\/p>/, '브랜치 한 줄');
    assert.doesNotMatch(k, /폰에서는/, '보기만 설명 줄 없음(B7)');
    assert.doesNotMatch(k, /스테이지<|되돌리기/, '쓰는 단추 없음');
    const e = draw('en', node('uncommitted'));
    assert.ok(e.includes(`<span>${en('review.scope.uncommitted')}</span>`));
    assert.match(e, /rv-badge added">New file/);
    assert.match(e, /rv-total">4 files</);
    assert.doesNotMatch(e.replace(/새 메모\.md/g, ''), /[가-힣]/, '영어 화면에 한글 없음(파일 이름 제외)');
  });
});

test('파일 목록 상태(ko·en): 저장소 아님·폴더 없음·빈 범위·기준 브랜치 없음·잘린 목록·불러오는 중', async () => {
  await withUi(async ({ ui, draw }) => {
    { // 목록에 다 담지 못했으면 덜어 낸 것까지 셈(아래의 "N개가 더 있어요"·작업 정보의 수와 맞게)
      const bar = (lang) => draw(lang, h(ui.ScopeBar, { res: { ...LIST, more: 31 }, sc: 'uncommitted', onScope() {}, folders: [], folder: 0, onFolder() {}, bases: [], base: '', onBase() {} }));
      assert.match(bar('ko'), /<span class="rv-total">35개</);
      assert.match(bar('en'), /<span class="rv-total">35 files</);
    }
    const view = (list, sc = 'uncommitted') => h(ui.ListView, { list, sc, onOpen() {}, onRetry() {} });
    assert.match(draw('ko', view({ res: { folders: [{ name: 'x' }], git: false } })), /git 저장소가 아니라 변경을 비교할 수 없어요/);
    assert.ok(draw('en', view({ res: { folders: [{ name: 'x' }], git: false } })).includes(en('review.notGit')));
    assert.match(draw('ko', view({ res: { folders: [], git: false, none: true } })), /연결된 작업 폴더가 없어요/);
    for (const sc of ['uncommitted', 'staged', 'turn']) {
      assert.ok(draw('ko', view({ res: { ...LIST, files: [], added: 0, removed: 0 } }, sc)).includes(ko(`review.empty.${sc}`)), sc);
      assert.ok(draw('en', view({ res: { ...LIST, files: [], added: 0, removed: 0 } }, sc)).includes(en(`review.empty.${sc}`)), sc);
    }
    assert.match(draw('ko', view({ res: { ...LIST, scope: 'branch', files: [], base: '', bases: [] } }, 'branch')), /비교할 브랜치가 없어요/);
    assert.match(draw('ko', view({ res: { ...LIST, more: 7 } })), /파일 7개가 더 있어요/);
    assert.match(draw('ko', view({ res: { ...LIST, files: [], reason: 'turn_unknown' } }, 'turn')), /바뀐 파일을 찾지 못했어요/);
    assert.match(draw('en', view({ res: { ...LIST, files: [], reason: 'turn_unknown' } }, 'turn')), /Couldn&#x27;t find the changed files/);
    assert.match(draw('ko', view({ res: { folders: [], git: false, none: true, why: 'unconfirmed' } })), /이 작업에서 한 번 보낸 뒤에 볼 수 있어요/);
    assert.match(draw('en', view({ res: { folders: [], git: false, none: true } })), new RegExp(en('review.noFolder').slice(0, 12)));
    assert.match(draw('ko', view({ loading: true })), /role="status" aria-busy="true"/, '300ms 뒤부터 보이는 불러오는 표시 자리');
  });
});

test('오류(ko·en): Mac 꺼짐·폰 다리의 코드 글·옛 Mac(bad_op)은 업데이트 안내, 화면은 가운데 한 줄 + 할 일이 있는 까닭 + [다시 시도]', async () => {
  await withUi(async ({ ui, draw, core }) => {
    const err = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra });
    const view = (e) => h(ui.ListView, { list: { error: e }, sc: 'uncommitted', onOpen() {}, onRetry() {} });
    const why = (html) => /<p class="load-fail-why">([^<]*)<\/p>/.exec(html)?.[1] ?? '';
    const macOff = err('offline', ko('mobile.bridge.macOffline'), { key: 'mobile.bridge.macOffline' });
    const off = draw('ko', view(macOff));
    assert.match(off, /class="load-fail-text">불러오지 못했어요<\/p>/);
    assert.equal(why(off), ko('mobile.bridge.macOffline'), 'Mac 이 꺼졌으면 인터넷 연결이 아니라 Mac 을 말함');
    assert.equal(why(draw('en', view(macOff))).replace(/&#x27;/g, "'"), en('mobile.bridge.macOffline'));
    assert.equal((off.match(/<button/g) || []).length, 1, '다시 하는 단추 하나');
    assert.equal(why(draw('ko', view(err('offline', '서버와 연결이 끊겼어요.')))), ko('common.checkNet'));
    assert.equal(why(draw('ko', view(err('server_busy', 'x', { status: 503 })))), '', '다시 해 보는 것 말고 할 일이 없으면 까닭 없음');
    // 까닭 한 줄은 폰 언어로
    const line = (lang, e) => why(draw(lang, view(e))).replace(/&#x27;/g, "'");
    assert.equal(line('ko', err('bad_op', 'x', { key: 'mobile.mac.needsUpdate' })), ko('mobile.mac.needsUpdate'));
    assert.equal(line('en', err('bad_op', 'x', { key: 'mobile.mac.needsUpdate' })), en('mobile.mac.needsUpdate'));
    // Mac 이 번역 열쇠를 실어 보낸 오류(저장소 아님 등)는 폰 언어로
    assert.match(line('en', err('review_not_git', '한글 원문', { key: 'review.error.notGit' })), new RegExp(en('review.error.notGit')));
    // 홈 폴더 전체 세션·나간 방: Mac 이 번역 열쇠를 실어 보내 폰 언어로
    assert.match(line('en', err('review_protected', '한글 원문', { key: 'review.error.protected' })), /reviewed on the phone/);
    assert.match(line('ko', err('review_gone', 'x', { key: 'review.error.gone' })), /더 이상 사용할 수 없어요/);
    assert.match(line('ko', err('remote_off', 'Mac 설정에서 폰의 내 AI 사용을 껐어요.')), /Mac 설정에서/);
  });
});

test('파일 diff(ko·en): 줄 번호 하나, +/− 줄, 줄마다 누르는 칸(의견 달기 이름), 의견과 쓰는 칸이 그 줄 아래에', async () => {
  await withUi(async ({ ui, draw }) => {
    const base = { file: { path: 'src/cart.js' }, path: 'src/cart.js', folderName: '', folder: 0, comments: [], draft: null, setDraft() {}, commentKey: 'solo:claude:k1', onRetry() {} };
    const plain = draw('ko', h(ui.FileDiff, { ...base, state: { res: DIFF } }));
    assert.match(plain, /role="table" aria-label="고친 내용"/);
    assert.match(plain, /rv-row ctx"[^>]*><button[^>]*><span class="rv-gut" aria-hidden="true">10<\/span><span class="rv-mark" aria-hidden="true"><\/span>/, '번호 칸 하나(좁은 화면에서 코드가 더 보이게)');
    assert.match(plain, /rv-row del[\s\S]*aria-label="src\/cart\.js 11번째 줄 의견"[\s\S]*<span class="rv-mark" aria-hidden="true">−<\/span>/);
    assert.match(plain, /rv-row add[\s\S]*<span class="rv-mark" aria-hidden="true">\+<\/span><span class="rv-text">\s*\/\/ 수량을 곱해요/);
    assert.doesNotMatch(plain, /rv-quiet/);
    // 누르기 안내는 처음 한 번만: 줄을 한 번 누르면 이 폰에서 다시 보이지 않아요(이번 차례 조각이 여럿이면 첫 조각에만, lead)
    assert.match(read('src/ui/Review.jsx'), /\{hint && lead \? <p className="rv-hint rv-first">\{t\('mobile\.review\.lineHint'\)\}<\/p> : null\}/);
    assert.match(read('src/ui/Review.jsx'), /if \(hint\) \{ setHint\(false\); try \{ localStorage\.setItem\(HINT_KEY, '1'\); \}/);
    assert.match(plain, /function total\(items\)/, '묶음 머리 글');
    const withNote = draw('ko', h(ui.FileDiff, { ...base, state: { res: DIFF }, comments: [{ id: 'c1', folder: 0, path: 'src/cart.js', line: 12, side: 'new', text: '수량이 0일 때도 확인해 주세요' }], drafts: [{ folder: 0, folderName: '', path: 'src/cart.js', line: 13, side: 'new', text: '' }] }));
    assert.match(withNote, /rv-note-text selectable">수량이 0일 때도 확인해 주세요/);
    assert.match(withNote, /aria-label="의견 삭제"/);
    assert.match(withNote, /<textarea[^>]*aria-label="src\/cart\.js 13번째 줄 의견"[^>]*placeholder="고칠 점을 입력해 주세요"/);
    assert.match(withNote, /disabled=""[^>]*>의견 달기</, '글이 없으면 [의견 달기] 꺼짐');
    // 줄을 누르면 먼저 고른 줄과 [의견 달기]: 위·아래로 여러 줄을 묶을 수 있고, 맨 끝 줄이면 그쪽 단추가 꺼져요
    const picked = draw('ko', h(ui.FileDiff, { ...base, state: { res: DIFF }, draft: { path: 'src/cart.js', line: 13, from: 12, side: 'new' } }));
    assert.match(picked, /<span class="rv-picked-n">12~13번째 줄<\/span>/);
    assert.equal(picked.match(/rv-row [a-z]+ rv-sel/g)?.length, 2, '고른 두 줄');
    assert.match(picked, /aria-label="위로 한 줄 넓히기"/);
    assert.match(picked, /class="btn sm primary">의견 달기</);
    assert.doesNotMatch(picked, /<textarea/);
    const e = draw('en', h(ui.FileDiff, { ...base, state: { res: DIFF }, drafts: [{ folder: 0, folderName: '', path: 'src/cart.js', line: 12, side: 'new', text: '' }] }));
    assert.match(e, /placeholder="Describe what to change"/);
    assert.match(e, /Comment on line 12 of src\/cart\.js|src\/cart\.js/);
  });
});

test('쓰다 만 의견: 줄마다 남아 다시 보이고, 여러 줄이면 고른 줄이 그대로이며, 제자리를 잃으면 맨 위에(파일이 목록에 없으면 목록 위에)', async () => {
  await withUi(async ({ ui, draw }) => {
    const base = { file: { path: 'src/cart.js' }, path: 'src/cart.js', folderName: '', folder: 0, comments: [], draft: null, setDraft() {}, commentKey: 'solo:claude:k1', onRetry() {}, state: { res: DIFF } };
    const d = (o) => ({ folder: 0, folderName: '', path: 'src/cart.js', side: 'new', ...o });
    const two = draw('ko', h(ui.FileDiff, { ...base, drafts: [d({ line: 12, from: 11, text: '쿠폰도 곱해' }), d({ line: 11, side: 'old', text: '왜 지웠어요' })] }));
    assert.equal(two.match(/<textarea/g).length, 2, '줄마다 하나씩');
    assert.match(two, />쿠폰도 곱해<\/textarea>/);
    assert.equal(two.match(/rv-row [a-z]+ rv-sel/g).length, 3, '고른 두 줄과 지운 한 줄');
    assert.equal(two.match(/<textarea[^>]*data-scratch/g).length, 2, '남는 글이라 시트를 닫을 때 묻지 않음');
    assert.doesNotMatch(two, /rv-away/);
    assert.doesNotMatch(draw('ko', h(ui.FileDiff, { ...base, drafts: [d({ line: 12, text: 'x', path: 'b.js' }), d({ line: 12, text: 'x', folder: 1 })] })), /<textarea/, '다른 파일·다른 폴더의 것은 아님');
    const moved = draw('en', h(ui.FileDiff, { ...base, drafts: [d({ line: 90, text: 'check this' })] }));
    assert.match(moved, /<div class="rv-away"><div class="rv-edit"><span class="rv-tray-where mono">src\/cart\.js:90<\/span><textarea/);
    assert.match(draw('ko', h(ui.FileDiff, { ...base, state: { res: { path: 'src/cart.js', tooLarge: true, parts: [] } }, drafts: [d({ line: 12, text: '남은 글' })] })), /rv-away[^]*남은 글[^]*너무 커서/);
    const list = (lang, drafts) => draw(lang, h(ui.ListView, { list: { res: LIST }, sc: 'uncommitted', drafts, commentKey: 'k', onOpen() {}, onRetry() {} }));
    assert.match(list('ko', [d({ line: 12, text: '쿠폰도' })]), /<b>cart\.js<\/b>[^]*?<span class="rv-badge">쓰던 의견<\/span>/);
    assert.match(list('en', [d({ line: 12, text: 'x' })]), /<span class="rv-badge">Draft<\/span>/);
    assert.doesNotMatch(list('ko', [d({ line: 12, text: ' ' })]), /쓰던 의견|rv-away/, '빈 칸은 세지 않음');
    assert.match(list('ko', [d({ path: '커밋한 것.js', line: 3, text: '이 파일은요' })]), /rv-away[^]*커밋한 것\.js:3[^]*이 파일은요[^]*<ul class="rv-files">/);
  });
});

test('의견과 쓰다 만 의견은 계정마다 따로: 앱을 껐다 켜도 남고, 다른 계정·로그아웃에는 없으며, 지운 작업·나간 채널의 것은 지움', async () => {
  const { keepReviewNotes, forgetReviewNotes } = await import('../src/ui/reviewNotes.js');
  const { DraftStore } = await import('../src/bridge/draftStore.js');
  const r = await import('../../app/src/lib/review.js');
  const dbs = new Map();
  const backend = (id) => { if (!dbs.has(id)) dbs.set(id, new Map()); const m = dbs.get(id); return { entries: async () => [...m], set: async (k, v) => { m.set(k, v); }, delete: async (k) => { m.delete(k); } }; };
  const keys = { 1: e2ee.generateKeyPair().privateKey, 2: e2ee.generateKeyPair().privateKey };
  let epoch = 0;
  const login = async (id) => { const drafts = new DraftStore({ backend: backend(id), key: keys[id], userId: id }); await drafts.open(); return { epoch: ++epoch, drafts, user: { id } }; };
  const line = { folder: 0, folderName: '', path: 'a.js', line: 3, side: 'new' };
  const at = r.reviewLineKey(line);
  const now = (k) => [r.reviewComments(k).map((c) => c.text), r.reviewDrafts(k).map((c) => c.text)];

  let room = await login(1);
  for (const k of ['room:5', 'solo:claude:a']) {
    keepReviewNotes(room, 1, k);
    r.addReviewComment(k, { ...line, line: 9, text: `${k} 단 의견` });
    r.openReviewDraft(k, line); r.writeReviewDraft(k, at, `${k} 쓰던 글`);
    keepReviewNotes(room, 1, k); // 다시 그려도 그대로
    assert.deepEqual(now(k), [[`${k} 단 의견`], [`${k} 쓰던 글`]]);
  }
  await room.drafts.flush();
  assert.ok([...dbs.get(1).values()].every((v) => !/의견|쓰던/.test(Buffer.from(v).toString('utf8'))), '기기에는 잠긴 채로');

  // 계정을 바꿈: 메모리를 비우지 않아도(늦은 로그아웃) 앞 계정의 의견이 보이거나 섞이지 않음
  const old = room; await old.drafts.stop();
  room = await login(2);
  keepReviewNotes({ ...room, user: { id: 2 } }, 1, 'room:5'); // 아직 남아 그려지는 앞 계정의 화면
  assert.deepEqual(now('room:5'), [[], []]);
  r.addReviewComment('room:5', { ...line, text: '섞이면 안 됨' });
  keepReviewNotes(room, 2, 'room:5');
  assert.deepEqual(now('room:5'), [[], []]);
  await room.drafts.flush();
  assert.equal(dbs.get(2).size, 0);

  // 돌아오면(앱을 껐다 켠 것과 같음) 그대로
  forgetReviewNotes(); await room.drafts.stop();
  room = await login(1);
  for (const k of ['room:5', 'solo:claude:a']) { keepReviewNotes(room, 1, k); assert.deepEqual(now(k), [[`${k} 단 의견`], [`${k} 쓰던 글`]], k); }
  room.drafts.dropRoom(5); room.drafts.drop('solo:claude:a/review');
  await room.drafts.flush();
  assert.deepEqual([now('room:5'), now('solo:claude:a'), dbs.get(1).size], [[[], []], [[], []], 0]);
  assert.match(read('src/bridge/session.js'), /drop\(`solo:\$\{key\}\/review`\)/);
  assert.match(read('src/ui/MobileApp.jsx'), /forgetAiDrafts\(room\);\n\s*forgetReviewNotes\(\);/);
  assert.match(read('src/ui/AiParts.jsx'), /aiDraft\(room, userId, scopeKey\);\n\s*keepReviewNotes\(room, userId, scopeKey\);/);
  forgetReviewNotes();
});

test('파일 diff 상태(ko·en): 너무 커요(폰 120KB)·바이너리·바뀐 줄 없음·불러오는 중·오류·두 묶음 이름', async () => {
  await withUi(async ({ ui, draw }) => {
    const base = { file: { path: 'a' }, path: 'a', folderName: '', folder: 0, comments: [], draft: null, setDraft() {}, commentKey: 'k', onRetry() {} };
    const view = (state) => h(ui.FileDiff, { ...base, state });
    assert.match(draw('ko', view({ res: { path: 'a', status: 'modified', tooLarge: true, parts: [] } })), /너무 커서 폰에서는 바뀐 내용을 볼 수 없어요\.</);
    assert.match(draw('en', view({ res: { path: 'a', status: 'modified', tooLarge: true, parts: [] } })), new RegExp(en('mobile.review.tooLargePhone')));
    assert.match(draw('ko', view({ res: { path: 'a', status: 'modified', binary: true, parts: [] } })), /이 종류의 파일은 비교할 수 없어요/);
    assert.match(draw('ko', view({ res: { path: 'a', status: 'modified', parts: [] } })), /보여 줄 바뀐 줄이 없어요/);
    assert.match(draw('ko', view({ loading: true })), /role="status" aria-busy="true"/);
    assert.match(draw('ko', view({ error: Object.assign(new Error('x'), { code: 'offline' }) })), /class="load-fail-text">불러오지 못했어요<\/p>/, '오류: 가운데 한 줄 + [다시 시도]');
    const two = { res: { ...DIFF, parts: [{ part: 'staged', hunks: DIFF.parts[0].hunks }, { part: 'unstaged', hunks: DIFF.parts[0].hunks }] } };
    const k = draw('ko', view(two));
    assert.match(k, /rv-part-label">커밋하려고 담은 것/);
    assert.match(k, /rv-part-label">아직 담지 않은 것/);
    assert.match(draw('en', view(two)), /rv-part-label">Staged/);
  });
});

test('의견 칸(ko·en): 쓴 의견 · [의견 N개 보내기], 열면 줄 위치와 글, 보낼 수 없으면(Mac 꺼짐) [보내기] 꺼짐', async () => {
  await withUi(async ({ ui, draw }) => {
    const comments = [{ id: 'a', folder: 0, folderName: '', path: 'src/cart.js', line: 12, side: 'new', text: '수량이 0일 때' }, { id: 'b', folder: 0, folderName: 'infra', path: 'ci.yml', line: 3, side: 'old', text: '이 줄은 남겨 주세요' }];
    const tray = (lang, o = {}) => draw(lang, h(ui.Tray, { comments, ready: true, onSend() {}, onClear() {}, onRemove() {}, ...o }));
    const k = tray('ko');
    assert.match(k, /role="region" aria-label="보낼 의견"/);
    assert.match(k, /class="rv-tray-count" aria-expanded="false"[^>]*>[\s\S]*?쓴 의견/);
    assert.match(k, />모두 지우기<\/button>/);
    assert.match(k, /class="btn sm primary"[^>]*>의견 2개 보내기</);
    assert.doesNotMatch(k, /class="btn sm primary"[^>]*disabled/);
    assert.match(tray('ko', { ready: false }), /class="btn sm primary"[^>]*disabled=""/);
    // 꺼진 까닭 한 줄(C-007): Mac 이 꺼져 있을 때만
    const remote = { mac: null, macs: [{ sid: 'm1', device: 'MacBook', online: false }] };
    assert.match(tray('ko', { ready: false, remote }), /<p class="rv-tray-off" role="status">Mac 꺼짐<\/p>/);
    assert.match(tray('en', { ready: false, remote }), /rv-tray-off[^>]*>Mac is off</);
    assert.doesNotMatch(k, /rv-tray-off/);
    const e = tray('en');
    assert.match(e, />Send 2 comments</);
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

test('바뀐 파일 카드(ko·en): 이름과 +/−, 누르면 그 파일 하나, [변경 보기]는 시트를 열 수 있는 자리에서만', async () => {
  await withUi(async ({ ui, draw, load }) => {
    const { StepOpen } = await load('/src/ui/agentOpen.js');
    const parts = [{ id: 'd1', kind: 'diff', file: 'src/cart.js', added: 6, removed: 2, status: 'done' }, { id: 'd2', kind: 'diff', file: 'src/cart.js', added: 6, removed: 1, status: 'done' }];
    const e = { id: 'h2', changed: 3, changedNames: ['cart.js', 'cart.test.js'], parts };
    const card = (lang, { open = () => {}, step = () => {}, ...p } = {}) => draw(lang, h(ui.ReviewContext.Provider, { value: open }, h(StepOpen.Provider, { value: step }, h(ui.ChangedCard, { e, ...p }))));
    const k = card('ko');
    assert.match(k, /<section class="part-files" aria-label="바뀐 파일 3개"><header class="files-head"><b>바뀐 파일 3개<\/b><button type="button" class="link-btn">변경 보기<\/button>/, '수는 Mac 이 센 것');
    assert.match(k, /<button type="button" aria-haspopup="dialog" class="file-line">[^]*?<span class="file-name">cart\.js<\/span><span class="file-end"><span class="ai-diff-n"><span class="add">\+12<\/span> <span class="del">−3<\/span>/, '같은 파일을 여러 번 고쳤으면 한 줄로 더함');
    assert.match(k, /<span class="file-name">cart\.test\.js<\/span><span class="file-end"><\/span>/, '조각에 없는 파일은 이름만');
    assert.doesNotMatch(card('ko', { open: null, step: null }), /<button/, '시트가 없는 자리에서는 글만');
    assert.match(card('en'), />3 files changed<\/b>|>3 changed files<\/b>/);
    // 여덟을 넘으면 나머지는 [N개 더 보기]
    const many = draw('ko', h(ui.FileList, { files: Array.from({ length: 12 }, (_, i) => ({ file: `f${i}.js`, added: 1, removed: 0 })), total: 12, onFile() {} }));
    assert.equal((many.match(/class="file-line"/g) || []).length, 8);
    assert.match(many, />4개 더 보기<\/button>/);
  });
  const css = read('src/ui/review.css');
  assert.match(css, /\.rv-text \{[^}]*white-space: pre-wrap; overflow-wrap: anywhere/, '긴 코드 줄은 줄바꿈');
  assert.doesNotMatch(read('src/ui/Review.jsx'), /paths/, '이번 차례 파일 이름 목록을 보내지 않음');
  for (const sel of ['.rv-scope', '.rv-file', '.rv-back', '.rv-x', '.rv-tray-count', '.files-head', '.file-line']) {
    const rule = css.split('\n').find((l) => l.startsWith(`${sel} {`));
    assert.ok(rule && /(min-height|height): ?(var\(--tap\)|3\.25rem|46px)/.test(rule), `${sel} 은 44px 이상`);
  }
  // 범위 고르기는 단추 하나(B7: 칸 나눔이 화면 밖으로 잘렸음)
  assert.equal(read('src/ui/Review.jsx').match(/className="rv-scope"/g)?.length, 1);
  assert.doesNotMatch(css, /rv-seg|rv-chip/);
});

test('바뀐 파일 카드의 [되돌리기](ko·en): 기록 줄이 알려 준 Mac 에서만, 되돌린 뒤에는 단추 대신 한 줄', async () => {
  await withUi(async ({ ui, draw }) => {
    const parts = [{ id: 'd1', kind: 'diff', file: 'src/cart.js', added: 6, removed: 2, status: 'done' }];
    const card = (lang, undo, api = { busy: false, run: async () => ({ count: 1 }) }) => draw(lang, h(ui.UndoContext.Provider, { value: api }, h(ui.ChangedCard, { e: { id: 'h2', changed: 1, parts, ...(undo ? { undo } : {}) } })));
    assert.match(card('ko', { n: 1 }), /<button type="button" class="link-btn"[^>]*>되돌리기<\/button>/);
    assert.match(card('en', { n: 1 }), />Revert<\/button>/);
    assert.doesNotMatch(card('ko', null), /되돌리기/, '옛 Mac·되돌릴 것이 없는 답');
    assert.match(card('ko', { n: 1 }, { busy: true, run: async () => {} }), /disabled=""[^>]*>되돌리기/, '일하는 중에는 누를 수 없음');
    assert.doesNotMatch(card('ko', { n: 1 }, { busy: false, run: null }), /<button/, 'Mac 이 꺼져 있으면 없음');
    const done = card('ko', { n: 1, done: true });
    assert.match(done, /<p class="files-note" role="status">고친 파일 1개를 되돌렸어요\.<\/p>/);
    assert.doesNotMatch(done, /<button/);
    assert.doesNotMatch(card('ko', { n: 1, skipped: 2, kept: [0] }), /없는 파일|그대로 남음/, '평소에는 말하지 않음');
  });
});

test('연결: 바뀐 파일 줄과 ⋯ 메뉴가 시트를 열고, 담기·되돌리기는 그것을 아는 Mac(info.reviewAct)에서만 Mac 과 같은 길(review.act)로', () => {
  const parts = read('src/ui/AiParts.jsx');
  // 차례 사이 편집은 이 줄에 합쳐요(설계 agent-activity D2): 그 묶음의 되돌리기는 Mac 에서
  // 이미 이 답의 수에 든 파일 이름(Mac 이 실어 보낸 changedNames)은 빼요(Mac ChangedFiles 의 bgSummary except 와 같은 셈)
  assert.match(parts, /<ChangedCard e=\{e\} between=\{e\.bgEdits \? bgSummary\(e\.bgEdits, Array\.isArray\(e\.changedNames\) \? e\.changedNames : \[\]\)\.n : 0\} more=\{e\.bgEdits \? <BgEditList items=\{e\.bgEdits\} \/> : null\} \/>/);
  assert.match(parts, /<ReviewSheet req=\{review\}/);
  assert.match(parts, /<SheetAction icon="Doc" onClick=\{\(\) => openReview\(\{ scope: 'uncommitted' \}\)\}>\{t\('review\.open'\)\}<\/SheetAction>/);
  const sheet = read('src/ui/Review.jsx');
  assert.match(sheet, /const canAct = useMacFlag\(remote, 'reviewAct'\);\n  const canRevert = useMacFlag\(remote, 'reviewRevert'\);[^\n]*\n  const can = useMemo\(\(\) => \(canAct && REVIEW_CAN\[sc\] \? \{ \.\.\.REVIEW_CAN\[sc\], revert: !!\(REVIEW_CAN\[sc\]\.revert && canRevert\) \} : NO_ACT\), \[canAct, canRevert, sc\]\);/, '옛 Mac 이면 단추 없음, 범위마다 할 수 있는 일은 Mac 과 같은 REVIEW_CAN, 되돌리기는 폰 승인이 켜진 Mac(info.reviewRevert)만');
  assert.match(sheet, /remote\.review\.act\(scope, reqOf\(/, '폴더 번호·범위·이번 차례 번호는 목록과 같은 요청에서');
  assert.match(sheet, /if \(r\?\.confirm\) \{ setAsk\(\{ body, q: r\.confirm \}\); return; \}/, '되돌리기는 Mac 이 돌려준 물음으로 묻고');
  assert.match(sheet, /act\(a\.body, a\.q\.mark\)/, '승인하면 그 물음의 표를 실어 다시');
  assert.match(read('src/bridge/remote.js'), /act: \(scope, req\) => v\.request\('review\.act', \{ \.\.\.reviewArgs\(scope\), \.\.\.req \}\)/);
  assert.match(read('src/main.jsx'), /import '\.\/ui\/review\.css'/);
});

test('git 저장소가 아닌 폴더: "바뀐 파일 0개"라고 세지 않고, 고를 폴더가 하나면 범위 줄도 두지 않아요(까닭 한 줄만)', async () => {
  await withUi(async ({ ui, draw }) => {
    const res = { git: false };
    const html = draw('ko', h('div', null, h(ui.ScopeBar, { res, sc: 'turn', onScope() {}, folders: [{ name: 'a' }, { name: 'b' }], folder: 0, onFolder() {}, bases: [], base: '', onBase() {} }), h(ui.ListView, { list: { res }, sc: 'turn', onOpen() {}, onRetry() {} })));
    assert.doesNotMatch(html, /바뀐 파일/);
    assert.match(html, /git 저장소가 아니라/);
    assert.match(read('src/ui/Review.jsx'), /\(list\.res && !list\.res\.git && !multi\) \? null/);
  });
});

test('쓰던 의견의 [취소]: 시트를 갈아 끼우지 않고 그 자리에서 "쓰던 의견을 버릴까요?" [계속 쓰기][버리기]로 물어요', () => {
  const src = read('src/ui/Review.jsx');
  const box = src.slice(src.indexOf('function NoteEditor('), src.indexOf('\n}\n', src.indexOf('function NoteEditor(')));
  assert.match(box, /role="alertdialog" aria-label=\{t\('review\.comment\.discardAsk'\)\}/);
  assert.match(box, /t\('mobile\.parts\.keepWriting'\)[\s\S]*className="btn sm danger"[^\n]*t\('ai\.card\.drop'\)/, '남기는 쪽이 앞, 버리는 쪽이 빨강');
  assert.doesNotMatch(box, /ConfirmSheet|ui\.discardAsk/, '보던 코드를 가리는 확인 시트를 쓰지 않음');
  assert.match(box, /setAsking\(false\); setText\(e\.target\.value\)/, '이어 쓰면 물음이 걷힘');
  assert.equal(ko('review.comment.discardAsk'), '쓰던 의견을 버릴까요?');
  assert.equal(en('review.comment.discardAsk'), 'Discard comment?');
});

test('담기·빼기·되돌리기(ko·en, Mac ReviewPane 과 같은 자리·조건): 묶음 머리의 [되돌리기][담기]·[빼기], 파일 한 줄의 [담기]·⋯, 머리 줄의 ⋯(모두)', async () => {
  await withUi(async ({ ui, draw, review }) => {
    const H = (hash) => ({ header: '@@ -1,2 +1,2 @@', lines: [' a', '-b', '+c'], hash });
    const res = { path: 'src/cart.js', status: 'modified', paged: true, parts: [{ part: 'staged', hunks: [H('1111111111111111')] }, { part: 'unstaged', hunks: [H('2222222222222222'), H('3333333333333333')] }] };
    const base = { file: { path: 'src/cart.js' }, path: 'src/cart.js', folderName: '', folder: 0, comments: [], draft: null, setDraft() {}, commentKey: 'k', onRetry() {}, state: { res } };
    const tools = (html) => [...html.matchAll(/<div class="rv-hunk-tools">(.*?)<\/div>/g)].map((m) => [...m[1].matchAll(/>([^<>]+)<\/button>/g)].map((x) => x[1]));
    const ko = draw('ko', h(ui.FileDiff, { ...base, can: review.REVIEW_CAN.uncommitted, onHunk() {} }));
    assert.deepEqual(tools(ko), [['빼기'], ['되돌리기', '담기'], ['되돌리기', '담기']], '담은 묶음은 빼기, 담지 않은 묶음은 되돌리기(빨강)·담기');
    assert.match(ko, /class="link-btn rv-danger"[^>]*>되돌리기</);
    assert.deepEqual(tools(draw('en', h(ui.FileDiff, { ...base, can: review.REVIEW_CAN.uncommitted, onHunk() {} }))), [['Unstage'], ['Revert', 'Stage'], ['Revert', 'Stage']]);
    assert.deepEqual(tools(draw('ko', h(ui.FileDiff, { ...base, can: review.REVIEW_CAN.staged, onHunk() {} }))), [['빼기']], '커밋하려고 담은 것 범위는 빼기만');
    assert.deepEqual(tools(draw('ko', h(ui.FileDiff, { ...base, can: review.REVIEW_CAN.branch, onHunk() {} }))), [], '브랜치와 비교는 보기만');
    assert.deepEqual(tools(draw('ko', h(ui.FileDiff, base))), [], '옛 Mac(단추를 모름)은 없음');
    assert.deepEqual(tools(draw('ko', h(ui.FileDiff, { ...base, state: { res: { ...res, whole: true } }, can: review.REVIEW_CAN.uncommitted, onHunk() {} }))), [], '필터를 거치는 파일은 파일 단위로만(Mac 과 같음)');
    // 파일 한 줄: 첫 동작은 단추, 나머지(열기·되돌리기)는 ⋯ 시트
    const f = { path: 'src/cart.js', status: 'modified', staged: false, unstaged: true };
    const acts = draw('ko', h(ui.FileActs, { f, can: review.REVIEW_CAN.uncommitted, onAct() {}, onOpen() {} }));
    assert.match(acts, /<div class="rv-fileacts"><button[^>]*class="btn sm"[^>]*>담기<\/button><button[^>]*aria-label="cart\.js 더 보기"/);
    assert.equal(draw('ko', h(ui.FileActs, { f, can: {}, onAct() {}, onOpen: null })), '', '할 일이 없으면 줄도 없음');
    assert.match(draw('ko', h(ui.FileActs, { f, can: {}, onAct() {}, onOpen() {} })), /aria-label="cart\.js 더 보기"/, '옛 Mac 이어도 보통 글 파일은 열 수 있어요(파일을 여는 Mac)');
    // 머리 줄 ⋯(모두)
    const bar = (acts) => draw('ko', h(ui.ScopeBar, { res: LIST, sc: 'uncommitted', onScope() {}, folders: [{ name: 'real-shop' }], folder: 0, onFolder() {}, bases: [], base: '', onBase() {}, acts, onAct() {} }));
    assert.match(bar([{ action: 'stageAll', label: 'x' }]), /aria-label="더 보기"/);
    assert.doesNotMatch(bar([]), /aria-label="더 보기"/);
  });
});

test('되돌리기 확인 글은 Mac 확인 창(dialogText reviewRevertText)과 같은 글(ko·en): 묻는 한 줄·되돌릴 수 없어요·휴지통으로 옮기는 것', async () => {
  await withUi(async ({ review, core }) => {
    for (const lang of ['ko', 'en']) {
      core.setLocale(lang);
      try {
        const t = core.t;
        const file = review.revertAskText({ kind: 'file', name: 'src/deep/cart.js', away: [] }, t);
        assert.deepEqual(file, { title: t('desktop.dialog.review.file', { name: 'deep/cart.js' }), note: t('desktop.dialog.review.cant'), trash: '', confirm: t('desktop.dialog.review.approve') });
        assert.equal(review.revertAskText({ kind: 'hunk', name: 'a.js', away: [] }, t).title, t('desktop.dialog.review.hunk', { name: 'a.js' }));
        const all = review.revertAskText({ kind: 'all', n: 3, away: ['new/a.md', 'b.md'], awayN: 5 }, t);
        assert.equal(all.title, t('desktop.dialog.review.all', { n: 3 }));
        assert.equal(all.trash, t('desktop.dialog.review.trash', { name: t('desktop.dialog.review.more', { name: 'new/a.md', n: 4 }) }), '다 싣지 못한 수(awayN)까지');
      } finally { core.setLocale('ko'); }
    }
  });
});

test('너무 큰 diff: 쪽으로 받은 것(새 Mac, 400KB)은 Mac 과 같은 글, 옛 Mac(120KB)은 폰에서 볼 수 없다는 글', async () => {
  await withUi(async ({ ui, draw }) => {
    const base = { file: { path: 'a' }, path: 'a', folderName: '', folder: 0, comments: [], draft: null, setDraft() {}, commentKey: 'k', onRetry() {} };
    assert.match(draw('ko', h(ui.FileDiff, { ...base, state: { res: { path: 'a', tooLarge: true, paged: true, parts: [] } } })), new RegExp(ko('review.tooLarge')));
    assert.match(draw('ko', h(ui.FileDiff, { ...base, state: { res: { path: 'a', tooLarge: true, parts: [] } } })), new RegExp(ko('mobile.review.tooLargePhone')));
  });
});

test('다리 ↔ Mac(실제 remoteAi.mjs): 큰 diff 는 쪽으로 받아 이어 붙이고(paged), 되돌리기는 물음 → 그 표를 실어 다시', async () => {
  const { RemoteAi: MacRemote } = await import('../../app/electron/remoteAi.mjs');
  const lines = Array.from({ length: 2500 }, (_, i) => `+${i} ${'한글 줄'.repeat(9)}`);
  const acts = [];
  let phone = null;
  const mac = new MacRemote({
    send: (x) => phone.onMessage({ ...x, fromSid: MAC1 }), me: () => ME, prefs: () => ({ remoteAi: true, remoteApprovals: true }), device: () => 'mac-dev', requireSigned: false, log: { info() {}, warn() {}, error() {} },
    deps: {
      info: async () => ({}),
      review: async (kind, scope, req) => ({ path: req.path, status: 'modified', parts: [{ part: 'unstaged', hunks: [{ header: '@@ -1,0 +1,2500 @@', lines, hash: 'abcdabcdabcdabcd' }] }] }),
      reviewAct: async (scope, req) => { acts.push(req); return req.confirm === '0123456789abcdef' ? { ok: true } : { confirm: { kind: 'hunk', name: req.path, away: [], mark: '0123456789abcdef' } }; },
    },
  });
  phone = new RemoteAi({ me: () => ME, authorizeAi: () => true, timeoutMs: 10e3, send: (x) => { void mac.onMessage({ ...x, fromSid: 'a'.repeat(24) }); return true; } });
  phone.onMessage({ type: 'mac_status', macs: [{ sid: MAC1, device: 'MacBook', online: true, lastSeen: new Date().toISOString() }] });
  const scope = { kind: 'solo', key: 'claude:k1' };
  const d = await phone.review.diff(scope, { folder: 0, scope: 'uncommitted', path: 'a.md' });
  assert.deepEqual([d.paged, d.tooLarge, d.parts[0].hunks[0].lines.length, d.parts[0].hunks[0].hash], [true, undefined, 2500, 'abcdabcdabcdabcd']);
  const body = { folder: 0, scope: 'uncommitted', action: 'revertHunk', path: 'a.md', hunk: 0, hash: d.parts[0].hunks[0].hash };
  const ask = await phone.review.act(scope, body);
  assert.equal(ask.confirm.mark, '0123456789abcdef');
  assert.deepEqual(await phone.review.act(scope, { ...body, confirm: ask.confirm.mark }), { ok: true });
  assert.deepEqual(acts.map((r) => r.confirm || ''), ['', '0123456789abcdef']);
});
