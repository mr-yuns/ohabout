// 메모장의 저절로 저장(Mac 홈·폰 내 메모가 함께 씀). 화면이 아니라 계정마다 하나라, 날짜나 화면을 옮겨도 하던 저장이 이어지고 글이 남아요.
// - 적는 글은 글쇠마다 먼저 이 기기에 남기고(box, lib/memoDraft.js), 손을 멈추면(SAVE_MS) 서버에 보내요. 서버가 받은 뒤에만 남긴 글을 지워요.
// - 새 메모의 번호는 적기 시작할 때 정해요: 보냈지만 답을 받지 못한 글을 다시 보내도 메모가 둘이 되지 않아요.
// - 다른 기기에서 먼저 고쳤으면(stale) 덮지 않고 멈춰요. 어느 글을 남길지는 화면(MemoConflict)에서 골라요. 다른 기기에서 지웠으면 'gone'.
// - 실패하면 글을 그대로 두고, 목록을 다시 받았을 때(다시 연결·앱으로 돌아옴)와 조금 뒤에 다시 보내요.
// 시험: test/memoSaver.test.mjs
import { memoTidy, newMemoId } from '../../core/memos.mjs';

export const SAVE_MS = 700; // 손을 멈추고 이만큼 지나면 저장
export const AGAIN_MS = [5e3, 15e3, 60e3]; // 저장하지 못했을 때 다시 보내는 간격(끝 값을 되풀이)
const TRIES = 3; // 서버의 답과 목록이 서로 다를 때 다시 맞춰 보는 횟수
const REFUSED = new Set(['too_many', 'too_long', 'bad_request', 'bad_memo_id', 'bad_rev']); // 그대로 다시 보내도 같은 답

const same = (a, b) => memoTidy(a) === memoTidy(b);
/** 메모의 날은 바뀌지 않아요. 날짜를 모르는 옛 앱이 고쳐 날이 빠졌으면 알던 날을 지켜요 */
const dated = (now, was) => (!now.day && was?.day && !now.locked ? { ...now, day: was.day } : now);

/**
 * send: { add(글, 날, 번호, 고정), edit(메모, 글), remove(번호) } → 저장한 메모(remove 는 아무 값) · list() → 지금 서버의 메모들
 * box: 이 기기에 남기는 곳 { read() → [{ id, base, text, day, at, sent, pinned }], keep(id, 값 또는 null) }
 * allowed: 지금 보내도 되는지(계정을 바꾸는 중이거나 이미 다른 계정이면 false: 앞 계정의 글을 다른 계정에 보내지 않게)
 * 돌려주는 것의 on 은 지금 떠 있는 화면이 채워요: saved(메모)·removed(지운 메모, 확인 창을 거쳤는지) 목록에 바로 반영 · stale() 목록을 다시 받아 달라고 함 · failed(오류, 번호) 처음 실패했을 때 한 번 · clash(번호, 'stale'|'gone', 글) 겹치거나 지워진 것을 처음 알았을 때 한 번
 */
export function createMemoSaver({ send, box, allowed = () => true }) {
  const on = {};
  const held = new Map(); // 번호 → { id, base, text, day, at, pinned(되돌린 메모), sent(보냈지만 받았는지 모르는 글들), state: ''|'failed'|'stale'|'gone', error, busy, after: ''|'drop'|'remove'|'erase'(보내는 중에 다 지웠거나 [삭제]를 눌렀을 때 끝나고 할 일), left(그때 지운 글), tries, clash·lost(답이 목록과 다른 횟수), told, warned, timer }
  const seen = new Set();
  const news = new Map(); // 막 저장한 메모(지웠으면 null). 화면의 목록이 따라올 때까지 얹어 보여, 칸이 잠깐 옛 글로 돌아가지 않게
  let rows = new Map(); // 서버에서 받은 메모(번호 → 메모)
  let known = false; // 이번에 서버의 목록을 한 번이라도 받았는지(없는 메모인지 알 수 있어야 새 메모를 이어서 보내요)
  let version = 0;
  const changed = () => { version += 1; for (const f of [...seen]) f(); };
  const keep = (e) => box.keep(e.id, e.text.trim() ? { base: e.base, text: e.text, day: e.day, at: e.at, sent: e.sent, pinned: e.pinned } : null); // 다 지운 글은 남기지 않아요: 앱이 그대로 꺼지면 저장된 글이 남게
  const drop = (id) => { const e = held.get(id); if (!e) return; clearTimeout(e.timer); held.delete(id); box.keep(id, null); changed(); };
  const blank = (e) => !e.text.trim();
  const later = (e, ms) => { clearTimeout(e.timer); e.timer = setTimeout(() => { e.timer = 0; void save(e.id); }, ms); e.timer.unref?.(); };
  const entry = (x) => ({ base: null, text: '', day: '', at: new Date().toISOString(), sent: [], pinned: false, state: '', error: null, busy: false, after: '', tries: 0, clash: 0, lost: 0, told: false, warned: false, timer: 0, ...x });
  const warn = (e) => { if (!e.warned) { e.warned = true; on.clash?.(e.id, e.state, e.text); } };
  for (const x of box.read()) held.set(x.id, entry(x));

  /** 서버의 지금 글과 견줘요. 이미 같으면 끝, 글이 그대로면(고정만 바뀜) 그 판 위에, 내가 보낸 글이면 이어서, 아니면 겹침 */
  function settle(e) {
    const now = rows.get(e.id);
    if (e.busy || !now) return;
    if (e.state === 'gone' && e.lost < TRIES) { Object.assign(e, { state: '', warned: false }); changed(); } // 지워진 줄 알았는데 목록에 있음
    if (!e.base) e.base = { ...now, rev: 1, text: now.rev === 1 ? now.text : e.sent.at(-1) || '' }; // 보냈지만 답을 받지 못한 새 메모
    if (now.rev < e.base.rev) return; // 저장하기 전에 물어본 옛 목록
    if (!now.locked && same(now.text, e.text)) { drop(e.id); return; }
    if (now.rev === e.base.rev) { if (!now.locked) e.base = dated(now, e.base); return; }
    if (!now.locked && (same(now.text, e.base.text) || e.sent.some((x) => same(now.text, x)))) { Object.assign(e, { base: dated(now, e.base), state: '', sent: [], warned: false }); keep(e); return; }
    if (blank(e)) { drop(e.id); return; } // 다 지워 둔 칸: 덮거나 지우지 않고 다른 기기의 글로
    if (e.state !== 'stale') { e.state = 'stale'; clearTimeout(e.timer); changed(); }
  }

  async function save(id) {
    const e = held.get(id);
    if (!e) return;
    clearTimeout(e.timer);
    e.timer = 0;
    if (e.busy || e.state === 'stale' || e.state === 'gone' || blank(e) || !allowed()) return;
    if (e.base && !e.base.locked && same(e.text, e.base.text) && e.sent.every((x) => same(x, e.base.text))) { drop(id); return; } // 다른 글을 보내고 답을 못 받았으면 서버는 그 글일 수 있어요: 되돌린 글도 보내요
    const body = e.text;
    e.busy = true;
    const before = e.sent;
    if (!before.includes(body)) e.sent = [...before.slice(0, 1), ...before.slice(1).slice(-3), body]; // 끊긴 동안 쌓이는 글은 몇 개만. 서버에 닿은 것은 보통 맨 처음 것이라 늘 지켜요
    keep(e);
    changed();
    let made = null;
    let error = null;
    try { made = e.base ? await send.edit(e.base, body) : await send.add(body, e.day, e.id, e.pinned); } catch (x) { error = x || {}; }
    e.busy = false;
    if (held.get(id) !== e) return; // 기다리는 사이 지웠음
    if (made) {
      Object.assign(e, { base: made, sent: [], state: '', error: null, tries: 0, clash: 0, lost: 0, told: false });
      if (allowed()) { rows.set(id, made); news.set(id, made); on.saved?.(made); }
      if (e.after === 'remove' || e.after === 'erase') await remove(e, e.after === 'erase');
      else if (e.text === body || e.after === 'drop') drop(id);
      else if (!blank(e) && allowed()) { keep(e); changed(); later(e, SAVE_MS); } // 계정이 바뀌었으면 남긴 글을 다시 쓰지 않아요
      return;
    }
    if (!allowed()) return; // 계정이 바뀜: 글은 앞 계정의 자리에 남아 있어요
    if (blank(e) && e.after) { if (e.after !== 'drop' && e.base) await remove(e, e.after === 'erase'); else drop(id); return; } // 저장은 못 했어도 지우기는 이어서
    if (['stale', 'memo_exists', 'no_memo'].includes(error.code)) {
      e.sent = before; // 이번 글은 받지 않았다고 답했어요
      if (error.code === 'stale') e.state = 'stale';
      else if (error.code === 'no_memo') { e.state = 'gone'; e.lost += 1; } else { e.clash += 1; if (e.clash >= TRIES) e.state = 'gone'; } // 그 번호를 쓴 적이 있는데 목록에는 없음: 다른 기기에서 지웠어요
      keep(e);
      changed();
      if (on.stale) on.stale(); else if (e.state === 'stale' || e.state === 'gone') warn(e); // 화면이 있으면 목록을 받아 맞춰 본 뒤에 알려요
      return;
    }
    if (REFUSED.has(error.code)) e.sent = before;
    e.state = 'failed';
    e.error = error;
    if (!REFUSED.has(error.code)) { later(e, AGAIN_MS[Math.min(e.tries, AGAIN_MS.length - 1)]); e.tries += 1; }
    changed();
    if (!e.told && error.code !== 'offline') { e.told = true; on.failed?.(error, id); } // 끊긴 것은 앱의 띠가 알려요
  }

  async function remove(e, asked = false) {
    const was = e.base;
    if (!was || !allowed()) { drop(e.id); return; }
    clearTimeout(e.timer);
    const left = e.left || e.text; // 저장하지 못한 채 지운 글: 지우지 못하면 되돌려 둬요
    Object.assign(e, { text: '', left: '', busy: true, after: '' }); // 지워지는 동안 칸에 옛 글이 다시 보이지 않게
    held.set(e.id, e);
    box.keep(e.id, null);
    let error = null;
    let now = null;
    try {
      now = asked || !send.list ? null : (await send.list()).find((m) => m.id === was.id); // 다 지워서 없애는 것은 묻지 않으니, 그사이 다른 기기에서 고친 글이 아닌지 먼저 봐요
      if (!allowed()) { drop(e.id); return; }
      if (held.get(e.id) === e && !blank(e)) { e.busy = false; keep(e); later(e, SAVE_MS); return; } // 보는 사이 다시 적음
      if (now && now.rev !== was.rev && ![was.text, ...e.sent].some((x) => same(now.text, x))) { drop(e.id); on.stale?.(); return; }
      await send.remove(was.id);
    } catch (x) { error = x || {}; }
    if (!error) { rows.delete(was.id); news.set(was.id, null); }
    e.busy = false;
    if (held.get(e.id) === e && blank(e)) { // 비어 있지 않으면 지우는 사이 다시 적은 것: 아래에서 목록을 받으면 지워진 메모의 글로 보여요
      if (error && error.code !== 'no_memo' && allowed() && left.trim() && !same(left, was.text)) { e.text = left; keep(e); changed(); later(e, AGAIN_MS[0]); } else drop(e.id);
    }
    if (!allowed()) return;
    if (!error) on.removed?.(now || was, asked);
    else { on.stale?.(); if (error.code !== 'no_memo') on.failed?.(error, ''); } // 지우지 못한 것은 끊긴 때에도 알려요: 다시 하지 않아요
  }

  return {
    on,
    row: (id) => rows.get(id) || null,
    get version() { return version; },
    subscribe(f) { seen.add(f); return () => seen.delete(f); },
    get: (id) => held.get(id) || null,
    entries: () => [...held.values()],
    news: () => news,
    /** 글쇠마다 불러요. m: 지금 고치는 메모(새 글이면 { id, day }) */
    type(m, text) {
      let e = held.get(m.id);
      const fresh = !e;
      if (!e) {
        e = entry({ id: m.id, base: rows.get(m.id) || null, day: m.day || '' });
        held.set(m.id, e);
      }
      const was = blank(e);
      e.text = text;
      e.after = '';
      e.left = '';
      keep(e);
      if (!e.state || e.state === 'failed') later(e, SAVE_MS);
      if (fresh || was !== blank(e)) changed();
    },
    /** 기다리지 않고 지금 저장(칸을 떠남·날을 옮김) */
    flush(id) {
      const e = held.get(id);
      if (!e) return undefined;
      if (blank(e)) { if (e.busy) e.after ||= 'drop'; else drop(id); return undefined; } // 다 지운 채 화면이 사라짐: 저장된 글을 그대로 둬요
      return save(id);
    },
    flushAll() { return Promise.all([...held.keys()].map((id) => this.flush(id))); },
    /** 막혔던 것이 풀림(계정 바꾸기를 그만둠): 적어 둔 글을 이어서 보내요 */
    flushPending() { return Promise.all([...held.values()].filter((e) => e.base || known).map((e) => save(e.id))); },
    /** 칸을 떠남. 다 지웠으면 메모도 지워요. 그사이 다른 기기에서 고친 글이면 지우지 않고 그 글을 보여요 */
    leave(id) {
      const e = held.get(id);
      if (!e) return undefined;
      if (!blank(e)) return save(id);
      if (e.busy) { e.after = 'remove'; return undefined; }
      const now = rows.get(id);
      if (!e.base || !now || now.rev !== e.base.rev || e.state === 'stale') { drop(id); return undefined; }
      return remove(e);
    },
    /** 겹침에서 고름: 다른 기기의 글(latest)을 확인했으니 그 위에 내 글로 */
    mine(id, latest) {
      const e = held.get(id);
      if (!e) return undefined;
      Object.assign(e, { base: dated(latest, e.base), sent: [], state: '', tries: 0, warned: false });
      keep(e);
      return save(id);
    },
    /** 내 글을 버림(다른 기기의 글로·지워진 메모의 글을 닫음) */
    drop,
    /** 지운 메모를 되돌려요. 지운 번호는 다시 쓸 수 없어 새 번호의 새 글로: 보내지 못해도 글은 이 기기에 남아 이어서 보내요 */
    restore(m) {
      if (!allowed()) return undefined; // 이미 다른 계정
      const e = entry({ id: newMemoId(), text: m.text, day: m.day || '', pinned: !!m.pinned });
      held.set(e.id, e);
      keep(e);
      return save(e.id);
    },
    /** 확인 창에서 [삭제]. 처음 저장하는 중이면 끝난 뒤에 지워요 */
    erase(id) {
      const e = held.get(id) || entry({ id, base: rows.get(id) || null });
      if (!e.busy) { e.base ||= rows.get(id) || null; return remove(e, true); }
      Object.assign(e, { left: e.text, text: '', after: 'erase' });
      box.keep(id, null);
      changed();
      return undefined;
    },
    again(id) { const e = held.get(id); if (e) Object.assign(e, { told: false, clash: 0 }); return save(id); },
    /** 목록을 새로 받음. ok: 서버가 답했음(남은 글을 이어서 보내도 됨) */
    sync(list) {
      known = true;
      rows = new Map((list || []).map((m) => [m.id, m]));
      news.clear();
      for (const e of [...held.values()]) {
        if (e.busy) continue;
        if (e.base && !rows.has(e.id)) { if (blank(e)) { drop(e.id); continue; } if (e.state !== 'gone') { e.state = 'gone'; clearTimeout(e.timer); changed(); } warn(e); continue; }
        const failed = e.state === 'failed';
        settle(e);
        if (held.get(e.id) !== e) continue;
        if (e.state === 'stale' || e.state === 'gone') warn(e);
        else if (failed || !e.timer) later(e, 0); // 지금 적는 중(timer)이면 손을 멈출 때까지 그대로
      }
    },
    /** 더 보내지 않아요(계정이 바뀜). 남긴 글은 그대로 */
    stop() { for (const e of held.values()) clearTimeout(e.timer); seen.clear(); },
  };
}

/** 화면에 보일 메모들: 서버의 목록에 막 저장하거나 지운 것(news)과 아직 저장하지 않은 글(entries)을 얹어요. 다른 기기에서 지운 메모(removed)와 새 글도 제자리에 */
export function withHeld(list, entries, news = new Map()) {
  if (!entries.length && !news.size) return list;
  const now = new Map(list.map((m) => [m.id, m]));
  for (const [id, m] of news) if (!m) now.delete(id); else if (!(now.get(id)?.rev > m.rev)) now.set(id, m);
  for (const e of entries) {
    if (!e.text.trim()) continue;
    const m = now.get(e.id);
    if (m) { if (m.text !== e.text) now.set(e.id, { ...m, text: e.text, locked: false }); continue; }
    now.set(e.id, { createdAt: e.at, updatedAt: e.at, pinned: e.pinned, rev: 0, day: e.day, ...e.base, id: e.id, text: e.text, locked: false, removed: e.state === 'gone' });
  }
  return [...now.values()];
}
