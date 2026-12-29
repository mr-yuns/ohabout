// 있는 파일 하나를 읽지 못하게 해요(열린 파일이 너무 많은 때와 같은 오류). 쓰기·이름 바꾸기는 그대로 돼요.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

/** file 을 times 번 읽지 못하게 하고, 다시 읽히게 하는 함수를 돌려줘요 */
export function unreadable(file, times = Infinity) {
  const real = { readFileSync: fs.readFileSync, openSync: fs.openSync };
  let left = times;
  const stop = (path) => {
    if (path !== file || left <= 0) return;
    left -= 1;
    throw Object.assign(new Error(`EMFILE: too many open files, open '${path}'`), { code: 'EMFILE', syscall: 'open', path });
  };
  const writes = (flags) => (typeof flags === 'number' ? !!(flags & (fs.constants.O_WRONLY | fs.constants.O_RDWR)) : /[wa+]/.test(flags || 'r'));
  fs.readFileSync = (path, ...rest) => { stop(path); return real.readFileSync(path, ...rest); };
  fs.openSync = (path, flags, ...rest) => { if (!writes(flags)) stop(path); return real.openSync(path, flags, ...rest); };
  syncBuiltinESMExports();
  return () => { Object.assign(fs, real); syncBuiltinESMExports(); };
}
