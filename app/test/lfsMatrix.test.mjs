// 필터(LFS·다른 필터·둘 다·없음) × 받아 둔 원본(있음·없음·섞임) × 파일의 나이(방금·오래됨) × 자리(앱의 작업 공간·사용자의 저장소)에서,
// 열기·담기·빼기·되돌리기 뒤 손대지 않은 파일이 진짜 필터를 쓰는 git 에 바뀐 것으로 보이지 않고 `git add -A` 가 내용을 바꾸지 않는지 봐요.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { reviewAct } from '../electron/gitReview.mjs';
import { Workspaces } from '../electron/workspace.mjs';
import { BASE, bytes, g, lfsRepo, lfsSetup, objectAt, pointer, write } from './fixtures/lfsRepo.mjs';

const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
const LFS = ['clean', 'git-lfs clean -- %f', 'smudge', 'git-lfs smudge -- %f', 'process', 'git-lfs filter-process', 'required', 'true'];
const CRYPT = ['clean', "sed 's/^/LOCK:/'", 'smudge', "sed 's/^LOCK://'", 'required', 'true']; // 한 번 더 부르면 한 번 더 잠가요(git-crypt 처럼)
// [LFS, 다른 필터, 원본, 나이, 자리]
const CASES = [
  [1, 1, '있음', '방금', '작업 공간'], [1, 1, '없음', '방금', '작업 공간'], [1, 1, '섞임', '방금', '작업 공간'], [1, 1, '섞임', '오래됨', '작업 공간'],
  [1, 0, '섞임', '방금', '작업 공간'], [1, 0, '있음', '오래됨', '작업 공간'], [0, 1, '', '방금', '작업 공간'], [0, 0, '', '방금', '작업 공간'],
  [1, 1, '섞임', '방금', '저장소'], [1, 1, '있음', '오래됨', '저장소'], [1, 0, '섞임', '방금', '저장소'], [0, 1, '', '방금', '저장소'],
];
const repos = CASES.map(([lfs, other, have], i) => {
  const big = lfs ? { 'a.bin': bytes(3000), 'keep.bin': bytes(3000), 'keep2.bin': bytes(3000) } : {};
  const attrs = `${lfs ? '*.bin filter=lfs -text\n' : ''}${other ? '*.key filter=crypt\nw.key text eol=crlf\n' : ''}w.txt text eol=crlf\n`;
  const plain = { '.gitattributes': attrs, 'n.txt': 'n\n', 't.txt': 't\n', 'w.txt': 'w\n', ...(other ? { 's.key': 'LOCK:s\n', 'keep.key': 'LOCK:k\n', 'w.key': 'LOCK:w\n' } : {}) };
  const repo = lfsRepo({ big, plain, commit: true });
  for (const [n, body] of Object.entries(big)) if (have === '없음' || (have === '섞임' && n === 'keep2.bin')) rmSync(objectAt(join(repo, '.git/lfs'), body));
  for (const [on, name, set] of [[lfs, 'lfs', LFS], [other, 'crypt', CRYPT]]) for (let k = 0; on && k < set.length; k += 2) g(repo, 'config', `filter.${name}.${set[k]}`, set[k + 1]);
  return { repo, big, i };
});
lfsSetup({ program: true }); // 필터는 저장소마다 달라 저장소 설정에만

describe('필터 조합', { concurrency: 4 }, () => { for (const [k, [lfs, other, have, age, place]] of CASES.entries()) test(`${[lfs && 'LFS', other && '다른 필터'].filter(Boolean).join('+') || '필터 없음'} · 원본 ${have || '-'} · ${age} · ${place}`, { timeout: 60_000 }, async () => {
  const { repo, big } = repos[k];
  let dir = repo, item = repo;
  await wait(1005 - (Date.now() % 1000)); // 아래의 파일과 인덱스가 같은 초가 되게
  if (place === '작업 공간') {
    const root = join(BASE, `m${k}`, 'workspaces');
    const rec = await new Workspaces({ root: () => root, server: () => 's', userId: () => 1 }).open(1, { folder: repo, platform: 'kiro', title: 'x' });
    dir = rec.dir;
    item = { path: dir, rec };
  } else {
    const real = { 'n.txt': 'n\n', 't.txt': 't\n', 'w.txt': 'w\r\n', ...(other ? { 's.key': 's\n', 'keep.key': 'k\n', 'w.key': 'w\r\n' } : {}) };
    for (const [n, body] of Object.entries(real)) write(repo, n, body);
    for (const [n, body] of Object.entries(big)) if (have === '있음' || n !== 'keep2.bin') write(repo, n, body);
    g(repo, 'add', '-A');
    if (age === '방금') assert.equal(g(repo, 'diff', '--cached', '--name-only'), '');
  }
  const blobs = () => new Map(g(dir, 'ls-files', '-s').split('\n').filter(Boolean).map((l) => l.split('\t')).map(([a, n]) => [n, a]));
  const first = blobs();
  const mine = ['t.txt', ...(lfs ? ['a.bin'] : []), ...(other ? ['s.key'] : [])];
  // 손대지 않은 파일(되돌린 뒤에는 모두)이 그대로인지
  const same = (why, touched = mine) => {
    const lines = g(dir, 'status', '--porcelain').split('\n').filter(Boolean).map((l) => l.slice(3)).filter((n) => !touched.includes(n));
    assert.deepEqual(lines, [], `${why}: status`);
    g(dir, 'add', '-A');
    const now = blobs();
    for (const [n, x] of first) if (!touched.includes(n)) assert.equal(now.get(n), x, `${why}: add -A ${n}`);
    g(dir, 'restore', '--staged', '.');
  };
  const act = (action, path) => reviewAct(item, { scope: 'uncommitted', action, ...(path ? { path } : {}) }, { confirm: async () => true, trash: async (p) => rmSync(p, { recursive: true }) });
  if (age === '오래됨') await wait(1100);
  // 막 연(쓴) 바로 뒤에 차례로. 살피는 git 이 기록을 고치지 않게 살피기는 따로 연 뒤와 끝에만
  if (k % 2) same('연 뒤', []);
  const edit = () => { write(dir, 't.txt', 'mine\n'); if (lfs) write(dir, 'a.bin', bytes(3100)); };
  edit();
  await act('stageAll');
  await act('unstageAll');
  if (other && place === '작업 공간') write(dir, 's.key', 'mine\n');
  await act('stage', lfs ? 'a.bin' : 't.txt');
  await act('unstage', lfs ? 'a.bin' : 't.txt');
  if (k % 3 === 0) same('담고 뺀 뒤');
  const r = await act('revertAll');
  const stays = !!lfs && have === '없음'; // 담았다 빼서, 채워진 적이 없는지 알 수 없음
  assert.equal(!!r.notice, stays);
  same('되돌린 뒤', stays ? ['a.bin'] : []);
  assert.ok(!lfs || stays || g(dir, 'cat-file', 'blob', ':a.bin') === pointer(big['a.bin']));
}); });
