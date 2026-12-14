// 자동화된 남용(여러 계정·스크립트가 몰아서 부르기)에 버티는지: 계산 비용 상한·주소 묶기·표 크기 상한처럼 서버를 띄우지 않고 볼 수 있는 것.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GLOB_STARS_MAX, cleanGhRule, ghBranchMatch } from '../src/hookPresets/github.mjs';

test('브랜치 글롭: * 는 / 를 넘지 않고 ** 는 넘음, 별이 많아도 바로 끝남', () => {
  const cases = [
    ['main', 'main', true], ['main', 'mainx', false], ['release/*', 'release/1.2', true], ['release/*', 'release/a/b', false],
    ['release/**', 'release/a/b', true], ['**', 'a/b/c', true], ['*', 'a/b', false], ['feat-*-x', 'feat-abc-x', true],
    ['a*b*c', 'abc', true], ['a*b*c', 'acb', false], ['***', 'a/b', true], ['v1.*', 'v1x2', false], ['v1.*', 'v1.2', true],
  ];
  for (const [g, b, want] of cases) assert.equal(ghBranchMatch(g, b), want, `${g} ~ ${b}`);
  const t0 = performance.now();
  assert.equal(ghBranchMatch('*a'.repeat(50) + 'b', 'a'.repeat(100)), false);
  assert.equal(ghBranchMatch('**a'.repeat(30) + 'b', 'a/'.repeat(400)), false);
  assert.ok(performance.now() - t0 < 200, `너무 오래 걸림: ${performance.now() - t0}ms`);
  assert.equal(ghBranchMatch('*', 'a'.repeat(5000)), false, '아주 긴 브랜치 이름은 맞지 않는 것으로');
});

test('브랜치 글롭: 저장할 때 * 개수 상한(넘으면 400 이 되는 오류 키)', () => {
  assert.deepEqual(cleanGhRule({ groups: ['push'], branches: ['*a'.repeat(GLOB_STARS_MAX)] }).branches, ['*a'.repeat(GLOB_STARS_MAX)]);
  assert.throws(() => cleanGhRule({ groups: ['push'], branches: ['*a'.repeat(GLOB_STARS_MAX + 1)] }), (e) => e.key === 'errors.hookGlobStars' && e.params.max === GLOB_STARS_MAX);
  assert.throws(() => cleanGhRule({ groups: ['push'], branches: ['**/'.repeat(6)] }), (e) => e.key === 'errors.hookGlobStars');
});
