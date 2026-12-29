// Codex 가 고친 파일의 되돌리기 보관(undo.mjs 가 부름). Codex 는 고침을 알린 뒤 앱을 기다리지 않고 써서, 앱이 바쁘면 이미 고친 파일을 "고치기 전"으로 보게 돼요.
// 그래서 본 것을 그대로 믿지 않고, 아래 둘이 모두 맞을 때만 되돌릴 수 있다고 해요. 하나라도 모자라면 못 한다고 말해요.
//  1. 고치기 전 글이 실제로 있던 글: 쓰기 전이 분명한 때 앱이 봤거나(그 뒤에 정말 그 고침대로 바뀐 것을 봄), Codex 가 알려 준 전체 글의 지문(turn/diff/updated)과 같음
//  2. 그 글에 고침들을 차례로 하면 마지막에 본 글과 글자까지 같음(사이에 사람이나 다른 프로그램이 섞이지 않음)
// 파일 시각과 "그 자리에 같은 글이 있음"은 근거로 쓰지 않아요: 시각이 거친 디스크·어긋난 시계·되풀이되는 글에서 엉뚱한 곳을 되돌려요.
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { createHash } from 'node:crypto';
import { fileKey } from './pathCase.mjs';
import { budget, follows, latin, parsePatch, patched, sideOf, traces, unpatches } from './undoPatch.mjs';

const WORK_MAX = 6_000_000; // 한 번 확인하는 데 쓸 셈의 양(undoPatch.mjs budget). 가장 나쁜 파일도 0.5초 안
const READ_MAX = 8 * 1024 * 1024; // 고치며 커진 파일을 견줄 때만 여기까지 읽음
const HOLD_MAX = 64 * 1024 * 1024; // 아직 확인하지 못한 고침들이 들고 있는 글의 크기. 넘으면 그 파일들은 못 가린 것으로
const OPTIONS = 12; // 밀린 자리를 바꿔 볼 수(지문이 있을 때만 씀)
const NONE = '0'.repeat(40); // 없는 파일의 git 지문
export const lost = Symbol('고치기 전 내용을 모름'); // hangul-ok: internal symbol description

// 글은 문자열(latin1), 없는 파일은 null, 너무 커서 사본이 없고 이제 읽을 수도 없는 파일은 { key }: 내용은 몰라도 같은 파일인지는 견줘요(되돌릴 원본은 되지 못함)
const isText = (t) => typeof t === 'string';
const keyOf = (text) => (text === null ? null : isText(text) ? createHash('sha256').update(text, 'latin1').digest('hex') : text.key);
const oidOf = (text) => (text === null ? NONE : createHash('sha1').update(`blob ${text.length}\0`).update(text, 'latin1').digest('hex'));
/** 셈해서 얻은 글을 파일 상태(undo.mjs fileState)와 같은 모양으로. text 가 null 이면 없는 파일 */
const madeState = (text, mode) => (text === null ? { key: null } : { key: keyOf(text), mode, bytes: Buffer.from(text, 'latin1') });

/**
 * 고침 하나가 그 파일에 하는 일. change: 플랫폼이 알린 것 { type: 'add'·'delete'·'update', diff, role: ''·'from'(옮기기 전 자리)·'to'(옮긴 자리), other: 옮긴 짝의 경로, at: 알림을 보낸 시각 }
 * → { kind, text(add·delete 의 파일 내용), hunks(update), mate(옮긴 짝의 견줄 값), at, rename(대소문자만 바꿈: 새 이름) } · 모르는 모양이면 { kind: '' }
 */
function workOf(change, fid) {
  const { type, diff = '', role = '', other = '', at = 0 } = change || {}, mate = other ? fileKey(other) : '', same = !!mate && mate === fid, base = { at, mate, ...(same ? { rename: basename(other) } : {}) };
  if (type === 'add' || type === 'delete') return { ...base, kind: type, text: latin(String(diff)) };
  const hunks = type === 'update' ? parsePatch(diff, !!other) : null;
  return hunks ? { ...base, kind: same ? 'update' : role || 'update', hunks } : { ...base, kind: '' };
}

/** stateOf(path) → 지금 파일의 상태, nameOf(path) → 디스크에 적힌 이름, parentOf(path) → 폴더의 실제 자리, wrote(견줄 값, 전 지문, 뒤 지문): 확인된 고침 하나 */
export function codexEdits({ stateOf, nameOf, parentOf, wrote = null }) {
  // 파일: { fid, path, parent, name(처음 이름), original(되돌릴 원본, 확인됨), start(확인된 마지막 글: 다음 고침은 여기서 시작), broken(이제 가릴 수 없음) }
  const files = new Map();
  // 고침: { id, parts: 견줄 값 → { work, path, seen: [{ state, n }] 쓰기 전으로 알고 본 것들, end: 끝났다고 읽은 때의 상태, endN, proof }, asking, over(실패: 일부만 썼을 수 있음), denied, done }
  const edits = new Map();
  let pend = [], n = 0, held = 0, version = 0; // pend: 끝났지만 아직 확인하지 못한 고침(끝난 차례)
  const partsOf = (list, fid) => list.flatMap((e) => (e.parts.has(fid) ? [e.parts.get(fid)] : []));

  // ---------- 글과 지문(한 번의 확인 안에서만 들고 있음)
  const reader = () => {
    const texts = new Map(), oids = new Map();
    const textOf = (s) => {
      if (s.key === null) return null;
      if (typeof s.key !== 'string') return undefined;
      if (!texts.has(s.key)) {
        let bytes = s.bytes;
        if (!bytes && s.size <= READ_MAX) try { bytes = readFileSync(s.path); if (stateOf(s.path).key !== s.key) bytes = undefined; } catch {}
        texts.set(s.key, bytes ? latin(bytes) : { key: s.key });
      }
      return texts.get(s.key);
    };
    const oid = (s) => { if (s.key === null) return NONE; if (!oids.has(s.key)) { const t = textOf(s); oids.set(s.key, isText(t) ? oidOf(t) : ''); } return oids.get(s.key); };
    return { textOf, oid };
  };
  const statesOf = (p) => [...p.seen.map((x) => x.state), ...(p.end ? [p.end] : [])];

  /**
   * list(잇달아 쓴 고침들)의 처음 글을 구함 → { first: 견줄 값 → 상태, last: 견줄 값 → 상태, steps: [견줄 값, 전 지문, 뒤 지문] } 또는 null(확인하지 못함)
   * lastOf(견줄 값) → 모두 쓴 뒤의 상태
   */
  function solve(list, lastOf) {
    const b = budget(WORK_MAX), { textOf, oid } = reader();
    const fids = [...new Set(list.flatMap((e) => [...e.parts.keys()]))], chain = new Map(fids.map((fid) => [fid, partsOf(list, fid)])), last = new Map();
    /** 그 파일에서 본 글 가운데 지문이 h 인 것 */
    const known = (fid, h) => (h === NONE ? { key: null } : h && partsOf(list, fid).flatMap(statesOf).find((s) => oid(s) === h)) || null;
    for (const fid of fids) {
      const s = lastOf(fid), h = chain.get(fid).at(-1).proof?.after;
      // 마지막 고침 뒤에 사람이 또 고쳤으면 그 고침이 쓴 글을 끝으로 봐요(지금 글과 달라서 되돌리지는 않고, 까닭과 원본을 바로 말함)
      last.set(fid, h && oid(s) !== h ? known(fid, h) || s : s);
      if (textOf(last.get(fid)) === undefined) return null;
    }
    const lastText = (fid) => textOf(last.get(fid));
    // proof(codex.mjs): base 고치기 전 글 전체의 지문, first 그 지문이 쓰기 바로 전의 것인지(아니면 전에 있던 글이라는 것만 앎), after 쓴 뒤의 지문, none 이 고침이 이 파일을 바꾸지 않음
    const baseOf = (fid) => chain.get(fid)[0].proof?.base;
    const proven = (fid, s) => !!baseOf(fid) && oid(s) === baseOf(fid);

    /** 처음 글(first)에 고침을 차례로 해 봄 → { 견줄 값 → [처음, 고침마다의 뒤] } 또는 null */
    const run = (first) => {
      const X = new Map(fids.map((fid) => [fid, [textOf(first.get(fid))]]));
      if ([...X.values()].some(([t]) => t === undefined)) return null;
      for (const e of list) {
        const before = new Map([...e.parts.keys()].map((fid) => [fid, X.get(fid).at(-1)]));
        for (const [fid, p] of e.parts) {
          const { kind, text, hunks, mate } = p.work, was = before.get(fid);
          const redo = (from, fin) => { if (!isText(from)) return undefined; const t = patched(from, hunks, b); return t !== fin && list.length === 1 && isText(fin) && follows(from, fin, hunks, b) ? fin : t ?? undefined; };
          let now;
          // 끝난 고침인데 바꿀 내용이 있으면, 그사이 사람이 고친 것을 이 고침이 되돌려 놓은 것이에요: 사람의 글이 무엇이었는지 모름
          if (p.proof?.none && e.done && !p.work.rename && !(kind === 'update' && !hunks.length) && !(kind === 'add' && text === was)) return null;
          if (p.proof?.none) now = was;
          else if (kind === 'add') now = text;
          else if (kind === 'delete' || kind === 'from') now = was === null || (kind === 'delete' && was !== text && (files.get(fid)?.start || chain.get(fid)[0] !== p)) ? undefined : null; // 지울 때 Codex 가 읽은 글이 앞 고침의 글과 다르면 사이에 사람이 고친 것
          else if (kind === 'update') now = redo(was, lastText(fid));
          else if (kind === 'to') now = redo(before.get(mate), lastText(fid));
          if (now === undefined) return null;
          if (p.proof?.after && oidOf(now) !== p.proof.after) return null;
          if (p.proof?.first && (was === null || isText(was)) && oidOf(was) !== p.proof.base) return null;
          X.get(fid).push(now);
        }
      }
      return fids.every((fid) => X.get(fid).at(-1) === lastText(fid)) ? X : null;
    };

    /** 앱이 그동안 본 글이 모두 이 차례 안의 글인지: 하나라도 다르면 사이에 사람이나 다른 프로그램이 고침 */
    const steady = (first, X) => fids.every((fid) => {
      const xs = X.get(fid), parts = chain.get(fid);
      let at = 0, ended = files.get(fid)?.startN || 0;
      const fits = (s, from) => { for (let j = Math.max(at, from); j < xs.length; j += 1) if (xs[j] === textOf(s)) { at = j; return true; } return false; };
      return parts.every((p, i) => {
        // 원본보다 먼저 본 것은 견주지 않아요. 앞 고침이 끝나기 전에 읽은 것(함께 기다리던 고침)도 마찬가지
        const from = i || files.get(fid)?.start ? 0 : proven(fid, first.get(fid)) ? Infinity : p.seen.findLastIndex((x) => x.state.key === first.get(fid).key);
        const ok = p.seen.every((x, k) => k < from || x.n < ended || fits(x.state, i)) && (!p.end || fits(p.end, i + 1));
        if (p.end) ended = Math.max(ended, p.endN);
        return ok;
      });
    });

    /** 앞의 글을 보지 않고 덮거나 지우는 고침(첫 고침이 아닌 것) 바로 전의 글도 앱이 봤거나 Codex 가 알려 준 것인지: 못 봤으면 앞 고침과의 사이에 사람이 고친 글이 있었을 수 있음 */
    const aware = (X) => fids.every((fid) => chain.get(fid).every((p, i) => {
      const { kind, text } = p.work, was = X.get(fid)[i];
      if ((!i && !files.get(fid)?.start) || p.proof?.none || p.proof?.first || !['add', 'to', 'delete'].includes(kind)) return true;
      return kind === 'delete' ? text === was : textOf(p.seen.at(-1)?.state || {}) === was;
    }));

    /** first 가 정말 고치기 전에 있던 글인지. 지문이 없으면, 앱이 그 글을 본 뒤에 고침대로 바뀐 것을 본 때만 */
    const real = (first, X) => fids.every((fid) => {
      if (files.get(fid)?.start || chain.get(fid).every((p) => p.proof?.none || (p.work.rename && !p.work.hunks?.length))) return true; // 글을 바꾸지 않음(이름의 대소문자만 바꾼 것도)
      const xs = X.get(fid), parts = chain.get(fid), [p] = parts, blind = ['add', 'to', 'delete'].includes(p.work.kind); // blind: 앞의 글을 보지 않고 덮거나 지우는 고침
      if (proven(fid, first.get(fid)) && (p.proof.first || !blind)) return true; // 옛 판의 지문은 알린 때의 글이라, 덮거나 지우기 바로 전에 사람이 고쳤는지는 모름
      /** 그 고침이 쓴 글을 앱이 봤는지(shown: 또는 마지막 글이거나 지문으로 앎) */
      const watched = (id, i) => { const ys = X.get(id), ps = chain.get(id); return ps.some((q, k) => (k >= i && q.seen.some((x) => textOf(x.state) === ys[i])) || (k >= i - 1 && q.end && textOf(q.end) === ys[i])); };
      const shown = (id, i) => i === X.get(id).length - 1 || !!chain.get(id)[i - 1].proof?.after || watched(id, i);
      // 쓰기 바로 전에 본 것이 이 글이어야 하고, 쓴 뒤의 것이 아니어야 함: 볼 때마다 이 글이었고 고친 뒤의 어느 글과도 다르거나, 이 글을 본 뒤에 고친 글을 봄
      if (blind) return p.seen.at(-1)?.state.key === first.get(fid).key && xs[1] !== xs[0] && ((p.seen.every((x) => x.state.key === first.get(fid).key) && !xs.includes(xs[0], 1)) || watched(fid, 1));
      const over = parts.findIndex((q) => ['add', 'to'].includes(q.work.kind)); // 뒤에서 통째로 덮으면 마지막 글로는 앞의 고침을 확인할 수 없음: 쓰기 전의 모습이 분명해야 함
      if (over > 0 && !(isText(xs[0]) && (!p.work.hunks.length || sideOf(xs[0], p.work.hunks, b) === 'before'))) return false;
      for (let i = 1; i < xs.length; i += 1) {
        const { kind, mate } = parts[i - 1].work;
        if (i - 1 === over) return false;
        if (kind === 'from') return shown(mate, chain.get(mate).indexOf(parts[i - 1].edit.parts.get(mate)) + 1);
        if (xs[i] !== xs[0] && shown(fid, i)) return true;
      }
      return false;
    });

    /** 마지막 글에서 거꾸로 풀어 처음 글로. 자리는 지문으로만 정함 */
    const back = () => {
      const X = new Map(fids.map((fid) => [fid, lastText(fid)])), i = new Map(fids.map((fid) => [fid, chain.get(fid).length]));
      for (const e of [...list].reverse()) {
        const after = new Map(X);
        for (const [fid, p] of e.parts) {
          const k = i.get(fid) - 1, { kind, text, hunks, mate } = p.work;
          i.set(fid, k);
          if (p.proof?.none) continue;
          const h = k === 0 ? baseOf(fid) : p.proof?.first ? p.proof.base : chain.get(fid)[k - 1].proof?.after;
          let was;
          if (kind === 'delete' && (!h || oidOf(text) === h)) was = text;
          else if (kind === 'update' || kind === 'from') {
            const now = after.get(kind === 'from' ? mate : fid);
            if (isText(now)) for (const t of unpatches(now, hunks, b, h ? OPTIONS : 1)) { b.use(t.length >> 4); if (!h || oidOf(t) === h) { was = t; break; } }
          }
          if (was === undefined && h) { const s = known(fid, h); was = s ? textOf(s) : undefined; }
          X.set(fid, was);
        }
      }
      if ([...X.values()].some((t) => t !== null && !isText(t))) return null;
      return new Map(fids.map((fid) => { const s = partsOf(list, fid).flatMap(statesOf).findLast((x) => x.mode !== undefined); return [fid, files.get(fid)?.start || madeState(X.get(fid), s?.mode)]; }));
    };

    const good = (first) => { const X = first && run(first); return X && steady(first, X) && aware(X) && real(first, X) ? { first, last, steps: list.flatMap((e) => [...e.parts.keys()].map((fid) => { const at = chain.get(fid).indexOf(e.parts.get(fid)); return [fid, at ? keyOf(X.get(fid)[at]) : first.get(fid).key, keyOf(X.get(fid)[at + 1])]; })) } : null; };
    return b.within(() => {
      const picks = fids.map((fid) => {
        const f = files.get(fid), h = baseOf(fid), [p] = chain.get(fid);
        if (f?.start) return [f.start];
        const seen = [...new Map(p.seen.map((x) => [x.state.key, x.state])).values()].reverse();
        if (!p.proof?.first) return seen;
        // big: 너무 커서 지문을 댈 수 없는 파일. 지울 때 알려 준 글이 맞으면 그 글로, 아니면 제 원본은 되지 못하고 함께 고친 파일만 되돌림
        const big = seen.find((x) => textOf(x)?.key), s = seen.find((x) => oid(x) === h) || known(fid, h) || (big && p.work.kind === 'delete' && oidOf(p.work.text) === h ? madeState(p.work.text, big.mode) : big);
        return s ? [s] : [];
      });
      let tries = [new Map()];
      picks.forEach((list, k) => { tries = tries.flatMap((m) => list.map((s) => new Map(m).set(fids[k], s))).slice(0, 16); });
      for (const first of tries) { const r = good(first); if (r) return r; }
      return fids.some(baseOf) ? good(back()) : null;
    });
  }

  // ---------- 확인한 고침을 원본과 마지막 글로 옮겨 적기
  /** e 와 파일로 이어진, 아직 확인하지 못한 고침들 */
  const linked = (fids, list) => {
    const want = new Set(fids), out = new Set();
    for (let more = true; more;) { more = false; for (const e of list) if (!out.has(e) && [...e.parts.keys()].some((fid) => want.has(fid))) { out.add(e); for (const fid of e.parts.keys()) want.add(fid); more = true; } }
    return list.filter((e) => out.has(e));
  };
  const weigh = () => { const all = new Set(pend.flatMap((e) => [...e.parts.values()].flatMap((p) => statesOf(p).map((s) => s.bytes)))); held = 0; for (const x of all) held += x?.length || 0; };
  const drop = (list) => { pend = pend.filter((e) => !list.includes(e)); for (const e of list) for (const p of e.parts.values()) { p.seen = []; if (p.end) p.end = { key: p.end.key }; } };
  const breakAll = (list) => { for (const e of list) for (const fid of e.parts.keys()) { const f = files.get(fid); if (!f.broken) { f.guess = f.original ? null : guess(fid); f.broken = true; } } drop(list); };
  const endOf = (list) => (fid) => partsOf(list, fid).at(-1).end;
  const settle = (list) => {
    if (!list.length) return true;
    if (list.some((e) => [...e.parts.keys()].some((fid) => files.get(fid).broken))) { breakAll(list); return false; }
    const r = solve(list, endOf(list));
    if (!r) return false;
    for (const [fid, s] of r.last) {
      const f = files.get(fid);
      if (!f.start) { f.original = r.first.get(fid); f.parent = partsOf(list, fid)[0].parent; }
      f.start = s;
      f.startN = Math.max(...partsOf(list, fid).map((p) => p.endN));
    }
    for (const s of r.steps) wrote?.(...s);
    drop(list);
    return true;
  };
  /** 쌓인 것은 1·2·4·8…개일 때만 다시 봐요(고침마다 처음부터 다시 풀지 않게) */
  const retry = (fids) => { const list = linked(fids, pend); if (list.length && (list.length & (list.length - 1)) === 0) settle(list); };

  /** 확인하지 못했을 때 따로 저장할 수 있게 남길 원본: 쓰기 전이 분명해 보이는 글만 */
  const guess = (fid) => {
    const [p] = partsOf([...pend, ...[...edits.values()].filter((e) => !e.done && !e.denied)], fid), s = p?.seen[0]?.state;
    if (!s || p.work.kind === '') return null;
    const { textOf, oid } = reader(), b = budget(WORK_MAX);
    if (p.proof?.first) return [...p.seen.map((x) => x.state), { key: null }].find((x) => oid(x) === p.proof.base) || null;
    const t = textOf(s), { kind, text, hunks } = p.work, moved = p.seen[0].waited || (p.end && p.end.key !== s.key) || p.seen.some((x) => x.state.key !== s.key);
    if ((t !== null && !isText(t)) || !moved) return null;
    if (kind === 'add' || kind === 'to') return t !== text && (kind === 'add' || t === null) ? s : null;
    if (t === null) return null;
    return !hunks?.length || b.within(() => sideOf(t, hunks, b)) === 'before' ? s : null;
  };

  /** 끝났다는 소식을 받지 못한 고침이 그 파일을 아직 쓰지 않은 것이 분명한지. now: 견줄 값 → 지금 상태 */
  const untouched = (e, fid, p, now) => {
    if (e.asking) return true; // 카드의 답을 기다려서 아직 쓰지 않음
    const s = now(fid), t = reader().textOf(s), { kind, text, hunks, at, mate } = p.work;
    if (p.proof) return !!p.proof.none;
    if (kind === 'add' || kind === 'to') return t === null;
    if (kind === 'delete') return t === text;
    if (!isText(t) || !kind) return false;
    if (kind === 'from' && !hunks.length) return now(mate).key === null;
    const calm = at > 0 && s.changedMs < at && p.seen.at(-1)?.state.key === s.key; // 알린 뒤로 아무도 고치지 않음. 시각만으로는 믿지 않고 diff 도 쓰기 전이라고 할 때만
    const b = budget(WORK_MAX);
    return b.within(() => sideOf(t, hunks, b) === 'before' && (calm || !traces(t, hunks, b))) === true;
  };

  /** 파일 하나의 지금 결론: null(고친 것 없음) · { original, after, sure } · original 이 lost 면 원본을 모름. big: 글로 다룰 수 없는 파일 */
  const cache = { version: -1, found: new Map() };
  function judge(fid) {
    if (cache.version !== version) { cache.version = version; cache.found = new Map(); }
    if (cache.found.has(fid)) return cache.found.get(fid);
    // 기다리는 고침이 있으면 알림 없이도 파일이 바뀔 수 있어 매번 다시 봐요
    const put = (fids, f) => { if (waits.length) return f(fid); for (const x of fids) cache.found.set(x, f(x)); return cache.found.get(fid); };
    const open = [...edits.values()].filter((e) => !e.done && !e.denied), states = new Map(), now = (x) => { if (!states.has(x)) states.set(x, stateOf(files.get(x).path)); return states.get(x); };
    let list = linked([fid], [...pend, ...open]);
    const fids = [...new Set([fid, ...list.flatMap((e) => [...e.parts.keys()])])];
    const waits = list.filter((e) => !e.done);
    // 끝났다는 소식 없이 멈춘 고침은 쓰지 않은 파일을 빼고, 나머지는 썼다고 보고 풀어 봐요(실패한 고침은 앞의 파일만 썼을 수 있음. 옮기는 고침은 통째로)
    list = list.flatMap((e) => {
      if (e.done) return [e];
      const left = [...e.parts].filter(([x, p]) => !untouched(e, x, p, now));
      return left.length ? [[...e.parts.values()].some((p) => p.work.mate) ? e : { ...e, parts: new Map(left) }] : [];
    });
    if (list.every((e) => e.done) && linked([fid], pend).length === list.length) settle(list);
    list = list.filter((e) => !e.done || pend.includes(e));
    const settled = (x) => { const f = files.get(x); return f.broken ? unknown(x) : f.start ? { original: f.original, after: f.start.key, sure: true } : null; };
    const unknown = (x) => {
      const f = files.get(x), p = partsOf([...pend, ...open], x)[0], first = p?.seen[0]?.state;
      if (!f.original && first && first.key !== null && !first.bytes) return { original: first, big: true };
      return { original: f.original || (f.broken ? f.guess : guess(x)) || { key: lost }, sure: false };
    };
    if (!list.length) return put(fids, settled);
    if (list.some((e) => [...e.parts.keys()].some((x) => files.get(x).broken))) return put(fids, (x) => (partsOf(list, x).length ? unknown(x) : settled(x)));
    const r = list.some((e) => !e.done) ? solve(list, now) : null;
    if (r) return put(fids, (x) => (r.first.has(x) ? { original: files.get(x).original || r.first.get(x), after: r.last.get(x).key, sure: true } : settled(x)));
    return put(fids, (x) => (partsOf(list, x).length ? unknown(x) : settled(x)));
  }

  const touch = () => { version += 1; };
  return {
    has: (fid) => files.has(fid),
    keep(path, { edit = '', approved = false, waited = false, dropped = '', asking = false, change = null, proof = null }) {
      const fid = fileKey(path);
      let e = edits.get(edit), p = e?.parts.get(fid);
      touch();
      if (asking) { if (e && !e.done) e.asking = true; return; }
      if (proof) { // 고침이 끝난 바로 뒤에 옴(codex.mjs)
        if (!p || p.proof) return;
        p.proof = proof;
        if (e.done && [...e.parts.values()].every((x) => x.proof)) retry([fid]);
        return;
      }
      if (dropped) { if (p && !e.done) { e.asking = false; if (dropped === 'denied') e.denied = true; else e.over = true; } return; }
      if (approved && (e?.done || e?.denied)) return; // 기다림이 먼저 끝난 고침을 늦게 승인함
      if (e?.done || e?.denied) e = p = null; // 끝난 번호가 다시 쓰이면 새 고침
      if (!p) retry([fid]);
      const state = stateOf(path);
      if (!e) edits.set(edit, e = { id: edit, parts: new Map() });
      if (!files.has(fid)) files.set(fid, { fid, path, name: '' });
      if (approved) e.asking = false;
      if (!p) e.parts.set(fid, p = { edit: e, path, parent: parentOf(path), work: workOf(change, fid), seen: [], end: null, proof: null });
      else if (change && !p.work.kind) p.work = workOf(change, fid);
      p.seen.push({ state, n: n += 1, waited: approved && waited });
      const f = files.get(fid), { rename } = p.work;
      if (rename && !f.name) { const disk = nameOf(path); f.name = disk && disk !== rename ? disk : basename(path); }
    },
    finished(path, edit = '') {
      const fid = fileKey(path), f = files.get(fid);
      if (!f) return;
      touch();
      const list = edit ? [edits.get(edit)] : [...edits.values()].filter((e) => !e.done && !e.denied && e.parts.has(fid)); // 번호를 모르면 기다리던 것 모두
      for (const e of list) {
        const p = e?.parts.get(fid), now = stateOf(path);
        // 알리지 않았거나 거절했다던 고침이 씀, 또는 끝남이 두 번 오는 사이 내용이 바뀜: 누가 무엇을 썼는지 모름
        if (!p || e.denied) { f.guess ||= f.original ? null : guess(fid); f.broken = true; continue; }
        if (p.end) { if (p.end.key !== now.key) { f.guess ||= f.original ? null : guess(fid); f.broken = true; } continue; }
        Object.assign(p, { end: now, endN: n += 1 });
        if (![...e.parts.values()].every((x) => x.end)) continue;
        Object.assign(e, { done: true, asking: false });
        if ([...e.parts.values()].every((x) => x.work.kind === 'update' && !x.work.rename && !x.work.hunks.length)) continue; // 바꾼 것 없음(고칠 내용이 빔)
        pend.push(e); // 바로 뒤에 Codex 의 지문(proof)이 와요. 오지 않으면 다음 알림이나 save 때 지문 없이 확인
        weigh();
        if (held > HOLD_MAX) breakAll([...pend]);
      }
    },
    waiting: ({ asking = false } = {}) => [...edits.values()].some((e) => !e.done && !e.denied && !e.over && (!asking || e.asking)),
    judge,
    files: () => [...files.values()],
    /** 끝난 것만 먼저 남길 때(undo.mjs save settled): 이 파일을 지금 남겨도 되는지. 아직 쓰지 않았거나 쓰는 중일 수 있는 고침이 있으면 그 고침이 시작할 글이 분명할 때만 */
    ready(fid) {
      const open = [...edits.values()].filter((e) => !e.done && !e.denied && !e.over && e.parts.has(fid));
      if (!open.length) return true;
      judge(fid);
      const f = files.get(fid);
      return !!f.start && !partsOf(pend, fid).length && stateOf(f.path).key === f.start.key;
    },
    /** 남긴 파일을 잊음. 기다리는 고침이 있으면 지금 글을 원본으로 이어서 봐요 */
    forget(fid) {
      touch();
      const f = files.get(fid), open = [...edits.values()].some((e) => !e.done && !e.denied && !e.over && e.parts.has(fid));
      if (open) return void Object.assign(f, { original: f.start, broken: false, name: '' });
      breakAll(pend.filter((e) => e.parts.has(fid))); // 확인하지 못한 고침으로 이어진 다른 파일은 짝 없이 풀 수 없음
      files.delete(fid);
      for (const [id, e] of edits) if (e.parts.has(fid) && [...e.parts.keys()].every((x) => !files.has(x))) edits.delete(id);
    },
    parentOf: (fid) => files.get(fid).parent || partsOf([...edits.values()], fid)[0]?.parent || null,
    renamed(fid) { const f = files.get(fid), now = f.name && nameOf(f.path); return !!now && now !== f.name; },
    changing: (fid) => [...edits.values()].some((e) => !e.done && !e.denied && e.parts.has(fid)),
  };
}
