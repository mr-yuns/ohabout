// 폰의 변경 사항 보기(원격 review.list·review.diff): 읽기만, 폴더·범위 판정은 Mac 화면과 같은 길, 폰용 크기 상한(UTF-8 바이트), 설정 스위치.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as e2ee from '../core/e2ee.mjs';
import { REMOTE_BODY_MAX, REMOTE_PAGE_BYTES, openSigned, sealSigned } from '../core/remote.mjs';
import { PAGE_BYTES, RemoteAi, REMOTE_OPS } from '../electron/remoteAi.mjs';
import { REVIEW_REMOTE_DIFF_BYTES, reviewRemoteDiff, reviewRemoteInput, reviewRemoteList, runRemoteReview, turnPathsFor } from '../electron/remoteReview.mjs';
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
function setup({ remoteAi = true, review } = {}) {
  const sent = [];
  const calls = [];
  const prefs = { remoteAi, remoteApprovals: true };
  const deps = { review: review || (async (kind, scope, req, opts) => { calls.push([kind, scope, req, opts]); return kind === 'list' ? { folders: [{ name: 'shop', path: '/Users/me/shop' }], git: true, files: [], added: 0, removed: 0, more: 0, scope: req.scope } : { path: req.path, status: 'modified', parts: [] }; }) };
  const r = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, prefs: () => prefs, deps, timers: { set: () => 0, clear: () => {} }, log: { info() {}, warn() {}, error() {} } });
  const ask = async (op, args) => {
    const { id, body } = sealSigned({ op, args }, ME, { dir: 'p2m' });
    await r.onMessage({ type: 'remote', id, fromSid: PHONE, body });
    const m = sent.find((x) => openSigned(x.body, ME, { id: x.id, dir: 'm2p' }).value.re === id);
    return { ...openSigned(m.body, ME, { id: m.id, dir: 'm2p' }).value, wire: m.body.length };
  };
  return { ask, calls, prefs };
}

test('원격 요청 종류: 변경 사항은 읽기(list·diff)만 있고 스테이지·되돌리기·바꾸기 요청은 없어요', async () => {
  assert.ok(REMOTE_OPS.includes('review.list') && REMOTE_OPS.includes('review.diff'));
  assert.deepEqual(REMOTE_OPS.filter((o) => o.startsWith('review')), ['review.list', 'review.diff']);
  const t = setup();
  for (const op of ['review.act', 'review.stage', 'review.revert', 'review.apply', 'ai:reviewAct', 'solo:reviewAct']) {
    const res = await t.ask(op, { key: 'claude:k1', scope: 'uncommitted', action: 'revertAll', path: 'a.txt' });
    assert.deepEqual([res.ok, res.error.code], [false, 'bad_op'], op);
  }
  assert.deepEqual(t.calls, [], '실행부에 닿지 않음');
  // 소스에도 쓰는 길을 잇지 않았는지: 원격 쪽 파일은 reviewAct 를 부르지 않고, main.mjs 의 원격 review 칸도 읽는 함수 둘만 씀
  for (const f of ['remoteAi.mjs', 'remoteReview.mjs']) assert.ok(!/reviewAct/.test(readFileSync(new URL(`../electron/${f}`, import.meta.url), 'utf8')), f);
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const block = main.slice(main.indexOf('const remoteAi = new RemoteAi('), main.indexOf('// 작업 공간(ws.*)'));
  assert.ok(/review: \(kind, scope, req, opts\)/.test(block));
  assert.ok(!/reviewActIn|reviewWrite|reviewAct/.test(block), '원격 칸은 쓰는 함수를 쓰지 않음');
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

test('reviewRemoteInput: 폴더·범위·기준·차례 파일·경로만 받고 쓰는 값은 모양 확인에서도 남지 않음', () => {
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
  assert.ok(!/reviewAct|reviewWrite/.test(host + dep));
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
  assert.equal(ok.parts[0].hunks[0].hash, undefined, '지문은 보내지 않음');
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
