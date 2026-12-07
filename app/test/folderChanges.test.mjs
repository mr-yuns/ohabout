// 내 AI 작업 전후로 참고 폴더에서 바뀐 파일 찾기(도구가 알리지 않은 변경도 "고친 파일"로)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync, utimesSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { folderChanges, lineDiff, snapshotFolder } from '../electron/folderChanges.mjs';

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
  for (const f of ['../electron/soloRunner.mjs', '../electron/orchestrator.mjs']) assert.match(readFileSync(new URL(f, import.meta.url), 'utf8'), /\.map\(\((x|p)\) => (x|p)\.path \|\| (x|p)\.file\)/);
});

// 실제 Claude 승인 카드에서 바꾼 한 줄이 "+ 새 줄" 다음 "- 옛 줄"로 보였음: 보통의 diff 처럼 지울 줄을 먼저.
test('한 줄을 바꾸면 지울 줄이 먼저, 넣을 줄이 다음', () => {
  assert.equal(lineDiff('a\nsum += x;\nb', 'a\nsum += x * q;\nb'), ' a\n-sum += x;\n+sum += x * q;\n b');
});
