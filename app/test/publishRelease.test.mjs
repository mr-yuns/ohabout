import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { publishRelease } from '../scripts/publish-release.mjs';

for (const failAt of ['version.json.sig', 'version.json', null]) {
  test(`배포 파일 교체 · ${failAt ? failAt + ' 누락 시 이전 판 복구' : '모두 게시한 뒤 이전 ZIP 정리'}`, (t) => {
    const out = mkdtempSync(join(tmpdir(), 'ohabout-publish-'));
    t.after(() => rmSync(out, { recursive: true, force: true }));
    const stage = join(out, 'stage');
    mkdirSync(stage);
    const file = 'ohabout-1.0.30-arm64.zip';
    const oldFile = join(out, 'ohabout-1.0.29-arm64.zip');
    writeFileSync(oldFile, 'previous release');
    for (const name of [file, 'version.json.sig', 'version.json']) {
      writeFileSync(join(out, name), 'old ' + name);
      if (name !== failAt) writeFileSync(join(stage, name), 'new ' + name);
    }
    if (failAt) assert.throws(() => publishRelease(out, stage, file), { code: 'ENOENT' });
    else publishRelease(out, stage, file);
    assert.equal(existsSync(oldFile), !!failAt);
    assert.equal(existsSync(join(out, '.ohabout-release.lock')), false);
    for (const name of [file, 'version.json.sig', 'version.json']) {
      assert.equal(readFileSync(join(out, name), 'utf8'), (failAt ? 'old ' : 'new ') + name);
    }
  });
}

test('이미 다른 게시가 진행 중이면 기존 파일과 다른 프로세스의 lock을 보존함', (t) => {
  const out = mkdtempSync(join(tmpdir(), 'ohabout-publish-lock-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const stage = join(out, 'stage');
  mkdirSync(stage);
  writeFileSync(join(out, 'ohabout-1.0.29-arm64.zip'), 'previous release');
  mkdirSync(join(out, '.ohabout-release.lock'));
  writeFileSync(join(out, '.ohabout-release.lock', 'owner'), 'other', { flag: 'wx' });
  assert.throws(() => publishRelease(out, stage, 'ohabout-1.0.30-arm64.zip'), /다른 릴리스를 게시 중/);
  assert.equal(readFileSync(join(out, 'ohabout-1.0.29-arm64.zip'), 'utf8'), 'previous release');
  assert.equal(readFileSync(join(out, '.ohabout-release.lock', 'owner'), 'utf8'), 'other');
});
