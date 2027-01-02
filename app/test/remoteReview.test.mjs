// 폰의 변경 사항 보기(원격 review.list·review.diff): 읽기만, 폴더·범위 판정은 Mac 화면과 같은 길, 폰용 크기 상한(UTF-8 바이트), 설정 스위치.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import * as e2ee from '../core/e2ee.mjs';
import { REMOTE_BODY_MAX, REMOTE_PAGE_BYTES, openSigned, sealSigned } from '../core/remote.mjs';
import { PAGE_BYTES, RemoteAi, REMOTE_OPS } from '../electron/remoteAi.mjs';
import { REVIEW_REMOTE_DIFF_BYTES, askOf, reviewRemoteActInput, reviewRemoteDiff, reviewRemoteInput, reviewRemoteList, runRemoteReview, runRemoteReviewAct, turnPathsFor, outsideNames } from '../electron/remoteReview.mjs';
import { reviewDiffIn, reviewListIn } from '../electron/gitReview.mjs';
import { cpuMs } from './support/cpu.mjs';

// 이 파일의 git 은 사용자의 실제 git 설정을 읽거나 바꾸지 않게 임시 HOME 으로 격리해요.
const HOME = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-rreview-home-')));
Object.assign(process.env, { HOME, XDG_CONFIG_HOME: join(HOME, '.config'), GIT_CONFIG_GLOBAL: join(HOME, '.gitconfig') });
writeFileSync(join(HOME, '.gitconfig'), '');
const made = [];
after(() => { for (const d of [...made, HOME]) rmSync(d, { recursive: true, force: true }); });
const g = (cwd, ...args) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8', timeout: 20000 }).trim();

const pair = e2ee.generateKeyPair();
const ME = { userId: 3, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
const PHONE = 'a'.repeat(24);
const bytes = (v) => Buffer.byteLength(JSON.stringify(v));

// 폰 흉내: 요청을 잠가 보내고 받은 결과를 풂. d.review 는 기록만 하는 가짜(실제는 main.mjs 의 reviewListIn·reviewDiffIn).
function setup({ remoteAi = true, review, reviewAct = null } = {}) {
  const sent = [];
  const calls = [];
  const prefs = { remoteAi, remoteApprovals: true };
  const deps = { review: review || (async (kind, scope, req, opts) => { calls.push([kind, scope, req, opts]); return kind === 'list' ? { folders: [{ name: 'shop', path: '/Users/me/shop' }], git: true, files: [], added: 0, removed: 0, more: 0, scope: req.scope } : { path: req.path, status: 'modified', parts: [] }; }), info: async () => ({}), ...(reviewAct ? { reviewAct: async (scope, req) => { calls.push(['act', scope, req]); return reviewAct(scope, req); } } : {}) };
  const r = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, prefs: () => prefs, deps, timers: { set: () => 0, clear: () => {} }, log: { info() {}, warn() {}, error() {} } });
  const ask = async (op, args) => {
    const { id, body } = sealSigned({ op, args }, ME, { dir: 'p2m' });
    await r.onMessage({ type: 'remote', id, fromSid: PHONE, body });
    const m = sent.find((x) => openSigned(x.body, ME, { id: x.id, dir: 'm2p' }).value.re === id);
    return { ...openSigned(m.body, ME, { id: m.id, dir: 'm2p' }).value, wire: m.body.length };
  };
  return { ask, calls, prefs };
}

test('원격 요청 종류: 변경 사항은 list·diff·act 셋, 바꾸는 요청은 review.act 하나(Mac 화면과 같은 reviewActIn 으로만)', async () => {
  assert.deepEqual(REMOTE_OPS.filter((o) => o.startsWith('review')), ['review.list', 'review.diff', 'review.act']);
  const t = setup();
  for (const op of ['review.stage', 'review.revert', 'review.apply', 'ai:reviewAct', 'solo:reviewAct']) {
    const res = await t.ask(op, { key: 'claude:k1', scope: 'uncommitted', action: 'revertAll', path: 'a.txt' });
    assert.deepEqual([res.ok, res.error.code], [false, 'bad_op'], op);
  }
  assert.deepEqual(t.calls, [], '실행부에 닿지 않음');
  // 담기·되돌리기를 모르는 실행부(d.reviewAct 없음)면 bad_op, info 에도 표시 없음(폰이 단추를 숨겨요)
  const old = await t.ask('review.act', { key: 'claude:k1', scope: 'uncommitted', action: 'stageAll' });
  assert.deepEqual([old.ok, old.error.code], [false, 'bad_op']);
  // 원격 쪽 파일은 읽기(reviewListIn·reviewDiffIn)와 바꾸기(reviewActIn) 모두 gitReview 의 것 그대로, 패치 글을 만들거나 git 을 직접 부르지 않음
  const src = readFileSync(new URL('../electron/remoteReview.mjs', import.meta.url), 'utf8');
  assert.match(src, /await reviewActIn\(dirs, rest, \{ known: host\.known, trash: write\.trash, confirm: ask \}\)/);
  assert.doesNotMatch(src, /runGit|execFile|'apply'|child_process/);
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const block = main.slice(main.indexOf('const remoteAi = new RemoteAi('), main.indexOf('// 작업 공간(ws.*)'));
  assert.ok(/review: \(kind, scope, req, opts\)/.test(block));
  assert.match(block, /reviewAct: \(scope, req\) => \{ needUser\(\); return runRemoteReviewAct\(scope, req, remoteReviewHost, reviewWrite\); \}/, '같은 폴더 판정(remoteReviewHost)·같은 휴지통(reviewWrite)');
  assert.ok(!/reviewActIn\(/.test(block), '원격 칸은 gitReview 를 직접 부르지 않음');
});

test('폴더 판정은 Mac 화면과 같은 함수: 홈 대화(key)와 채널 작업 공간(roomId) 중 하나만, 모양 확인은 gitReview 의 reviewInput 그대로', async () => {
  const t = setup();
  const solo = await t.ask('review.list', { key: 'claude:k1', scope: 'turn', turn: 'e1', paths: ['/etc/passwd', 'a.txt'], folder: 1, action: 'revertAll', hunk: 3 });
  assert.equal(solo.ok, true);
  assert.deepEqual(t.calls[0].slice(0, 3), ['list', { key: 'claude:k1' }, { folder: 1, scope: 'turn', turn: 'e1' }], 'action·hunk 같은 쓰기 값은 버림');
  assert.deepEqual(solo.value.folders, [{ name: 'shop' }], '폴더 경로는 폰에 보내지 않음');
  await t.ask('review.diff', { roomId: 12, scope: 'branch', base: 'main', path: 'src/a.js' });
  assert.deepEqual(t.calls[1].slice(0, 3), ['diff', { roomId: 12 }, { folder: 0, scope: 'branch', base: 'main', path: 'src/a.js' }]);
  assert.deepEqual(t.calls[1][3], { max: REVIEW_REMOTE_DIFF_BYTES }, '폰용 diff 상한을 실어 부름');
  const before = t.calls.length;
  for (const [op, args] of [
    ['review.list', { scope: 'uncommitted' }], ['review.list', { key: 'claude:k1', scope: 'turn' }], ['review.list', { key: 'claude:k1', scope: 'turn', turn: 5 }], ['review.list', { key: 'claude:k1', roomId: 1, scope: 'uncommitted' }], ['review.list', { key: '../../etc', scope: 'uncommitted' }],
    ['review.list', { roomId: '12', scope: 'uncommitted' }], ['review.list', { roomId: 1, scope: 'everything' }], ['review.list', { roomId: 1, scope: 'uncommitted', folder: 6 }],
    ['review.list', { roomId: 1, scope: 'branch', base: '--output=x' }], ['review.diff', { roomId: 1, scope: 'staged' }], ['review.diff', { roomId: 1, scope: 'staged', path: '../../etc/passwd' }],
    ['review.diff', { roomId: 1, scope: 'staged', path: '/etc/passwd' }], ['review.diff', { roomId: 1, scope: 'staged', path: '.git/config' }],
  ]) {
    const res = await t.ask(op, args);
    assert.equal(res.ok, false, `${op} ${JSON.stringify(args)}`);
  }
  assert.equal(t.calls.length, before, '틀린 요청은 실행부에 닿지 않음');
});

test('Mac 설정에서 폰의 내 AI 를 끄면 변경 사항 요청도 거절하고, 실행부에 닿지 않음', async () => {
  const t = setup({ remoteAi: false });
  for (const op of ['review.list', 'review.diff']) {
    const res = await t.ask(op, { key: 'claude:k1', scope: 'uncommitted', path: 'a.txt' });
    assert.deepEqual([res.ok, res.error.code], [false, 'remote_off'], op);
  }
  assert.deepEqual(t.calls, []);
});

test('실행부의 오류(저장소 아님·폴더 없음 등)는 코드와 번역 열쇠로 폰에 가요', async () => {
  const t = setup({ review: async () => { throw Object.assign(new Error('git 저장소가 아니에요.'), { code: 'review_not_git', key: 'review.error.notGit' }); } });
  const res = await t.ask('review.diff', { key: 'claude:k1', scope: 'uncommitted', path: 'a.txt' });
  assert.equal(res.ok, false);
  assert.equal(res.error.code, 'review_not_git');
  assert.equal(res.error.key, 'review.error.notGit');
});

test('reviewRemoteInput(읽기): 폴더·범위·기준·차례 파일·경로만 받고 쓰는 값은 모양 확인에서도 남지 않음', () => {
  assert.deepEqual(reviewRemoteInput({ scope: 'uncommitted', action: 'stageAll', hunk: 1, hash: 'x'.repeat(16), key: 'k' }), { folder: 0, scope: 'uncommitted' });
  assert.deepEqual(reviewRemoteInput({ scope: 'turn', turn: 'e1', paths: ['/etc/passwd'] }), { folder: 0, scope: 'turn', turn: 'e1' }, 'paths 는 받지 않음');
  assert.throws(() => reviewRemoteInput({ scope: 'turn', turn: 7 }));
});

const D = (path, extra = {}) => ({ id: `d:${path}`, kind: 'diff', file: path.split('/').pop(), path, added: 1, removed: 0, status: 'done', ...extra });
test('이번 차례 파일: 기록 줄의 실제 경로(Claude·Codex·ACP 차례), ai 줄이 아니면 없음', () => {
  // Claude: 고친 파일 조각
  assert.deepEqual(turnPathsFor({ id: 'c1', type: 'ai', parts: [D('/w/src/a.js'), D('/w/src/a.js'), D('/w/src/b.js'), D('/w/x.js', { status: 'error' })] }), ['/w/src/a.js', '/w/src/b.js']);
  // Codex: 파일 조각 + 명령으로 바뀐 파일(폴더 견주기 changed)
  assert.deepEqual(turnPathsFor({ id: 'x1', type: 'ai', parts: [D('/w/a.js')], changed: [D('/w/gen/out.js', { id: 'scan:gen/out.js' })] }), ['/w/a.js', '/w/gen/out.js']);
  // ACP: 조각의 path 가 없고 file 이름만 있어도 그 이름을 씀
  assert.deepEqual(turnPathsFor({ id: 'k1', type: 'ai', parts: [{ id: 'k', kind: 'diff', file: 'src/k.js', status: 'done' }] }), ['src/k.js']);
  assert.equal(turnPathsFor({ id: 'm1', type: 'me', text: 'x' }), null);
  assert.equal(turnPathsFor(undefined), null);
});
test('main.mjs: 원격 review 칸은 runRemoteReview 하나만 부르고(쓰는 길 없음), 방 접근·홈 폴더·그 범위 기록·2쪽 상한을 Mac 쪽에서 대 줘요', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const dep = main.slice(main.indexOf('review: (kind, scope, req, opts)'), main.indexOf('roomStop: (roomId)'));
  assert.match(dep, /runRemoteReview\(kind, scope, req, remoteReviewHost, opts\)/);
  const host = main.slice(main.indexOf('const remoteReviewHost = {'), main.indexOf('const reviewRoomDirs'));
  assert.match(host, /orchestrator\.roomUnavailable\(roomNo\(roomId\)\)/);
  assert.match(host, /orchestrator\.solo\.fileContext\(soloNo\(key\)\)/);
  assert.match(host, /shellAttachmentLog\(no\)\)\.find\(\(e\) => e\?\.id === id\)/, '그 범위의 기록에서 찾음');
  assert.match(host, /i < 2/, '지난 대화는 2쪽까지');
  assert.ok(!/reviewActIn\(/.test(host + dep));
});

test('쪽 예산 상수는 한 곳(core/remote.mjs)에서: 기록 쪽(remoteAi)과 변경 사항이 같은 값', () => {
  assert.equal(PAGE_BYTES, REMOTE_PAGE_BYTES);
  assert.equal(REMOTE_PAGE_BYTES, Math.floor(REMOTE_BODY_MAX * 3 / 4) - 8192);
});

test('review.diff 도 이번 차례(turn)가 있어야 받아요', async () => {
  const t = setup();
  const res = await t.ask('review.diff', { key: 'claude:k1', scope: 'turn', path: 'a.txt' });
  assert.deepEqual([res.ok, res.error.code], [false, 'bad_request']);
  assert.equal((await t.ask('review.diff', { key: 'claude:k1', scope: 'turn', turn: 'e1', path: 'a.txt' })).ok, true);
});

// ---------- runRemoteReview(실제 git): 이번 차례 목록 → 같은 파일 diff, 모르는 차례, 방 접근, 홈 폴더
function gitRepo() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-rreview2-')));
  made.push(base);
  const dir = join(base, 'repo');
  mkdirSync(dir);
  g(dir, 'init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'a.txt'), '하나\n둘\n');
  writeFileSync(join(dir, 'b.txt'), 'bee\n');
  g(dir, 'add', '.');
  g(dir, 'commit', '-qm', 'init');
  writeFileSync(join(dir, 'a.txt'), '하나\n바뀐 둘\n');
  writeFileSync(join(dir, 'b.txt'), 'bee2\n');
  return dir;
}
const tool = (path) => ({ id: `d:${path}`, kind: 'diff', file: path.split('/').pop(), path, added: 1, removed: 1, status: 'done' });
const hostFor = (dir, over = {}) => {
  const seen = { known: 0, entry: [] };
  return { seen, host: {
    roomUnavailable: () => false, roomDirs: () => [dir], soloContext: async () => ({ cwd: dir }),
    entry: async (scope, id) => { seen.entry.push([scope, id]); return id === 'e1' ? { id: 'e1', type: 'ai', parts: [tool(join(dir, 'a.txt'))] } : null; },
    known: { get() { seen.known++; return null; }, set() {} }, ...over,
  } };
};

test('실제 git: 이번 차례 목록과 diff 가 같은 차례 파일로 맞아요(홈 key·채널 roomId 모두), 차례 밖 파일은 나오지 않음', { timeout: 120_000 }, async () => {
  const dir = gitRepo();
  const { host } = hostFor(dir);
  for (const scope of [{ key: 'claude:k1' }, { roomId: 12 }]) {
    const list = reviewRemoteList(await runRemoteReview('list', scope, reviewRemoteInput({ scope: 'turn', turn: 'e1' }), host));
    assert.deepEqual(list.files.map((f) => f.path), ['a.txt'], 'b.txt 는 이 차례 파일이 아님');
    const diff = reviewRemoteDiff(await runRemoteReview('diff', scope, reviewRemoteInput({ scope: 'turn', turn: 'e1', path: 'a.txt' }), host, { max: REVIEW_REMOTE_DIFF_BYTES }));
    assert.deepEqual(diff.parts[0].hunks[0].lines, [' 하나', '-둘', '+바뀐 둘']);
    // 차례 밖 파일의 diff 는 목록에 없으므로 거절
    await assert.rejects(runRemoteReview('diff', scope, reviewRemoteInput({ scope: 'turn', turn: 'e1', path: 'b.txt' }), host), (e) => e.code === 'review_changed');
  }
});

test('이번 차례의 폴더 밖 파일: 실제 경로는 보내지 않고 그 조각에 적힌 이름만 outsideFiles 로(Mac 변경 사항 창과 같은 고르기)', { timeout: 120_000 }, async () => {
  const dir = gitRepo();
  const away = join(dirname(dir), 'notes.md');
  writeFileSync(away, 'x\n');
  const nameless = { ...tool(join(dirname(dir), 'raw.txt')), file: '' }; // 조각에 이름이 없으면 경로로 채운 이름을 보내지 않음
  const { host } = hostFor(dir, { entry: async () => ({ id: 'e1', type: 'ai', parts: [tool(join(dir, 'a.txt')), tool(away), nameless] }) });
  const list = reviewRemoteList(await runRemoteReview('list', { key: 'claude:k1' }, reviewRemoteInput({ scope: 'turn', turn: 'e1' }), host));
  assert.deepEqual(list.files.map((f) => f.path), ['a.txt']);
  assert.deepEqual(list.outsideFiles, ['notes.md']);
  assert.equal(list.outside, undefined);
  assert.doesNotMatch(JSON.stringify(list), new RegExp(dirname(dir).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), '폴더 밖의 실제 경로는 싣지 않음');
  const plain = reviewRemoteList(await runRemoteReview('list', { key: 'claude:k1' }, reviewRemoteInput({ scope: 'uncommitted' }), host));
  assert.equal(plain.outsideFiles, undefined, '이번 차례 범위에서만');
  assert.deepEqual(outsideNames({ type: 'me' }, [away]), []);
});

test('모르는 차례: 목록은 git 을 부르지 않고 빈 목록 + turn_unknown, diff 는 review_changed. 다른 범위 기록의 차례도 같음', { timeout: 120_000 }, async () => {
  const dir = gitRepo();
  const { host, seen } = hostFor(dir);
  const list = await runRemoteReview('list', { key: 'claude:k1' }, reviewRemoteInput({ scope: 'turn', turn: 'nope' }), host);
  assert.deepEqual([list.files, list.reason, list.git, list.folders], [[], 'turn_unknown', true, [{ name: 'repo' }]]);
  assert.equal(seen.known, 0, 'git 폴더 확인(=git 실행)에 닿지 않음');
  await assert.rejects(runRemoteReview('diff', { key: 'claude:k1' }, reviewRemoteInput({ scope: 'turn', turn: 'nope', path: 'a.txt' }), host), (e) => e.code === 'review_changed' && e.key === 'review.error.notFound');
  assert.equal(seen.known, 0);
  // 다른 범위(홈 대화 k2)에서 온 차례 번호: 호스트는 그 범위 기록에서만 찾으므로 못 찾음
  const other = hostFor(dir, { entry: async (scope, id) => (scope.key === 'claude:k1' && id === 'e1' ? { id, type: 'ai', parts: [tool(join(dir, 'a.txt'))] } : null) }).host;
  assert.deepEqual((await runRemoteReview('list', { key: 'claude:k2' }, reviewRemoteInput({ scope: 'turn', turn: 'e1' }), other)).files, []);
  // 사람 말 줄(ai 가 아님)도 차례가 아님
  const me = hostFor(dir, { entry: async () => ({ id: 'm1', type: 'me', text: 'x' }) }).host;
  assert.equal((await runRemoteReview('list', { key: 'claude:k1' }, reviewRemoteInput({ scope: 'turn', turn: 'm1' }), me)).reason, 'turn_unknown');
});

test('나가거나 없어진 방은 거절(review_gone), 폴더도 읽지 않음', async () => {
  let read = 0;
  const host = { roomUnavailable: (id) => id === 7, roomDirs: () => { read++; return ['/x']; }, soloContext: async () => null, entry: async () => null, known: null };
  for (const kind of ['list', 'diff']) await assert.rejects(runRemoteReview(kind, { roomId: 7 }, reviewRemoteInput({ scope: 'uncommitted', path: 'a' }), host), (e) => e.code === 'review_gone' && e.key === 'review.error.gone');
  assert.equal(read, 0);
});

test('홈 폴더 전체 세션(protect)은 목록·diff 모두 거절(review_protected), 일반 폴더는 열림, 확인 안 된 폴더는 none + why', { timeout: 120_000 }, async () => {
  const dir = gitRepo();
  const protectedHost = { ...hostFor(dir).host, soloContext: async () => ({ cwd: dir, protect: ['/Users/me/.ssh'] }) };
  for (const kind of ['list', 'diff']) await assert.rejects(runRemoteReview(kind, { key: 'claude:k1' }, reviewRemoteInput({ scope: 'uncommitted', path: 'a.txt' }), protectedHost), (e) => e.code === 'review_protected' && e.key === 'review.error.protected');
  assert.equal((await runRemoteReview('list', { key: 'claude:k1' }, reviewRemoteInput({ scope: 'uncommitted' }), hostFor(dir).host)).git, true);
  const unconfirmed = { ...hostFor(dir).host, soloContext: async () => { throw Object.assign(new Error('x'), { code: 'unconfirmed' }); } };
  assert.deepEqual(await runRemoteReview('list', { key: 'claude:k1' }, reviewRemoteInput({ scope: 'uncommitted' }), unconfirmed), { folders: [], git: false, none: true, why: 'unconfirmed' });
});

test('목록 덜어 내기는 파일 수가 많아도 빠르고(바이트를 한 번만 잼) 결과는 예산 안', () => {
  const files = Array.from({ length: 200 }, (_, i) => ({ path: `${'가'.repeat(1300)}${i}`, status: 'modified', added: 1, removed: 1, staged: false, unstaged: true }));
  let out;
  const ms = cpuMs(() => { out = reviewRemoteList({ folders: [{ name: 'x' }], git: true, scope: 'uncommitted', files, added: 1, removed: 1, more: 0 }); });
  assert.ok(ms < 200, `${ms}ms`);
  assert.ok(bytes(out) <= REMOTE_PAGE_BYTES && out.files.length + out.more === 200);
});

test('파일 하나의 diff 상한은 글자 수가 아니라 UTF-8 바이트: 한글 줄 4만 자(≈120KB 넘음)는 너무 커요, 그 아래는 그대로 오고 봉투도 256KB 안', () => {
  const hunk = (n) => ({ header: '@@ -1,1 +1,1 @@', lines: ['-옛 줄', ...Array.from({ length: n }, (_, i) => `+${String(i).padStart(4, '0')} ${'가'.repeat(30)}`)], hash: 'abcdabcdabcdabcd' });
  const small = { path: 'a.md', status: 'modified', parts: [{ part: 'unstaged', hunks: [hunk(600)] }] }; // 줄 600개 × (3+1+4+1+90 바이트) ≈ 59KB
  const ok = reviewRemoteDiff(small);
  assert.equal(ok.tooLarge, undefined);
  assert.equal(ok.parts[0].hunks[0].hash, 'abcdabcdabcdabcd', '묶음 지문(담기·되돌리기가 같은 묶음인지 Mac 이 다시 맞춰 봄)');
  assert.ok(bytes(ok) <= REVIEW_REMOTE_DIFF_BYTES + 4096);
  // 글자 수로는 12만 자 이하지만 바이트로는 상한을 넘는 한글
  const big = { path: 'b.md', status: 'modified', parts: [{ part: 'unstaged', hunks: [hunk(1400)] }] };
  const chars = big.parts[0].hunks[0].lines.join('\n').length;
  assert.ok(chars < REVIEW_REMOTE_DIFF_BYTES, `글자 수 ${chars} 는 상한 아래`);
  assert.ok(Buffer.byteLength(big.parts[0].hunks[0].lines.join('\n')) > REVIEW_REMOTE_DIFF_BYTES, '바이트는 상한 위');
  const cut = reviewRemoteDiff(big);
  assert.deepEqual([cut.tooLarge, cut.parts, cut.path, cut.status], [true, [], 'b.md', 'modified']);
});

test('상한 안의 한글 diff 는 실제 원격 응답(잠금·서명·base64)으로 보내도 256KB 안에 들어와요', async () => {
  const lines = Array.from({ length: 1000 }, (_, i) => `+${String(i).padStart(4, '0')} ${'한글 줄'.repeat(9)}`); // ≈ 1000 × 90 바이트
  const hunks = [{ header: '@@ -1,0 +1,1000 @@', lines, hash: 'abcdabcdabcdabcd' }];
  assert.ok(Buffer.byteLength(lines.join('\n')) > 80 * 1024 && Buffer.byteLength(lines.join('\n')) <= REVIEW_REMOTE_DIFF_BYTES);
  const t = setup({ review: async () => ({ path: 'a.md', status: 'modified', parts: [{ part: 'unstaged', hunks }] }) });
  const res = await t.ask('review.diff', { key: 'claude:k1', scope: 'uncommitted', path: 'a.md' });
  assert.equal(res.ok, true);
  assert.equal(res.value.tooLarge, undefined);
  assert.ok(res.wire <= REMOTE_BODY_MAX, `봉투 ${res.wire} ≤ ${REMOTE_BODY_MAX}`);
  assert.equal(res.value.parts[0].hunks[0].lines.length, 1000);
});

test('목록은 파일 수가 많거나 이름이 길어도 원격 한 번에 들게 뒤에서부터 덜고 more 에 더해요', async () => {
  const files = Array.from({ length: 200 }, (_, i) => ({ path: `${'깊은폴더/'.repeat(120)}파일${i}.md`.slice(0, 1400), status: 'modified', added: i, removed: 1, staged: false, unstaged: true }));
  assert.ok(bytes({ files }) > 190 * 1024, '시험 자료가 상한을 넘음');
  const out = reviewRemoteList({ folders: [{ name: 'shop', path: '/x' }], git: true, branch: 'main', head: 'abc', scope: 'uncommitted', files, added: 5, removed: 5, more: 0 });
  assert.ok(out.files.length < 200 && out.files.length > 0);
  assert.equal(out.more, 200 - out.files.length);
  assert.deepEqual(out.folders, [{ name: 'shop' }]);
  const t = setup({ review: async () => ({ folders: [{ name: 'shop', path: '/x' }], git: true, scope: 'uncommitted', files, added: 5, removed: 5, more: 0 }) });
  const res = await t.ask('review.list', { key: 'claude:k1', scope: 'uncommitted' });
  assert.equal(res.ok, true);
  assert.ok(res.wire <= REMOTE_BODY_MAX);
  // 저장소가 아니거나 폴더가 없는 결과는 그대로
  assert.deepEqual(reviewRemoteList({ folders: [{ name: 'x', path: '/x' }], git: false }), { folders: [{ name: 'x' }], git: false });
});

test('실제 git: 한글 파일의 목록·diff 가 폰 모양으로 오고, 크기 상한을 넘는 파일은 내용 없이 너무 커요', { timeout: 120_000 }, async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-rreview-')));
  made.push(base);
  const dir = join(base, 'repo');
  mkdirSync(dir);
  g(dir, 'init', '-q', '-b', 'main');
  writeFileSync(join(dir, '메모.md'), '첫째 줄\n둘째 줄\n');
  writeFileSync(join(dir, 'big.md'), '처음\n');
  g(dir, 'add', '.');
  g(dir, 'commit', '-qm', 'init');
  writeFileSync(join(dir, '메모.md'), '첫째 줄\n바뀐 둘째 줄\n셋째 줄\n');
  writeFileSync(join(dir, 'big.md'), `처음\n${Array.from({ length: 2000 }, (_, i) => `${i} ${'가나다라마바사'.repeat(8)}`).join('\n')}\n`); // 한글이 상한(120KB)을 넘음
  const req = (o) => reviewRemoteInput({ scope: 'uncommitted', ...o });
  const list = reviewRemoteList(await reviewListIn([dir], req({}), {}));
  assert.deepEqual(list.folders, [{ name: 'repo' }]);
  assert.deepEqual(list.files.map((f) => f.path), ['big.md', '메모.md']);
  const memo = reviewRemoteDiff(await reviewDiffIn([dir], req({ path: '메모.md' }), { max: REVIEW_REMOTE_DIFF_BYTES }));
  assert.equal(memo.status, 'modified');
  assert.deepEqual(memo.parts[0].hunks[0].lines, [' 첫째 줄', '-둘째 줄', '+바뀐 둘째 줄', '+셋째 줄']);
  const big = reviewRemoteDiff(await reviewDiffIn([dir], req({ path: 'big.md' }), { max: REVIEW_REMOTE_DIFF_BYTES }));
  assert.deepEqual([big.tooLarge, big.parts], [true, []]);
  // 이번 차례: 기록 줄의 실제(절대) 경로가 폴더의 상대 경로로 맞춰져 그 파일만 나옴
  const entry = { id: 'e1', type: 'ai', parts: [D(join(dir, '메모.md'))] };
  const turn = reviewRemoteList(await reviewListIn([dir], { ...req({ scope: 'turn' }), paths: turnPathsFor(entry) }, {}));
  assert.deepEqual(turn.files.map((f) => f.path), ['메모.md']);
  // 폴더 밖·없는 폴더 번호는 실행부가 거절/빈 목록으로
  assert.deepEqual(await reviewListIn([dir], req({ folder: 2 }), {}), { folders: [{ name: 'repo', path: dir }], git: false, none: true });
  await assert.rejects(reviewDiffIn([dir], req({ folder: 2, path: '메모.md' }), {}));
});


// ---------- 담기·빼기·되돌리기(review.act, WP11): Mac 화면과 같은 reviewActIn, 같은 폴더 판정, 되돌리기는 폰이 같은 글로 묻고 그 물음의 표(mark)로만
test('review.act 입력: 폴더·범위·기준·경로·동작·묶음 번호·지문·이번 차례·물음의 표만, 패치 글·경로 목록은 받지 않음, 범위마다 할 수 있는 일은 Mac 과 같음', () => {
  assert.deepEqual(reviewRemoteActInput({ scope: 'uncommitted', action: 'revertHunk', path: 'a.txt', hunk: 1, hash: 'abcdabcdabcdabcd', confirm: '0123456789abcdef', patch: 'x', paths: ['/etc/passwd'], key: 'k' }),
    { folder: 0, scope: 'uncommitted', path: 'a.txt', action: 'revertHunk', hunk: 1, hash: 'abcdabcdabcdabcd', confirm: '0123456789abcdef' });
  assert.deepEqual(reviewRemoteActInput({ scope: 'turn', turn: 'e1', action: 'stageAll' }), { folder: 0, scope: 'turn', action: 'stageAll', turn: 'e1' });
  for (const bad of [
    { scope: 'uncommitted' }, { scope: 'uncommitted', action: 'rm' }, { scope: 'uncommitted', action: 'stage' }, { scope: 'uncommitted', action: 'revertHunk', path: 'a', hunk: 0 },
    { scope: 'uncommitted', action: 'revertHunk', path: 'a', hunk: 0, hash: 'zz' }, { scope: 'staged', action: 'revert', path: 'a' }, { scope: 'branch', action: 'stageAll' },
    { scope: 'uncommitted', action: 'stage', path: '../x' }, { scope: 'uncommitted', action: 'stage', path: '.git/config' }, { scope: 'uncommitted', action: 'revertAll', confirm: 'yes' },
    { scope: 'turn', turn: 5, action: 'stageAll' }, { scope: 'uncommitted', action: 'stageAll', folder: 6 },
  ]) assert.throws(() => reviewRemoteActInput(bad), undefined, JSON.stringify(bad));
});

test('되돌리기 물음(askOf): 폰에 보일 것과 표(mark). 휴지통으로 갈 것·파일 수가 바뀌면 표도 바뀌고, 200개 넘는 이름은 수(awayN)만 더해요', () => {
  const a = askOf({ kind: 'file', name: 'src/a.js', n: 0, fresh: false, away: [] });
  assert.deepEqual(Object.keys(a), ['kind', 'name', 'away', 'mark']);
  assert.match(a.mark, /^[0-9a-f]{16}$/);
  assert.notEqual(askOf({ kind: 'file', name: 'src/a.js', away: ['src/a.js'] }).mark, a.mark);
  assert.notEqual(askOf({ kind: 'all', n: 2, away: [] }).mark, askOf({ kind: 'all', n: 3, away: [] }).mark);
  assert.equal(askOf({ kind: 'file', name: 'src/a.js', away: [] }).mark, a.mark, '같은 물음은 같은 표');
  const many = askOf({ kind: 'all', n: 300, away: Array.from({ length: 300 }, (_, i) => `n${i}.md`) });
  assert.deepEqual([many.away.length, many.awayN], [200, 300]);
  assert.notEqual(many.mark, askOf({ kind: 'all', n: 300, away: Array.from({ length: 300 }, (_, i) => (i === 299 ? 'other.md' : `n${i}.md`)) }).mark, '다 싣지 못한 이름까지 표에 들어감');
});

test('원격 review.act: 범위·모양을 확인한 뒤 실행부(d.reviewAct)에, info 에 reviewAct 표시, 틀린 요청·꺼진 설정은 닿지 않음, 동의 범위 없음', async () => {
  const t = setup({ reviewAct: async () => ({ ok: true }) });
  assert.equal((await t.ask('info', {})).value.reviewAct, true);
  assert.equal((await setup().ask('info', {})).value.reviewAct, undefined, '모르는 Mac 은 표시 없음');
  const ok = await t.ask('review.act', { roomId: 12, scope: 'turn', turn: 'e1', action: 'stageHunk', path: 'a.txt', hunk: 0, hash: 'abcdabcdabcdabcd', patch: '--- x' });
  assert.deepEqual(ok.value, { ok: true });
  assert.deepEqual(t.calls.at(-1), ['act', { roomId: 12 }, { folder: 0, scope: 'turn', path: 'a.txt', action: 'stageHunk', hunk: 0, hash: 'abcdabcdabcdabcd', turn: 'e1' }]);
  const before = t.calls.length;
  for (const args of [{ scope: 'uncommitted', action: 'stageAll' }, { key: 'claude:k1', roomId: 1, scope: 'uncommitted', action: 'stageAll' }, { key: 'claude:k1', scope: 'turn', action: 'stageAll' },
    { roomId: 1, scope: 'branch', action: 'revertAll' }, { roomId: 1, scope: 'uncommitted', action: 'revert', path: '/etc/passwd' }, { roomId: 1, scope: 'uncommitted', action: 'revertAll', confirm: 1 }]) {
    assert.equal((await t.ask('review.act', args)).ok, false, JSON.stringify(args));
  }
  assert.equal(t.calls.length, before);
  const off = setup({ remoteAi: false, reviewAct: async () => ({ ok: true }) });
  assert.deepEqual((await off.ask('review.act', { key: 'claude:k1', scope: 'uncommitted', action: 'stageAll' })).error.code, 'remote_off');
  assert.deepEqual(off.calls, []);
  const { remoteAiScope } = await import('../core/remote.mjs');
  assert.equal(remoteAiScope('review.act', { action: 'revertAll' }), null, '에이전트에게 보내는 것이 없어 동의 범위 없음');
});

test('원격 review.act: "폰에서도 승인 받기"가 꺼진 Mac 은 되돌리기(파일·묶음·모두)를 받지 않고 info 에 reviewRevert 도 없음, 담기·빼기는 그대로', async () => {
  const t = setup({ reviewAct: async () => ({ ok: true }) });
  assert.equal((await t.ask('info', {})).value.reviewRevert, true, '켜진 Mac 은 되돌리기 표시');
  t.prefs.remoteApprovals = false;
  const info = (await t.ask('info', {})).value;
  assert.equal(info.reviewAct, true);
  assert.equal(info.reviewRevert, undefined, '꺼진 Mac 은 폰이 [되돌리기]를 두지 않아요');
  const before = t.calls.length;
  for (const args of [{ action: 'revertAll', confirm: 'abcdabcdabcdabcd' }, { action: 'revert', path: 'a.txt' }, { action: 'revertHunk', path: 'a.txt', hunk: 0, hash: 'abcdabcdabcdabcd' }]) {
    const r = await t.ask('review.act', { roomId: 1, scope: 'uncommitted', ...args });
    assert.equal(r.error?.code, 'approvals_off', JSON.stringify(args));
    assert.equal(r.error?.key, 'main.remoteAi.revertMacOnly');
  }
  assert.equal(t.calls.length, before, '실행부에 닿지 않아요');
  assert.deepEqual((await t.ask('review.act', { roomId: 1, scope: 'uncommitted', action: 'stageAll' })).value, { ok: true });
});

test('되돌리기 물음(askOf): 모두 되돌리기의 표는 되돌릴 파일 목록까지 담아, 수가 같아도 파일이 바뀌면 다시 물어요(목록은 폰에 보내지 않음)', () => {
  const a = askOf({ kind: 'all', n: 2, away: [], paths: ['a.js', 'b.js'] });
  assert.equal(askOf({ kind: 'all', n: 2, away: [], paths: ['b.js', 'a.js'] }).mark, a.mark, '차례는 상관없음');
  assert.notEqual(askOf({ kind: 'all', n: 2, away: [], paths: ['b.js', 'c.js'] }).mark, a.mark);
  assert.equal(a.paths, undefined);
  const src = readFileSync(new URL('../electron/gitReview.mjs', import.meta.url), 'utf8');
  assert.match(src, /await ask\(\{ kind: 'all', n: todo\.length, paths: todo\.map\(\(f\) => f\.path\), \.\.\.trashed\(first\) \}\)/);
});

const trashRec = () => { const moved = []; return { moved, trash: async (abs) => { moved.push(abs); rmSync(abs, { force: true }); } }; };
const untracked = (dir) => g(dir, 'status', '--porcelain');

test('실제 git: 담기·빼기(파일·모두)는 Mac 화면과 같은 결과', { timeout: 120_000 }, async () => {
  const dir = gitRepo();
  const { host } = hostFor(dir);
  const w = trashRec();
  const act = (o, scope = { key: 'claude:k1' }) => runRemoteReviewAct(scope, reviewRemoteActInput({ scope: 'uncommitted', ...o }), host, w);
  assert.deepEqual(await act({ action: 'stage', path: 'a.txt' }), { ok: true });
  assert.equal(g(dir, 'diff', '--cached', '--name-only'), 'a.txt');
  assert.deepEqual(await act({ action: 'unstage', path: 'a.txt' }, { roomId: 12 }), { ok: true });
  assert.equal(g(dir, 'diff', '--cached', '--name-only'), '');
  assert.deepEqual(await act({ action: 'stageAll' }), { ok: true });
  assert.equal(g(dir, 'diff', '--cached', '--name-only'), 'a.txt\nb.txt');
  assert.deepEqual(await runRemoteReviewAct({ key: 'claude:k1' }, reviewRemoteActInput({ scope: 'staged', action: 'unstageAll' }), host, w), { ok: true });
  assert.equal(g(dir, 'diff', '--cached', '--name-only'), '');
});

test('실제 git: 되돌리기는 먼저 물음만(파일 그대로), 틀린 표면 다시 물음, 같은 표여야 되돌려요(파일·모두, 새 파일은 휴지통으로)', { timeout: 120_000 }, async () => {
  const dir = gitRepo();
  writeFileSync(join(dir, 'new.md'), '새 파일\n');
  const { host } = hostFor(dir);
  const w = trashRec();
  const act = (o) => runRemoteReviewAct({ roomId: 12 }, reviewRemoteActInput({ scope: 'uncommitted', ...o }), host, w);
  const ask = await act({ action: 'revert', path: 'a.txt' });
  assert.deepEqual(Object.keys(ask), ['confirm']);
  assert.deepEqual([ask.confirm.kind, ask.confirm.name, ask.confirm.away], ['file', 'a.txt', []]);
  assert.equal(readFileSync(join(dir, 'a.txt'), 'utf8'), '하나\n바뀐 둘\n', '묻기만 하고 바꾸지 않음');
  const wrong = await act({ action: 'revert', path: 'a.txt', confirm: 'f'.repeat(16) });
  assert.deepEqual(wrong, ask, '다른 물음의 표로는 되돌리지 않고 지금 물음을 다시');
  assert.equal(readFileSync(join(dir, 'a.txt'), 'utf8'), '하나\n바뀐 둘\n');
  // 다른 파일의 물음 표로 이 파일을 되돌리지 못해요
  const other = await act({ action: 'revert', path: 'b.txt' });
  assert.ok((await act({ action: 'revert', path: 'a.txt', confirm: other.confirm.mark })).confirm);
  assert.deepEqual(await act({ action: 'revert', path: 'a.txt', confirm: ask.confirm.mark }), { ok: true });
  assert.equal(readFileSync(join(dir, 'a.txt'), 'utf8'), '하나\n둘\n');
  // 새 파일: 휴지통으로 가는 이름을 물음에 싣고, 승인하면 휴지통으로
  const fresh = await act({ action: 'revert', path: 'new.md' });
  assert.deepEqual(fresh.confirm.away, ['new.md']);
  assert.deepEqual(await act({ action: 'revert', path: 'new.md', confirm: fresh.confirm.mark }), { ok: true });
  assert.deepEqual(w.moved, [join(dir, 'new.md')]);
  // 모두: 파일 수가 바뀌면(그사이 하나를 되돌림) 앞의 표로는 되돌리지 않고 새 물음
  writeFileSync(join(dir, 'a.txt'), '하나\n다시 바뀐 둘\n');
  const all = await act({ action: 'revertAll' });
  assert.deepEqual([all.confirm.kind, all.confirm.n], ['all', 2]);
  g(dir, 'checkout', '--', 'b.txt');
  const again = await act({ action: 'revertAll', confirm: all.confirm.mark });
  assert.deepEqual([again.confirm.kind, again.confirm.n], ['all', 1], '물음이 바뀌어 다시 물음');
  assert.equal(readFileSync(join(dir, 'a.txt'), 'utf8'), '하나\n다시 바뀐 둘\n');
  assert.deepEqual(await act({ action: 'revertAll', confirm: again.confirm.mark }), { ok: true });
  assert.equal(untracked(dir), '');
});

test('실제 git: 묶음은 지금 diff 에서 번호·지문이 같을 때만(폰이 본 것이 낡았으면 review_changed), 폰이 받은 지문으로 담기·되돌리기', { timeout: 120_000 }, async () => {
  const dir = gitRepo();
  writeFileSync(join(dir, 'a.txt'), '하나\n바뀐 둘\n');
  const { host } = hostFor(dir);
  const w = trashRec();
  const scope = { key: 'claude:k1' };
  const seen = reviewRemoteDiff(await runRemoteReview('diff', scope, reviewRemoteInput({ scope: 'uncommitted', path: 'a.txt' }), host));
  const hunk = seen.parts.find((p) => p.part === 'unstaged').hunks[0];
  assert.match(hunk.hash, /^[0-9a-f]{16}$/);
  // 그사이 Mac 에서 파일이 또 바뀜 → 폰의 지문은 낡음
  writeFileSync(join(dir, 'a.txt'), '하나\n또 바뀐 둘\n');
  for (const action of ['revertHunk', 'stageHunk']) {
    await assert.rejects(runRemoteReviewAct(scope, reviewRemoteActInput({ scope: 'uncommitted', action, path: 'a.txt', hunk: 0, hash: hunk.hash }), host, w), (e) => e.code === 'review_changed' && e.key === 'review.error.changed', action);
  }
  await assert.rejects(runRemoteReviewAct(scope, reviewRemoteActInput({ scope: 'uncommitted', action: 'stageHunk', path: 'a.txt', hunk: 7, hash: hunk.hash }), host, w), (e) => e.code === 'review_changed', '없는 번호');
  assert.equal(readFileSync(join(dir, 'a.txt'), 'utf8'), '하나\n또 바뀐 둘\n', '아무것도 바뀌지 않음');
  // 다시 읽은 지문: 담기는 바로, 되돌리기는 묻고 승인하면
  const now = reviewRemoteDiff(await runRemoteReview('diff', scope, reviewRemoteInput({ scope: 'uncommitted', path: 'a.txt' }), host)).parts.find((p) => p.part === 'unstaged').hunks[0];
  const ask = await runRemoteReviewAct(scope, reviewRemoteActInput({ scope: 'uncommitted', action: 'revertHunk', path: 'a.txt', hunk: 0, hash: now.hash }), host, w);
  assert.deepEqual([ask.confirm.kind, ask.confirm.name], ['hunk', 'a.txt']);
  assert.deepEqual(await runRemoteReviewAct(scope, reviewRemoteActInput({ scope: 'uncommitted', action: 'revertHunk', path: 'a.txt', hunk: 0, hash: now.hash, confirm: ask.confirm.mark }), host, w), { ok: true });
  assert.equal(readFileSync(join(dir, 'a.txt'), 'utf8'), '하나\n둘\n');
});

test('review.act 거절: 나간 방·홈 폴더 전체 세션·막는 폴더(홈 자체)·없는 폴더 번호·모르는 차례·차례 밖 파일, 어느 것도 파일을 바꾸지 않음', { timeout: 120_000 }, async () => {
  const dir = gitRepo();
  const w = trashRec();
  const req = (o) => reviewRemoteActInput({ scope: 'uncommitted', action: 'stageAll', ...o });
  const gone = { ...hostFor(dir).host, roomUnavailable: () => true };
  await assert.rejects(runRemoteReviewAct({ roomId: 7 }, req({}), gone, w), (e) => e.code === 'review_gone' && e.key === 'review.error.gone');
  const prot = { ...hostFor(dir).host, soloContext: async () => ({ cwd: dir, protect: ['/Users/me/.ssh'] }) };
  await assert.rejects(runRemoteReviewAct({ key: 'claude:k1' }, req({}), prot, w), (e) => e.code === 'review_protected');
  const unconfirmed = { ...hostFor(dir).host, soloContext: async () => { throw Object.assign(new Error('x'), { code: 'unconfirmed' }); } };
  await assert.rejects(runRemoteReviewAct({ key: 'claude:k1' }, req({}), unconfirmed, w), (e) => e.code === 'unconfirmed', '확인받지 않은 폴더는 그 까닭으로');
  // 채널 폴더가 홈 자체(또는 그것을 가리키게 바뀜)면 그 자리는 비워 둬요: 번호는 그대로라 뒤 폴더는 그 번호로
  const homeRoom = { ...hostFor(dir).host, roomDirs: () => [HOME, dir] };
  await assert.rejects(runRemoteReviewAct({ roomId: 12 }, req({ folder: 0 }), homeRoom, w), (e) => e.code === 'review_no_folder');
  assert.equal(g(dir, 'diff', '--cached', '--name-only'), '');
  assert.deepEqual(await runRemoteReviewAct({ roomId: 12 }, req({ folder: 1, action: 'stage', path: 'a.txt' }), homeRoom, w), { ok: true });
  g(dir, 'reset', '-q');
  await assert.rejects(runRemoteReviewAct({ roomId: 12 }, req({ folder: 3 }), hostFor(dir).host, w), (e) => e.code === 'review_no_folder', '없는 폴더 번호');
  // 이번 차례: 모르는 차례는 review_changed, 차례 밖 파일(b.txt)은 목록에 없어 review_changed, 차례 파일만 모두 담기
  const turn = (o) => reviewRemoteActInput({ scope: 'turn', ...o });
  await assert.rejects(runRemoteReviewAct({ key: 'claude:k1' }, turn({ turn: 'nope', action: 'stageAll' }), hostFor(dir).host, w), (e) => e.code === 'review_changed');
  await assert.rejects(runRemoteReviewAct({ key: 'claude:k1' }, turn({ turn: 'e1', action: 'stage', path: 'b.txt' }), hostFor(dir).host, w), (e) => e.code === 'review_changed');
  assert.deepEqual(await runRemoteReviewAct({ key: 'claude:k1' }, turn({ turn: 'e1', action: 'stageAll' }), hostFor(dir).host, w), { ok: true });
  assert.equal(g(dir, 'diff', '--cached', '--name-only'), 'a.txt', '이번 차례 파일만');
  assert.deepEqual(w.moved, []);
  assert.ok(existsSync(join(dir, 'b.txt')));
});

test('원격 review.diff paged: 120KB 를 넘는 diff 도 Mac 화면과 같은 400KB 까지 쪽으로 나눠 보내고(쪽마다 256KB 안), 이어 붙이면 지문까지 그대로', async () => {
  const lines = Array.from({ length: 2500 }, (_, i) => `+${String(i).padStart(4, '0')} ${'한글 줄'.repeat(9)}`); // ≈ 2500 × 90 바이트 ≈ 220KB
  assert.ok(Buffer.byteLength(lines.join('\n')) > REVIEW_REMOTE_DIFF_BYTES);
  const full = { path: 'a.md', status: 'modified', parts: [{ part: 'unstaged', hunks: [{ header: '@@ -1,0 +1,2500 @@', lines, hash: 'abcdabcdabcdabcd' }] }] };
  let got = [];
  const t = setup({ review: async (kind, scope, req, opts) => { got.push(opts); return full; } });
  const old = await t.ask('review.diff', { key: 'claude:k1', scope: 'uncommitted', path: 'a.md' });
  assert.equal(old.value.tooLarge, true, '옛 폰(쪽을 모름)은 그대로 120KB');
  got = [];
  const first = await t.ask('review.diff', { key: 'claude:k1', scope: 'uncommitted', path: 'a.md', paged: true });
  assert.equal(first.ok, true);
  assert.deepEqual(got, [undefined], '상한은 gitReview 의 기본(DIFF_BYTES_MAX, Mac 화면과 같음)');
  assert.ok(first.value.pages > 1);
  const all = [first.value.data];
  for (let page = 1; page < first.value.pages; page++) {
    const next = await t.ask('review.diff', { key: 'claude:k1', scope: 'uncommitted', path: 'a.md', paged: true, page });
    assert.equal(next.value.rev, first.value.rev);
    assert.ok(next.wire <= REMOTE_BODY_MAX, `쪽 ${page} 봉투 ${next.wire}`);
    all.push(next.value.data);
  }
  assert.equal(got.length, 1, '뒤쪽은 0쪽을 물을 때 만든 것을 줌(git 을 다시 부르지 않음)');
  assert.ok(first.wire <= REMOTE_BODY_MAX);
  const back = JSON.parse(all.join(''));
  assert.equal(back.tooLarge, undefined);
  assert.equal(back.parts[0].hunks[0].lines.length, 2500);
  assert.equal(back.parts[0].hunks[0].hash, 'abcdabcdabcdabcd');
  assert.equal((await t.ask('review.diff', { key: 'claude:k1', scope: 'uncommitted', path: 'a.md', paged: true, page: 99 })).ok, false);
  // gitReview 가 너무 크다고 한 것(400KB 넘음)은 쪽으로도 내용 없이
  const big = setup({ review: async () => ({ path: 'b.md', status: 'modified', tooLarge: true, parts: [] }) });
  const one = await big.ask('review.diff', { key: 'claude:k1', scope: 'uncommitted', path: 'b.md', paged: true });
  assert.deepEqual([one.value.pages, JSON.parse(one.value.data).tooLarge], [1, true]);
});
