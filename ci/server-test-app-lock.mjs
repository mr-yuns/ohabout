// 서버 연동 시험의 공유 암호화 모듈에 필요한 패키지만 앱의 잠금 파일에서 가져옵니다.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const manifestPath = join(dir, 'package.json');
const lockPath = join(dir, 'package-lock.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const { name, version, type } = manifest;
const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
const names = ['@noble/ciphers', '@noble/curves', '@noble/hashes'];
const dependencies = Object.fromEntries(names.map((dep) => [dep, manifest.dependencies[dep]]));
const packages = { '': { name, version, dependencies } };
for (const dep of names) {
  const key = `node_modules/${dep}`;
  const entry = lock.packages[key];
  if (!dependencies[dep] || dependencies[dep] !== lock.packages[''].dependencies[dep] || !entry?.integrity) {
    throw new Error(`앱 잠금 파일의 시험 의존성을 확인해 주세요: ${dep}`);
  }
  packages[key] = entry;
}
writeFileSync(manifestPath, JSON.stringify({ name, version, type, dependencies }));
writeFileSync(lockPath, JSON.stringify({ name, version, lockfileVersion: lock.lockfileVersion, packages }));
