import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { folderFile, splitLine } from '../electron/folderFile.mjs';

test('경로 뒤의 줄 번호를 나눕니다', () => {
  assert.deepEqual(splitLine('src/a.js:42'), { path: 'src/a.js', line: 42, end: 42 });
  assert.deepEqual(splitLine('src/a.js:10-20'), { path: 'src/a.js', line: 10, end: 20 });
  assert.deepEqual(splitLine('README.md'), { path: 'README.md', line: 0, end: 0 });
});

test('고른 폴더 안의 파일만 열고, 폴더 밖·비밀값 파일·링크로 빠져나가기는 막습니다', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'folder-file-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, 'repo');
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'src/a.js'), 'one\ntwo\n');
  writeFileSync(join(root, '.env'), 'TOKEN=x');
  writeFileSync(join(base, 'outside.txt'), 'nope');
  symlinkSync(join(base, 'outside.txt'), join(root, 'link.txt'));
  symlinkSync(join(root, '.env'), join(root, 'innocent.txt'));

  const ok = folderFile(root, 'src/a.js:2');
  assert.equal(ok.rel, 'src/a.js');
  assert.equal(ok.line, 2);
  assert.equal(folderFile(root, join(root, 'src/a.js')).rel, 'src/a.js', '내 폴더 안의 절대 경로도 엽니다');

  assert.throws(() => folderFile(root, '../outside.txt'), /폴더 밖/);
  assert.throws(() => folderFile(root, join(base, 'outside.txt')), /폴더 밖/);
  assert.throws(() => folderFile(root, 'link.txt'), /폴더 밖/, '링크가 가리키는 실제 위치로 판단합니다');
  assert.throws(() => folderFile(root, '.env'), /비밀값/);
  assert.throws(() => folderFile(root, 'innocent.txt'), /비밀값/, '이름이 평범해도 링크 대상이 비밀값 파일이면 막습니다');
  mkdirSync(join(root, '.ssh'));
  writeFileSync(join(root, '.ssh/id_rsa'), 'KEY');
  assert.throws(() => folderFile(root, '.ſſh/id_rſa:1'), /비밀값/, '맥이 s 로 보는 ſ 로 적어도 디스크의 실제 이름으로 판정합니다');
  assert.throws(() => folderFile(root, '.SSH/ID_RSA'), /비밀값/);
  writeFileSync(join(root, '..notes.txt'), 'ok');
  assert.equal(folderFile(root, '..notes.txt').rel, '..notes.txt', '이름이 .. 로 시작해도 폴더 안 파일은 엽니다');
  assert.throws(() => folderFile(root, 'src'), /파일이 아니/);
  assert.throws(() => folderFile(root, 'src/none.js'), /참고 폴더에 없는 파일/);
  // 말씨 기준(docs/glossary.md): '고르다' → '선택'
  assert.throws(() => folderFile('', 'src/a.js'), /참고 폴더를 먼저 선택해/);
});
