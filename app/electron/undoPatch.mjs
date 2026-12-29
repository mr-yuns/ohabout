// 플랫폼이 알려 준 고칠 내용(diff)으로 고치기 전 글과 고친 글을 오가요(undoCodex.mjs 가 씀). 여기서 얻은 글은 셈한 것일 뿐이라, 실제로 있던 글인지는 undoCodex.mjs 가 따로 확인해요.
// 글은 모두 바이트 하나를 글자 하나로(latin1) 다뤄요: 줄 끝(CRLF)·BOM·글자 모양이 그대로 돌아와요.
const HUNKS_MAX = 2000;

export const latin = (bytes) => Buffer.from(bytes).toString('latin1');
const split = (text) => text.match(/[^\r\n]*(?:\r\n|\n|\r)|[^\r\n]+$/g) || []; // Codex 의 diff 라이브러리(similar)와 같은 줄 나누기

const SPENT = Symbol('셈이 너무 김'); // hangul-ok: internal symbol description
/** 한 번의 확인이 쓸 수 있는 셈의 양(견준 줄 수에 줄 길이를 더한 값). 다 쓰면 within 이 null: 되풀이되는 줄이 많은 큰 파일에서 앱이 멈추지 않게 "모름"으로 봐요 */
export function budget(left) {
  return {
    use(n) { if ((left -= n) < 0) throw SPENT; },
    within(work) { try { return work(); } catch (e) { if (e === SPENT) return null; throw e; } },
  };
}

/**
 * unified diff → [{ old: { at, lines }, new: { at, lines }, head, tail }]. 줄마다 줄바꿈까지 담아요. 옮긴 파일에 덧붙는 "Moved to" 줄은 떼요. head·tail: 앞·뒤에 같은 줄이 있는지(없으면 파일의 처음·끝에 닿음)
 * Codex 가 보내는 모양(줄 번호가 있는 머리, 늘 줄바꿈으로 끝남)과 다르면 null: 짐작하지 않아요.
 */
export function parsePatch(diff, moved = false) {
  let text = String(diff ?? '');
  if (moved) text = text.replace(/\n\nMoved to: [^\n]*$/, '');
  if (!text) return [];
  if (!text.endsWith('\n')) return null;
  const rows = split(latin(text)), hunks = [];
  for (let i = 0; i < rows.length;) {
    const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(rows[i++]);
    if (!m || hunks.length >= HUNKS_MAX) return null;
    const [a, an, b, bn] = [m[1], m[2] ?? 1, m[3], m[4] ?? 1].map(Number);
    const h = { old: { at: an ? a - 1 : a, lines: [] }, new: { at: bn ? b - 1 : b, lines: [] }, head: rows[i]?.[0] === ' ', tail: false };
    while (h.old.lines.length < an || h.new.lines.length < bn) {
      const row = rows[i++], sign = row?.[0];
      if (![' ', '-', '+'].includes(sign)) return null;
      let line = row.slice(1);
      if (rows[i]?.startsWith('\\')) { line = line.replace(/\n$/, ''); i += 1; } // "\ No newline at end of file"
      if (sign !== '+') h.old.lines.push(line);
      if (sign !== '-') h.new.lines.push(line);
      h.tail = sign === ' ';
    }
    if (h.old.lines.length !== an || h.new.lines.length !== bn) return null;
    hunks.push(h);
  }
  return hunks;
}

/** 글 → 줄마다 시작하는 자리. 줄을 잘라 담지 않아서 백만 줄 파일도 금방이에요 */
function doc(text, b) {
  b.use(text.length >> 4);
  let n = 0;
  const at = new Uint32Array(text.length + 1);
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (c === 10 || (c === 13 && text.charCodeAt(i + 1) !== 10)) at[n += 1] = i + 1;
  }
  if (at[n] < text.length) at[n += 1] = text.length;
  return { text, at, n };
}
const lineIs = (d, i, line, b) => { b.use(1 + (line.length >> 6)); return d.at[i + 1] - d.at[i] === line.length && d.text.startsWith(line, d.at[i]); };
function here(d, at, lines, b) {
  if (at < 0 || at + lines.length > d.n) return false;
  for (let i = 0; i < lines.length; i += 1) if (!lineIs(d, at + i, lines[i], b)) return false;
  return true;
}
/** 줄 번호까지 맞는지 */
const exact = (d, hunks, side, b) => hunks.every((h) => (h.head || h[side].at === 0) && (h.tail || h[side].at + h[side].lines.length === d.n) && here(d, h[side].at, h[side].lines, b));

function swap(d, hunks, spots, from, to) {
  let out = '', i = 0;
  hunks.forEach((h, n) => { out += d.text.slice(d.at[i], d.at[spots[n]]) + h[to].lines.join(''); i = spots[n] + h[from].lines.length; });
  return out + d.text.slice(d.at[i]);
}
/**
 * 그 쪽(from)의 글로 볼 수 있는 자리마다 바꿔 본 글: 줄 번호가 맞는 자리가 먼저, 그다음은 사람이 위를 고쳐 밀린 자리들(max 개까지).
 * 밀린 자리는 우연히 같은 글일 수 있어요: 부르는 쪽이 전체 글로 확인하지 않으면 쓰면 안 돼요.
 */
function* swaps(text, hunks, from, to, b, max) {
  if (!hunks.length) { yield text; return; }
  const d = doc(text, b), first = hunks.map((h) => h[from].at);
  let left = max;
  if (exact(d, hunks, from, b)) { left -= 1; yield swap(d, hunks, first, from, to); }
  if (!left || hunks.some((h) => !h[from].lines.length)) return;
  const spots = [];
  function* go(n, start) {
    if (n === hunks.length) {
      if (spots.some((s, i) => s !== first[i])) { left -= 1; yield swap(d, hunks, spots, from, to); }
      return;
    }
    const { lines } = hunks[n][from];
    for (let i = start; i + lines.length <= d.n && left > 0; i += 1) if (here(d, i, lines, b)) { spots[n] = i; yield* go(n + 1, i + lines.length); }
  }
  yield* go(0, 0);
}
/** 고친 글 → 고치기 전 글로 볼 수 있는 것들 */
export const unpatches = (text, hunks, b, max = 1) => swaps(text, hunks, 'new', 'old', b, max);
/** 고치기 전 글 → 고친 글. 줄 번호가 맞지 않으면 null */
export function patched(text, hunks, b) {
  if (!hunks.length) return text;
  const d = doc(text, b);
  return exact(d, hunks, 'old', b) ? swap(d, hunks, hunks.map((h) => h.old.at), 'old', 'new') : null;
}

/** 줄 번호까지 맞춰 봐서 지금 글이 고치기 전('before')·고친 뒤('after')·둘 다('both')·둘 다 아님('neither') */
export function sideOf(text, hunks, b) {
  const d = doc(text, b), old = exact(d, hunks, 'old', b), made = exact(d, hunks, 'new', b);
  return old && made ? 'both' : old ? 'before' : made ? 'after' : 'neither';
}
/** 그 고침이 새로 넣는 줄이 넣을 자리 가까이(앞뒤 near 줄)에 이미 있는지: 쓴 뒤에 사람이 바로 옆을 고치면 쓰기 전처럼 보일 수 있어요 */
export function traces(text, hunks, b, near = 30) {
  const d = doc(text, b);
  return hunks.some((h) => {
    const rest = [...h.old.lines], fresh = h.new.lines.filter((l) => { const i = rest.indexOf(l); if (i >= 0) rest.splice(i, 1); return i < 0; });
    for (let i = Math.max(0, h.old.at - near); i < Math.min(d.n, h.old.at + h.old.lines.length + near); i += 1) if (fresh.some((l) => lineIs(d, i, l, b))) return true;
    return false;
  });
}

/** before 에 그 고침만 하면 after 가 되는지(사람이 그사이 위를 고쳐 줄이 밀렸어도 봄). 다른 바뀜이 섞였으면 false */
export function follows(before, after, hunks, b) {
  const x = doc(before, b), y = doc(after, b);
  const same = (i, j) => { const n = x.at[i + 1] - x.at[i]; b.use(1 + (n >> 6)); return n === y.at[j + 1] - y.at[j] && before.startsWith(after.slice(y.at[j], y.at[j + 1]), x.at[i]); };
  const go = (n, i, j) => {
    if (n === hunks.length) return before.length - x.at[i] === after.length - y.at[j] && before.slice(x.at[i]) === after.slice(y.at[j]);
    const h = hunks[n];
    for (; i <= x.n; i += 1, j += 1) {
      if (here(x, i, h.old.lines, b) && here(y, j, h.new.lines, b) && go(n + 1, i + h.old.lines.length, j + h.new.lines.length)) return true;
      if (i >= x.n || j >= y.n || !same(i, j)) return false;
    }
    return false;
  };
  return go(0, 0, 0);
}
