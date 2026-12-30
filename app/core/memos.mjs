// 내 메모(Mac 홈의 달력과 메모장, 폰 내 메모): 나만 보는 글 메모.
// 서버 표 memos(server/src/db.js)에 사람마다 두고 Mac·폰이 함께 써요. 글은 내 공개 열쇠로 잠가(core/sealed.mjs, 키 memo:<메모 번호>) 서버는 읽지 못하고,
// 고정·만든 때·고친 때·판 번호만 평문이에요. 고치기는 판 번호로 겹침을 막아요(다른 기기가 먼저 고쳤으면 409 stale).
// 이 파일은 Mac 메인(electron/main.mjs memo:*)·폰(mobile/src/bridge/session.js memo*)·화면이 함께 쓰는 규칙과 잠그기·풀기예요(링크 조각은 src/lib/externalLink.js linkParts). 시험: test/memos.test.mjs
import { randomBytes, toBase64url } from './e2ee.mjs';
import { openAtRest, revAcceptable, sealAtRest } from './sealed.mjs';
import { koT } from './i18n/index.mjs';

export const MEMO_MAX = 10000; // 메모 하나의 글자 수
export const MEMO_COUNT_MAX = 1000; // 한 사람의 메모 수(서버와 같은 값)
export const MEMO_SEALED_MAX = 64 * 1024; // 잠근 본문의 상한(서버가 확인, 글자 수). 10,000자 한글을 잠가도 이보다 작아요.
export const MEMO_ID_RE = /^[A-Za-z0-9_-]{22}$/;
export const MEMO_DAY_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/; // 달력의 어느 날에 쓴 메모인지(글과 함께 잠겨 서버는 몰라요)
export const memoKey = (id) => `memo:${id}`;
export const newMemoId = () => toBase64url(randomBytes(16));

// 메시지는 한국어로 남기고(옛 호출자·로그), key·params 로 화면이 보는 사람의 언어로 그려요.
const fail = (code, key, params) => Object.assign(new Error(koT(key, params)), { code, key, params });

/** 저장되는 모양: 줄바꿈을 맞추고 앞뒤 빈 줄을 뺌 */
export const memoTidy = (text) => String(text ?? '').replace(/\r\n?/g, '\n').replace(/^\s*\n/, '').trimEnd();
/** 저장할 글(memoTidy). 비었으면 '', 너무 길면 too_long 오류 */
export function memoText(text) {
  const t = memoTidy(text);
  if (t.trim() && t.length > MEMO_MAX) throw fail('too_long', 'core.memo.tooLong', { max: MEMO_MAX });
  return t.trim() ? t : '';
}

/** 메모 글을 내 공개 열쇠로 잠가요. rev: 이번에 쓸 판(새 메모는 1, 고칠 때는 서버 판 + 1) */
export const sealMemo = (me, id, rev, text, day = '') => sealAtRest({ text: memoText(text), ...(MEMO_DAY_RE.test(day) ? { day } : {}) }, me, { key: memoKey(id), rev });

/** 서버 줄 → 화면 값. 풀지 못하면 text 는 '' 이고 locked: true(다른 열쇠·바뀐 값) */
export function openMemo(me, row) {
  let text = '';
  let day = '';
  let locked = false;
  try { const v = openAtRest(row.sealed, me, { key: memoKey(row.id), rev: row.rev }); text = String(v?.text ?? ''); if (MEMO_DAY_RE.test(v?.day)) day = v.day; } catch { locked = true; }
  return { id: row.id, text, ...(day ? { day } : {}), locked, pinned: !!row.pinned, rev: row.rev, createdAt: row.createdAt, updatedAt: row.updatedAt };
}

// 푼 메모를 로그인 동안 기억해요: 저장할 때마다 목록을 다시 받아도 바뀐 것만 풀어 화면이 멈추지 않게(1,000개면 1초쯤). who(열쇠를 든 객체)가 사라지면 함께 없어져요.
const opened = new WeakMap(); // who → Map(번호 → { rev, sealed, text, day })
const openKept = (me, row, kept) => {
  const was = kept?.get(row.id);
  if (was && was.rev === row.rev && was.sealed === row.sealed) return { id: row.id, text: was.text, ...(was.day ? { day: was.day } : {}), locked: false, pinned: !!row.pinned, rev: row.rev, createdAt: row.createdAt, updatedAt: row.updatedAt };
  const out = openMemo(me, row);
  if (kept && !out.locked) kept.set(row.id, { rev: row.rev, sealed: row.sealed, text: out.text, day: out.day || '' });
  return out;
};

/**
 * 되돌리기 막기(다른 잠긴 값과 같은 규칙, sealed.mjs revAcceptable): 메모마다 이 기기가 본 가장 큰 판을 기억해(read·write 로 기기에 남김),
 * 서버가 그보다 낮은 판을 주면 그 메모는 풀지 않고 locked·rollback 으로 돌려줘요(서버가 예전 글로 바꿔치기해도 받지 않음).
 * 지운 메모의 판도 남겨 두어, 지운 것을 서버가 예전 판으로 되살려도 받지 않아요.
 */
export function memoRevGuard({ read = () => null, write = () => {}, who = null } = {}) {
  const kept = who ? opened.get(who) || opened.set(who, new Map()).get(who) : null;
  let seen = null;
  const load = () => {
    if (seen) return seen;
    let v = null;
    try { v = read(); } catch {}
    seen = v && typeof v === 'object' && !Array.isArray(v) ? { ...v } : {};
    return seen;
  };
  const one = (me, row, s) => {
    const max = Number(s[row?.id]) || 0;
    if (!revAcceptable(row?.rev, max)) return { id: row?.id, text: '', locked: true, rollback: true, pinned: !!row?.pinned, rev: row?.rev, createdAt: row?.createdAt, updatedAt: row?.updatedAt };
    const out = openKept(me, row, kept);
    let grew = false;
    if (!out.locked && row.rev > max) { s[row.id] = row.rev; grew = true; }
    return { out, grew };
  };
  const save = () => { try { write(seen); } catch {} };
  return {
    /** 줄 하나 → 화면 값 */
    open(me, row) {
      const s = load();
      const r = one(me, row, s);
      if (r.grew) save();
      return r.out ?? r;
    },
    /** 여러 줄(목록) → 화면 값들(기억은 한 번만 씀) */
    openAll(me, rows = []) {
      const s = load();
      let grew = false;
      const out = (rows || []).map((row) => { const r = one(me, row, s); grew ||= !!r.grew; return r.out ?? r; });
      if (grew) save();
      if (kept?.size > out.length) { const here = new Set(out.map((m) => m.id)); for (const id of kept.keys()) if (!here.has(id)) kept.delete(id); } // 지운 메모
      return out;
    },
  };
}

/** 보이는 차례: 고정한 것 먼저, 그 안에서 새로 쓴 것부터(같은 때면 번호로) */
export function sortMemos(list = []) {
  return [...(list || [])].sort((a, b) => (Number(!!b.pinned) - Number(!!a.pinned)) || String(b.createdAt).localeCompare(String(a.createdAt)) || String(a.id).localeCompare(String(b.id)));
}

/** 서버 요청 몸통들(Mac 메인과 폰이 같은 모양으로 보내요) */
export const memoAddBody = (me, text, { pinned = false, id = newMemoId(), day = '' } = {}) => {
  const t = memoText(text);
  if (!t) throw fail('empty', 'core.memo.empty');
  return { id, sealed: sealMemo(me, id, 1, t, day), pinned: !!pinned };
};
export const memoEditBody = (me, memo, text, day = memo.day) => {
  const t = memoText(text);
  if (!t) throw fail('empty', 'core.memo.emptyEdit');
  return { baseRev: memo.rev, sealed: sealMemo(me, memo.id, memo.rev + 1, t, day) };
};
