import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { recordCandidate, verifyCandidate } from '../../ci/server-candidate.mjs';

test('시험 이미지의 커밋과 아카이브를 대조하고 다른 실행의 사본과 변조 파일을 거절한다', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'ohabout-candidate-'));
  t.after(() => rm(dir, { force: true, recursive: true }));
  const image = 'sha256:' + 'a'.repeat(64);
  const commit = 'b'.repeat(40);
  const archive = join(dir, 'server-image.tar.gz');
  await writeFile(archive, '시험에 쓰는 고정 아카이브');
  await assert.rejects(recordCandidate(dir, { image, commit, platform: 'linux/amd64' }), /arm64/);
  await recordCandidate(dir, { image, commit, platform: 'linux/arm64' });
  assert.equal(await verifyCandidate(dir, commit), image);
  await assert.rejects(verifyCandidate(dir, 'c'.repeat(40)), /커밋/);
  await writeFile(archive, '다른 아카이브');
  await assert.rejects(verifyCandidate(dir, commit), /해시/);
});
