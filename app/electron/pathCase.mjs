// 경로를 "같은 곳인지" 견줄 수 있는 한 모양으로(홈 폴더 판정·홈 세션의 막을 폴더 판정). Electron 을 쓰지 않습니다.
// macOS 의 기본 디스크(APFS)는 대소문자를 가리지 않아 ~/.CONFIG 와 ~/.config 가 같은 폴더입니다. JS 판 realpathSync 는 적힌 철자를 그대로 돌려주므로
// realpathSync.native 로 디스크에 적힌 실제 이름을 구하고(없는 경로는 가장 가까운 있는 조상까지 풀고 나머지를 붙임), macOS 에서는 소문자로 접어 견줍니다.
import { lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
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

// 대소문자를 뒤집은 이름으로도 같은 것이 나오면 그 디스크는 대소문자를 가리지 않아요. 디스크마다 한 번만 봅니다(대소문자를 가리는 디스크를 쓰는 Mac 도 있음).
const swapped = (s) => s.replace(/[a-z]/gi, (c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()));
const folds = new Map(); // 디스크 번호 → 가리지 않는지
function foldsAt(dir) {
  if (!FOLD) return false;
  const same = (a, b) => { const x = lstatSync(a), y = lstatSync(b, { throwIfNoEntry: false }); return !!y && x.ino === y.ino && x.dev === y.dev; };
  try {
    for (let cur = dir; ;) {
      const { dev } = statSync(cur), up = dirname(cur);
      if (folds.has(dev)) return folds.get(dev);
      const top = up === cur || statSync(up).dev !== dev; // 디스크의 맨 위 이름은 바깥 디스크의 것이라, 안의 이름으로 봐요
      const [at, name] = top ? [cur, readdirSync(cur).find((n) => swapped(n) !== n)] : [up, basename(cur)];
      if (!name) return FOLD;
      if (swapped(name) !== name) { folds.set(dev, same(join(at, name), join(at, swapped(name)))); return folds.get(dev); }
      cur = up;
    }
  } catch { return FOLD; }
}

/**
 * 고친 파일 하나를 견줄 값: 폴더는 실제 경로로 풀고(파일 자체가 링크면 그 링크를 가리킴), 유니코드는 NFC, 대소문자를 가리지 않는 디스크면 소문자.
 * 도구가 적은 경로·폴더를 훑어 찾은 경로·git 이 준 경로를 같은 파일로 맞추는 데만 쓰고, 화면에는 원래 글자를 보여요. dirs: 여러 파일을 견줄 때 같은 폴더를 다시 풀지 않게 하는 지도.
 */
export function fileKey(p, dirs = null) {
  const full = resolve(String(p || '/')), dir = dirname(full);
  let at = dirs?.get(dir);
  if (!at) {
    const real = nativeReal(dir);
    let there = real;
    while (!lstatSync(there, { throwIfNoEntry: false }) && dirname(there) !== there) there = dirname(there);
    at = { real, fold: foldsAt(there) };
    dirs?.set(dir, at);
  }
  const path = join(at.real, basename(full));
  const n = FOLD ? path.normalize('NFC') : path;
  return at.fold ? n.toLowerCase() : n;
}

/** a 가 b 와 같거나 그 아래인지(둘 다 caseKey 로 접어 견줌). */
export function within(a, b, opts) {
  const x = caseKey(a, opts);
  const y = caseKey(b, opts).replace(/\/+$/, '');
  return x === y || x.startsWith(`${y}/`) || y === '';
}
