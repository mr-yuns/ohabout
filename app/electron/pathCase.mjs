// 경로를 "같은 곳인지" 견줄 수 있는 한 모양으로(홈 폴더 판정·홈 세션의 막을 폴더 판정). Electron 을 쓰지 않습니다.
// macOS 의 기본 디스크(APFS)는 대소문자를 가리지 않아 ~/.CONFIG 와 ~/.config 가 같은 폴더입니다. JS 판 realpathSync 는 적힌 철자를 그대로 돌려주므로
// realpathSync.native 로 디스크에 적힌 실제 이름을 구하고(없는 경로는 가장 가까운 있는 조상까지 풀고 나머지를 붙임), macOS 에서는 소문자로 접어 견줍니다.
import { realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

const FOLD = process.platform === 'darwin';

/** 실제 경로(바로 가기를 따라가고 디스크의 실제 철자로). 없는 부분은 적힌 대로 붙입니다. */
export function nativeReal(p) {
  let cur = resolve(String(p || '/'));
  const rest = [];
  for (let hop = 0; hop < 256; hop++) {
    try { return join(realpathSync.native(cur), ...rest); } catch {}
    const parent = dirname(cur);
    if (parent === cur) break;
    rest.unshift(basename(cur));
    cur = parent;
  }
  return resolve(String(p || '/'));
}

/** 견줄 때 쓰는 열쇠 모양: 실제 경로, macOS 에서는 소문자로 접음(유니코드는 NFC). fold: 대소문자 접기를 쓰는지(시험용). */
export function caseKey(p, { fold = FOLD, real = true } = {}) {
  const full = real ? nativeReal(p) : resolve(String(p || '/'));
  const n = full.normalize('NFC');
  return fold ? n.toLowerCase() : n;
}

/** a 가 b 와 같거나 그 아래인지(둘 다 caseKey 로 접어 견줌). */
export function within(a, b, opts) {
  const x = caseKey(a, opts);
  const y = caseKey(b, opts).replace(/\/+$/, '');
  return x === y || x.startsWith(`${y}/`) || y === '';
}
