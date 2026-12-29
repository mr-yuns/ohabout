// 앱이 다시 덮어쓰는 파일(설정·기록·잠근 사본) 읽기. "파일이 없음"과 "있는데 지금 읽지 못함"을 갈라요:
// 못 읽은 것을 빈 것으로 보고 그 위에 다시 쓰면 적혀 있던 자료가 사라져요. 못 읽었으면(던짐) 부르는 쪽은 그 파일을 덮지 않아요.
// Electron 을 쓰지 않습니다(시험: test/readKept.test.mjs).
import { chmodSync, readFileSync } from 'node:fs';

/** → 내용 | null(파일이 없음). 권한이 없으면 나만 읽게 바꿔 보고, 잠깐 읽지 못한 것(열린 파일이 너무 많음 등)이면 다시 읽어요. 그래도 안 되면 던져요. */
export function readKept(file, encoding) {
  for (let left = 2; ; left -= 1) {
    try { return readFileSync(file, encoding); } catch (e) {
      if (e?.code === 'ENOENT') return null;
      if (!left) throw e;
      if (['EACCES', 'EPERM'].includes(e?.code)) try { chmodSync(file, 0o600); } catch { throw e; }
    }
  }
}
