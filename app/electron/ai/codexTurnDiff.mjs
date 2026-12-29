// Codex 의 차례 diff(turn/diff/updated)로 되돌리기의 원본을 확인해요. Codex 는 고침 하나가 끝난 바로 뒤에, 그 차례에서 고친 파일 모두의 diff 를 보내요.
// 파일마다 "처음 고치기 전"과 "마지막으로 고친 뒤"의 글 전체의 git blob 지문이 있어, 앱이 알림을 늦게 읽었어도 원본이 정말 그 글이었는지 알 수 있어요(undoCodex.mjs 의 proof).
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileKey } from '../pathCase.mjs';

const NO_FILE = '0'.repeat(40);

/** 차례 diff → [{ from, to, left, right }](경로는 적힌 그대로, 옮긴 파일만 from ≠ to). 글의 줄은 늘 ' '·'+'·'-'·'@'·'\' 로 시작해서 머리글과 섞이지 않아요 */
export function diffFiles(diff) {
  const out = [], head = /^diff --git a\/(.*)\n(?:(?:new file|deleted file|old|new) mode .*\n)*index ([0-9a-f]{40})\.\.([0-9a-f]{40})\n(?:--- (.*)\n\+\+\+ (.*)\n)?/gm;
  for (const [, names, left, right, a, b] of String(diff || '').matchAll(head)) {
    const half = names.slice(0, (names.length - 3) / 2), name = (x) => (x && x !== '/dev/null' ? x.slice(2) : '');
    const from = name(a) || name(b) || (names === `${half} b/${half}` ? half : ''); // 빈 파일을 만들거나 지우면 ---·+++ 줄이 없음
    if (from) out.push({ from, to: name(b) || from, left, right });
  }
  return out;
}

/** 저장소의 맨 위 폴더(Codex 가 위 경로를 적는 기준, 저장소가 아니면 작업 폴더) */
function repoRoot(cwd) {
  for (let at = cwd; ; at = dirname(at)) { if (existsSync(join(at, '.git'))) return at; if (at === dirname(at)) return cwd; }
}

// 실행(fileChanges) → 대화·차례마다 { last: 마지막에 끝난 고침 { edit, paths: 경로 → 견줄 값, fresh: 이 차례에서 처음 고친 것, timed }, files: 견줄 값 → { left, right }(앞의 diff), touched, moved: 옮긴 파일이 있었는지 }
const runs = new WeakMap();
function turnOf(fileChanges, { threadId = '', turnId = '' }) {
  if (!runs.has(fileChanges)) runs.set(fileChanges, new Map());
  const turns = runs.get(fileChanges), key = `${threadId}\0${turnId}`;
  if (!turns.has(key)) turns.set(key, { last: null, files: new Map(), touched: new Set(), moved: false });
  return turns.get(key);
}

/** 고침이 끝났다는 알림(성공·실패 모두): 바로 뒤에 올 차례 diff 가 어느 고침의 것인지 적어 둬요 */
export function turnDiffEdit(fileChanges, params, changes, cwd) {
  if (!fileChanges || !cwd) return;
  const turn = turnOf(fileChanges, params);
  const paths = new Map(changes.flatMap((c) => [c.path, c.kind?.move_path]).filter((p) => typeof p === 'string' && p).map((p) => [resolve(cwd, p), fileKey(resolve(cwd, p))]));
  turn.last = { edit: params.item.id, paths, fresh: new Set([...paths.values()].filter((fid) => !turn.touched.has(fid))), timed: Number(params.completedAtMs) > 0 };
  for (const fid of paths.values()) turn.touched.add(fid);
  turn.moved ||= changes.some((c) => c.kind?.move_path);
}

/**
 * 차례 diff → [[경로, 고침 번호, proof]]. proof: { base: 이 고침 전에 있던 글의 지문, first: 그 글이 쓰는 순간의 것인지, after: 쓴 뒤의 지문 } 또는 { none: true }(이 고침이 이 파일을 바꾸지 않음). base 가 '' 이면 모름
 * 시각을 알리는 판은 쓰는 순간의 글로 셈하고, 그 전 판은 고침을 알린 때의 글로 셈해요. 경로를 알아볼 수 없거나 Codex 가 세기를 그만뒀으면(다른 파일까지 사라짐) 빈 목록
 */
export function turnDiffProof(fileChanges, params, cwd) {
  const turn = fileChanges && cwd ? turnOf(fileChanges, params) : null, last = turn?.last;
  if (!last) return [];
  turn.last = null;
  const rows = diffFiles(params.diff), files = [repoRoot(cwd), cwd].map((root) => {
    const at = rows.map((r) => ({ ...r, from: fileKey(resolve(root, r.from)), to: fileKey(resolve(root, r.to)) }));
    if (!at.every((r) => turn.touched.has(r.from) && turn.touched.has(r.to))) return null;
    const list = at.flatMap((r) => (r.from === r.to ? [[r.from, { left: r.left, right: r.right }]] : [[r.from, { left: r.left, right: NO_FILE }], [r.to, { left: NO_FILE, right: r.right }]]));
    // 이름의 대소문자만 바꾼 파일은 옛 이름(지워짐)과 새 이름의 두 줄로 와요: 남아 있는 쪽으로
    return new Map([...list.filter(([, x]) => x.right === NO_FILE), ...list.filter(([, x]) => x.right !== NO_FILE)]);
  }).find(Boolean);
  const before = turn.files, mine = new Set(last.paths.values()), renamed = mine.size < last.paths.size;
  if (!files || (!rows.length && [...before.keys()].some((fid) => !mine.has(fid)))) return [];
  turn.files = files;
  return [...last.paths].flatMap(([path, fid]) => {
    const a = before.get(fid), b = files.get(fid);
    if (!b && (turn.moved || !(a || rows.length))) return []; // 글을 바꾸지 않고 옮긴 파일도 diff 에 나오지 않아서, 옮긴 파일이 있던 차례에서는 "안 나옴"이 처음과 같다는 뜻이 아님
    if (!a && !b) return [[path, last.edit, { none: true }]];
    const after = b ? b.right : a.left;
    if (renamed && after === NO_FILE) return []; // 이름만 바뀌어 새 이름의 줄이 없음: 지문 없이
    if (a && a.right === after) return [[path, last.edit, { none: true }]];
    return [[path, last.edit, { base: a ? a.right : turn.moved && !last.fresh.has(fid) ? '' : b.left, first: !a && last.timed && last.fresh.has(fid), after }]];
  });
}
