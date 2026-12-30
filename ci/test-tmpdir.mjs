// 시험이 남긴 임시 파일을 지웁니다. 모든 node --test 실행에 --import 로 미리 불러옵니다.
//   node --import ../ci/test-tmpdir.mjs --test test/*.test.mjs
// 시험 파일(프로세스)마다 그 파일만 쓰는 폴더 oht-* 를 만들어 TMPDIR 로 두고(os.tmpdir() 는 부를 때마다 TMPDIR 를 읽음),
// 프로세스가 끝날 때 통째로 지웁니다. 시험이 띄운 프로그램도 이 TMPDIR 를 물려받아 같은 폴더에 씁니다.
// 그래서 시험 파일이 mkdtempSync(join(tmpdir(), …)) 로 만든 폴더를 지우지 않아도 쌓이지 않습니다(전에는 한 번 돌릴 때마다 수백 개, 수백 MB 가 남았음).
// 프로세스가 강제로 끝나면(SIGKILL, 시간 초과) exit 가 돌지 않아 그 파일의 oht-* 폴더 하나는 남습니다.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import './no-real-ai.mjs'; // 시험이 진짜 AI 프로그램을 띄우지 못하게(임시 폴더를 바꾸기 전에 읽어 원래 임시 폴더 전체를 가짜의 자리로 봄)

// 이름을 짧게 둡니다: 겹쳐 만들어도 Unix 소켓 경로 길이 제한(macOS 104바이트)에 덜 걸리게.
const own = mkdtempSync(join(tmpdir(), 'oht-'));
process.env.TMPDIR = own;

// 시험의 새 계정은 이름·직함·이메일을 공개한 채로 시작합니다(가입한 이름을 다른 사람이 본다고 보는 시험이 많음). 운영에서는 쓰지 않는 값이고,
// 기본값(비공개)을 보는 시험은 createRoomServer({ privateProfiles: true }) 로 띄웁니다(server/src/db.js privateProfilesByDefault).
process.env.OHABOUT_TEST_PUBLIC_PROFILES ??= '1';

// 시험이 띄운 서버는 쉬는 연결을 먼저 닫지 않습니다(Node 기본은 5초 뒤에 닫음). 시험과 서버가 한 프로세스에 있어, 컴퓨터가 바빠 5초 넘게 멈칫하면
// 깨어난 서버가 닫은 연결로 다음 요청이 나가 'fetch failed'(ECONNRESET)로 떨어졌습니다. 서버를 닫으면 쉬는 연결도 함께 닫히고, 따로 정한 값은 그대로 둡니다.
const { listen } = Server.prototype;
Server.prototype.listen = function listenKeepingIdle(...args) {
  if (this.keepAliveTimeout === 5000) this.keepAliveTimeout = 0;
  return listen.apply(this, args);
};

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
