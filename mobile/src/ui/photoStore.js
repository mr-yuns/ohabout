// 사진 판(PhotoSheet.jsx)의 자료: 목록(쪽씩), 작은 그림(보이는 것만), 고른 사진(차례·가져오는 중·실패). 화면 없이 시험해요(test/photo-sheet.test.mjs).
// 칸마다 자기 것만 구독해서, 하나를 고르거나 작은 그림 하나가 와도 다른 칸은 다시 그리지 않아요.

function signal() {
  const fns = new Set();
  return { on: (fn) => { fns.add(fn); return () => fns.delete(fn); }, tell: () => { for (const fn of [...fns]) fn(); } };
}

/**
 * 스크롤 자리에서 그릴 칸의 범위 [처음, 끝). 앞뒤로 한 화면씩 더 그려 두고, 나머지는 만들지 않아요(사진이 수만 장이어도 같은 수).
 * step: 한 줄(또는 한 칸)의 길이, lanes: 한 줄의 칸 수
 */
export function windowOf({ offset, view, step, lanes = 1, count, over = 1 }) {
  if (!(view > 0) || !(step > 0) || !count) return [0, 0];
  const rows = Math.ceil(count / lanes);
  const first = Math.min(rows, Math.max(0, Math.floor((offset - view * over) / step)));
  const last = Math.min(rows, Math.max(first, Math.ceil((offset + view * (1 + over)) / step)));
  return [first * lanes, Math.min(count, last * lanes)];
}

const PAGE = 120;

/** 앨범 하나의 목록. 보이는 자리의 쪽만 받아요. total: null 이면 아직 모름 */
export function photoList(source) {
  const s = signal();
  let gen = 0;
  let album = '';
  let total = null;
  let failed = false;
  let items = new Map(); // 차례 → { id, at, seconds? }
  let asked = new Set(); // 부탁한 쪽
  const page = async (n) => {
    if (asked.has(n)) return;
    asked.add(n);
    const mine = gen;
    try {
      const out = await source.list(album, n * PAGE, PAGE);
      if (mine !== gen) return;
      out.items.forEach((x, i) => items.set(n * PAGE + i, x));
      total = out.total;
      failed = false;
    } catch {
      if (mine !== gen) return;
      asked.delete(n);
      if (total === null) { total = 0; failed = true; }
    }
    s.tell();
  };
  const list = {
    on: s.on,
    total: () => total,
    failed: () => failed,
    album: () => album,
    at: (i) => items.get(i) || null,
    want(from, to) {
      if (!gen) return; // 아직 열지 않음(허용을 묻는 중)
      const end = total === null ? PAGE : Math.min(total, to);
      for (let n = Math.floor(Math.max(0, from) / PAGE); n * PAGE < end; n += 1) page(n);
    },
    open(next) { album = next; gen += 1; total = null; items = new Map(); asked = new Set(); s.tell(); page(0); },
    /** 사진이 늘거나 빠졌을 때: 보던 칸을 비우지 않고 새 목록이 오면 바꿔요. */
    async refresh(from = 0, to = PAGE) {
      gen += 1;
      const mine = gen;
      const first = Math.floor(from / PAGE);
      const count = Math.max(1, Math.ceil(to / PAGE) - first);
      asked = new Set();
      try {
        const got = await Promise.all(Array.from({ length: count }, (_, k) => { asked.add(first + k); return source.list(album, (first + k) * PAGE, PAGE); }));
        if (mine !== gen) return;
        items = new Map();
        got.forEach((out, k) => out.items.forEach((x, i) => items.set((first + k) * PAGE + i, x)));
        total = got[0].total;
        failed = false;
        s.tell();
      } catch { if (mine === gen) asked = new Set(); }
    },
  };
  return list;
}

/** 작은 그림. want(지금 보이는 사진들) 차례대로 한 번에 몇 개씩만 만들고, 지나간 것은 만들지 않아요. 오래 안 본 것부터 버려요. */
export function thumbs(source, { px = 390, jobs = 6, keep = 300 } = {}) {
  const have = new Map(); // id → 주소(null: 만들지 못함)
  const watch = new Map(); // id → 신호
  let queue = [];
  const busy = new Set();
  let live = true;
  const pump = () => {
    while (live && busy.size < jobs && queue.length) {
      const id = queue.shift();
      if (have.has(id) || busy.has(id)) continue;
      busy.add(id);
      source.thumb(id, px).catch(() => null).then((url) => {
        busy.delete(id);
        if (!live) return;
        have.set(id, url);
        if (have.size > keep) for (const old of have.keys()) { if (have.size <= keep) break; if (!watch.has(old)) have.delete(old); }
        watch.get(id)?.tell();
        pump();
      });
    }
  };
  return {
    get: (id) => (id ? have.get(id) : undefined),
    on(id, fn) {
      if (!id) return () => {};
      if (!watch.has(id)) watch.set(id, { ...signal(), n: 0 });
      const s = watch.get(id);
      s.n += 1;
      const off = s.on(fn);
      let on = true;
      return () => { if (!on) return; on = false; off(); s.n -= 1; if (!s.n) watch.delete(id); };
    },
    want(ids) {
      for (const id of ids) if (have.has(id)) { const url = have.get(id); have.delete(id); have.set(id, url); } // 지금 보는 것은 나중에 버려요
      queue = ids.filter((id) => !have.has(id) && !busy.has(id));
      pump();
    },
    stop() { live = false; queue = []; have.clear(); },
    size: () => have.size,
  };
}

const NONE = Object.freeze({ n: 0, state: '', part: 0 });
const photoOf = new WeakMap(); // 판에서 가져온 파일 → 그 사진의 번호(입력칸에 담긴 것이 어느 사진인지)
/** 같은 사진을 새 파일로 만들었어요(찍은 자리를 뺌, keptFile.js) */
export const samePhoto = (from, to) => { if (photoOf.has(from)) photoOf.set(to, photoOf.get(from)); };

/**
 * 고른 사진. 고르면 바로 가져오기 시작해서(iCloud 에만 있는 것은 이때 받음) [보내기]를 누르면 기다리지 않아요.
 * limit(): 지금 더 고를 수 있는 수
 * fit: max 를 넘는 동영상도 고를 수 있음(보낼 때 줄임)
 * added: 이미 입력칸에 담긴 것 [{ key, blob }]. 판에서 담은 사진이면 골라진 것으로 보이고, 다시 누르면 remove(key) 로 바로 빠져요. 새로 고른 수와 가져갈 것에는 세지 않아요.
 * problem(code, id): 고를 수 없는 까닭(limit · too_large · gone). 받지 못한 것(offline·failed)은 그 사진 위에 남아 다시 받을 수 있어요.
 */
export function picks(source, { limit, max, fit = false, added = [], remove = () => {}, problem = () => {} }) {
  const s = signal();
  const chosen = new Map(); // id → { state: 'getting'|'ready'|'failed'|'added', part, file, run, key }
  const fresh = () => [...chosen.values()].filter((x) => x.state !== 'added');
  let view = new Map(); // id → 칸이 그릴 것(그대로면 같은 객체)
  let waiting = null;
  let over = false; // 판을 닫음
  const draw = () => {
    const next = new Map();
    let n = 0;
    for (const [id, x] of chosen) {
      n += 1;
      const old = view.get(id);
      next.set(id, old && old.n === n && old.state === x.state && old.part === x.part ? old : { n, state: x.state, part: x.part });
    }
    view = next;
    s.tell();
  };
  const settle = () => {
    if (!waiting) return;
    const all = fresh();
    if (all.some((x) => x.state === 'getting')) return;
    const { done } = waiting;
    waiting = null;
    done(all.length && all.every((x) => x.state === 'ready') ? all.map((x) => x.file) : null);
  };
  const get = async (id) => {
    const run = {};
    chosen.set(id, { state: 'getting', part: 0, file: null, run });
    const mine = () => chosen.get(id)?.run === run;
    draw();
    try {
      const file = await source.bring(id, {
        max, fit, stopped: () => !mine(),
        onPart: (part) => { const x = chosen.get(id); if (mine() && x.state === 'getting' && part - x.part >= 0.02) { chosen.set(id, { ...x, part }); draw(); } },
      });
      if (!mine()) return;
      photoOf.set(file, id);
      chosen.set(id, { state: 'ready', part: 1, file, run });
    } catch (e) {
      if (!mine()) return;
      if (e?.code === 'too_large' || e?.code === 'gone') { chosen.delete(id); problem(e.code, id); } else chosen.set(id, { state: 'failed', part: 0, file: null, run });
    }
    draw();
    settle();
  };
  for (const { key, blob } of added) { const id = blob && photoOf.get(blob); if (id) chosen.set(id, { state: 'added', part: 1, key }); }
  draw();
  return {
    on: s.on,
    of: (id) => (id && view.get(id)) || NONE,
    count: () => fresh().length,
    waiting: () => !!waiting,
    failed: () => [...chosen.values()].some((x) => x.state === 'failed'),
    toggle(id) {
      if (over) return false;
      const had = chosen.get(id);
      if (had) { chosen.delete(id); if (had.state === 'added') remove(had.key); else source.drop(id); draw(); settle(); return true; }
      if (fresh().length >= limit()) { problem('limit', id); return false; }
      get(id);
      return true;
    },
    retry(id) {
      if (over || chosen.get(id)?.state !== 'failed') return;
      get(id);
    },
    /** 고른 차례대로 파일. 아직 가져오는 중이면 끝날 때까지 기다리고, 하나라도 받지 못했거나 그만뒀으면 null */
    take() {
      if (over) return Promise.resolve(null);
      waiting?.done(null);
      return new Promise((done) => { waiting = { done }; s.tell(); settle(); });
    },
    /** 판을 닫는 순간: 기다리던 보내기를 그치고 받던 것을 멈춰요. 판이 내려가는 동안 고른 표시는 그대로 보이고, 더 고르거나 보내지는 못해요. */
    stop() {
      over = true;
      for (const [id, x] of chosen) if (x.state === 'getting' && x.run) { chosen.set(id, { ...x, run: null }); source.drop(id); }
      const w = waiting;
      waiting = null;
      w?.done(null);
    },
    /** 판이 다 내려간 뒤 */
    clear() {
      this.stop();
      chosen.clear();
      draw();
    },
  };
}
