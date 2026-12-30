// 작업 공간 레코드·폴더(docs/features.md "작업 공간"): 저절로 생기지 않음, [작업 공간 열기]로만, worktree·브랜치 이름, direct 모드, 닫기, 3일 정리에서 빠짐, 이상한 방 이름·경로
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Workspaces, branchName, branchSlug, workspaceDir, cleanRecord, statusNames } from '../electron/workspace.mjs';
import { seatOwners } from '../electron/seatOwners.mjs';
import { TaskWorktrees, ORPHAN_MS, BRANCH_RE } from '../electron/taskWorktree.mjs';
import { oldTaskWorktree } from './support/oldTaskWorktree.mjs';

const g = (cwd, ...args) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8', timeout: 20000 }).trim();

function setup() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-ws-')));
  const repo = join(base, 'repo');
  mkdirSync(repo);
  g(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'README.md'), 'hi\n');
  mkdirSync(join(repo, 'src'));
  writeFileSync(join(repo, 'src', 'a.js'), '1\n');
  g(repo, 'add', '.');
  g(repo, 'commit', '-qm', 'init');
  const plain = join(base, 'plain');
  mkdirSync(plain);
  writeFileSync(join(plain, 'note.txt'), 'x');
  const root = join(base, 'app', 'workspaces');
  const changes = [];
  const ws = new Workspaces({ root: () => root, server: () => 'http://127.0.0.1:47361', userId: () => 7, onChange: (id, rec, why) => changes.push([id, why]) });
  return { base, repo, plain, root, ws, changes, done: () => rmSync(base, { recursive: true, force: true }) };
}

test('브랜치 슬러그·이름: 영문 소문자·숫자·하이픈만, 한글 이름은 work, 셸 글자·경로 탈출 없음', () => {
  assert.equal(branchSlug('Login Bug Fix!'), 'login-bug-fix');
  assert.equal(branchSlug('로그인 버그'), 'work');
  assert.equal(branchSlug('../../etc; rm -rf ~'), 'etc-rm-rf');
  assert.equal(branchSlug('$(touch /tmp/x)`id`'), 'touch-tmp-x-id');
  assert.equal(branchName(12, '로그인'), 'ohabout/r12-work');
  assert.match('ohabout/r12-work', BRANCH_RE); // 저장된 기존 브랜치도 다시 열고 정리할 수 있다.
  assert.equal(branchName(12, 'a'.repeat(80)).length <= 'ohabout/r12-'.length + 30, true);
  assert.equal(branchName(3, 'x', 2), 'ohabout/r3-x-2');
  for (const t of ['Login', '../..', '한글', 'a'.repeat(90), '-x-', '']) assert.match(branchName(5, t), BRANCH_RE);
  assert.throws(() => branchName('1/../2', 'x'));
  assert.throws(() => branchName(-1, 'x'));
});

test('작업 공간 폴더: 방·사용자 번호는 숫자만(경로 탈출 막기), 서버 주소는 해시로', () => {
  const d = workspaceDir('/r', 'https://ohabout.example', 7, 12);
  assert.match(d, /^\/r\/[0-9a-f]{10}\/7\/room-12$/);
  assert.throws(() => workspaceDir('/r', 's', '../7', 1));
  assert.throws(() => workspaceDir('/r', 's', 7, '../../x'));
  assert.throws(() => workspaceDir('/r', 's', 7, 0));
});

test('번호가 같은 앞사람의 작업 공간을 떼어 내도 커밋하지 않은 일과 원래 저장소의 연결이 이어지고, 새 사람은 같은 저장소를 다시 열 수 있음', async () => {
  const t = setup();
  try {
    const first = await t.ws.open(1, { folder: t.repo, title: 'x' });
    writeFileSync(join(first.dir, 'staged.txt'), '올려 둔 것'); g(first.dir, 'add', 'staged.txt'); writeFileSync(join(first.dir, 'new.txt'), '새 파일');
    const data = {}, seats = seatOwners({ get: (k) => data[k], set: (k, v) => { data[k] = v; }, setNow: (k, v) => { data[k] = v; } }, join(t.base, 'app'));
    seats.setAside('http://127.0.0.1:47361', 7); assert.equal(t.ws.read(1).state, 'none');
    let tree; assert.deepEqual([await seats.relink((rec) => { tree = rec; return t.ws.relink(rec); }), data.leftTrees], [[], []]);
    g(t.repo, 'worktree', 'prune');
    assert.ok(g(t.repo, 'worktree', 'list').includes(tree.dir));
    assert.deepEqual(g(tree.dir, 'status', '--porcelain').split('\n').sort(), ['?? new.txt', 'A  staged.txt']);
    const next = await t.ws.open(1, { folder: t.repo, title: 'x' });
    assert.deepEqual([first.branch, next.branch, next.mode], ['ohabout/r1-x', 'ohabout/r1-x-2', 'worktree']);
    assert.equal(g(tree.dir, 'branch', '--show-current'), 'ohabout/r1-x');
  } finally { t.done(); }
});

test('앞사람의 작업 공간을 알리지 못한 사이 새 사람이 같은 자리에 열었으면, 늦게 알려도 새 작업 폴더의 연결을 가로채지 않음. 여는 쪽이 먼저 알리면 둘 다 이어짐', async () => {
  for (const early of [false, true]) {
    const t = setup();
    try {
      const first = await t.ws.open(1, { folder: t.repo, title: 'x' }); writeFileSync(join(first.dir, 'new.txt'), '새 파일');
      const data = {}, seats = seatOwners({ get: (k) => data[k], set: (k, v) => { data[k] = v; }, setNow: (k, v) => { data[k] = v; } }, join(t.base, 'app'));
      seats.setAside('http://127.0.0.1:47361', 7); const [tree] = data.leftTrees, relink = () => seats.relink((rec) => t.ws.relink(rec));
      if (early) t.ws.beforeOpen = relink;
      const open = () => t.ws.open(1, { folder: t.repo, title: 'x' });
      const next = await open().catch(open); // 알리지 않았으면 git 이 처음에는 "이미 등록된 worktree"로 거절하고, 되돌리며 옛 연결을 지워요
      assert.deepEqual([await relink(), data.leftTrees], [[], []]);
      assert.equal(g(next.dir, 'branch', '--show-current'), next.branch); assert.equal(g(next.dir, 'status', '--porcelain'), '');
      assert.equal(readFileSync(join(tree.dir, 'new.txt'), 'utf8'), '새 파일', '앞사람의 폴더는 지우지 않아요');
      if (early) { g(t.repo, 'worktree', 'prune'); assert.deepEqual([g(tree.dir, 'branch', '--show-current'), g(tree.dir, 'status', '--porcelain')], [first.branch, '?? new.txt']); }
    } finally { t.done(); }
  }
});

test('저절로 생기지 않음: 열기 전에는 레코드·폴더가 없음(읽기·세션 읽기·일지 쓰기로도 만들지 않음)', () => {
  const t = setup();
  try {
    assert.equal(t.ws.get(1), null);
    assert.equal(t.ws.has(1), false);
    assert.deepEqual(t.ws.session(1, 'claude'), {});
    assert.equal(t.ws.setSession(1, 'claude', { id: 'x' }), null);
    assert.equal(t.ws.journal(1, { kind: 'turn', request: 'a' }), null);
    assert.equal(t.ws.save(1, { platform: 'kiro' }), null);
    assert.deepEqual(t.ws.rooms(), []);
    assert.equal(existsSync(t.root), false);
    assert.deepEqual(t.changes, []);
  } finally { t.done(); }
});

test('[작업 공간 열기] git 폴더 → worktree 와 이름 있는 브랜치, 원래 체크아웃 git status 깨끗, 두 번 열어도 하나', async () => {
  const t = setup();
  try {
    const rec = await t.ws.open(12, { folder: t.repo, platform: 'kiro', title: 'Login Bug' });
    assert.equal(rec.mode, 'worktree');
    assert.equal(rec.branch, 'ohabout/r12-login-bug');
    assert.equal(rec.dir, join(rec.home, 'repo'));
    assert.equal(rec.cwd, rec.dir);
    assert.equal(rec.platform, 'kiro');
    assert.equal(g(rec.dir, 'rev-parse', '--abbrev-ref', 'HEAD'), 'ohabout/r12-login-bug');
    assert.equal(rec.base, g(t.repo, 'rev-parse', 'HEAD'));
    assert.equal(g(t.repo, 'status', '--porcelain'), '');
    assert.equal(g(t.repo, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
    assert.equal((readFileSync(join(rec.home, 'workspace.json'), 'utf8').length > 0), true);
    const again = await t.ws.open(12, { folder: t.plain, platform: 'claude', title: 'other' });
    assert.equal(again.dir, rec.dir);
    assert.deepEqual(t.ws.rooms(), [12]);
    assert.deepEqual(t.changes.map((c) => c[1]), ['open']);
  } finally { t.done(); }
});

test('저장소 안쪽 폴더를 고르면 worktree 의 같은 자리가 cwd, 브랜치 이름이 겹치면 -2', async () => {
  const t = setup();
  try {
    g(t.repo, 'branch', 'ohabout/r5-x');
    const rec = await t.ws.open(5, { folder: join(t.repo, 'src'), platform: 'claude', title: 'x' });
    assert.equal(rec.branch, 'ohabout/r5-x-2');
    assert.equal(rec.cwd, join(rec.dir, 'src'));
    assert.equal(readFileSync(join(rec.cwd, 'a.js'), 'utf8'), '1\n');
  } finally { t.done(); }
});

test('direct 모드: git 이 아닌 폴더, 옮겨 온 방(git 이어도)은 세션을 그대로 이어요', async () => {
  const t = setup();
  try {
    const a = await t.ws.open(1, { folder: t.plain, platform: 'claude' });
    assert.equal(a.mode, 'direct');
    assert.equal(a.cwd, t.plain);
    const b = await t.ws.open(2, { folder: t.repo, platform: 'claude', migrate: { claude: { id: 'sess-1' }, kiro: { id: 'k-1', systemSent: 'k-1' }, 'bad id': { id: 'x' } } });
    assert.equal(b.mode, 'direct');
    assert.equal(b.cwd, t.repo);
    assert.equal(b.sessions.claude.id, 'sess-1');
    assert.equal(b.sessions.kiro.systemSent, 'k-1');
    assert.equal(b.sessions['bad id'], undefined);
    assert.equal(g(t.repo, 'branch', '--list', 'ohabout/*'), '');
    assert.equal(g(t.repo, 'status', '--porcelain'), '');
    assert.equal(existsSync(join(t.plain, 'WORK.md')), false);
  } finally { t.done(); }
});

test('이상한 경로: 상대 경로·없는 폴더·파일·앱 작업 공간 폴더 안은 받지 않음', async () => {
  const t = setup();
  try {
    await assert.rejects(t.ws.open(1, { folder: 'relative/x', platform: 'claude' }), /폴더/);
    await assert.rejects(t.ws.open(1, { folder: join(t.base, 'nope'), platform: 'claude' }), /찾지 못했어요/);
    await assert.rejects(t.ws.open(1, { folder: join(t.plain, 'note.txt'), platform: 'claude' }), /폴더가 아니에요/);
    const rec = await t.ws.open(2, { folder: t.repo, platform: 'claude', title: 'a' });
    await assert.rejects(t.ws.open(3, { folder: rec.dir, platform: 'claude' }), /작업 공간 폴더 안/);
    // 링크로 들어가도 실제 경로로 봐요
    symlinkSync(rec.dir, join(t.base, 'link'));
    await assert.rejects(t.ws.open(4, { folder: join(t.base, 'link'), platform: 'claude' }), /작업 공간 폴더 안/);
    assert.equal(t.ws.has(1) || t.ws.has(3) || t.ws.has(4), false);
  } finally { t.done(); }
});

test('레코드 손상·바꿔 끼우기: 다른 방 번호·이상한 모드·브랜치면 없는 것으로 봐요', () => {
  assert.equal(cleanRecord({ roomId: 2, mode: 'direct', folder: '/a', cwd: '/a' }, 3), null);
  assert.equal(cleanRecord({ roomId: 3, mode: 'other', folder: '/a', cwd: '/a' }, 3), null);
  assert.equal(cleanRecord({ roomId: 3, mode: 'worktree', folder: '/a', cwd: '/a', dir: '/a/repo', top: '/a', branch: 'main' }, 3), null);
  assert.equal(cleanRecord({ roomId: 3, mode: 'direct', folder: 'a', cwd: '/a' }, 3), null);
  assert.ok(cleanRecord({ roomId: 3, mode: 'direct', folder: '/a', cwd: '/a' }, 3));
});

test('세션 칸: 플랫폼별 하나, undefined 는 지움', async () => {
  const t = setup();
  try {
    await t.ws.open(1, { folder: t.plain, platform: 'claude' });
    t.ws.setSession(1, 'claude', { id: 's1', name: { id: 's1', name: 'a' } });
    t.ws.setSession(1, 'kiro', { id: 'k1' });
    assert.equal(t.ws.session(1, 'claude').id, 's1');
    t.ws.setSession(1, 'claude', { id: undefined, name: undefined });
    assert.deepEqual(t.ws.session(1, 'claude'), {});
    assert.equal(t.ws.session(1, 'kiro').id, 'k1');
  } finally { t.done(); }
});

test('일지: 잠그는 함수가 있으면 journal.bin 에 잠가 두고, 없으면 메모리에만(디스크에 평문을 쓰지 않음)', async () => {
  const t = setup();
  try {
    const key = Buffer.alloc(32, 1);
    const seal = (room, kind, b) => Buffer.concat([Buffer.from(`${kind}:${room}:`), Buffer.from(b).map((x, i) => x ^ key[i % 32])]);
    const open = (room, kind, blob) => { const head = `${kind}:${room}:`; const s = Buffer.from(blob); if (s.subarray(0, head.length).toString() !== head) throw new Error('bad'); return s.subarray(head.length).map((x, i) => x ^ key[i % 32]); };
    const ws = new Workspaces({ root: () => t.root, server: () => 's', userId: () => 7, seal, open });
    await ws.open(3, { folder: t.plain, platform: 'kiro' });
    ws.journal(3, { kind: 'turn', platform: 'kiro', request: '로그인 고쳐 줘', summary: '로그인 오류를 고쳤어요', files: ['src/a.js'] });
    const file = join(ws.dirOf(3), 'journal.bin');
    assert.ok(existsSync(file));
    assert.equal(readFileSync(file).includes(Buffer.from('로그인')), false);
    assert.deepEqual(ws.readJournal(3).map((e) => [e.seq, e.kind]), [[1, 'note'], [2, 'turn']]);
    assert.deepEqual(ws.recent(3), ['로그인 오류를 고쳤어요']);
    // 잠글 수 없으면 메모리에만
    await t.ws.open(4, { folder: t.plain, platform: 'kiro' });
    t.ws.journal(4, { kind: 'turn', request: 'x' });
    assert.equal(existsSync(join(t.ws.dirOf(4), 'journal.bin')), false);
    assert.equal(t.ws.readJournal(4).length, 2);
  } finally { t.done(); }
});

test('닫기: 깨끗하면 worktree·브랜치·폴더를 치움, 원래 체크아웃은 그대로', async () => {
  const t = setup();
  try {
    const rec = await t.ws.open(12, { folder: t.repo, platform: 'kiro', title: 'Login' });
    let removed = null;
    let asked = null;
    const r = await t.ws.close(12, { confirm: async (c) => { asked = c; return true; }, beforeRemove: async (x) => { removed = x.roomId; } });
    assert.deepEqual([asked.mode, asked.dirty, asked.ahead, asked.branch], ['worktree', 0, 0, 'ohabout/r12-login'], '깨끗해도 늘 확인을 거침');
    assert.deepEqual(r, { closed: true, keptBranch: '', mode: 'worktree' });
    assert.equal(removed, 12);
    assert.equal(existsSync(rec.home), false);
    assert.equal(g(t.repo, 'branch', '--list', 'ohabout/*'), '');
    assert.equal(g(t.repo, 'worktree', 'list').split('\n').length, 1);
    assert.equal(g(t.repo, 'status', '--porcelain'), '');
    assert.equal(t.ws.has(12), false);
    assert.deepEqual(t.changes.map((c) => c[1]), ['open', 'close']);
  } finally { t.done(); }
});

test('닫기: 확인하지 않으면 지우지 않음(변경 수·파일·무시하는 파일을 확인 창에 넘김), 확인하면 지움. 이 브랜치에만 있는 커밋이 있으면 브랜치는 남김', async () => {
  const t = setup();
  try {
    const rec = await t.ws.open(12, { folder: t.repo, platform: 'kiro', title: 'Login' });
    writeFileSync(join(rec.dir, 'src', 'a.js'), 'changed\n');
    writeFileSync(join(rec.dir, 'new.txt'), 'n');
    writeFileSync(join(rec.dir, '.gitignore'), 'node_modules/\n');
    mkdirSync(join(rec.dir, 'node_modules'));
    writeFileSync(join(rec.dir, 'node_modules', 'x.js'), 'x');
    const ask = await t.ws.close(12, { confirm: async () => false });
    assert.equal(ask.closed, false);
    assert.equal(ask.cancelled, true);
    assert.equal(ask.dirty, 3);
    assert.deepEqual(ask.files.sort(), ['.gitignore', 'new.txt', 'src/a.js']);
    assert.deepEqual([ask.ignored, ask.ignoredNames], [1, ['node_modules/']]);
    assert.ok(existsSync(rec.dir));
    assert.equal((await t.ws.close(12)).closed, false, '확인 함수가 없으면 지우지 않음');
    // 커밋만 있는 경우
    g(rec.dir, 'add', '.');
    g(rec.dir, 'commit', '-qm', 'work');
    const ask2 = await t.ws.close(12, { confirm: async () => false });
    assert.equal(ask2.dirty, 0);
    assert.equal(ask2.ahead, 1);
    const r = await t.ws.close(12, { confirm: async () => true });
    assert.equal(r.closed, true);
    assert.equal(r.keptBranch, 'ohabout/r12-login');
    assert.equal(g(t.repo, 'branch', '--list', 'ohabout/*').replace('*', '').trim(), 'ohabout/r12-login');
    assert.equal(existsSync(rec.dir), false);
    assert.equal(g(t.repo, 'status', '--porcelain'), '');
  } finally { t.done(); }
});

test('닫기: 다른 브랜치에 합친 커밋이면 브랜치도 지움', async () => {
  const t = setup();
  try {
    const rec = await t.ws.open(9, { folder: t.repo, platform: 'kiro', title: 'm' });
    writeFileSync(join(rec.dir, 'b.txt'), 'b');
    g(rec.dir, 'add', '.');
    g(rec.dir, 'commit', '-qm', 'b');
    g(t.repo, 'merge', '-q', '--ff-only', rec.branch);
    const r = await t.ws.close(9, { confirm: async () => true });
    assert.equal(r.closed, true);
    assert.equal(r.keptBranch, '');
  } finally { t.done(); }
});

test('3일 정리(TaskWorktrees.sweep)는 작업 공간 worktree 를 지우지 않음', async () => {
  const t = setup();
  try {
    const rec = await t.ws.open(12, { folder: t.repo, platform: 'kiro', title: 'x' });
    oldTaskWorktree(join(t.base, 'app', 'task-worktrees'), 12, 'e1', t.repo); // 옛 앱이 남긴 맡긴 일 폴더
    const later = new TaskWorktrees(join(t.base, 'app', 'task-worktrees'), { now: () => Date.now() + ORPHAN_MS * 10 });
    assert.equal(await later.sweep(), 1); // 맡긴 일의 worktree 는 지움
    assert.ok(existsSync(join(rec.dir, '.git')));
    assert.equal(g(rec.dir, 'rev-parse', '--abbrev-ref', 'HEAD'), rec.branch);
  } finally { t.done(); }
});

test('크기: 작업 공간 폴더(worktree 포함)를 세고 링크는 따라가지 않음', async () => {
  const t = setup();
  try {
    const rec = await t.ws.open(1, { folder: t.repo, platform: 'kiro', title: 'x' });
    writeFileSync(join(rec.dir, 'big.bin'), Buffer.alloc(50000));
    symlinkSync('/usr', join(rec.dir, 'usr-link'));
    const s = await t.ws.sizeNow(1);
    assert.ok(s.bytes >= 50000 && s.bytes < 5e6);
  } finally { t.done(); }
});

// ---------- 서버 동기화(workspaceSync.mjs): 평문은 상태·플랫폼만, 이름·브랜치·요약은 잠근 값으로, 경로·세션 번호는 올리지 않음
import * as e2ee from '../core/e2ee.mjs';
import { openAtRest } from '../core/sealed.mjs';
import { WorkspaceSync, workspaceShown } from '../electron/workspaceSync.mjs';
import { memoryList, memoryPath } from '../electron/memoryFiles.mjs';

test('서버 동기화: 잠근 값만 올리고(경로·세션 번호 없음), 409 면 서버 판 위에 다시, 닫으면 지움, 옛 서버(404)면 멈춤', async () => {
  const pair = e2ee.generateKeyPair();
  const me = { userId: 7, publicKey: pair.publicKey, privateKey: pair.privateKey };
  const rec = { roomId: 3, mode: 'worktree', folder: '/Users/me/secret-project', cwd: '/x', dir: '/x', branch: 'ohabout/r3-login', platform: 'kiro', state: 'working', sessions: { kiro: { id: 'SESSION-ID' } } };
  let row = { exists: true, rev: 4 };
  const sent = [];
  let first = true;
  const api = async (method, path, body) => {
    sent.push([method, path, body]);
    if (method === 'GET') return row;
    if (method === 'PUT' && first) { first = false; row = { exists: true, rev: 5 }; throw Object.assign(new Error('stale'), { status: 409, code: 'stale', detail: row }); }
    if (method === 'PUT') return { rev: body.baseRev + 1 };
    return { deleted: true };
  };
  let current = rec;
  const sync = new WorkspaceSync({ api, me: () => me, record: () => current, recent: () => ['로그인 고침'], title: () => '로그인 버그' });
  assert.equal(await sync.push(3), 'put');
  const put = sent.filter((x) => x[0] === 'PUT').at(-1)[2];
  assert.deepEqual([put.baseRev, put.state, put.platform], [5, 'working', 'kiro']);
  const plain = JSON.stringify(put);
  for (const secret of ['secret-project', 'SESSION-ID', '/Users/', 'ohabout/r3-login', '로그인']) assert.ok(!plain.includes(secret), secret);
  assert.deepEqual(openAtRest(put.sealed, me, { key: 'ws:3', rev: 6 }), workspaceShown(rec, { title: '로그인 버그', recent: ['로그인 고침'] }));
  assert.equal(workspaceShown(rec).folderLabel, 'secret-project', '폴더는 이름만(잠근 값 안)');
  current = null;
  assert.equal(await sync.push(3), 'deleted');
  const old = new WorkspaceSync({ api: async () => { throw Object.assign(new Error('없음'), { status: 404, code: 'not_found' }); }, me: () => me, record: () => rec });
  assert.equal(await old.push(3), 'skip');
  assert.equal(old.unsupported, true);
  assert.equal(await new WorkspaceSync({ api, me: () => null, record: () => rec }).push(3), 'skip', '잠겨 있으면 올리지 않음');
});

test('/memory 에 작업 기억(WORK.md)과 그 플랫폼 진입 파일이 보이고, 예전 번호는 그대로', () => {
  const ws = { home: '/w/room-3', dir: '/w/room-3/repo', memory: { entries: { claude: { method: 'parent', path: '/w/room-3/CLAUDE.md' }, kiro: { method: 'prompt', path: '' } } } };
  const exists = () => true;
  const plain = memoryList('claude', '/w/room-3/repo', { exists, home: '/h', env: {} });
  const withWs = memoryList('claude', '/w/room-3/repo', { exists, home: '/h', env: {}, workspace: ws });
  assert.deepEqual(withWs.slice(0, plain.length), plain);
  assert.deepEqual(withWs.slice(plain.length).map((x) => [x.label, x.scope]), [['작업 기억 (WORK.md)', 'workspace'], ['작업 기억 진입 파일 (room-3/CLAUDE.md)', 'workspace']]);
  assert.equal(memoryPath('claude', '/w/room-3/repo', plain.length, { exists, workspace: ws }), '/w/room-3/WORK.md');
  assert.equal(memoryList('kiro', '/w/room-3/repo', { exists, home: '/h', env: {}, workspace: ws }).filter((x) => x.scope === 'workspace').length, 1, 'prompt 방법은 진입 파일이 없음');
});

// ---------- 3a-1 검토 고침: 읽지 못함·반쯤 열림·되돌리기·잠금·방 정리
import { git as realGit } from '../electron/taskWorktree.mjs';
import { WorkspaceMemory } from '../electron/workspaceMemory.mjs';
import { leftoverReason } from '../core/workspaceText.mjs';
import { workspaceCloseText } from '../electron/dialogText.mjs';
import { koT } from '../core/i18n/index.mjs';

test('지우기 바로 전에 변경을 다시 견줘요: 묻는 동안 바뀐 것이 있으면 지우지 않고 바뀐 내용으로 다시 물어요', async () => {
  const t = setup();
  try {
    const rec = await t.ws.open(5, { folder: t.repo, platform: 'kiro', title: 'x' });
    writeFileSync(join(rec.dir, 'work.txt'), '하나');
    const seen = [];
    // 첫 물음 동안 새 파일, 둘째 물음 동안 같은 파일을 또 고침, 셋째에는 그대로
    const r = await t.ws.close(5, { confirm: async (check) => {
      seen.push(check.files);
      if (seen.length === 1) writeFileSync(join(rec.dir, '새 메모.txt'), '둘');
      if (seen.length === 2) writeFileSync(join(rec.dir, 'work.txt'), '하나 더 길게');
      return true;
    } });
    assert.equal(r.closed, true);
    assert.deepEqual(seen, [['work.txt'], ['work.txt', '새 메모.txt'], ['work.txt', '새 메모.txt']]);
    assert.equal(existsSync(rec.dir), false);
    // 다시 물었을 때 취소하면 모두 그대로
    const two = await t.ws.open(6, { folder: t.repo, platform: 'kiro', title: 'y' });
    let n = 0;
    const kept = await t.ws.close(6, { confirm: async () => { n += 1; if (n === 1) writeFileSync(join(two.dir, 'late.txt'), '늦은 변경'); return n === 1; } });
    assert.deepEqual([n, kept.closed, kept.cancelled], [2, false, true]);
    assert.equal(readFileSync(join(two.dir, 'late.txt'), 'utf8'), '늦은 변경');
    assert.equal((await t.ws.close(6)).closed, false, '확인 없이는 지우지 않음');
  } finally { t.done(); }
});

test('남은 작업 폴더 삭제도 묻는 동안 바뀌면: 하나는 다시 묻고, [모두 삭제]는 그 폴더만 두고 까닭을 남겨요', async () => {
  const t = setup();
  try {
    const recs = [];
    for (const id of [2, 3]) {
      const rec = await t.ws.open(id, { folder: t.repo, platform: 'kiro', title: `r${id}` });
      writeFileSync(join(rec.dir, 'a.txt'), '변경');
      assert.equal((await t.ws.retire(id)).kept, true);
      recs.push(rec);
    }
    const all = await t.ws.discardAll({ confirm: async (n) => { assert.equal(n, 2); writeFileSync(join(recs[1].dir, 'b.txt'), '그사이'); return true; }, nameOf: (x) => `방 ${x.roomId}` });
    assert.equal(all.closed, 1);
    assert.deepEqual(all.failed.map((x) => [x.roomId, x.why]), [[3, koT('main.workspace.changedWhileAsking')]]);
    assert.ok(existsSync(join(recs[1].dir, 'b.txt')));
    assert.deepEqual(await t.ws.discardAll({ confirm: async () => false }), { closed: 0, failed: [], cancelled: true });
    let n = 0;
    assert.equal((await t.ws.discard(3, { confirm: async (check) => { n += 1; if (n === 1) writeFileSync(join(recs[1].dir, 'c.txt'), '또'); assert.equal(check.dirty, n + 1); return true; } })).closed, true);
    assert.equal(n, 2);
    assert.equal((await t.ws.discard(3)).closed, false);
  } finally { t.done(); }
});

test('읽지 못하는 레코드는 "없음"과 달라요: 폴더·레코드를 지우지 않고 열기를 거절, 남은 작업 폴더 목록에 보여요', async () => {
  const t = setup();
  try {
    const rec = await t.ws.open(5, { folder: t.repo, platform: 'kiro', title: 'x' });
    writeFileSync(join(rec.dir, 'work.txt'), '내 작업');
    writeFileSync(join(rec.home, 'workspace.json'), '{ 깨짐');
    assert.equal(t.ws.read(5).state, 'bad');
    assert.equal(t.ws.get(5), null);
    await assert.rejects(t.ws.open(5, { folder: t.repo, platform: 'kiro', title: 'x' }), (e) => e.code === 'ws_leftover');
    assert.equal(readFileSync(join(rec.dir, 'work.txt'), 'utf8'), '내 작업', '지우지 않음');
    assert.deepEqual(t.ws.leftovers().map((x) => [x.roomId, x.kind]), [[5, 'broken']]);
    assert.equal(t.ws.leftoverPath(5), rec.home);
    assert.equal(t.ws.read(6).state, 'none');
  } finally { t.done(); }
});

test('반쯤 열린 뒤 다시 열기: 레코드 없이 폴더만 남았으면 거절하고, 목록에서 지운 뒤에는 열려요', async () => {
  const t = setup();
  try {
    const home = t.ws.dirOf(8);
    mkdirSync(join(home, 'repo'), { recursive: true });
    writeFileSync(join(home, 'repo', 'x.txt'), 'x');
    await assert.rejects(t.ws.open(8, { folder: t.repo, platform: 'kiro', title: 'x' }), (e) => e.code === 'ws_leftover');
    assert.ok(existsSync(join(home, 'repo', 'x.txt')));
    assert.equal((await t.ws.discard(8, { confirm: async () => true })).closed, true);
    assert.equal(existsSync(home), false);
    const rec = await t.ws.open(8, { folder: t.repo, platform: 'kiro', title: 'x' });
    assert.equal(rec.mode, 'worktree');
    // 빈 폴더만 남은 것은 그냥 씀
    mkdirSync(t.ws.dirOf(9), { recursive: true });
    assert.equal((await t.ws.open(9, { folder: t.plain, platform: 'kiro' })).mode, 'direct');
  } finally { t.done(); }
});

test('열다 실패하면 이번에 만든 worktree·브랜치·폴더만 되돌려요', async () => {
  const t = setup();
  try {
    g(t.repo, 'branch', 'keep-me');
    const failing = async (args, o) => {
      const out = await realGit(args, o);
      if (args.includes('worktree') && args.includes('add')) throw new Error('디스크가 가득 찼어요');
      return out;
    };
    const ws = new Workspaces({ root: () => t.root, server: () => 's', userId: () => 7, gitRun: failing });
    await assert.rejects(ws.open(4, { folder: t.repo, platform: 'kiro', title: 'Fail' }), /디스크/);
    assert.equal(g(t.repo, 'branch', '--list', 'ohabout/*'), '');
    assert.equal(g(t.repo, 'worktree', 'list').split('\n').length, 1);
    assert.equal(existsSync(ws.dirOf(4)), false);
    assert.match(g(t.repo, 'branch', '--list', 'keep-me'), /keep-me/, '원래 있던 브랜치는 그대로');
    assert.equal(g(t.repo, 'status', '--porcelain'), '');
  } finally { t.done(); }
});

test('동시 열기·닫기: 같은 방을 두 번 만들거나 닫지 않고(겹친 열기는 앞의 것이 끝나기를 기다려 이어 감), 닫기를 확인하는 동안 열기·닫기가 겹치지 않아요', async () => {
  const t = setup();
  try {
    const [a, b] = await Promise.allSettled([t.ws.open(6, { folder: t.repo, platform: 'kiro', title: 'x' }), t.ws.open(6, { folder: t.repo, platform: 'kiro', title: 'x' })]);
    assert.deepEqual([a.status, b.status], ['fulfilled', 'fulfilled'], '다시 누르게 하지 않음');
    assert.equal(a.value.id, b.value.id, '같은 작업 공간');
    assert.equal(g(t.repo, 'branch', '--list', 'ohabout/*').split('\n').length, 1);
    let release;
    const waiting = new Promise((r) => { release = r; });
    const first = t.ws.close(6, { confirm: () => waiting });
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(t.ws.isBusy(6), true, '확인 창이 떠 있는 동안 잠김');
    await assert.rejects(t.ws.close(6, { confirm: async () => true }), (e) => e.code === 'ws_busy');
    t.ws.openWaitMs = 30;
    await assert.rejects(t.ws.open(6, { folder: t.repo }), (e) => e.code === 'ws_busy', '오래 기다려도 끝나지 않으면 알림');
    release(true);
    assert.equal((await first).closed, true);
    assert.equal(t.ws.isBusy(6), false);
    assert.equal(t.ws.has(6), false);
  } finally { t.done(); }
});

test('방 정리(retire): 변경이 없으면 닫기와 같고, 있으면 작업 폴더·브랜치는 남기고 진입 파일·exclude 묶음만 치운 뒤 "대화 없음"으로', async () => {
  const t = setup();
  try {
    const mem = new WorkspaceMemory();
    // 깨끗함 → 닫기와 같음
    await t.ws.open(1, { folder: t.repo, platform: 'kiro', title: 'clean' });
    assert.equal((await t.ws.retire(1, { beforeRemove: (x) => mem.remove(x) })).closed, true);
    assert.equal(t.ws.has(1), false);
    // 변경 있음 → 남김
    let rec = await t.ws.open(2, { folder: t.repo, platform: 'kiro', title: 'dirty' });
    rec = t.ws.save(2, { memory: (await mem.prepare(rec, 'kiro', { newSession: true })).memory });
    writeFileSync(join(rec.dir, 'src', 'a.js'), 'changed\n');
    const r = await t.ws.retire(2, { title: '더러운 방', beforeRemove: (x) => mem.remove(x) });
    assert.deepEqual([r.kept, r.dirty], [true, 1]);
    const after = t.ws.get(2);
    assert.ok(after.orphan);
    assert.deepEqual(after.memory.entries, {});
    assert.equal(readFileSync(join(rec.dir, 'src', 'a.js'), 'utf8'), 'changed\n');
    assert.equal(existsSync(join(rec.dir, '.kiro')), false, 'ohabout 이 만든 진입 파일은 치움');
    assert.doesNotMatch(readFileSync(join(t.repo, '.git/info/exclude'), 'utf8'), /ohabout/);
    assert.match(g(t.repo, 'branch', '--list', 'ohabout/*'), /ohabout\/r2-dirty/);
    assert.deepEqual(t.ws.leftovers().map((x) => [x.roomId, x.kind, x.branch, x.title]), [[2, 'orphan', 'ohabout/r2-dirty', '더러운 방']]);
    assert.equal(t.ws.leftoverPath(2), rec.dir);
    // 설정의 [지우기]: 닫기와 같게(커밋 없는 브랜치도 지움)
    assert.equal((await t.ws.discard(2, { confirm: async () => true, beforeRemove: (x) => mem.remove(x) })).closed, true);
    assert.deepEqual(t.ws.leftovers(), []);
    assert.equal(g(t.repo, 'branch', '--list', 'ohabout/*'), '');
    // direct 모드는 사용자 폴더를 지우지 않으므로 늘 닫기와 같음
    await t.ws.open(3, { folder: t.plain, platform: 'kiro' });
    assert.equal((await t.ws.retire(3)).closed, true);
    assert.ok(existsSync(join(t.plain, 'note.txt')));
  } finally { t.done(); }
});

test('닫기 전 확인: ohabout 이 만든 작업 기억 진입 파일(·폴더)은 "git 이 무시하는 파일"로 세지 않아요', async () => {
  const t = setup();
  try {
    const mem = new WorkspaceMemory();
    for (const [room, ai] of [[1, 'kiro'], [2, 'antigravity']]) {
      let rec = await t.ws.open(room, { folder: t.repo, platform: ai, title: ai });
      rec = t.ws.save(room, { memory: (await mem.prepare(rec, ai, { newSession: true })).memory });
      mkdirSync(join(rec.dir, 'node_modules'));
      writeFileSync(join(rec.dir, 'node_modules', 'a.js'), 'a');
      writeFileSync(join(rec.dir, '.gitignore'), 'node_modules/\n');
      const c = await t.ws.closeCheck(room);
      assert.deepEqual(c.ignoredNames, ['node_modules/'], ai);
    }
  } finally { t.done(); }
});

test('방 정리: git 이 무시하는 파일(.env 등)만 있어도 지우지 않고 남기고, 남은 까닭을 목록에 보여요(ohabout 진입 파일은 세지 않음)', async () => {
  const t = setup();
  try {
    const mem = new WorkspaceMemory();
    writeFileSync(join(t.repo, '.gitignore'), '.env\n');
    g(t.repo, 'add', '.');
    g(t.repo, 'commit', '-qm', 'ignore');
    // ohabout 진입 파일만 있으면 깨끗한 것으로 봐 닫음
    let a = await t.ws.open(1, { folder: t.repo, platform: 'kiro', title: 'a' });
    a = t.ws.save(1, { memory: (await mem.prepare(a, 'kiro', { newSession: true })).memory });
    assert.equal((await t.ws.retire(1, { beforeRemove: (x) => mem.remove(x) })).closed, true);
    // .env 만 있음 → 남김
    const b = await t.ws.open(2, { folder: t.repo, platform: 'kiro', title: 'b' });
    writeFileSync(join(b.dir, '.env'), 'SECRET=1\n');
    const r = await t.ws.retire(2, { beforeRemove: (x) => mem.remove(x) });
    assert.deepEqual([r.kept, r.dirty, r.ignored], [true, 0, 1]);
    assert.equal(readFileSync(join(b.dir, '.env'), 'utf8'), 'SECRET=1\n');
    assert.deepEqual(t.ws.leftovers().map((x) => [x.roomId, x.why]), [[2, { dirty: 0, ignored: 1, unknown: false }]]);
    assert.deepEqual(leftoverReason(t.ws.leftovers()[0]), ['저장소에 넣지 않는 파일 1개']);
    assert.deepEqual(leftoverReason({ kind: 'orphan', why: { dirty: 2, ignored: 0, unknown: true } }), ['저장(커밋)하지 않은 변경 2개', '바뀐 것을 확인하지 못함']);
    assert.deepEqual(leftoverReason({ kind: 'broken' }), ['정보를 읽지 못함']);
  } finally { t.done(); }
});

test('브랜치에 없는 커밋(분리된 HEAD·리베이스 도중)은 저절로 정리하지 않고, 사람이 끝낼 때는 새 브랜치로 남긴 뒤 지워요', async () => {
  const t = setup();
  try {
    const holds = (sha) => g(t.repo, 'for-each-ref', '--contains', sha, '--format=%(refname:short)', 'refs/heads').split('\n').filter(Boolean);
    const rec = await t.ws.open(5, { folder: t.repo, platform: 'kiro', title: 'x' });
    const commit = (dir, name) => { writeFileSync(join(dir, name), name); g(dir, 'add', '.'); g(dir, 'commit', '-qm', name); return g(dir, 'rev-parse', 'HEAD'); };
    const onBranch = commit(rec.dir, 'a.txt');
    g(rec.dir, 'checkout', '-q', '--detach');
    commit(rec.dir, 'b.txt');
    const loose = commit(rec.dir, 'c.txt');
    assert.deepEqual(await t.ws.retire(5), { kept: true, dirty: 0, ignored: 0, loose: 2 });
    assert.deepEqual(leftoverReason(t.ws.leftovers()[0]), ['브랜치에 없는 커밋 2개']);
    let asked;
    g(t.repo, 'branch', `${rec.branch}-2`); // 이미 있는 이름은 건너뛰어요
    const r = await t.ws.close(5, { confirm: async (c) => { asked = c; return true; } });
    assert.deepEqual([asked.ahead, asked.loose, asked.looseBranches], [1, 2, [`${rec.branch}-3`]]);
    assert.match(workspaceCloseText(asked).message, new RegExp(`커밋 3개는 ${rec.branch}, ${rec.branch}-3 브랜치에 남아요\\.`));
    assert.equal(r.keptBranch, `${rec.branch}, ${rec.branch}-3`);
    assert.deepEqual([existsSync(rec.dir), holds(loose), holds(onBranch).includes(rec.branch)], [false, [`${rec.branch}-3`], true]);
    // 작업 폴더가 먼저 없어졌어도 같아요
    const two = await t.ws.open(6, { folder: t.repo, platform: 'kiro', title: 'y' });
    g(two.dir, 'checkout', '-q', '--detach');
    const gone = commit(two.dir, 'd.txt');
    rmSync(two.dir, { recursive: true, force: true });
    assert.equal((await t.ws.close(6, { confirm: async (c) => c.missing && c.loose === 1 })).keptBranch, `${two.branch}-2`);
    assert.deepEqual(holds(gone), [`${two.branch}-2`]);
    // 리베이스 도중: 커밋은 새 브랜치로, 끝나지 않은 것은 창에서 말해요
    const three = await t.ws.open(7, { folder: t.repo, platform: 'kiro', title: 'z' });
    writeFileSync(join(three.dir, 'src', 'a.js'), '내 것\n'); g(three.dir, 'commit', '-qam', 'mine');
    g(three.dir, 'checkout', '-qb', 'other', 'HEAD~1');
    writeFileSync(join(three.dir, 'src', 'a.js'), '남의 것\n'); g(three.dir, 'commit', '-qam', 'theirs');
    g(three.dir, 'checkout', '-q', three.branch);
    assert.throws(() => g(three.dir, 'rebase', '-q', 'other'));
    const mid = await t.ws.closeCheck(7);
    assert.equal(mid.midway, true);
    assert.match(workspaceCloseText(mid).message, /끝나지 않은 병합이나 리베이스도 사라져요\.\n되돌릴 수 없어요\.$/);
    g(three.dir, 'checkout', '-q', 'other', '--', '.'); // 충돌을 비워도 리베이스는 끝나지 않음
    assert.equal((await t.ws.retire(7)).midway, true);
    assert.ok(existsSync(three.dir));
  } finally { t.done(); }
});

test('브랜치에 없는 커밋을 남기지 못하면 아무것도 지우지 않아요', async () => {
  const t = setup();
  try {
    let block = false;
    t.ws.git = (args, o) => (block && args.includes('branch') && !args.includes('-D') ? Promise.reject(new Error('no')) : realGit(args, o));
    const rec = await t.ws.open(5, { folder: t.repo, platform: 'kiro', title: 'x' });
    g(rec.dir, 'checkout', '-q', '--detach');
    writeFileSync(join(rec.dir, 'a.txt'), 'a'); g(rec.dir, 'add', '.'); g(rec.dir, 'commit', '-qm', 'a');
    block = true;
    await assert.rejects(t.ws.close(5, { confirm: async () => true }), (e) => e.friendly && e.message === koT('main.workspace.couldntKeepCommits'));
    assert.ok(existsSync(join(rec.dir, 'a.txt')) && t.ws.has(5) && !t.ws.isBusy(5));
    block = false;
    assert.equal((await t.ws.close(5, { confirm: async () => true })).closed, true);
  } finally { t.done(); }
});

test('묻는 동안: 무시하는 파일은 이름만 견주고, 작업 기억을 치우는 사이 생긴 파일도 다시 물어요', async () => {
  const t = setup();
  try {
    writeFileSync(join(t.repo, '.gitignore'), '*.log\n'); g(t.repo, 'add', '.'); g(t.repo, 'commit', '-qm', 'ignore');
    const rec = await t.ws.open(5, { folder: t.repo, platform: 'kiro', title: 'x' });
    writeFileSync(join(rec.dir, 'dev.log'), 'a');
    let n = 0;
    const r = await t.ws.close(5, { confirm: async () => { n += 1; writeFileSync(join(rec.dir, 'dev.log'), 'a'.repeat(n + 5)); return n < 5; } });
    assert.deepEqual([n, r.closed], [1, true], '개발 서버가 계속 쓰는 기록 파일이 있어도 끝나요');
    const two = await t.ws.open(6, { folder: t.repo, platform: 'kiro', title: 'y' });
    t.ws.save(6, { memory: { entries: { kiro: { method: 'exclude', path: join(two.dir, 'AGENTS.md') } }, hidden: ['AGENTS.md'] } });
    let cleaned = 0; const seen = [];
    const kept = await t.ws.close(6, { confirm: async (c) => { seen.push(c.files); return seen.length === 1; }, beforeRemove: async (x) => { cleaned += 1; writeFileSync(join(two.dir, 'late.txt'), '늦은 글'); return x.memory; } });
    assert.deepEqual([cleaned, seen, kept.closed, kept.cancelled], [1, [[], ['late.txt']], false, true]);
    assert.equal(readFileSync(join(two.dir, 'late.txt'), 'utf8'), '늦은 글');
    assert.deepEqual([t.ws.get(6).memory.entries, t.ws.get(6).memory.hidden], [{}, []], '치운 진입 파일은 다음 차례가 다시 만들게');
  } finally { t.done(); }
});

test('git 이 보여 주지 않는 변경: skip-worktree·assume-unchanged 로 숨긴 것도 변경으로 세고, 안쪽 저장소가 바뀌면 다시 물어요', async () => {
  const t = setup();
  try {
    const rec = await t.ws.open(5, { folder: t.repo, platform: 'kiro', title: 'x' });
    g(rec.dir, 'update-index', '--skip-worktree', 'src/a.js');
    assert.equal((await t.ws.closeCheck(5)).dirty, 0, '숨기기만 하고 고치지 않은 파일은 세지 않음');
    writeFileSync(join(rec.dir, 'src', 'a.js'), '숨긴 변경\n');
    assert.equal(g(rec.dir, 'status', '--porcelain'), '');
    assert.deepEqual((await t.ws.closeCheck(5)).files, ['src/a.js']);
    g(rec.dir, 'update-index', '--no-skip-worktree', '--assume-unchanged', 'src/a.js');
    assert.deepEqual((await t.ws.closeCheck(5)).files, ['src/a.js']);
    assert.deepEqual(await t.ws.retire(5), { kept: true, dirty: 1, ignored: 0 });
    assert.equal(readFileSync(join(rec.dir, 'src', 'a.js'), 'utf8'), '숨긴 변경\n');
    // 드문드문 꺼낸 저장소(sparse): 꺼내지 않은 파일은 변경이 아님
    const two = await t.ws.open(6, { folder: t.repo, platform: 'kiro', title: 'y' });
    g(two.dir, 'update-index', '--skip-worktree', 'src/a.js'); rmSync(join(two.dir, 'src', 'a.js'));
    assert.equal((await t.ws.closeCheck(6)).dirty, 0);
    const inner = join(two.dir, 'tool'); mkdirSync(inner); g(inner, 'init', '-q');
    writeFileSync(join(inner, 'a'), '1'); g(inner, 'add', '.'); g(inner, 'commit', '-qm', 'x');
    let n = 0;
    const r = await t.ws.close(6, { confirm: async (c) => { n += 1; assert.deepEqual(c.files, ['tool/']); if (n === 1) { writeFileSync(join(inner, 'a'), '22'); g(inner, 'commit', '-qam', 'y'); } return true; } });
    assert.deepEqual([n, r.closed], [2, true]);
  } finally { t.done(); }
});

test('리베이스·병합이 치워 둔 변경(autostash)은 원래 저장소의 stash 목록에, 리베이스를 시작한 커밋은 새 브랜치에 남긴 뒤 지워요', async () => {
  const t = setup();
  try {
    const holds = (sha) => g(t.repo, 'for-each-ref', '--contains', sha, '--format=%(refname:short)', 'refs/heads').split('\n').filter(Boolean);
    const list = () => g(t.repo, 'stash', 'list', '--format=%gs').split('\n').filter(Boolean);
    const commit = (dir, name) => { writeFileSync(join(dir, name), name); g(dir, 'add', '.'); g(dir, 'commit', '-qm', name); return g(dir, 'rev-parse', 'HEAD'); };
    const stop = (dir, n) => assert.doesNotThrow(() => g(dir, '-c', 'sequence.editor=sed -i.bak -e "s/^pick/edit/"', 'rebase', '-i', '--autostash', `HEAD~${n}`)); // 부딪히지 않고 첫 커밋에서 멈춤
    // 분리된 HEAD 에서 커밋 셋을 옮기다 첫째에서 멈춤: git status 는 비어 있어요
    const rec = await t.ws.open(5, { folder: t.repo, platform: 'kiro', title: 'x' });
    g(rec.dir, 'checkout', '-q', '--detach');
    commit(rec.dir, 'a.txt'); commit(rec.dir, 'b.txt');
    const last = commit(rec.dir, 'c.txt');
    writeFileSync(join(rec.dir, 'README.md'), '아직 커밋하지 않은 글\n');
    stop(rec.dir, 3);
    assert.equal(g(rec.dir, 'status', '--porcelain'), '');
    let asked;
    const r = await t.ws.close(5, { confirm: async (c) => { asked = c; return true; } });
    assert.deepEqual([asked.dirty, asked.midway, asked.loose, asked.looseBranches], [0, true, 3, [`${rec.branch}-2`]]);
    assert.deepEqual([r.keptBranch, holds(last), existsSync(rec.dir)], [`${rec.branch}-2`, [`${rec.branch}-2`], false]);
    assert.deepEqual(list(), [`autostash ${rec.branch}`]);
    assert.match(g(t.repo, 'stash', 'show', '-p', 'stash@{0}'), /아직 커밋하지 않은 글/);
    // 병합이 치워 둔 것(MERGE_AUTOSTASH). 작업 폴더가 먼저 없어졌어도 남기고, 저절로 정리하지는 않아요
    const two = await t.ws.open(6, { folder: t.repo, platform: 'kiro', title: 'y' });
    writeFileSync(join(two.dir, 'src', 'a.js'), '내 것\n'); g(two.dir, 'commit', '-qam', 'mine');
    g(two.dir, 'checkout', '-qb', 'other', 'HEAD~1'); writeFileSync(join(two.dir, 'src', 'a.js'), '남의 것\n'); g(two.dir, 'commit', '-qam', 'theirs');
    g(two.dir, 'checkout', '-q', two.branch);
    writeFileSync(join(two.dir, 'README.md'), '병합 전의 글\n');
    assert.throws(() => g(two.dir, 'merge', '-q', '--autostash', 'other'));
    rmSync(two.dir, { recursive: true, force: true });
    const kept = await t.ws.retire(6);
    assert.deepEqual([kept.kept, kept.midway], [true, true]);
    assert.equal((await t.ws.close(6, { confirm: async (c) => c.missing && c.midway })).closed, true);
    assert.deepEqual(list(), [`autostash ${two.branch}`, `autostash ${rec.branch}`]);
    assert.match(g(t.repo, 'stash', 'show', '-p', 'stash@{0}'), /병합 전의 글/);
    // 원래 저장소가 bare 여도 같아요
    const bare = join(t.base, 'bare.git'), tree = join(t.base, 'tree');
    g(t.base, 'clone', '-q', '--bare', t.repo, bare); g(bare, 'worktree', 'add', '-q', tree, 'main');
    const three = await t.ws.open(7, { folder: tree, platform: 'kiro', title: 'z' });
    commit(three.dir, 'a.txt'); writeFileSync(join(three.dir, 'README.md'), 'bare 의 글\n'); stop(three.dir, 1);
    assert.equal((await t.ws.close(7, { confirm: async () => true })).closed, true);
    assert.match(g(tree, 'stash', 'show', '-p', 'stash@{0}'), /bare 의 글/);
  } finally { t.done(); }
});

test('분리된 HEAD 에서 커밋한 뒤 다른 곳으로 옮겨도 그 커밋을 세고 남겨요. 둘러보기·고쳐 쓰기·되돌리기는 세지 않아요', async () => {
  const t = setup();
  try {
    const rec = await t.ws.open(5, { folder: t.repo, platform: 'kiro', title: 'x' });
    const commit = (name) => { writeFileSync(join(rec.dir, name), name); g(rec.dir, 'add', '.'); g(rec.dir, 'commit', '-qm', name); return g(rec.dir, 'rev-parse', 'HEAD'); };
    commit('a.txt'); g(rec.dir, 'commit', '-q', '--amend', '-m', 'a2'); commit('b.txt'); g(rec.dir, 'reset', '-q', '--hard', 'HEAD~1');
    g(rec.dir, 'checkout', '-q', 'HEAD~1'); g(rec.dir, 'checkout', '-q', rec.branch);
    assert.equal((await t.ws.closeCheck(5)).loose, undefined);
    g(rec.dir, 'checkout', '-q', '--detach'); const one = commit('c.txt');
    g(rec.dir, 'checkout', '-q', rec.branch); g(rec.dir, 'checkout', '-q', '--detach'); const two = commit('d.txt');
    g(rec.dir, 'checkout', '-q', rec.branch);
    assert.deepEqual(await t.ws.retire(5), { kept: true, dirty: 0, ignored: 0, loose: 2 });
    g(t.repo, 'branch', `${rec.branch}-2/x`); // 이 이름 아래에 브랜치가 있으면 만들 수 없어 다음 번호로
    writeFileSync(join(t.repo, '.git', 'refs', 'heads', 'ohabout', 'r5-x-3.lock'), ''); // 목록에는 없지만 막힌 이름
    let asked;
    const r = await t.ws.close(5, { confirm: async (c) => { asked = c; return true; } });
    assert.deepEqual([asked.ahead, asked.loose, asked.looseBranches], [1, 2, [`${rec.branch}-3`, `${rec.branch}-4`]]);
    assert.equal(r.keptBranch, `${rec.branch}, ${rec.branch}-4, ${rec.branch}-5`);
    assert.deepEqual([`${rec.branch}-4`, `${rec.branch}-5`].map((x) => g(t.repo, 'rev-parse', x)).sort(), [one, two].sort());
  } finally { t.done(); }
});

test('남기기 바로 전의 확인만 실패하면 지우지 않아요. 작업 폴더가 없을 때도 확인하지 못했으면 저절로 정리하지 않아요', async () => {
  const t = setup();
  try {
    let fail = () => false;
    t.ws.git = (args, o) => (fail(args) ? Promise.reject(new Error('timeout')) : realGit(args, o));
    const rec = await t.ws.open(5, { folder: t.repo, platform: 'kiro', title: 'x' });
    g(rec.dir, 'checkout', '-q', '--detach');
    writeFileSync(join(rec.dir, 'a.txt'), 'a'); g(rec.dir, 'add', '.'); g(rec.dir, 'commit', '-qm', 'a');
    let n = 0; // 창에 보일 때와 지우기 전에는 답하고, 남기려고 물을 때만 실패
    fail = (args) => args.includes('--ignore-missing') && (n += 1) === 3;
    await assert.rejects(t.ws.close(5, { confirm: async () => true }), (e) => e.code === 'ws_commits');
    assert.ok(existsSync(join(rec.dir, 'a.txt')) && t.ws.has(5));
    rmSync(rec.dir, { recursive: true, force: true });
    fail = (args) => args.includes('--ignore-missing');
    assert.deepEqual(await t.ws.retire(5), { kept: true, dirty: 0, ignored: 0, unknown: true });
    fail = () => false;
    assert.equal((await t.ws.close(5, { confirm: async () => true })).keptBranch, `${rec.branch}-2`);
  } finally { t.done(); }
});

test('묻는 동안 같은 파일이 계속 바뀌면 한 번만 더 묻고 끝내요. 새로 생긴 파일은 그때도 다시 물어요', async () => {
  const t = setup();
  try {
    const rec = await t.ws.open(5, { folder: t.repo, platform: 'kiro', title: 'x' });
    const out = join(rec.dir, 'nohup.out');
    writeFileSync(out, 'a');
    const seen = [];
    const r = await t.ws.close(5, { confirm: async (c) => { seen.push(c.files.length); writeFileSync(out, 'a'.repeat(seen.length + 5)); if (seen.length === 2) writeFileSync(join(rec.dir, 'new.txt'), '새 글'); return seen.length < 9; } });
    assert.deepEqual([seen, r.closed], [[1, 1, 2], true]);
  } finally { t.done(); }
});

test('드문드문 꺼낸 저장소: 꺼내지 않은 파일이 아주 많아도 확인하지 못한 것으로 보지 않아요', async () => {
  const t = setup();
  try {
    const blob = g(t.repo, 'rev-parse', 'HEAD:README.md');
    const add = Array.from({ length: 5200 }, (_, i) => `100644 ${blob}\tfar/${i}.txt\n`).join('');
    execFileSync('git', ['update-index', '--index-info'], { cwd: t.repo, input: add });
    g(t.repo, 'commit', '-qm', 'many'); g(t.repo, 'reset', '-q', '--hard');
    const rec = await t.ws.open(5, { folder: t.repo, platform: 'kiro', title: 'x' });
    g(rec.dir, 'sparse-checkout', 'set', 'src');
    assert.equal(existsSync(join(rec.dir, 'far')), false);
    const c = await t.ws.closeCheck(5);
    assert.deepEqual([c.unknown, c.dirty], [undefined, 0]);
    assert.equal((await t.ws.retire(5)).closed, true);
  } finally { t.done(); }
});

test('바뀐 파일 이름: 한글·빈칸·따옴표 그대로, 이름을 바꾼 것은 한 개로, 앞 공백이 잘린 첫 줄도 읽어요(MA5c-01)', () => {
  assert.deepEqual(statusNames('M src/한글.js\0R  새 이름.md\0옛 이름.md\0?? "따옴표".txt\0 M b.txt\0'), ['src/한글.js', '새 이름.md', '"따옴표".txt', 'b.txt']);
  assert.deepEqual(statusNames('R  보고서.md\0A 초안.md\0C  사본.md\0?? 원본.md\0?? 새 파일.md\0'), ['보고서.md', '사본.md', '새 파일.md'], '옛 이름이 표시처럼 시작해도("A 초안.md") 바뀐 파일로 세지 않음');
  assert.deepEqual(statusNames(''), []);
});
