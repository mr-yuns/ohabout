// 아직 보내지 않은 것(붙인 파일 files/, 줄 서 있던 지시 queue.bin)을 디스크에 온전히 쓰고, 읽지 못하게 된 것은 지우지 않고 옆에 치워 두는 일.
// fileKeep.mjs·queueKeep.mjs 와 기록 열쇠를 맡은 privateLog.mjs 가 함께 써요. 자리는 그 계정의 기록 폴더 안 broken-<시각>/ 이고, 풀리지 않는 기록 열쇠와 내 AI 기록도 같은 곳에 옮겨 둬요.
// 개인 파일이 영영 남지 않게 ASIDE_KEEP 개·ASIDE_MS·한 계정이 둘 수 있는 양까지만 두고, 로그아웃하면 함께 지워요(privateLog.dropUnsent). 내 AI 기록과 열쇠는 여기서 지우지 않아요.
import { closeSync, fsyncSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { open, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';

export const UNSENT = ['files', 'queue.bin'];
export const ASIDE_KEEP = 3;
export const ASIDE_MS = 30 * 24 * 3600e3;
const NAME = /^broken-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z$/;
export const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

/** 임시 파일에 쓰고 디스크에 내려간 뒤 이름을 바꿔요: 쓰는 중에 꺼져도 앞의 것 아니면 새것, 둘 중 하나가 온전히 남아요. */
export function writeWhole(file, bytes) {
  const tmp = `${file}.tmp`;
  try {
    const fd = openSync(tmp, 'w', 0o600);
    try { writeFileSync(fd, bytes); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(tmp, file);
  } catch (e) { try { rmSync(tmp, { force: true }); } catch { /* 다음에 켤 때 치움 */ } throw e; }
}
/** 큰 파일: 같은 일을 하되 기다리는 동안 앱이 멈추지 않아요. */
export async function writeWholeAsync(file, bytes) {
  const tmp = `${file}.tmp`;
  try {
    const h = await open(tmp, 'w', 0o600);
    try { await h.writeFile(bytes); await h.sync(); } finally { await h.close(); }
    await rename(tmp, file);
  } catch (e) { await rm(tmp, { force: true }).catch(() => {}); throw e; }
}

/** 옆에 치워 둘 폴더를 만들어요. */
export function asideDir(home) {
  const dir = join(home, `broken-${stamp()}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

const asides = (home) => { try { return readdirSync(home).filter((n) => NAME.test(n)).sort().reverse(); } catch { return []; } };
const has = (dir) => { try { return readdirSync(dir).some((n) => UNSENT.includes(n)); } catch { return false; } };
const sizeOf = (dir) => { let n = 0; try { for (const f of readdirSync(join(dir, 'files'))) n += statSync(join(dir, 'files', f)).size; } catch { /* 파일이 없음 */ } return n; };
function erase(dir) {
  for (const name of UNSENT) { try { rmSync(join(dir, name), { recursive: true, force: true }); } catch { /* 다음에 켤 때 다시 */ } }
  try { rmdirSync(dir); } catch { /* 내 AI 기록이 함께 있음 */ }
}

/** 치워 둔 것을 한도 안으로 줄여요(오래된 것부터). 가장 최근 것은 크기로는 지우지 않아요: 잠긴 크기는 붙일 때 센 것보다 조금 커서, 꽉 찬 채 치우면 바로 지워져요. */
export function trimAsides(home, max, now = Date.now()) {
  let [n, size] = [0, 0];
  for (const name of asides(home)) {
    const dir = join(home, name);
    if (!has(dir)) continue;
    n += 1; size += sizeOf(dir);
    if (n > ASIDE_KEEP || (n > 1 && size > max) || now - Date.parse(name.replace(NAME, '$1T$2:$3:$4.$5Z')) > ASIDE_MS) erase(dir);
  }
}

/** 이 계정이 보내지 않은 것이 남아 있는지(치워 둔 것까지) */
export const hasUnsentIn = (home) => [home, ...asides(home).map((n) => join(home, n))].some(has);
/** 이 계정이 보내지 않은 것을 모두 지워요(로그아웃). 치워 둔 것까지. */
export function dropAllUnsent(home) {
  for (const name of UNSENT) { try { rmSync(join(home, name), { recursive: true, force: true }); } catch { /* 지울 것이 없음 */ } }
  for (const name of asides(home)) erase(join(home, name));
}
