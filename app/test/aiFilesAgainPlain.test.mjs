// 보낸 요청의 파일 다시 붙이기(aiFiles.again, Mac [수정해서 보내기]와 폰 turn.editFiles·되감기): 요청 폴더의 파일이
// 그사이 하드 링크(폴더 밖 파일을 가리킬 수 있음)로 바뀌었으면 읽지 않고 없는 것으로 봐요(remoteFile.mjs readPlain, 보안 검토 L1)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linkSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import crypto from 'node:crypto';
import { AiFiles } from '../electron/aiFiles.mjs';

test('again: 보통 파일은 다시 붙이고, 하드 링크로 바뀐 파일은 빼요', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'again-plain-'));
  const files = new AiFiles(join(dir, 'ai'));
  files.setScope('https://a.test', 1);
  const batch = crypto.randomUUID();
  const base = join(files.roomDir(7), batch);
  mkdirSync(base, { recursive: true });
  writeFileSync(join(base, 'a.txt'), 'hello');
  const secret = join(dir, 'secret.txt');
  writeFileSync(secret, 'TOP SECRET');
  linkSync(secret, join(base, 'h.txt'));
  const out = await files.again(7, batch, [{ name: 'a.txt', file: 'a.txt' }, { name: 'h.txt', file: 'h.txt' }]);
  assert.deepEqual(out.map((r) => r.name), ['a.txt']);
  assert.equal(readFileSync(files.staged.get(out[0].id).path, 'utf8'), 'hello');
});
