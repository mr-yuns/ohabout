import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { dependencyNotices, verifyPackedNotices } from '../scripts/dependencyNotices.mjs';

test('고지에는 실제 패키지 이름과 버전, 원문이 들어가고 고지가 없는 패키지는 빌드를 멈춘다', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ohabout-notices-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const modules = join(root, 'node_modules');
  const shipped = join(modules, 'shipped');
  const development = join(modules, 'dev-only');
  for (const [name, dir] of [['shipped', shipped], ['dev-only', development]]) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version: '1.2.3', license: 'MIT' }));
  }
  writeFileSync(join(shipped, 'LICENSE'), 'Copyright Example\nPermission is hereby granted.');
  writeFileSync(join(shipped, 'NOTICE'), 'Notice text.');
  const plugin = dependencyNotices();
  const assets = [];
  const generate = (modules) => plugin.generateBundle.call({ emitFile: (asset) => assets.push(asset) },
    {}, { 'index.js': { type: 'chunk', modules } });
  generate({ [join(shipped, 'entry.js')]: { renderedLength: 120 }, [join(development, 'unused.js')]: { renderedLength: 0 } });
  assert.equal(assets[0].fileName, 'THIRD_PARTY_NOTICES.txt');
  assert.match(assets[0].source, /shipped@1\.2\.3.*MIT/s);
  assert.match(assets[0].source, /Copyright Example/);
  assert.match(assets[0].source, /Notice text/);
  assert.doesNotMatch(assets[0].source, /dev-only/);
  assert.throws(() => generate({ [join(development, 'entry.js')]: { renderedLength: 80 } }), /dev-only/);
});

test('릴리스 검사에서 ASAR에 있는 의존성의 정확한 고지 버전을 확인한다', () => {
  let content = '## shipped@1.2.3 · MIT\n\n원문';
  const asar = {
    listPackage: () => ['/node_modules/shipped/package.json'],
    extractFile: (_file, path) => Buffer.from(path.endsWith('package.json')
      ? JSON.stringify({ name: 'shipped', version: '1.2.3' }) : content),
  };
  assert.doesNotThrow(() => verifyPackedNotices('app.asar', asar));
  content = '## shipped@1.2.2 · MIT\n\n원문';
  assert.throws(() => verifyPackedNotices('app.asar', asar), /shipped@1.2.3/);
});
