// 차례를 섞는 무작위 시험: Codex 와 사람이 같은 파일들을 고치고, 앱은 알림을 제때 또는 늦게 읽어요. 실제 AI 는 부르지 않아요.
// 줄마다 번호를 붙여 "AI 가 고치지 않았다면 있었을 글"(ideal)을 함께 셈하고, [되돌리기]의 결과를 그 글과 글자까지 견줘요. 되풀이되는 줄이 엉뚱한 자리에서 바뀐 것도 걸려요.
//  ① "됐다"면 되돌린 파일은 ideal 과 같음(사람이 섞이지 않았으면 처음 글, 섞였으면 사람의 줄과 손대지 않은 원래 줄이 모두 제자리)
//  ② "못 했다"면 아무것도 바꾸지 않음. 된다고 해 놓고 못 하지 않음  ③ AI 가 바꾼 파일이 말없이 빠지지 않음
// 하나만 셈에서 봐줘요: Codex 가 파일을 통째로 덮거나 지울 때, 고침을 알린 뒤 그 순간까지 사람이 고친 글은 Codex 가 없앤 것이라 어디에도 남지 않아요. 이때는 알린 뒤에 실제로 있던 글로 돌아오면 돼요(lost 로 셈)
// 더 돌리기: UNDO_ROUNDS=20000 UNDO_SEED=1 node --test test/undoLateMix.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileKey } from '../electron/pathCase.mjs';
import { desk, put, swapIn } from './support/codexDesk.mjs';
import support from './support/codexDiff.cjs';

const { codexDiff } = support;
const seeded = (n) => { let s = (n * 2654435761) % 4294967296 || 1; return (k) => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s % k; }; };
const split = (s) => s.match(/[^\r\n]*(?:\r\n|\n|\r)|[^\r\n]+$/g) || [];
const bare = (t) => t.replace(/[\r\n]+$/, ''), ended = (t) => /[\r\n]$/.test(t);
const NAMES = ['a', 'b', 'c'], POOL = ['on: true', 'on: false', 'size: 1', '}', '', '  return x', '- item'];
const str = (f) => (f ? f.lines.map((l) => l.t).join('') : null);
const copy = (lines) => lines.map((l) => ({ ...l }));

function round(seed, base) {
  const r = seeded(seed), nl = r(6) ? '\n' : '\r\n', root = join(base, String(seed)), log = [];
  const two = !r(4), people = !!r(2), prompt = !r(3), how = ['new', 'new', 'old', 'none'][r(4)], skew = [0, 0, 5000, -5000][r(4)]; // prompt: 모든 알림을 제때 읽음
  let ids = 0, fids = 0, uniq = 0, mine = 0, cut = false, hot = null;
  const L = (t) => ({ id: ids += 1, t }), line = (who) => (who !== '사람' && r(2) ? POOL[r(POOL.length)] : `${who} ${uniq += 1}`) + nl;
  // real: 경로 → { fid, lines } · ideals: 작업마다 fid → { path, lines, was(기다리는 덮음·지움을 알린 뒤에 실제로 있던 글들) }
  const real = new Map(), ideals = [new Map(), new Map()];
  const born = (n, f) => { real.set(n, f); for (const I of ideals) I.set(f.fid, { path: n, lines: copy(f.lines) }); };
  for (const n of NAMES) if (r(4)) { const f = { fid: fids += 1, lines: Array.from({ length: r(9) }, () => L(line('글'))) }; if (f.lines.length && !r(5)) f.lines.at(-1).t = '끝'; born(n, f); }
  const o = { how, root, clock: () => Date.now() + skew }, X = [desk(null, Object.fromEntries([...real].map(([n, f]) => [n, str(f)])), o)];
  if (two) X.push(desk(null, {}, o));
  const disk = (n, swap) => { const s = str(real.get(n)); if (swap && s !== null) swapIn(X[0].at(n), s); else put(X[0].at(n), s); };
  /** 줄 고침을 실제 파일과, 그 고침을 한 작업(by)이 아닌 쪽의 ideal 에. by -1: 사람 */
  const splice = (f, at, del, add, by) => {
    const gone = new Set(f.lines.slice(at, at + del).map((l) => l.id)), prev = f.lines.slice(0, at);
    ideals.forEach((I, k) => {
      const g = k === by ? null : I.get(f.fid);
      if (!g) return;
      let i = -1;
      for (let p = prev.length - 1; p >= 0 && i < 0; p -= 1) i = g.lines.findIndex((l) => l.id === prev[p].id);
      g.lines.splice(i + 1, 0, ...copy(add));
      g.lines = g.lines.filter((l) => !gone.has(l.id));
    });
    f.lines.splice(at, del, ...add);
    for (const g of [f, ...ideals.map((I) => I.get(f.fid)).filter(Boolean)]) g.lines.forEach((l, i) => { if (i < g.lines.length - 1 && !ended(l.t)) Object.assign(l, { t: l.t + nl, glued: true }); }); // 줄바꿈이 없던 끝줄 뒤에 줄이 오면
  };
  let blind = null; // 기다리는 덮음·지움: { names, was: 사람이 고치기 전의 ideal(작업마다 경로 → 글) }
  const texts = (I) => Object.fromEntries(NAMES.map((n) => [n, str([...I.values()].find((v) => v.path === n))]));
  const person = () => {
    if (!people || r(3)) return;
    const n = hot && r(3) ? hot.n : NAMES[r(3)], f = real.get(n);
    if (blind?.names.includes(n)) blind.was.push(ideals.map(texts));
    if (!f) {
      if (r(4) || ideals.some((I) => [...I.values()].some((v) => v.path === n))) return; // AI 가 지운 자리에 사람이 새로 만든 것은 어느 글이 맞는지 정할 수 없음
      born(n, { fid: fids += 1, lines: [L(line('사람'))] });
      disk(n, !r(3)); mine += 1; log.push(`사람이 만듦 ${n} ${JSON.stringify(str(real.get(n)))}`);
      return;
    }
    const at = Math.min(f.lines.length, hot?.n === n && r(3) ? Math.max(0, hot.at + r(3) - 1) : r(f.lines.length + 1)), del = Math.min(r(2), f.lines.length - at), add = del && !r(3) ? [] : [L(line('사람'))];
    if ((!del && !add.length) || (del && f.lines.filter((l) => l.t === f.lines[at].t).length > 1)) return; // 같은 줄이 여럿이면 어느 것을 지웠는지 글로는 알 수 없음
    splice(f, at, del, add, -1); disk(n, !r(3)); mine += 1; log.push(`사람 ${n}@${at} -${del} → ${JSON.stringify(str(f))}`);
  };
  const lag = (x) => { if (prompt) x.read(); else if (r(2)) { const c = 1 + r(4); x.read(c); log.push(`읽음 ${c}`); } person(); };
  /** Codex 처럼 묶음의 앞 줄을 지금 글에서 처음 맞는 곳부터 찾음 */
  const place = (lines, chunks) => { const out = []; let from = 0; for (const c of chunks) { if (!c.old.length) { out.push({ at: lines.length, del: 0, add: c.add }); continue; } let i = from; while (i + c.old.length <= lines.length && !c.old.every((t, k) => bare(lines[i + k].t) === t)) i += 1; if (i + c.old.length > lines.length) return null; out.push({ at: i + c.cb, del: c.del, add: c.add }); from = i + c.old.length; } return out; };
  const after = (lines, ops) => { const x = copy(lines); for (const p of [...ops].reverse()) x.splice(p.at, p.del, ...p.add.map((t) => ({ t }))); return x.map((l) => (ended(l.t) ? l.t : l.t + nl)).join(''); };
  const lost = []; // AI 가 덮거나 지운 사람의 글 대신 돌아와도 되는 모습들

  for (let i = 1 + r(4); i > 0 && !cut; i -= 1) {
    const k = two ? r(2) : 0, x = X[k], n = NAMES[r(3)], f = real.get(n), free = NAMES.filter((m) => !real.has(m));
    const kind = !f ? 'add' : !two && !r(9) ? 'delete' : !two && !r(6) ? 'move' : !two && !r(12) ? 'over' : 'update';
    let what, write, to = '';
    if (kind === 'add' || kind === 'over') {
      const s = Array.from({ length: 1 + r(3) }, () => line('AI')).join('').replaceAll('\r\n', '\n');
      what = { [n]: { over: s } };
      write = () => { const g = { fid: fids += 1, lines: split(s).map(L) }; real.set(n, g); if (two) { for (const [q, v] of ideals[1 - k]) if (v.path === n) ideals[1 - k].delete(q); ideals[1 - k].set(g.fid, { path: n, lines: copy(g.lines) }); } disk(n); hot = { n, at: 0 }; return true; };
    } else if (kind === 'delete') {
      what = { [n]: null };
      write = () => { if (!real.has(n)) return false; real.delete(n); disk(n); return true; };
    } else {
      const chunks = [];
      for (let c = 1 + r(2), from = 0; c > 0; c -= 1) { const p = from + r(f.lines.length - from + 1), del = Math.min(r(3), f.lines.length - p), cb = Math.min(r(4), p - from), ca = Math.min(r(4), f.lines.length - p - del), add = Array.from({ length: del ? r(3) : 1 + r(2) }, () => line('AI')); chunks.push({ old: f.lines.slice(p - cb, p + del + ca).map((l) => bare(l.t)), cb, del, add }); from = p + del + ca; }
      const ops = place(f.lines, chunks);
      if (!ops) continue;
      to = kind === 'move' ? (free.length && r(4) ? free[r(free.length)] : NAMES.filter((m) => m !== n)[r(2)]) : '';
      const before = str(f), made = to && r(2) ? (chunks.length = 0, before) : after(f.lines, ops);
      if (made === before && !to) continue;
      what = { [n]: to ? { to, text: made } : made };
      write = () => {
        const g = real.get(n), now = g && place(g.lines, chunks);
        if (!now) return false;
        for (const p of [...now].reverse()) { splice(g, p.at, p.del, p.add.map(L), k); hot = { n, at: p.at }; }
        const end = (h) => { if (h?.lines.length && !ended(h.lines.at(-1).t)) h.lines.at(-1).t += nl; };
        if (chunks.length) { end(g); if (two) end(ideals[1 - k].get(g.fid)); }
        if (to) { real.set(to, g); real.delete(n); disk(to); disk(n); hot = { n: to, at: hot?.at || 0 }; } else disk(n);
        return true;
      };
    }
    const e = x.edit(what);
    log.push(`${two ? `${k}: ` : ''}알림 ${JSON.stringify(what)}`);
    blind = kind === 'update' ? null : { names: kind === 'move' ? [to] : [n], was: [] };
    lag(x);
    if (r(2)) { e.ask(); lag(x); e.ok(); lag(x); }
    const wrote = e.write({}, write);
    if (!wrote) { blind = null; e.done('failed'); log.push('실패'); lag(x); continue; }
    if (blind) lost.push(...blind.was);
    blind = null;
    log.push(`씀 ${JSON.stringify(Object.fromEntries(NAMES.map((m) => [m, x.text(m)])))}`);
    if (!r(8)) { person(); person(); }
    lag(x);
    if (i === 1 && !r(8)) { cut = true; log.push('끝나기 전에 멈춤'); } else { e.done(); lag(x); }
  }

  const k = two ? r(2) : 0, x = X[k], before = Object.fromEntries(NAMES.map((n) => [n, x.text(n)]));
  const want = texts(ideals[k]), glued = ideals[k].values().filter((v) => v.lines.at(-1)?.glued).map((v) => v.path).toArray(); // 사람이 끝에 넣은 줄을 스스로 지운 파일: 끝 줄바꿈은 있어도 없어도 됨
  const same = (n, s) => s === want[n] || (glued.includes(n) && s === bare(want[n]));
  const { saved } = x.save(), bad = [], told = new Set([...(saved?.paths || []), ...(saved?.skippedPaths || [])]);
  let undone = false, code = '', forgiven = 0;
  if (saved) try { x.back(saved); undone = true; } catch (err) { code = err.code || String(err); }
  const now = Object.fromEntries(NAMES.map((n) => [n, x.text(n)]));
  for (const n of NAMES) {
    const key = fileKey(x.at(n)), again = (s) => lost.some((all) => all[k][n] === s);
    if (!same(n, before[n]) && !told.has(key)) { if (again(before[n])) forgiven += 1; else bad.push(`말없이 빠짐 ${n}`); }
    if ((!undone || !saved.paths.includes(key)) && now[n] !== before[n]) bad.push(`되돌린다고 하지 않은 파일이 바뀜 ${n}`);
    if (undone && saved.paths.includes(key) && !same(n, now[n])) { if (again(now[n])) forgiven += 1; else bad.push(`됐다는데 다름 ${n}`); }
  }
  if (code && code !== 'undo_conflict') bad.push(`오류 ${code}`);
  if (code && !saved.unsure) bad.push('된다고 하고 못 되돌림');
  if (undone && saved.unsure) bad.push('못 한다고 하고 되돌림');
  rmSync(root, { recursive: true, force: true });
  return { seed, bad, how, prompt, mine: !!mine, cut, two, saved: !!saved, undone, forgiven, why: bad.length ? JSON.stringify({ seed, how, skew, bad, log, before, want, now, saved }, null, 1) : '' };
}

test('무작위 차례: 됐다고 하면 AI 의 고침만 빠진 글이고, 확실하지 않으면 바꾸지 않고, 말없이 빠지는 파일은 없음', (t) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'undo-late-mix-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const until = Date.now() + 20_000, all = [], from = Number(process.env.UNDO_SEED) || 1, max = Number(process.env.UNDO_ROUNDS) || 2500;
  for (let seed = from; seed < from + max && (process.env.UNDO_ROUNDS || Date.now() < until); seed += 1) all.push(round(seed, base));
  const count = (f) => all.filter(f).length, alone = (x) => x.saved && !x.mine && !x.cut && !x.two;
  const kinds = {};
  for (const x of all) for (const b of new Set(x.bad.map((y) => y.replace(/ [abc]$/, '')))) kinds[`${b} · ${x.mine ? '사람 있음' : '사람 없음'}`] = (kinds[`${b} · ${x.mine ? '사람 있음' : '사람 없음'}`] || 0) + 1;
  const rate = (f) => `${count((x) => f(x) && x.undone)}/${count(f)}`;
  t.diagnostic(`${all.length}번 · 어긋난 차례 ${count((x) => x.bad.length)} ${JSON.stringify(kinds)} · 되돌림 ${rate((x) => x.saved)} · 사람 없이 끝까지: 제때 ${['new', 'old', 'none'].map((how) => `${how} ${rate((x) => alone(x) && x.prompt && x.how === how)}`).join(' ')}, 늦게 ${['new', 'old', 'none'].map((how) => `${how} ${rate((x) => alone(x) && !x.prompt && x.how === how)}`).join(' ')} · AI 가 덮거나 지운 사람의 글 ${count((x) => x.forgiven)}`);
  const worst = all.filter((x) => x.bad.length).sort((a, b) => a.why.length - b.why.length)[0];
  assert.equal(count((x) => x.bad.length), 0, worst?.why);
  assert.ok(all.length > 100);
  assert.ok(count((x) => alone(x) && x.prompt && x.undone) > count((x) => alone(x) && x.prompt) * 0.95, '제때 읽고 사람이 섞이지 않았으면 거의 모두 되돌림');
  assert.ok(count((x) => alone(x) && !x.prompt && x.how === 'new' && x.undone) > count((x) => alone(x) && !x.prompt && x.how === 'new') * 0.6, '늦게 읽어도 지문으로 확인되면 되돌림');
});
