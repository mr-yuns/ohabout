// Publish exactly the files verified here. The trust roots must match those in shipped desktop clients.
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { verifyRelease, checkZip, MAX_ZIP_BYTES } from '../../app/electron/update.mjs';
import { RELEASE_PUBLIC_KEYS } from '../../app/electron/releaseKey.mjs';

const [source, stage] = process.argv.slice(2);
function readFile(name, limit) {
  const path = join(source, name);
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > limit) throw new Error(`배포 파일 형식이나 크기가 올바르지 않습니다: ${name}`);
  return readFileSync(path);
}

try {
  const jsonBytes = readFile('version.json', 1024 * 1024);
  const signature = readFile('version.json.sig', 16 * 1024);
  const rel = verifyRelease({ jsonBytes, signature: signature.toString('utf8'), publicKeys: RELEASE_PUBLIC_KEYS, currentVersion: '0.0.0' });
  if (rel.arch !== 'arm64' || rel.file !== `ohabout-${rel.version}-arm64.zip`) {
    throw new Error('서명된 버전, CPU 종류와 배포 파일 이름이 일치하지 않습니다.');
  }
  const zip = readFile(rel.file, MAX_ZIP_BYTES);
  checkZip(zip, rel);
  writeFileSync(join(stage, rel.file), zip, { flag: 'wx' });
  writeFileSync(join(stage, 'version.json.sig'), signature, { flag: 'wx' });
  writeFileSync(join(stage, 'version.json'), jsonBytes, { flag: 'wx' });
  process.stdout.write(rel.file);
} catch (error) {
  console.error('서명된 Mac 배포물을 확인하지 못했습니다.', error.message);
  process.exitCode = 1;
}
