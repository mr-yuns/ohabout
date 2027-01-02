// 폰에 보내는 고친 파일의 자리(순수): Mac 의 전체 경로는 보내지 않고, 작업 폴더 안의 상대 경로만 새 칸(path·root)으로 보냅니다.
// 이름이 같은 다른 폴더의 파일을 폰이 가려 열게 하려는 칸이에요. 폴더 밖이면 칸을 두지 않아 폰은 이름만 압니다.
import { realpathSync } from 'node:fs';
import { isAbsolute, relative } from 'node:path';
import { changedFiles } from '../src/lib/aiParts.js';

const PATH_MAX = 300;
const reals = new Map(); // 폴더 → 실제 경로(링크를 푼 것)
const realOf = (dir) => {
  if (!reals.has(dir)) { let r = dir; try { r = realpathSync(dir); } catch { /* 없는 폴더는 적힌 그대로 */ } if (reals.size > 200) reals.clear(); reals.set(dir, r); }
  return reals.get(dir);
};
const inside = (r) => !!r && r !== '..' && !r.startsWith('../') && !isAbsolute(r) && r.length <= PATH_MAX;

/** 파일의 경로 → { path, root? }(root: 몇째 폴더인지, 첫 폴더면 두지 않음). 모르거나 폴더 밖이면 null */
export function phonePath(path, dirs) {
  const p = typeof path === 'string' ? path : '';
  if (!p) return null;
  if (!isAbsolute(p)) { const r = p.replace(/^\.\//, ''); return dirs.length && inside(r) ? { path: r } : null; }
  for (const [i, dir] of dirs.entries()) {
    for (const base of new Set([dir, realOf(dir)])) { const r = relative(base, p); if (inside(r)) return { path: r, ...(i ? { root: i } : {}) }; }
  }
  return null;
}

/** 고친 파일 조각이나 파일을 다룬 도구 조각(읽은 파일·본 그림, Mac 의 [열기])이면 폰에 보낼 자리(at)를 붙인 사본, 아니면 그대로. dirs(): 폴더 목록(그런 조각이 있을 때만 읽음) */
const hasPath = (p) => p?.kind === 'diff' || (p?.kind === 'tool' && typeof p.path === 'string' && !!p.path);
export function withPhonePath(part, dirs) {
  if (!hasPath(part)) return part;
  const at = phonePath(part.path, dirs());
  return at ? { ...part, at } : part;
}

/** 기록 줄(조각과 폴더 견주기)의 고친 파일에 자리를 붙인 사본. Mac 이 한 줄로 합친 조각(이름을 바꾼 뒤 또 고침 등)이나 자리를 모르는 조각(지움)에는 그 줄의 자리(row)도 붙여 폰도 같은 줄로 합쳐요 */
export function entryPhonePaths(e, dirs) {
  const map = (list) => (Array.isArray(list) && list.some(hasPath) ? list.map((p) => withPhonePath(p, dirs)) : list);
  const parts = map(e?.parts), changed = map(e?.changed);
  if (parts === e?.parts && changed === e?.changed) return e;
  const rows = new Map();
  for (const f of changedFiles(parts, changed).files) {
    const { path: row, root } = phonePath(f.path || f.from, dirs()) || {};
    if (row) for (const p of f.parts) if (p.at?.path !== row && (!p.at || (p.at.root || 0) === (root || 0))) rows.set(p, { ...p, at: { ...p.at, ...(root ? { root } : {}), row } });
  }
  const put = (list) => (rows.size && Array.isArray(list) ? list.map((p) => rows.get(p) || p) : list);
  return { ...e, parts: put(parts), changed: put(changed) };
}
