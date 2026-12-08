// 시험이 남긴 임시 파일을 지웁니다. 모든 node --test 실행에 --import 로 미리 불러옵니다.
//   node --import ../ci/test-tmpdir.mjs --test test/*.test.mjs
// 시험 파일(프로세스)마다 그 파일만 쓰는 폴더 oht-* 를 만들어 TMPDIR 로 두고(os.tmpdir() 는 부를 때마다 TMPDIR 를 읽음),
// 프로세스가 끝날 때 통째로 지웁니다. 시험이 띄운 프로그램도 이 TMPDIR 를 물려받아 같은 폴더에 씁니다.
// 그래서 시험 파일이 mkdtempSync(join(tmpdir(), …)) 로 만든 폴더를 지우지 않아도 쌓이지 않습니다(전에는 한 번 돌릴 때마다 수백 개, 수백 MB 가 남았음).
// 프로세스가 강제로 끝나면(SIGKILL, 시간 초과) exit 가 돌지 않아 그 파일의 oht-* 폴더 하나는 남습니다.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// 이름을 짧게 둡니다: 겹쳐 만들어도 Unix 소켓 경로 길이 제한(macOS 104바이트)에 덜 걸리게.
const own = mkdtempSync(join(tmpdir(), 'oht-'));
process.env.TMPDIR = own;

process.on('exit', () => {
  try {
    rmSync(own, { recursive: true, force: true });
  } catch {
    // 시험이 쓰기 권한을 뺀 폴더(chmod 0o000 등)를 남겼으면 권한을 되돌리고 한 번 더 지웁니다.
    try {
      execFileSync('chmod', ['-R', 'u+rwX', own], { stdio: 'ignore' });
      rmSync(own, { recursive: true, force: true });
    } catch { /* 지우지 못해도 시험 결과는 바꾸지 않습니다 */ }
  }
});
