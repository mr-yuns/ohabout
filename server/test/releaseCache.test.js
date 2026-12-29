// /api/health 의 앱 버전(version.json): 파일을 요청마다 읽지 않고 기억하되, 파일이 바뀌면(시각·크기) 바로 새 값을 줍니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRoomServer } from '../src/server.js';

test('앱 버전: version.json 이 바뀌면 다음 요청부터 새 값, 지우면 없음', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-release-'));
  const server = createRoomServer({ rateLimit: false, downloadDir: dir });
  t.after(async () => { await server.close(); server.db.close(); rmSync(dir, { recursive: true, force: true }); });
  await new Promise((resolve) => server.server.listen(0, '127.0.0.1', resolve));
  const health = async () => (await (await fetch(`http://127.0.0.1:${server.server.address().port}/api/health`)).json()).appVersion;
  writeFileSync(join(dir, 'OhAbout-1.zip'), 'x');
  writeFileSync(join(dir, 'OhAbout-2.zip'), 'x');
  assert.equal(await health(), null);
  writeFileSync(join(dir, 'version.json'), JSON.stringify({ version: '1.0.0', file: 'OhAbout-1.zip' }));
  assert.equal(await health(), '1.0.0');
  assert.equal(await health(), '1.0.0');
  writeFileSync(join(dir, 'version.json'), JSON.stringify({ version: '1.0.10', file: 'OhAbout-2.zip' }));
  assert.equal(await health(), '1.0.10');
  rmSync(join(dir, 'OhAbout-2.zip'));
  assert.equal(await health(), null, '가리키는 파일이 없으면 없음');
  rmSync(join(dir, 'version.json'));
  assert.equal(await health(), null);
});
