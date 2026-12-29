// 내 AI 작업 전후로 참고 폴더에서 바뀐 파일 찾기(도구가 알리지 않은 변경도 "고친 파일"로)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync, utimesSync } from 'node:fs';
import childProcess, { execFileSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import { randomBytes } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import path from 'node:path';
import { folderChanges, lineDiff, snapshotFolder, toolFiles } from '../electron/folderChanges.mjs';

const tmp = () => mkdtempSync(path.join(os.tmpdir(), 'ohabout-scan-'));
const bump = (f) => { const t = new Date(Date.now() + 5000); utimesSync(f, t, t); };

test('줄 견주기: 바뀐 곳 앞뒤 3줄만 남기고 + − 줄 수가 맞음', () => {
  const a = Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n');
  const b = a.replace('line 10', 'line ten').replace('line 2\n', '');
  const d = lineDiff(a, b);
  assert.ok(d.includes('-line 10') && d.includes('+line ten') && d.includes('-line 2'));
  assert.ok(d.includes(' …'));
  assert.ok(!d.includes('line 18'));
  assert.equal(lineDiff('', 'a\nb'), '+a\n+b');
});

test('git 이 아닌 폴더: 명령으로 고친 파일·새 파일·지운 파일을 찾고, 도구가 알린 파일과 민감한 파일 내용은 뺌', async () => {
  const dir = tmp();
  try {
    writeFileSync(path.join(dir, 'avg.js'), 'function avg(a) {\n  return a.reduce((n, x) => n + x) / a.length;\n}\n');
    writeFileSync(path.join(dir, 'keep.txt'), '그대로\n');
    writeFileSync(path.join(dir, 'gone.txt'), '지울 파일\n');
    writeFileSync(path.join(dir, 'tool.js'), 'a\n');
    writeFileSync(path.join(dir, '.env'), 'TOKEN=1\n');
    mkdirSync(path.join(dir, 'node_modules'));
    writeFileSync(path.join(dir, 'node_modules', 'x.js'), 'x');
    const before = await snapshotFolder(dir);
    assert.equal(before.git, null);
    assert.ok(!before.files.has('node_modules/x.js'));
    assert.equal(before.files.get('.env').text, null); // 민감한 파일은 읽지 않음
    // python 같은 명령으로 고친 것처럼
    writeFileSync(path.join(dir, 'avg.js'), 'function avg(a) {\n  if (!a.length) return 0;\n  return a.reduce((n, x) => n + x, 0) / a.length;\n}\n');
    bump(path.join(dir, 'avg.js'));
    writeFileSync(path.join(dir, 'new.md'), '# 새 글\n');
    rmSync(path.join(dir, 'gone.txt'));
    writeFileSync(path.join(dir, 'tool.js'), 'b\n');
    bump(path.join(dir, 'tool.js'));
    writeFileSync(path.join(dir, '.env'), 'TOKEN=2\n');
    bump(path.join(dir, '.env'));
    bump(path.join(dir, 'keep.txt')); // 시각만 바뀐 파일은 알리지 않음
    const got = await folderChanges(before, { reported: [path.join(dir, 'tool.js')] });
    const by = Object.fromEntries(got.map((p) => [p.file, p]));
    assert.deepEqual(Object.keys(by).sort(), ['.env', 'avg.js', 'gone.txt', 'new.md']);
    assert.deepEqual([by['avg.js'].added, by['avg.js'].removed], [2, 1]);
    assert.ok(by['avg.js'].diff.includes('+  if (!a.length) return 0;'));
    assert.deepEqual([by['new.md'].added, by['gone.txt'].removed], [1, 1]);
    assert.equal(by['.env'].hidden, true);
    assert.equal(by['.env'].diff, '');
    assert.ok(got.every((p) => p.kind === 'diff' && p.scanned && p.status === 'done'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('git 저장소: 작업 전에 이미 바뀌어 있던 파일은 그때 내용과 견주고, 깨끗했던 파일은 HEAD 와 견줌', async () => {
  const dir = tmp();
  const g = (...a) => execFileSync('git', ['-C', dir, ...a], { stdio: 'pipe' });
  try {
    g('init', '-q');
    g('config', 'user.email', 't@example.com');
    g('config', 'user.name', 't');
    mkdirSync(path.join(dir, 'src'));
    writeFileSync(path.join(dir, 'src', 'a.js'), '1\n2\n3\n');
    writeFileSync(path.join(dir, 'src', 'b.js'), 'x\n');
    g('add', '.');
    g('commit', '-qm', 'init');
    writeFileSync(path.join(dir, 'src', 'b.js'), 'x\ny\n'); // 작업 전부터 고쳐 둔 파일
    const sub = path.join(dir, 'src');
    const before = await snapshotFolder(sub); // 참고 폴더가 저장소 안 하위 폴더여도
    assert.ok(before.git);
    assert.deepEqual([...before.files.keys()], ['b.js']);
    writeFileSync(path.join(sub, 'a.js'), '1\n2\nthree\n');
    writeFileSync(path.join(sub, 'b.js'), 'x\ny\nz\n');
    bump(path.join(sub, 'b.js'));
    writeFileSync(path.join(sub, 'c.js'), 'new\n');
    const got = await folderChanges(before);
    const by = Object.fromEntries(got.map((p) => [p.file, p]));
    assert.deepEqual(Object.keys(by).sort(), ['a.js', 'b.js', 'c.js']);
    assert.deepEqual([by['a.js'].added, by['a.js'].removed], [1, 1]);
    assert.deepEqual([by['b.js'].added, by['b.js'].removed], [1, 0]); // 작업 전 내용(x,y)과 견줌
    assert.deepEqual([by['c.js'].added, by['c.js'].removed], [1, 0]);
    assert.equal(readFileSync(path.join(sub, 'a.js'), 'utf8'), '1\n2\nthree\n');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('폴더가 없으면 찾지 않음', async () => {
  assert.equal(await snapshotFolder(''), null);
  assert.equal(await snapshotFolder('/no/such/dir/ohabout'), null);
  assert.deepEqual(await folderChanges(null), []);
});

test('명령으로 새로 만든 파일에는 created 와 전체 경로가 붙고, 고친 파일에는 created 가 없음', async (t) => {
  const dir = tmp();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(path.join(dir, 'old.txt'), 'a\n');
  const before = await snapshotFolder(dir);
  writeFileSync(path.join(dir, 'old.txt'), 'b\n');
  writeFileSync(path.join(dir, 'new.md'), '# 새 파일\n');
  const parts = await folderChanges(before);
  const by = Object.fromEntries(parts.map((p) => [p.file, p]));
  assert.equal(by['new.md'].created, true);
  assert.equal(by['new.md'].path, path.join(dir, 'new.md'));
  assert.equal(by['old.txt'].created, undefined);
});

test('git 저장소: HEAD 에 빈 파일로 있던 파일을 고치면 새로 만든 파일로 보지 않음', async (t) => {
  const dir = tmp();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const g = (...a) => execFileSync('git', ['-C', dir, ...a], { stdio: 'pipe' });
  g('init', '-q');
  g('config', 'user.email', 't@example.com');
  g('config', 'user.name', 't');
  writeFileSync(path.join(dir, '__init__.py'), '');
  g('add', '.');
  g('commit', '-qm', 'init');
  const before = await snapshotFolder(dir);
  writeFileSync(path.join(dir, '__init__.py'), 'x = 1\n');
  writeFileSync(path.join(dir, 'new.py'), 'y = 2\n');
  const by = Object.fromEntries((await folderChanges(before)).map((p) => [p.file, p]));
  assert.equal(by['__init__.py'].created, undefined);
  assert.equal(by['new.py'].created, true);
});

test('도구를 쓰지 않은 답·읽기·찾기·웹·파일 고침만 한 답은 폴더를 견주지 않음(훅이 쓴 상태 파일을 내 AI 가 만든 파일로 보이지 않게)', async () => {
  const { mayChangeFolder } = await import('../electron/folderChanges.mjs');
  assert.equal(mayChangeFolder([]), false);
  assert.equal(mayChangeFolder([{ kind: 'text', text: '좋아요' }, { kind: 'tool', group: 'hook' }]), false);
  assert.equal(mayChangeFolder([{ kind: 'tool', group: 'read' }, { kind: 'tool', group: 'search' }, { kind: 'tool', group: 'web' }, { kind: 'diff', file: 'a' }, { kind: 'tool', group: 'edit' }]), false);
  for (const group of ['command', 'mcp', 'agent', 'other']) assert.equal(mayChangeFolder([{ kind: 'tool', group }]), true, group);
  for (const f of ['../electron/soloRunner.mjs', '../electron/orchestrator.mjs']) assert.match(readFileSync(new URL(f, import.meta.url), 'utf8'), /const scanned = \(parts\) => \(mayChangeFolder\(parts\) \? folderChanges\(/);
});

test('훅·하네스 플러그인 상태 폴더(.omc·.omx)의 변경은 명령을 쓴 차례에서도 고친 파일로 보이지 않음, 설정 폴더(.claude 등)는 보임', async () => {
  const { harnessState, snapshotFolder, folderChanges } = await import('../electron/folderChanges.mjs');
  assert.equal(harnessState('.omx/logs/omx-2026-11-17.jsonl'), true);
  assert.equal(harnessState('.omc/state/session.json'), true);
  assert.equal(harnessState('.claude/settings.json'), false);
  assert.equal(harnessState('src/.omx.js'), false);
  const join = path.join;
  const dir = mkdtempSync(join(os.tmpdir(), 'ohabout-harness-'));
  try {
    writeFileSync(join(dir, 'a.txt'), 'x\n');
    const before = await snapshotFolder(dir);
    mkdirSync(join(dir, '.omx', 'logs'), { recursive: true });
    writeFileSync(join(dir, '.omx', 'logs', 'omx.jsonl'), '{}\n');
    mkdirSync(join(dir, '.claude'), { recursive: true });
    writeFileSync(join(dir, '.claude', 'settings.json'), '{}\n');
    writeFileSync(join(dir, 'a.txt'), 'y\n');
    const changed = (await folderChanges(before)).map((p) => p.file).sort();
    assert.deepEqual(changed, ['.claude/settings.json', 'a.txt']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('도구가 알린 고친 파일은 하위 폴더에 있어도 폴더 견주기에서 다시 보이지 않음(조각의 file 은 이름만이라 전체 경로로 넘김)', async () => {
  const { snapshotFolder, folderChanges } = await import('../electron/folderChanges.mjs');
  const join = path.join;
  const dir = mkdtempSync(join(os.tmpdir(), 'ohabout-reported-'));
  try {
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'src', 'a.js'), 'x\n');
    const before = await snapshotFolder(dir);
    writeFileSync(join(dir, 'src', 'a.js'), 'y\n');
    // 이름만 넘기면 하위 폴더 파일과 맞지 않아 두 번 보임(예전 결함)
    assert.deepEqual((await folderChanges(before, { reported: ['a.js'] })).map((p) => p.file), ['src/a.js']);
    assert.deepEqual(await folderChanges(before, { reported: [join(dir, 'src', 'a.js')] }), []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  const tool = (extra) => ({ kind: 'diff', status: 'done', file: 'a.js', ...extra });
  assert.deepEqual(toolFiles([tool({ path: '/w/src/a.js' }), tool({ path: '', from: '/w/gone.js' }), tool({ path: '/w/b.js', from: '/w/c.js' }), tool({ path: '/w/back.js', same: true }), { kind: 'tool' }]),
    { reported: ['/w/src/a.js', undefined, '/w/gone.js', '/w/gone.js', '/w/b.js', '/w/c.js'], same: ['/w/back.js', undefined] });
  for (const f of ['../electron/soloRunner.mjs', '../electron/orchestrator.mjs']) assert.match(readFileSync(new URL(f, import.meta.url), 'utf8'), /folderChanges\(scanBefore, \{ \.\.\.toolFiles\(parts\), others \}\)/);
});

// 실제 Claude 승인 카드에서 바꾼 한 줄이 "+ 새 줄" 다음 "- 옛 줄"로 보였음: 보통의 diff 처럼 지울 줄을 먼저.
test('한 줄을 바꾸면 지울 줄이 먼저, 넣을 줄이 다음', () => {
  assert.equal(lineDiff('a\nsum += x;\nb', 'a\nsum += x * q;\nb'), ' a\n-sum += x;\n+sum += x * q;\n b');
});

const commit = (dir) => { for (const a of [['init', '-q'], ['add', '-A'], ['commit', '-qm', 'x']]) execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...a], { stdio: 'pipe' }); };
/** run 동안 git 을 몇 번 띄웠는지. fail: 그 낱말이 든 명령은 실패하게 */
async function gits(run, ...fail) {
  const real = childProcess.execFile;
  let n = 0;
  childProcess.execFile = (file, args, o, done) => { n += 1; return fail.some((x) => args.includes(x)) ? real('/bin/sh', ['-c', 'exit 128'], o, done) : real(file, args, o, done); };
  syncBuiltinESMExports();
  try { return { out: await run(), n }; } finally { childProcess.execFile = real; syncBuiltinESMExports(); }
}

test('파일이 많이 지워져도 git 은 몇 번만: 도구가 지운 것은 묻지 않고, 명령이 지운 것은 한 번에 물음', async (t) => {
  const dir = tmp();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const files = Array.from({ length: 120 }, (_, i) => path.join(dir, `d${i % 7}`, `f${String(i).padStart(3, '0')}.js`));
  for (const f of files) { mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, `${path.basename(f)}\n`); }
  commit(dir);
  const before = await snapshotFolder(dir);
  for (const f of files) rmSync(f);
  const tool = await gits(() => folderChanges(before, { reported: files }));
  assert.deepEqual([tool.out.length, tool.n], [0, 2], '설정 목록과 status 만');
  const command = await gits(() => folderChanges(before));
  assert.deepEqual([command.out.length, command.n], [40, 4], '있는지 한 번, 내용 한 번 더');
  assert.ok(command.out.every((p) => p.removed === 1 && p.diff === `-${path.basename(p.file)}`), '파일마다 자기 내용');
  const mixed = await folderChanges(before, { reported: files.slice(0, 100) });
  assert.equal(mixed.length, 20, '도구가 알린 파일은 알릴 수에 들지 않음');
});

test('HEAD 의 파일을 한 번에 읽음: 빈 파일·같은 내용·한글·줄바꿈이 든 이름·큰 파일·그림·민감한 파일, 하위 폴더에서도', async (t) => {
  const top = tmp(), dir = path.join(top, 'sub');
  t.after(() => rmSync(top, { recursive: true, force: true }));
  mkdirSync(path.join(dir, '문서'), { recursive: true });
  const names = { 'empty.js': '', 'one.js': 'x\n', 'two.js': 'x\n', '문서/보고 서.md': '한글\n', 'a\nb.js': 'n\n', 'Icon\r': 'i\n', ':x.js': 'c\n', 'big.txt': 'y'.repeat(300 * 1024), 'pic.png': Buffer.from([1, 0, 2]), '.env': 'TOKEN=1\n', 'edit.js': '1\n' };
  for (const [n, body] of Object.entries(names)) writeFileSync(path.join(dir, n), body);
  commit(top);
  const before = await snapshotFolder(dir);
  for (const n of Object.keys(names)) rmSync(path.join(dir, n));
  writeFileSync(path.join(dir, 'edit.js'), '2\n');
  writeFileSync(path.join(dir, 'new.js'), 'new\n');
  const by = Object.fromEntries((await folderChanges(before)).map((p) => [p.file, [p.added, p.removed, p.diff, !!p.created]]));
  assert.deepEqual(by, {
    'one.js': [0, 1, '-x', false], 'two.js': [0, 1, '-x', false], '문서/보고 서.md': [0, 1, '-한글', false], 'a\nb.js': [0, 1, '-n', false], 'Icon\r': [0, 1, '-i', false], ':x.js': [0, 1, '-c', false],
    'big.txt': [0, 0, '', false], 'pic.png': [0, 0, '', false], '.env': [0, 0, '', false], 'edit.js': [1, 1, '-1\n+2', false], 'new.js': [1, 0, '+new', true],
  });
});

test('도구가 되돌려 놓은 파일: 그 전에 명령이 바꿨으면 알리고, 내용을 견줄 수 없으면(큰 파일·민감한 파일) 알리지 않음', async (t) => {
  const dir = tmp();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const big = 'y'.repeat(300 * 1024), files = { 'lock.json': '1\n', 'same.js': '1\n', 'big.txt': big, '.env': 'TOKEN=1\n' };
  for (const [n, body] of Object.entries(files)) writeFileSync(path.join(dir, n), body);
  const before = await snapshotFolder(dir);
  writeFileSync(path.join(dir, 'lock.json'), '2\n');
  for (const n of Object.keys(files)) bump(path.join(dir, n));
  const same = Object.keys(files).map((n) => path.join(dir, n));
  assert.deepEqual((await folderChanges(before, { same })).map((p) => p.file), ['lock.json']);
});

test('알릴 수(40)를 한 묶음 안에서도 지킴: 건너뛴 파일 뒤로 묶음이 이어져도 넘지 않음', async (t) => {
  const dir = tmp();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const before = await snapshotFolder(dir);
  for (let i = 0; i < 100; i++) writeFileSync(path.join(dir, `f${i}.js`), i ? 'x\n' : ''); // 빈 새 파일 하나는 알리지 않음
  assert.equal((await folderChanges(before)).length, 40);
});

const rows = (list) => Object.fromEntries(list.map((p) => [p.file, [p.added, p.removed, !!p.created]]));
test('git 이 실패해 HEAD 에 있었는지 모르면 새 파일이라 하지 않고 이름만. 지운 파일도 빠뜨리지 않음', async (t) => {
  const dir = tmp();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const n of ['edit.js', 'gone.js']) writeFileSync(path.join(dir, n), '1\n');
  commit(dir);
  const before = await snapshotFolder(dir);
  writeFileSync(path.join(dir, 'edit.js'), '2\n');
  rmSync(path.join(dir, 'gone.js'));
  const names = { 'edit.js': [0, 0, false], 'gone.js': [0, 0, false] };
  assert.deepEqual(rows((await gits(() => folderChanges(before), 'ls-tree')).out), names, '있는지 묻기가 실패');
  assert.deepEqual(rows((await gits(() => folderChanges(before), 'ls-tree', 'rev-parse')).out), names, 'HEAD 도 묻지 못함');
  assert.deepEqual(rows((await gits(() => folderChanges(before), '--batch')).out), names, '내용 읽기가 실패');
  assert.deepEqual(rows(await folderChanges(before)), { 'edit.js': [1, 1, false], 'gone.js': [0, 1, false] });
});

test('개체가 없거나 깨진 파일은 이름만 보이고, 첫 커밋 전이면 모두 새 파일', async (t) => {
  for (const how of ['없음', '깨짐', '내용만 깨짐']) {
    const dir = tmp();
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    for (const n of ['a.js', 'b.js']) writeFileSync(path.join(dir, n), `${n}\n`);
    commit(dir);
    const before = await snapshotFolder(dir), oid = execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD:b.js']).toString().trim();
    for (const n of ['a.js', 'b.js']) writeFileSync(path.join(dir, n), '바꿈\n');
    const object = path.join(dir, '.git', 'objects', oid.slice(0, 2), oid.slice(2));
    rmSync(object, { force: true });
    if (how === '깨짐') writeFileSync(object, 'garbage');
    if (how === '내용만 깨짐') writeFileSync(object, deflateSync(Buffer.concat([Buffer.from('blob 90\0'), randomBytes(90)])).subarray(0, 60)); // 중간에 잘림: 크기는 읽히고 내용에서 git 이 멈춤
    assert.deepEqual(rows(await folderChanges(before)), { 'a.js': [1, 1, false], 'b.js': [0, 0, false] }, how);
  }
  const dir = tmp();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync('git', ['-C', dir, 'init', '-q']);
  const before = await snapshotFolder(dir);
  writeFileSync(path.join(dir, 'new.js'), 'n\n');
  assert.deepEqual(rows(await folderChanges(before)), { 'new.js': [1, 0, true] });
});
