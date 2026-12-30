// Codex 승인 방식을 고르지 않았을 때의 실제 값(전체 QA PA5-05): 폴더 신뢰로 정해지면 그 폴더의 값으로 보이고, 확실하지 않으면 풀지 않아요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pickedRun } from '../electron/ai/codex.mjs';
import { narrowsLater } from '../electron/ai/modeSwitch.mjs';
import { codexFolderMode, codexStand, folderLayer, trustPaths } from '../electron/ai/codexTrust.mjs';

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'codex-trust-')));
const dir = (...p) => { const d = join(root, ...p); mkdirSync(d, { recursive: true }); return d; };
const git = (...p) => writeFileSync(join(dir(...p, '.git'), 'HEAD'), 'ref: refs/heads/main\n');
/** 그 저장소의 작업 트리(git worktree add 가 두는 파일들) */
const worktree = (main, name, back = join(root, name)) => {
  const link = join(main, '.git', 'worktrees', name); mkdirSync(link, { recursive: true });
  writeFileSync(join(link, 'gitdir'), `${join(back, '.git')}\n`); writeFileSync(join(link, 'commondir'), '../..\n');
  writeFileSync(join(dir(name), '.git'), `gitdir: ${link}\n`);
  return join(root, name);
};
const repo = dir('repo'); git('repo'); const inside = dir('repo', 'packages', 'web');
const plain = dir('plain'); const under = dir('plain', 'sub');
const tree = worktree(repo, 'tree');
symlinkSync(repo, join(root, 'link'));
const trust = (o) => ({ projects: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { trust_level: v }])) });

test('신뢰한 폴더(저장소 안·링크·작업 트리 포함)는 알아서 판단, 신뢰를 정하지 않은 폴더는 읽기 전용', () => {
  const config = trust({ [repo]: 'trusted' });
  for (const f of [repo, inside, join(root, 'link'), tree]) assert.equal(codexFolderMode(config, f), 'auto', f);
  assert.equal(codexFolderMode(config, plain), 'read-only');
  assert.equal(codexFolderMode({ ...config, approval_policy: 'untrusted' }, repo), 'write-ask', '승인 방식을 따로 정했으면 그 이름');
  assert.deepEqual(trustPaths(tree), [tree, repo]);
});

test('확실하지 않으면 그대로: 신뢰 목록을 모름·신뢰하지 않음으로 적음·저장소가 아닌 위 폴더만 신뢰·폴더에 따로 둔 설정', () => {
  assert.equal(codexFolderMode({}, repo), 'by-trust');
  assert.equal(codexFolderMode(trust({ [repo]: 'trusted' }), ''), 'by-trust', '폴더를 모름');
  assert.equal(codexFolderMode(trust({ [repo]: 'untrusted' }), repo), 'by-trust');
  assert.equal(codexFolderMode(trust({ [plain]: 'trusted' }), under), 'by-trust');
  const own = dir('own'); git('own'); dir('own', '.codex'); writeFileSync(join(own, '.codex', 'config.toml'), 'sandbox_mode = "read-only"\n');
  assert.equal(codexFolderMode(trust({ [own]: 'trusted' }), own), 'by-trust');
  assert.equal(codexFolderMode(trust({ [root]: 'trusted' }), join(root, '없는 폴더')), 'by-trust');
  // 내 설정이 샌드박스를 정했으면 폴더와 상관없이 그 값
  assert.equal(codexFolderMode({ ...trust({ [repo]: 'trusted' }), sandbox_mode: 'read-only' }, repo), 'read-only');
  assert.equal(codexFolderMode(null, repo), '');
});

test('견줄 값: 신뢰하지 않음으로 적힌 폴더의 승인 방식은 untrusted(Codex 0.180.0 config/mod.rs). 그래서 자동에서 내 설정으로 바꾸면 좁힌 것', () => {
  const never = { [repo]: 'untrusted' };
  for (const f of [repo, inside, tree]) assert.equal(codexStand(trust(never), f).approvalPolicy, 'untrusted', f);
  assert.equal(codexStand(trust({ [repo]: 'trusted' }), repo).approvalPolicy, 'on-request');
  assert.equal(codexStand(trust({}), plain).approvalPolicy, 'on-request');
  assert.equal(codexStand({ ...trust(never), approval_policy: 'on-request' }, repo).approvalPolicy, undefined, '따로 정했으면 그 값을 씀');
  const run = { access: { sandbox: 'workspace-write', approvalPolicy: 'on-request' }, follows: false, own: codexStand(trust(never), repo) };
  assert.equal(narrowsLater(run, pickedRun({ approval: '' }, run)), true);
});

test('견줄 값: 샌드박스는 신뢰를 정한 폴더(신뢰하지 않음도)면 작업 폴더 쓰기, 정하지 않았으면 읽기 전용(Codex 0.180.0 config_toml.rs)', () => {
  for (const level of ['trusted', 'untrusted']) for (const f of [repo, inside, tree]) assert.equal(codexStand(trust({ [repo]: level }), f).sandbox, 'workspace-write', `${level} ${f}`);
  assert.equal(codexStand({}, repo).sandbox, 'read-only', '신뢰 목록이 없음');
  assert.equal(codexStand(trust({ [repo]: 'trusted' }), plain).sandbox, 'read-only');
  assert.equal(codexStand(trust({ [plain]: 'trusted' }), under).sandbox, 'read-only', '저장소가 아닌 위 폴더의 신뢰는 닿지 않음');
  assert.equal(codexStand({ ...trust({ [repo]: 'trusted' }), sandbox_mode: 'read-only' }, repo).sandbox, undefined, '따로 정했으면 그 값을 씀');
  assert.deepEqual(codexStand({ ...trust({ [repo]: 'trusted' }), default_permissions: 'mine' }, repo), {}, '내 권한 프로필은 풀지 않음');
  assert.equal(codexStand(trust({ [repo]: 'trusted' }), '').sandbox, undefined, '폴더를 모름');
  const own = dir('layer'); git('layer'); dir('layer', '.codex'); writeFileSync(join(own, '.codex', 'config.toml'), 'sandbox_mode = "read-only"\n');
  assert.equal(codexStand(trust({ [own]: 'trusted' }), own).sandbox, undefined, '폴더에 따로 둔 설정을 아직 겹치지 않음');
  assert.equal(codexStand(trust({ [own]: 'trusted' }), own, { merged: true }).sandbox, 'workspace-write', '겹쳐 읽은 설정에도 없음');
});

test('이어짐: 폰 정보는 고르지 않은 Codex 만 폴더마다 다른 값을 싣고, 시작한 작업·채널은 그 폴더의 값', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /const own = id === 'codex' && !o\.approval \? await codexOwnDefaults\(\) : null;/);
  assert.match(main, /\[\.\.\.startFolders, \.\.\.askFolders\]\.map\(\(f\) => \[f, own\.modeIn\(f\)\]\)\.filter\(\(\[, m\]\) => m && m !== mode\)/);
  assert.equal(main.match(/codexOwnDefaults\(scopeFolder\(scope\)\)/g).length, 2, '폰 작업 화면(solo.options)·Mac(ai:info)');
});

test('폴더에 따로 둔 설정: 작업 폴더부터 맨 위까지 가운데 폴더의 것도 봄(Codex 0.180.0 config/src/loader/mod.rs). 저장소 밖의 위 폴더 것은 아님', () => {
  const put = (...p) => writeFileSync(join(dir(...p, '.codex'), 'config.toml'), 'sandbox_mode = "read-only"\n');
  const top = dir('mid'), leaf = dir('mid', 'packages', 'web', 'src');
  put('mid', 'packages');
  assert.equal(folderLayer(leaf), false, '저장소가 아니면 작업 폴더만');
  git('mid');
  assert.equal(folderLayer(leaf), true);
  assert.equal(folderLayer(top), false, '맨 위보다 아래 폴더의 것은 닿지 않음');
  assert.equal(codexStand(trust({ [top]: 'trusted' }), leaf).sandbox, undefined);
  assert.equal(codexStand(trust({ [top]: 'trusted' }), leaf, { merged: true }).sandbox, 'workspace-write');
  assert.equal(codexFolderMode(trust({ [top]: 'trusted' }), leaf), 'by-trust');
  symlinkSync(leaf, join(root, 'leaf-link'));
  assert.equal(folderLayer(join(root, 'leaf-link')), true, '링크로 연 폴더');
  // 저장소 밖의 위 폴더와, 비어 있는 .git(저장소로 보지 않음) 너머
  put('out'); git('out', 'repo');
  assert.equal(folderLayer(dir('out', 'repo', 'a')), false);
  git('hollow'); put('hollow', 'a'); dir('hollow', 'a', 'b', '.git');
  assert.equal(folderLayer(dir('hollow', 'a', 'b', 'c')), true);
  // 내 설정에서 맨 위를 정하는 표시를 바꿨을 때
  const marked = dir('marked', 'a', 'b'); writeFileSync(join(root, 'marked', 'TOP'), ''); put('marked', 'a');
  assert.deepEqual([folderLayer(marked), folderLayer(marked, { project_root_markers: ['TOP'] }), folderLayer(leaf, { project_root_markers: [] })], [false, true, false]);
});

test('작업 트리·서브모듈의 하위 폴더: Codex 처럼 작업 폴더와 본 저장소의 맨 위에 적힌 신뢰만 봄(0.180.0 git-utils/src/trust.rs). 폴더에 따로 둔 설정은 작업 트리 맨 위까지', () => {
  const sub = dir('tree', 'packages', 'web'), stand = (at, folder) => codexStand(trust({ [at]: 'trusted' }), folder).sandbox;
  assert.deepEqual(trustPaths(sub), [sub, repo]);
  assert.deepEqual([stand(repo, sub), stand(sub, sub), stand(tree, sub), stand(tree, tree)], ['workspace-write', 'workspace-write', 'read-only', 'workspace-write']);
  assert.equal(codexStand(trust({ [tree]: 'untrusted' }), sub).approvalPolicy, 'on-request', '작업 트리 맨 위의 신뢰하지 않음도 닿지 않음');
  assert.deepEqual([codexFolderMode(trust({ [repo]: 'trusted' }), sub), codexFolderMode(trust({ [tree]: 'trusted' }), sub)], ['auto', 'by-trust'], '화면: 위 폴더에만 적힌 것은 풀지 않음');
  mkdirSync(join(tree, '.codex')); writeFileSync(join(tree, '.codex', 'config.toml'), 'sandbox_mode = "read-only"\n');
  assert.equal(folderLayer(sub), true);
  // 서로 가리키지 않는 작업 트리(본 저장소를 옮기거나 지움, 다른 폴더의 것을 가리킴)와 서브모듈은 작업 폴더만
  const moved = worktree(repo, 'moved', join(root, 'elsewhere')), gone = dir('gone', 'a'), part = dir('repo', 'vendor', 'lib', 'src');
  writeFileSync(join(root, 'gone', '.git'), `gitdir: ${join(repo, '.git', 'worktrees', 'none')}\n`);
  mkdirSync(join(repo, '.git', 'modules', 'lib'), { recursive: true }); writeFileSync(join(repo, 'vendor', 'lib', '.git'), 'gitdir: ../../.git/modules/lib\n');
  for (const f of [moved, gone, part]) assert.deepEqual([trustPaths(f), stand(repo, f)], [[f], 'read-only'], f);
  assert.equal(stand(join(repo, 'vendor', 'lib'), part), 'read-only');
});
