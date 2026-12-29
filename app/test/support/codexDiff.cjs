const { createHash } = require('node:crypto');
const { existsSync, readFileSync } = require('node:fs');
const { relative } = require('node:path');

// 실제 Codex 가 고침 알림에 싣는 diff 와 같은 모양(codex-rs apply-patch: similar 의 unified_diff, 앞뒤 한 줄). 줄은 \n·\r\n·\r 에서 나누고, 끝에 줄바꿈이 없으면 표시를 붙여요
const split = (s) => s.match(/[^\r\n]*(?:\r\n|\n|\r)|[^\r\n]+$/g) || [];
exports.codexDiff = (before, after, context = 1) => {
  const a = split(before), b = split(after), w = b.length + 1, L = new Uint32Array((a.length + 1) * w), ops = [];
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) L[i * w + j] = a[i] === b[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (i < a.length && j < b.length && a[i] === b[j]) ops.push([' ', a[i], i++, j++]);
    else if (i < a.length && (j >= b.length || L[(i + 1) * w + j] >= L[i * w + j + 1])) ops.push(['-', a[i], i++, j]);
    else ops.push(['+', b[j], i, j++]);
  }
  const at = ops.flatMap(([k], i) => (k === ' ' ? [] : [i])), range = (start, n) => (n === 1 ? `${start + 1}` : `${n ? start + 1 : start},${n}`);
  let out = '';
  for (let i = 0, j; i < at.length; i = j + 1) {
    for (j = i; j + 1 < at.length && at[j + 1] - at[j] <= context * 2 + 1;) j++;
    const body = ops.slice(Math.max(0, at[i] - context), at[j] + context + 1);
    out += `@@ -${range(body[0][2], body.filter((x) => x[0] !== '+').length)} +${range(body[0][3], body.filter((x) => x[0] !== '-').length)} @@\n`;
    for (const [k, line] of body) out += k + line + (/[\r\n]$/.test(line) ? '' : '\n\\ No newline at end of file\n');
  }
  return out;
};

const oid = (s) => (s === null ? '0'.repeat(40) : createHash('sha1').update(`blob ${Buffer.byteLength(s)}\0${s}`).digest('hex'));
/**
 * 실제 Codex 가 고침마다 끝난 바로 뒤에 보내는 차례 diff(codex-rs turn_diff_tracker.rs). root: 경로를 적는 기준
 * exact(0.180): 자기가 쓴 내용으로 셈함 · 아니면(0.124) 고침을 알릴 때와 끝난 뒤의 디스크를 읽어 셈함
 */
exports.turnDiffs = (root, { exact = true } = {}) => {
  const base = new Map(), now = new Map(), origin = new Map(), read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : null);
  let had = false;
  const show = (from, to, a, b) => {
    if (a === b) return '';
    const l = relative(root, from), r = relative(root, to), body = exports.codexDiff(a ?? '', b ?? '', 3);
    return `diff --git a/${l} b/${r}\n${a === null ? 'new file mode 100644\n' : b === null ? 'deleted file mode 100644\n' : ''}index ${oid(a)}..${oid(b)}\n${body ? `--- ${a === null ? '/dev/null' : `a/${l}`}\n+++ ${b === null ? '/dev/null' : `b/${r}`}\n${body}` : ''}`;
  };
  const start = (p, text) => { if (!base.has(p)) base.set(p, text); };
  return {
    /** 고침을 알림(옛 판은 여기서 처음 글을 읽음). changes: [{ path, to? }] */
    begin(changes) { if (!exact) for (const { path, to } of changes) { start(path, read(path)); if (to) start(to, read(to)); } },
    /** 고침이 끝남 → 보낼 diff, 보내지 않으면 null. changes: [{ path, to?, before, over?(옮긴 자리에 있던 글), after }] */
    end(changes) {
      for (const { path, to = '', before, over = null, after } of changes) {
        if (!exact) { now.set(path, read(path)); if (to) { now.set(to, read(to)); origin.set(to, path); } continue; }
        start(path, before);
        if (!to) { now.set(path, after); origin.delete(path); continue; }
        start(to, over);
        now.set(path, null);
        now.set(to, after);
        origin.set(to, origin.get(path) || path);
        origin.delete(path);
      }
      let out = '';
      const moved = new Map([...origin].filter(([to, from]) => to !== from && now.get(from) === null && now.get(to) !== null && base.get(from) !== null && base.get(to) === null).map(([to, from]) => [from, to]));
      for (const p of [...base.keys()].sort()) if (![...moved.values()].includes(p)) out += show(p, moved.get(p) || p, base.get(p), now.get(moved.get(p) || p) ?? null);
      const send = had || !!out;
      had = !!out;
      return send ? out : null;
    },
  };
};
