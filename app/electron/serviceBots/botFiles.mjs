// 봇 폴더 안의 파일 다루기(정함 206). 봇 폴더는 하던 일(실행)도 쓸 수 있어서, 앱이 이름을 두 번 되짚는 사이 그 일이 남긴 프로그램이 폴더를 링크로 바꿔 둘 수 있어요.
// 그러면 풀기·지우기·쓰기가 봇 폴더 밖(주인의 폴더)에 닿아요. 그래서 여기서는
//   1) 이름은 한 번만 보고, 그때 본 바로 그것을 파일 번호로 다뤄요(look: Mac 의 /.vol/<볼륨>/<파일>). 이름이 다른 것을 가리키게 돼도 따라가지 않아요
//   2) 폴더를 치울 때는 앱만 쓰는 자리(out: 봇 폴더의 윗폴더, 실행의 샌드박스가 쓸 수 없는 곳)로 옮긴 뒤에 풀고 지워요. 옮기지 못하면 속은 건드리지 않고 던져요
//   3) 폴더를 돌려놓을 때는 그 자리에서 다 만든 뒤 이름을 바꿔 넣어요
//   4) 무엇인지 볼 수도 없게 막아 둔 것(속성 읽기를 막은 권한 목록)은 번호를 알 수 없어, 그 봇 폴더에만 쓸 수 있는 상자(sandbox-exec) 안에서 풀어요
//   5) "없음"은 정말 없을 때(ENOENT·ENOTDIR)뿐이에요. 볼 수 없는 것은 던져요: 없는 것으로 보면 심어 둔 것이 남아요
// Electron 을 쓰지 않아요. 시험: test/serviceBotMemorySafe.test.mjs
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, closeSync, constants, copyFileSync, existsSync, fchmodSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

const MAC = process.platform === 'darwin';
const VOL = '/.vol/';
const OUT = '.out-';
export const BLOCKED = ['EPERM', 'EACCES', 'ENOTEMPTY'];
const TREE_MAX = 400;
const PRY_MAX = 2000; // 한 번에 푸는 수
const PRY_ONCE = 200; // 도구 하나에 함께 주는 수
const PRY_DEPTH = 8;
const PRY_MS = 3000; // 한 번에 푸는 데 쓰는 시간. 앱이 그동안 멈춰요

const vols = new Set(); // 파일 번호로 열 수 있는 볼륨. 못 연 것은 기억하지 않아요: 보는 사이 사라진 파일이었을 수 있어요
/** 그 이름에 지금 있는 것(링크를 따라가지 않음) → { at: 이름이 바뀌어도 바로 그것을 여는 길, dir, file, link, links: 이어진 이름의 수, mode } | null */
export function look(path) {
  const see = () => lstatSync(path, { bigint: true, throwIfNoEntry: false });
  let st = see();
  let at = path;
  for (let left = 5; MAC && st; left -= 1) {
    const vol = `${VOL}${st.dev}/${st.ino}`;
    if (!vols.has(st.dev)) try { if (lstatSync(vol, { bigint: true }).ino === st.ino) vols.add(st.dev); } catch {}
    if (vols.has(st.dev)) { at = vol; break; }
    const now = see();
    if (!left || (now?.ino === st.ino && now.dev === st.dev)) break; // 그대로 있는데 번호로 못 여는 볼륨(exFAT 등)
    st = now; // 그사이 사라졌거나 바뀌었어요: 지금 것으로 다시
  }
  if (!st) return null;
  return { at, dir: st.isDirectory(), file: st.isFile(), link: st.isSymbolicLink(), links: Number(st.nlink), mode: Number(st.mode) & 0o7777 };
}

/** 일반 파일의 내용. 링크·FIFO 같은 것과 없는 것은 null 이고, 있는데 읽지 못하면 던져요(없는 것과 섞지 않게). 잠깐인 것(열린 파일이 너무 많음 등)이면 두 번 더 읽어요 */
export function readBytes(path) {
  for (let left = 2; ; left -= 1) try { return readOnce(path); } catch (e) { if (!left || ['EACCES', 'EPERM', 'ENOENT'].includes(e?.code)) throw e; }
}
function readOnce(path) {
  if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) return null;
  const open = () => openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let fd;
  try { fd = open(); } catch (e) {
    const it = e?.code === 'EACCES' ? look(path) : null;
    if (!it?.file || it.links > 1 || !sure(it)) throw e;
    chmodSync(it.at, 0o600); // 권한만 막힌 내 파일: 하는 일의 셸도 풀 수 있으니 풀어서 읽어요
    try { fd = open(); } catch (x) { try { chmodSync(it.at, it.mode); } catch {} throw x; } // 그래도 막힘(권한 목록): 권한을 처음대로
  }
  try { return readFileSync(fd); } finally { closeSync(fd); }
}

/** 이름이 아니라 바로 그것을 부르는지. 이름으로 부르는 chmod 는 링크를 따라가요(번호로 열 수 없는 볼륨: exFAT 등, 권한 목록도 잠금도 없어요) */
const sure = (it) => !it.link && (!MAC || it.at.startsWith(VOL));
/** until: 그때까지만 */
function call(cmd, args, until = Infinity) {
  const timeout = Math.min(5000, until - Date.now());
  if (timeout > 0) try { execFileSync(cmd, args, { stdio: 'ignore', timeout }); } catch {}
}
/** chflags 는 볼 수 없는 것을, chmod 는 읽을 수 없는 링크를 못 풀어요. 열지도 따라가지도 않고(FSOPT_NOFOLLOW) 잠금 표시와 권한 목록을 차례로 지워요(setattrlist: ATTR_CMN_FLAGS, ATTR_CMN_EXTENDED_SECURITY) */
const UNSEAL = 'my $f = pack("SSL5", 5, 0, 0x40000, 0, 0, 0, 0); my $z = pack("L", 0); my $a = pack("SSL5", 5, 0, 0x400000, 0, 0, 0, 0); my $n = pack("lLLx32LL", 8, 44, 0x012cc16d, 0xffffffff, 0); for my $p (@ARGV) { syscall(221, $p, $f, $z, 4, 1); syscall(221, $p, $a, $n, 52, 1) }';
/** 링크가 아닌 것은 무엇인지 볼 수 없게 막아 둬도 EINVAL 이에요 */
const maybeLink = (path) => { try { readlinkSync(path); return true; } catch (e) { return e?.code !== 'EINVAL'; } };
/**
 * 무엇인지 볼 수 없게 막아 둔 것들의 권한 목록을 box(링크를 푼 경로) 아래에만 쓸 수 있는 상자 안에서 풀어요. 경로는 인자로만 넘겨요.
 * -h 는 링크에만: FIFO 에는 끝나지 않고, -h 없이 링크에 부르면 링크 너머의 것을 풀어요
 */
function pry(paths, box, until) {
  const run = (cmd, args, some) => { if (some.length) call('/usr/bin/sandbox-exec', ['-D', `DIR=${box}`, '-p', '(version 1)(allow default)(deny file-write*)(allow file-write* (subpath (param "DIR")))', cmd, ...args, ...some], until); };
  const links = paths.filter(maybeLink);
  run('/bin/chmod', ['-N'], paths.filter((p) => !links.includes(p)));
  run('/bin/chmod', ['-h', '-N'], links);
  run('/usr/bin/perl', ['-e', UNSEAL], paths.filter((p) => { try { lstatSync(p); return false; } catch (e) { return e?.code === 'EACCES'; } }));
}
/** 잠금 표시·권한 목록·닫힌 폴더를 풀어요. 다른 이름으로도 이어진 파일은 봇 폴더 밖의 파일일 수 있어 건드리지 않아요 */
function unlock(list, until) {
  const mine = list.filter((it) => !(it.file && it.links > 1));
  const run = (cmd, args, some) => { if (some.length) call(cmd, [...args, ...some.map((it) => it.at)], until); };
  if (MAC) {
    run('/usr/bin/chflags', ['-h', 'nouchg,nouappnd'], mine);
    run('/bin/chmod', ['-h', '-N'], mine.filter((it) => it.link)); // 링크가 아닌 것에는 -h 가 듣지 않아요(열지 못함)
    run('/usr/bin/perl', ['-e', UNSEAL], mine.filter((it) => it.link));
    run('/bin/chmod', ['-N'], mine.filter(sure));
  }
  for (const it of mine) if (it.dir && sure(it)) try { chmodSync(it.at, 0o700); } catch {}
}
/** 하던 일이 만들었거나 앱만 쓰는 자리: 막혀 있으면 그 이름에 있는 것만(속은 말고) 풀고 한 번 더 해요. root: 상자 */
export function freed(path, act, root) {
  try { return act(); } catch (e) {
    if (!BLOCKED.includes(e?.code)) throw e;
    free(path, root);
    return act();
  }
}
/** 그 이름에 있는 것 하나만 풀어요 */
export function free(path, root = dirname(path)) {
  let it = null;
  try { it = look(path); } catch (e) {
    if (!MAC || e?.code !== 'EACCES') return;
    try { pry([path], realpathSync.native(root)); it = look(path); } catch {}
  }
  if (it) unlock([it]);
}
/** 그 가운데 잠겼거나(잠금 표시·막는 권한 목록) 볼 수 없는 것. 없는 것은 빼요 */
export function shut(paths) {
  const here = MAC ? paths.filter((p) => { try { return !!lstatSync(p, { throwIfNoEntry: false }); } catch (e) { return e?.code === 'EACCES'; } }) : [];
  if (!here.length) return [];
  let out = '';
  try { out = execFileSync('/bin/ls', ['-ldnOe', ...here], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }); } catch (e) { out = String(e?.stdout ?? ''); } // 볼 수 없는 것이 있으면 나머지만 나와요
  const open = new Set();
  let at = '';
  for (const line of out.split('\n')) {
    if (/^ \d+: /.test(line)) { if (/ deny /.test(line)) open.delete(at); continue; }
    at = here.find((p) => line.endsWith(` ${p}`) || line.includes(` ${p} -> `)) || '';
    if (at && !/^\S+ +\d+ \d+ +\d+ +\S*[us](?:chg|appnd)/.test(line)) open.add(at);
  }
  return here.filter((p) => !open.has(p));
}
/** 앱이 쓰는 폴더 자리: 하던 일이 다른 것으로 바꿔 뒀으면 치우고(링크는 링크만), 막아 뒀으면 풀어요. 속은 건드리지 않아요. pending 자리의 다른 것은 두어요: 앞 시도가 밖에 썼는지 모른다는 것을 그 실행이 알아야 해서(pendingRun.mjs put 이 치움) */
export function rooms(dir, names) {
  const all = names.map((n) => join(dir, n));
  for (const p of all) try {
    const it = freed(p, () => look(p));
    if (it && !it.dir) { if (basename(p) !== 'pending') clear(p); } else if (it && (it.mode & 0o700) !== 0o700) free(p);
  } catch {} // 쓸 때 다시 던져요
  for (const p of shut(all)) free(p);
}

/** 앱만 쓰는 이름에 일반 파일이 있는지. 볼 수 없게 막아 뒀으면 풀고 봐요 */
export const ownFile = (path) => freed(path, () => look(path))?.file === true;

/** 봇 폴더 자리에 진짜 폴더가 있는지(true·false). 링크 같은 다른 것이면 따라가지 않고 그것만 치워요(null). 못 치우면 던져요 */
export function rooted(dir) {
  const it = freed(dir, () => look(dir));
  if (!it || it.dir) return !!it;
  clear(dir, dirname(dir));
  return null;
}

const spot = (out) => join(out, `${OUT}${process.pid}-${randomBytes(6).toString('hex')}`);
/** 그 이름에 있는 것을 치워요(없으면 그냥 끝). 링크는 링크만 지워요. out: 앱만 쓰는 자리 */
export function clear(path, out = dirname(dirname(path))) {
  let st = null; // 무엇인지 볼 수 없게 막아 둔 것
  try { st = lstatSync(path, { throwIfNoEntry: false }); } catch (e) { if (e?.code !== 'EACCES') throw e; }
  if (st === undefined) return;
  if (st && !st.isDirectory()) try { unlinkSync(path); return; } catch (e) { if (e?.code === 'ENOENT') return; if (![...BLOCKED, 'EISDIR'].includes(e?.code)) throw e; }
  const to = spot(out);
  try { freed(path, () => renameSync(path, to)); } catch (e) { if (e?.code === 'ENOENT') return; throw e; }
  drop(to);
}
/** 앱만 쓰는 자리로 옮긴 것을 풀고 지워요. 다 지우지 못해도 봇 폴더에는 없으니 그대로 가고, 앱을 켤 때 다시 해요(sweepOut) */
function drop(path, until = Date.now() + PRY_MS) {
  try { if (wipe(path)) { loosen(path, until); wipe(path); } } catch {}
}
/** → 남은 것이 있는지 */
function wipe(path) {
  let it;
  try { it = look(path); } catch { try { unlinkSync(path); return false; } catch { return true; } } // 무엇인지 볼 수 없게 막아 둔 것
  if (!it) return false;
  if (!it.dir) try { unlinkSync(path); return false; } catch (e) { return e?.code !== 'ENOENT'; }
  let names;
  try { names = readdirSync(it.at); } catch { return true; }
  let left = false;
  for (const n of names) left = wipe(`${it.at}/${n}`) || left;
  if (!left) try { rmdirSync(path); } catch { left = true; }
  return left;
}
/** 수(PRY_MAX)나 시간(until)이 다하면 남긴 채 그만해요: 푼 것은 지워지고, 나머지는 다음에 켤 때 이어서. 안쪽부터 풀어 늘 지울 것이 생겨요 */
function loosen(path, until) {
  const box = join(realpathSync.native(dirname(path)), basename(path));
  const left = [[path, 1]];
  const sight = (p) => { try { return look(p); } catch { return undefined; } }; // undefined: 볼 수 없게 막아 둠
  for (let n = 0; left.length && n < PRY_MAX && Date.now() < until;) {
    const some = left.splice(-PRY_ONCE);
    n += some.length;
    const hid = some.map(([p]) => p).filter((p) => sight(p) === undefined);
    if (hid.length) pry(hid, box, until);
    const all = some.map(([p, depth]) => [sight(p), depth]).filter(([it]) => it);
    unlock(all.map(([it]) => it), until);
    for (const [it, depth] of all) if (it.dir && depth < PRY_DEPTH) try { for (const x of readdirSync(it.at)) left.push([`${it.at}/${x}`, depth + 1]); } catch {}
  }
}
/** 치우다 만 것과 돌려놓다 만 것을 지워요(앱을 켤 때) */
export function sweepOut(out, names) { const until = Date.now() + PRY_MS; for (const n of names) if (n.startsWith(OUT)) drop(join(out, n), until); }

/** 옆에 다 쓰고 디스크에 닿은 것까지 확인해요 → 임시 파일. 아직 path 는 그대로예요 */
export function writeAside(path, bytes, { out, mode = 0 } = {}) {
  const tmp = `${path}.tmp-${process.pid}`;
  if (!path.startsWith(VOL)) mkdirSync(dirname(path), { recursive: true, mode: 0o700 }); // 플랫폼 진입 파일은 폴더 안에 있기도 해요
  clear(tmp, out);
  try {
    const fd = openSync(tmp, 'wx', 0o600);
    try { writeFileSync(fd, bytes); if (mode) fchmodSync(fd, mode); fsyncSync(fd); } finally { closeSync(fd); }
  } catch (e) { rmSync(tmp, { force: true }); throw e; }
  return tmp;
}
/** 임시 파일을 그 이름으로 바꿔요. 실행이 그 이름으로 폴더·링크·FIFO 를 만들어 뒀으면 치워요 */
export function putAside(tmp, path, out) {
  try {
    if (lstatSync(path, { throwIfNoEntry: false })?.isFile() === false) clear(path, out);
    renameSync(tmp, path);
  } catch (e) { rmSync(tmp, { force: true }); throw e; }
}
/** 디스크에 다 쓴 것을 확인하고 이름을 바꿔요: 어느 순간에 꺼져도 앞의 것이나 새것이 온전히 있어요 */
export const writeDurable = (path, bytes, o = {}) => putAside(writeAside(path, bytes, o), path, o.out);
/** 다른 이름으로도 이어진 파일인지: 그 이름으로 고치면 여기도 바뀌어요 */
export const tied = (path) => { try { const it = look(path); return !!it?.file && it.links > 1; } catch { return false; } };
/** 이어진 것이면 같은 내용의 새 파일로 바꿔요. 다른 이름의 것은 그대로예요 */
export function untie(path, out) { if (tied(path)) writeDurable(path, readBytes(path), { out, mode: look(path).mode & 0o777 }); }
/** 이미 디스크에 닿은 파일을 한 벌 더. 같은 내용이라 다시 다 쓰지 않아요(APFS 는 자리도 나눠 씀) */
export const forceCopy = (from, path) => freed(path, () => {
  const tmp = `${path}.tmp-${process.pid}`;
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  clear(tmp);
  try { copyFileSync(from, tmp, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE); } catch (e) { rmSync(tmp, { force: true }); throw e; }
  putAside(tmp, path);
});
/** 앱만 쓰는 자리에: 막혀 있으면 풀고 써요 */
export const forceDurable = (path, bytes, o = {}) => freed(path, () => writeDurable(path, bytes, o));

/** 옆에 둘 이름: 앞서 둔 것을 덮지 않아요 */
export function badName(path) {
  let bad = `${path}.bad`;
  for (let i = 2; lstatSync(bad, { throwIfNoEntry: false }); i += 1) bad = `${path}.bad-${i}`;
  return bad;
}

/** 봇 폴더 속 깊은 이름의 자리: 사이의 폴더를 하나씩 링크를 따라가지 않고 짚어요. 폴더가 아닌 것이 있으면 치우고 만들어요 */
export function seat(dir, rel) {
  const names = rel.split('/');
  const name = names.pop();
  let at = dir;
  for (const n of names) {
    const p = `${at}/${n}`;
    let it = freed(p, () => look(p), dir);
    if (it && !it.dir) { clear(p, dirname(dir)); it = null; }
    if (!it) { mkdirSync(p, { mode: 0o700 }); it = look(p); }
    if (!it?.dir) throw Object.assign(new Error(`not a folder: ${n}`), { code: 'ENOTDIR' });
    at = it.at;
  }
  return `${at}/${name}`;
}

/** 깊은 이름에 해요. 사이의 폴더가 막혀 있으면 풀고 한 번 더 */
export function reach(dir, rel, act) {
  try { return act(seat(dir, rel)); } catch (e) {
    if (!BLOCKED.includes(e?.code)) throw e;
    const names = rel.split('/');
    for (let i = 1; i < names.length; i += 1) free(seat(dir, names.slice(0, i).join('/')), dir);
    return act(seat(dir, rel));
  }
}

/** 파일·폴더 하나를 링크를 따라가지 않고 잡아 둬요. → Map(상대 경로 → { t: 'f'|'d'|'l'|'x'(FIFO 등), v, m: 권한, tied: 다른 이름으로도 이어짐 }) | null(없음). cut: 너무 많거나 깊어 다 잡지 못함. open: 막혀 있으면 풀고 봐요(실행 전). 아니면 던져요 */
export function captureTree(root, rel, { open = false } = {}) {
  const out = new Map();
  const get = (p, act) => (open ? freed(p, act, root) : act());
  const walk = (r, p, depth) => {
    if (out.size > TREE_MAX) { out.cut = true; return; }
    const it = get(p, () => look(p));
    if (it?.link) { out.set(r, { t: 'l', v: readlinkSync(p) }); return; }
    if (it?.dir) {
      out.set(r, { t: 'd' });
      const names = get(p, () => readdirSync(it.at)).sort();
      if (depth < 8) for (const n of names) walk(`${r}/${n}`, `${it.at}/${n}`, depth + 1);
      else if (names.length) out.cut = true;
      return;
    }
    if (it?.file) out.set(r, { t: 'f', v: get(p, () => readFileSync(it.at)), m: it.mode & 0o777, ...(it.links > 1 ? { tied: true } : {}) });
    else if (it && !open) out.set(r, { t: 'x' }); // 실행 전에 있던 것은 없는 것으로 봐, 끝나면 치워요
  };
  walk(rel, join(root, rel), 0);
  return out.size ? out : null;
}

/** 잡아 둔 모습으로 돌려요. 다 잡지 못한 폴더(cut)는 잡지 못한 것까지 잃지 않게, 지우지 않고 잡아 둔 것만 제자리에 써요. aside: 그때 그 자리에 있던 다른 것은 지우지 않고 옆에(.bad) */
export function restoreTree(dir, rel, tree, aside = false) {
  const out = dirname(dir);
  const put = (p, e) => {
    if (e.t === 'd') mkdirSync(p, { mode: 0o700 });
    else if (e.t === 'l') symlinkSync(e.v, p);
    else writeDurable(p, e.v, { out, mode: e.m });
  };
  if (tree?.cut) {
    for (const [r, e] of tree) {
      const p = seat(dir, r);
      const it = look(p);
      if (e.t === 'd' && it?.dir) continue;
      if (aside && it) {
        let same = false;
        try { same = it.link ? e.t === 'l' && readlinkSync(p) === e.v : it.file && e.t === 'f' && readBytes(p)?.equals(e.v) === true; } catch {}
        if (same && !(it.file && it.links > 1)) continue;
        if (!same) freed(p, () => renameSync(p, badName(p)), dir);
      } else if (it) clear(p, out);
      put(p, e);
    }
    return;
  }
  const path = join(dir, rel);
  const made = tree ? spot(out) : '';
  try {
    if (made) for (const [r, e] of tree) put(`${made}${r.slice(rel.length)}`, e);
    for (let left = 5; ; left -= 1) {
      clear(path, out);
      if (!made) return;
      try { renameSync(made, path); return; } catch (e) { if (!left || !['ENOTEMPTY', 'EEXIST', 'ENOTDIR', 'EISDIR'].includes(e?.code)) throw e; } // 그사이 남은 프로그램이 또 만들었어요
    }
  } catch (e) { if (made) drop(made); throw e; }
}

/** 폴더째 옆에 둔 것(from: 여는 길)에서, 다 잡지 못해 돌려놓지 않은 것(cut)을 제자리로 옮겨요. 옮길 수 없는 것은 옆에 남아요 */
export function putRest(dir, rel, from, tree) {
  free(from);
  for (const n of readdirSync(from)) try {
    const r = `${rel}/${n}`;
    const e = tree.get(r);
    const it = freed(`${from}/${n}`, () => look(`${from}/${n}`));
    if (e?.t === 'd' && it?.dir) putRest(dir, r, it.at, tree);
    else if (!e) renameSync(`${from}/${n}`, seat(dir, r));
  } catch {}
}

/** 봇 폴더에 밖의 파일과 이어진 것이 있는지: 잠겨 있으면 풀 수도 옮길 수도 없어요(풀면 밖의 파일이 풀림) */
export const hardLinked = (dir) => { try { return readdirSync(dir).some((n) => { try { const it = look(join(dir, n)); return it?.file && it.links > 1; } catch { return false; } }); } catch { return false; } };
export const MOVING = /^\.moving-(\d{1,15})$/;
const movingOf = (dir) => join(dirname(dir), `.moving-${basename(dir)}`);
export const moving = (dir) => existsSync(movingOf(dir));
const sameFile = (a, b) => { try { return readBytes(a).equals(readBytes(b)); } catch { return false; } };
/**
 * 봇 폴더를 새로 만들고 있던 것을 그대로 옮겨요. 풀 수 없는 것은 내용만 새 파일로 옮기고 그것은 앱만 쓰는 자리에 버려요. 도중에 꺼지면 다음에 이어서 해요.
 * 그사이 이 길을 모르는 옛 앱이 같은 이름을 새로 만들었으면: 부른 쪽이 합치거나(met(이름, 있던 것) → true), 있던 것을 옆에(.bad) 둬요
 */
export function renew(dir, met = () => false) {
  const from = movingOf(dir);
  if (!existsSync(from)) freed(dir, () => renameSync(dir, from));
  const is = rooted(from);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const lost = [];
  if (!is) return lost; // 그사이 링크로 바뀌어 있었음
  free(from);
  for (const n of readdirSync(from)) {
    const a = join(from, n);
    let b = join(dir, n);
    if (lstatSync(b, { throwIfNoEntry: false })) {
      if (sameFile(a, b) || met(n, a)) continue; // 같으면 앞에서 내용만 옮긴 것
      b = badName(b);
    }
    try { freed(a, () => renameSync(a, b)); } catch (e) {
      const it = look(a);
      if (!it?.file || it.links < 2) throw e;
      let v = null;
      try { v = readBytes(it.at); } catch {}
      if (v) writeDurable(b, v); else lost.push(n); // 읽지도 못하게 막아 둠: 앱만 쓰는 자리에 버려요
    }
  }
  const to = spot(dirname(dir));
  renameSync(from, to);
  drop(to);
  return lost;
}
