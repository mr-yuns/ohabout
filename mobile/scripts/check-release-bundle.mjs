// 폰 Release 빌드 전 검사: 묶음(dist)에 로컬 서버 주소("localhost:")가 들어 있으면 실패합니다.
// 시뮬레이터 촬영용 디버그 묶음(vite --mode debug)이 실수로 Release·TestFlight 에 들어가지 않게 ios:sync · android:sync 가 부릅니다.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export function findLocalServer(dir) {
  const hits = [];
  for (const entry of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile() || !/\.(js|mjs|html|css)$/.test(entry.name)) continue;
    const file = join(entry.parentPath ?? entry.path, entry.name);
    if (readFileSync(file, 'utf8').includes('localhost:')) hits.push(file);
  }
  return hits;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dist = fileURLToPath(new URL('../dist', import.meta.url));
  const hits = findLocalServer(dist);
  if (hits.length) {
    console.error(`Release 묶음에 로컬 서버 주소(localhost:)가 있어요. 디버그 묶음이 아닌지 확인하고 npm run build 로 다시 만드세요:\n${hits.join('\n')}`);
    process.exit(1);
  }
  console.log('Release 묶음 검사 통과(로컬 서버 주소 없음)');
}
