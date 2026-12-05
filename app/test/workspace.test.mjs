// 작업 공간 레코드·폴더(docs/features.md "작업 공간"): 저절로 생기지 않음, [작업 공간 열기]로만, worktree·브랜치 이름, direct 모드, 닫기, 3일 정리에서 빠짐, 이상한 방 이름·경로
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Workspaces, branchName, branchSlug, workspaceDir, cleanRecord } from '../electron/workspace.mjs';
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
    assert.equal((await t.ws.discard(8)).closed, true);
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

test('동시 열기·닫기: 같은 방을 두 번 만들거나 닫지 않고, 닫기를 확인하는 동안 열기·닫기가 겹치지 않아요', async () => {
  const t = setup();
  try {
    const [a, b] = await Promise.allSettled([t.ws.open(6, { folder: t.repo, platform: 'kiro', title: 'x' }), t.ws.open(6, { folder: t.repo, platform: 'kiro', title: 'x' })]);
    assert.deepEqual([a.status, b.status].sort(), ['fulfilled', 'rejected']);
    assert.equal((a.status === 'rejected' ? a : b).reason.code, 'ws_busy');
    assert.equal(g(t.repo, 'branch', '--list', 'ohabout/*').split('\n').length, 1);
    let release;
    const waiting = new Promise((r) => { release = r; });
    const first = t.ws.close(6, { confirm: () => waiting });
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(t.ws.isBusy(6), true, '확인 창이 떠 있는 동안 잠김');
    await assert.rejects(t.ws.close(6, { confirm: async () => true }), (e) => e.code === 'ws_busy');
    await assert.rejects(t.ws.open(6, { folder: t.repo }), (e) => e.code === 'ws_busy');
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
    assert.equal((await t.ws.discard(2, { beforeRemove: (x) => mem.remove(x) })).closed, true);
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
    assert.deepEqual(leftoverReason(t.ws.leftovers()[0]), ['채널·다이렉트 메시지 없음', 'git이 무시하는 파일 1개']);
    assert.deepEqual(leftoverReason({ kind: 'orphan', why: { dirty: 2, ignored: 0, unknown: true } }), ['채널·다이렉트 메시지 없음', '커밋하지 않은 변경 2개', '확인하지 못함']);
    assert.deepEqual(leftoverReason({ kind: 'broken' }), ['정보를 읽지 못함']);
  } finally { t.done(); }
});
