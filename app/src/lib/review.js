// 변경 사항 창(components/ReviewPane.jsx)의 순수 계산과 이 창의 작은 상태(열림·줄 의견).
// - 열림: 범위(세션 키·채널 번호)마다 하나. 바뀐 파일 카드의 [검토]·작업 정보의 변경 사항·⌘⌥B 가 같은 길(openReviewPane·toggleReviewPane)로 엽니다.
// - 줄 의견과 쓰는 중인 글: 보내거나 지우기 전까지 범위마다 기억합니다. 창을 닫아도, 앱을 다시 켜도 남아요(입력칸 초안과 같은 draft: 자리라 로그아웃하면 지워짐).
// - 보낼 글: 의견들을 평범한 글 한 덩어리로(모든 플랫폼이 같은 글을 받음). 시험: test/reviewPane.test.mjs
import { useEffect, useState, useSyncExternalStore } from 'react';
import { changedFiles } from './aiParts.js';

export const REVIEW_SHORTCUT = '⌘⌥B';
export const REVIEW_SCOPES = ['uncommitted', 'staged', 'turn', 'branch'];
// 범위마다 할 수 있는 일(메인의 gitReview.mjs ALLOWED 와 같음): 기준 브랜치와 비교는 보기만, 스테이징됨은 스테이지 취소만
export const REVIEW_CAN = {
  uncommitted: { stage: true, unstage: true, revert: true },
  turn: { stage: true, unstage: true, revert: true },
  staged: { stage: false, unstage: true, revert: false },
  branch: { stage: false, unstage: false, revert: false },
};
export const REVIEW_W = { min: 360, def: 520, max: 960 };
const WIDTH_KEY = 'review.paneWidth';

/** 창 너비(이 Mac 에 기억) */
export function readReviewWidth(storage) {
  const n = Number(storage?.getItem?.(WIDTH_KEY));
  return Number.isFinite(n) && n >= REVIEW_W.min && n <= REVIEW_W.max ? n : REVIEW_W.def;
}
export function writeReviewWidth(storage, w) {
  try { storage?.setItem?.(WIDTH_KEY, String(Math.round(w))); } catch {}
}
export const clampReviewWidth = (w) => Math.max(REVIEW_W.min, Math.min(REVIEW_W.max, Math.round(w)));

/**
 * 이번 차례에 바뀐 파일: 마지막 차례(기록의 마지막 답, 지금 쓰는 중이면 그 진행)의 고친 파일 조각과 폴더 견줌(changed).
 * → [{ key, path(절대 경로일 수 있음), file(보이는 이름), added, removed, created, diff }]
 */
export function turnFiles(entries, live = null) {
  if (live?.parts?.length) {
    const c = changedFiles(live.parts, live.changed || []);
    if (c.files.length) return c.files.map(shownTurn);
  }
  for (let i = (entries?.length || 0) - 1; i >= 0; i--) {
    const e = entries[i];
    if (e?.type === 'me' && !e.compact) break; // 마지막 내 말 뒤의 답만(그 앞 차례는 이번 차례가 아님). 대화 요약본은 차례의 경계가 아님
    if (e?.type !== 'ai') continue;
    const c = changedFiles(e.parts || [], e.changed || []);
    if (c.files.length) return c.files.map(shownTurn);
  }
  return [];
}
/** git 이 아닌 폴더를 고르면 보이는 이번 차례의 파일: 폴더가 여럿이면 그 폴더 안의 것만(어느 폴더에도 없으면 첫 폴더, 작업 폴더의 것) */
export function turnInFolder(files, folders, at) {
  if ((folders?.length || 0) < 2) return files;
  const roots = folders.map((f) => `${String(f.path || '').replace(/\/+$/, '')}/`);
  const owner = (p) => roots.reduce((best, root, i) => (root.length > 1 && String(p || '').startsWith(root) && (best < 0 || root.length > roots[best].length) ? i : best), -1);
  return files.filter((f) => Math.max(0, owner(f.path)) === at);
}
const shownTurn = (f) => ({ key: f.key, path: f.path || '', ...(f.from ? { from: f.from } : {}), file: f.file, added: f.added, removed: f.removed, created: f.created, diff: f.diff });

/**
 * J·K 로 바뀐 파일을 옮겨도 되는 자리인지(순수 함수): 창 안과 그 창을 연 대화([변경 보기]를 누르면 초점이 그 단추에 남아요).
 * 글 칸과 글자로 고르는 메뉴·목록, 나눈 화면의 다른 칸에서는 아니에요. box: 바뀐 파일 창
 */
export const stepsFiles = (target, box) => !!box && !target?.closest?.('input, textarea, select, [contenteditable="true"], [role="menu"], [role="listbox"]') && (target === globalThis.document?.body || !!(box.parentElement || box).contains(target));

/** 파일 경로를 폴더·이름으로(목록 줄: 이름은 진하게, 폴더는 흐리게) */
export function splitPath(path) {
  const s = String(path || '');
  const i = s.lastIndexOf('/');
  return i < 0 ? { dir: '', name: s } : { dir: s.slice(0, i + 1), name: s.slice(i + 1) };
}

/** 바뀐 파일 줄 → 여는 데 쓸 자리 { file: 이름, path: 폴더 안 경로('' 모름), root: 몇째 폴더 } */
export const fileAt = (f) => ({ file: f?.file || f?.path || '', path: f?.path || '', root: f?.root || 0 });

/**
 * 누른 파일을 바뀐 파일 목록에서 찾아요(순수). 경로를 알면 그 경로만(이름이 같은 다른 폴더의 파일은 열지 않음).
 * 경로를 모르면(옛 Mac) 이름으로 찾고, 같은 이름이 둘 이상이면 고르게 그 줄들을 돌려줘요.
 * → { hit } | { same: 줄들 } | {}
 */
export function findChanged(files, { file = '', path = '' } = {}) {
  const list = files || [];
  if (path) { const hit = list.find((f) => f.path === path || f.old === path); return hit ? { hit } : {}; }
  const name = splitPath(file).name;
  const same = list.filter((f) => f.path === file || splitPath(f.path).name === name);
  return same.length > 1 ? { same } : same.length ? { hit: same[0] } : {};
}

// 바뀐 파일 창은 안쪽 스크롤 없이 다 보여요. 아주 긴 파일만 앞부분을 보이고 [더 보기]로 이어요(처음 줄 수 · 조금 넘는 것은 그냥 다 · 한 번에 더)
export const ROWS_FIRST = 300;
export const ROWS_SLACK = 100;
export const ROWS_STEP = 1000;
/** 파일 하나에서 그릴 줄 수. need: 의견이 달린 마지막 줄의 자리(그 줄은 접지 않아요) */
export function rowsToShow(total, asked = ROWS_FIRST, need = 0) {
  const n = Math.max(asked, need);
  return total - n <= ROWS_SLACK ? total : n;
}
/** 묶음마다 그릴 줄 수: 앞에서부터 limit 줄까지 */
export function splitRows(counts, limit) {
  let left = limit;
  return counts.map((n) => { const k = Math.min(n, left); left -= k; return k; });
}

/**
 * el 을 target() 자리까지 미끄러뜨려요. 자리는 화면마다 다시 재요(가는 동안 줄이 실제로 그려지며 높이가 바뀜). 다 온 뒤에도 몇 화면은 더 맞춰요.
 * ms 0: 바로(움직임 줄이기). → 멈추는 함수(손으로 굴리면 놓아줌)
 */
export function glideTo(el, target, { ms = 200, raf = requestAnimationFrame, clock = () => performance.now(), onEnd = null } = {}) {
  const to = () => Math.max(0, Math.min(target(), el.scrollHeight - el.clientHeight));
  const from = el.scrollTop, start = clock();
  let rest = 4;
  let off = false;
  if (!ms) el.scrollTop = to();
  const step = (now) => {
    if (off) return;
    const p = ms ? Math.min(1, Math.max(0, now - start) / ms) : 1;
    el.scrollTop = p < 1 ? from + (to() - from) * (1 - (1 - p) ** 3) : to();
    if (p < 1 || (rest -= 1) > 0) raf(step); else onEnd?.();
  };
  raf(step);
  return () => { off = true; };
}

/** 동작·diff 가 없는 항목(하위 저장소·묶인 폴더·이름을 읽을 수 없는 파일) */
export const inertFile = (f) => !!(f?.nested || f?.dir || f?.unreadable);
/** 묶음 하나를 DiffText 가 읽는 글로(머리 줄 + 본문) */
/**
 * 목록을 읽은 뒤 펼쳐 둘 파일. 같은 범위를 다시 읽으면 사람이 고른 그대로, 처음 연 범위는 파일이 적으면 모두, 다녀온 범위는 떠날 때 펼쳐 둔 그대로예요.
 * 범위에 들어올 때는 쓰던 의견이 있는 파일도 펼쳐요(접힌 채면 쓰던 글이 사라진 것처럼 보여요).
 * all: 목록의 파일 키, open: 지금 펼친 것, before: 이 범위를 떠날 때 펼쳐 둔 것(없으면 처음), entered: 다른 범위에서 옴, first: 처음 연 범위
 */
export function filesToOpen({ all, open, before = null, entered = false, first = false, drafts = [], few = 0 }) {
  if (first && all.length <= few) return new Set(all);
  const has = new Set(all);
  const want = new Set([...(entered && before ? before : open), ...(entered || first ? drafts : [])].filter((k) => has.has(k)));
  if (first && !want.size && all.length) want.add(all[0]); // 파일이 많아 모두 접히면 첫 파일 하나는 펼쳐 둬요
  return want;
}
export const hunkText = (h) => [h.header, ...(h.lines || [])].join('\n');

/**
 * 파일 줄의 동작을 보여 줄 차례대로(스테이지 · 스테이지 취소 · 되돌리기 · 열기). 좁은 칸에서는 첫 것만 보이고 나머지는 ⋯ 메뉴로 들어가요.
 * @returns {('stage'|'unstage'|'revert'|'open')[]}
 */
export function fileActions(f, can, canOpen) {
  const out = [];
  if (inertFile(f)) return out; // 보기만 하는 항목은 동작 없음
  if (can.stage && f.unstaged) out.push('stage');
  if (can.unstage && f.staged) out.push('unstage');
  if (can.revert) out.push('revert');
  if (canOpen && f.status !== 'deleted') out.push('open');
  return out;
}

// 확인 창의 파일 이름: 위 폴더 한 단계까지, 길면 줄여요(electron/dialogText.mjs fileShown 과 같음)
const shownName = (path) => {
  const clean = (v) => String(v || '').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
  return clean(String(path || '').split('/').filter(Boolean).slice(-2).join('/')) || clean(path);
};
/**
 * 폰의 되돌리기 확인(Mac 확인 창 electron/dialogText.mjs reviewRevertText 와 같은 글).
 * ask: 원격 review.act 가 돌려준 물음 { kind: 'file'|'hunk'|'all', name?, n?, away(휴지통으로 가는 이름들), awayN?(다 싣지 못했을 때 모두의 수) }
 * → { title(질문), note('되돌릴 수 없어요.'), trash(휴지통으로 옮기는 것이 있으면 그 한 줄), confirm(단추) }
 */
export function revertAskText(ask, t) {
  const title = ask?.kind === 'all' ? t('desktop.dialog.review.all', { n: Number(ask.n) || 0 }) : t(ask?.kind === 'hunk' ? 'desktop.dialog.review.hunk' : 'desktop.dialog.review.file', { name: shownName(ask?.name) });
  const away = Array.isArray(ask?.away) ? ask.away : [];
  const n = Math.max(away.length, Number(ask?.awayN) || 0);
  const names = !away.length ? '' : n > 1 ? t('desktop.dialog.review.more', { name: shownName(away[0]), n: n - 1 }) : shownName(away[0]);
  return { title, note: t('desktop.dialog.review.cant'), trash: names ? t('desktop.dialog.review.trash', { name: names }) : '', confirm: t('desktop.dialog.review.approve') };
}

/** 파일 상태 표시(새 파일·삭제됨·이름 바뀜·바이너리) 키. 하위 저장소·묶인 폴더·이름을 읽을 수 없는 파일은 그 표시 하나(보기만) */
export function fileBadges(f) {
  const out = [];
  if (f.status === 'untracked' || f.status === 'added') out.push('added');
  if (f.status === 'deleted') out.push('deleted');
  if (f.status === 'renamed') out.push('renamed');
  if (f.binary) out.push('binary');
  if (f.nested) return ['nested'];
  if (f.dir) return ['dir'];
  if (f.unreadable) return ['unreadable'];
  return out;
}

/**
 * 줄 의견들 → AI 에게 보낼 글 한 덩어리(평범한 글). 폴더가 여럿이면 경로 앞에 폴더 이름을 붙입니다.
 * 지운 줄(side 'old')은 옛 줄 번호에 "(지운 줄)"을 붙여요. 의견 안의 줄바꿈은 한 칸으로.
 */
export function reviewRequestText(comments, t, { folders = 1 } = {}) {
  const items = (comments || []).map((c) => t(c.side === 'old' ? 'review.send.itemOld' : 'review.send.item', {
    path: folders > 1 && c.folderName ? `${c.folderName}/${c.path}` : c.path,
    line: c.from && c.from < c.line ? `${c.from}-${c.line}` : c.line,
    text: String(c.text || '').replace(/(?<!\s)\s*\n\s*/g, ' ').trim(),
  }));
  return [t('review.send.intro'), ...items].join('\n');
}

// ---------- 줄 의견과 쓰는 중인 글(범위마다)
const commentsBy = new Map(); // 범위 키 → 단 의견 [{ id, folder, folderName, path, line, side, text }]
const draftsBy = new Map(); // 범위 키 → 쓰는 중인 글(줄마다 하나, id 없음)
const storeOf = new Map(); // 범위 키 → 저장 자리({ storage, at })
const commentSubs = new Set();
const EMPTY = Object.freeze([]);
export const reviewLineKey = (c) => `${c.folder}:${c.path}:${c.side}:${c.line}`;
function save(key) {
  const at = storeOf.get(key);
  if (!at) return;
  const comments = commentsBy.get(key) || EMPTY;
  const drafts = (draftsBy.get(key) || EMPTY).filter((d) => d.text?.trim()); // 아직 쓰지 않은 빈 칸은 남기지 않음
  try { if (comments.length || drafts.length) at.storage.setItem(at.name, JSON.stringify({ comments, drafts })); else at.storage.removeItem(at.name); } catch {}
}
const changed = (key) => { save(key); for (const fn of commentSubs) fn(); };
const put = (map, key, list) => { if (list?.length) map.set(key, list); else map.delete(key); };
const validNote = (c) => !!c && typeof c === 'object' && typeof c.path === 'string' && Number.isSafeInteger(c.line) && Number.isSafeInteger(c.folder) && ['old', 'new'].includes(c.side) && typeof c.text === 'string';
/**
 * 이 범위의 의견을 둘 자리를 정하고, 처음이면 남아 있던 것을 읽어요(창을 그리기 전에). name: 그 범위 입력칸 초안 키 + ':review'.
 * 자리가 바뀌면(다른 계정으로 로그인) 메모리의 것을 버리고 그 자리의 것을 읽어요.
 */
export function keepReview(key, name, storage = globalThis.localStorage) {
  if (!name || !storage || storeOf.get(key)?.name === name) return;
  const first = !storeOf.has(key);
  storeOf.set(key, { name, storage });
  if (first && (commentsBy.has(key) || draftsBy.has(key))) return save(key);
  let saved = null;
  try { saved = JSON.parse(storage.getItem(name) || 'null'); } catch {}
  put(commentsBy, key, (Array.isArray(saved?.comments) ? saved.comments : []).filter((c) => validNote(c) && c.id));
  put(draftsBy, key, (Array.isArray(saved?.drafts) ? saved.drafts : []).filter(validNote));
}
/** 로그아웃: 메모리의 의견을 비워요(저장한 것은 draft: 초안과 함께 지워지거나, 로그인 만료면 남아 다시 읽힘). */
export function clearReviewNotes() {
  commentsBy.clear(); draftsBy.clear(); storeOf.clear();
  for (const fn of commentSubs) fn();
}
export const reviewComments = (key) => commentsBy.get(key) || EMPTY;
export function setReviewComments(key, list) {
  put(commentsBy, key, list);
  changed(key);
}
export function addReviewComment(key, comment) {
  setReviewComments(key, [...reviewComments(key), { id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, ...comment }]);
}
export const removeReviewComment = (key, id) => setReviewComments(key, reviewComments(key).filter((c) => c.id !== id));
export const reviewDrafts = (key) => draftsBy.get(key) || EMPTY;
/** 줄에 쓰기 시작: 이미 쓰던 줄이면 그대로, 아직 아무것도 쓰지 않은 다른 칸은 닫고(글이 있는 칸은 남김) 새 칸을 열어요. */
export function openReviewDraft(key, line) {
  const at = reviewLineKey(line);
  const list = reviewDrafts(key).filter((d) => d.text?.trim() || reviewLineKey(d) === at);
  put(draftsBy, key, list.some((d) => reviewLineKey(d) === at) ? list : [...list, { ...line, text: '' }]);
  changed(key);
}
/** 쓰는 글자마다: 저장만 하고 화면에 알리지 않아요(칸이 제 글을 들고 있어 긴 diff 를 다시 그리지 않게). */
export function writeReviewDraft(key, at, text) {
  const d = reviewDrafts(key).find((x) => reviewLineKey(x) === at);
  if (d) { d.text = text; save(key); }
}
export function closeReviewDraft(key, at) {
  put(draftsBy, key, reviewDrafts(key).filter((d) => reviewLineKey(d) !== at));
  changed(key);
}
const subscribe = (fn) => { commentSubs.add(fn); return () => commentSubs.delete(fn); };
export function useReviewComments(key) {
  return useSyncExternalStore(subscribe, () => reviewComments(key), () => reviewComments(key));
}
export function useReviewDrafts(key) {
  return useSyncExternalStore(subscribe, () => reviewDrafts(key), () => reviewDrafts(key));
}
/** 그 줄이 지금 보이는 diff(reviewDiff 의 답)에 있는지: 지운 줄은 옛 번호, 나머지는 새 번호(묶음 머리의 번호부터 셈, DiffText 와 같음) */
export function diffHasLine(diff, side, line) {
  for (const p of diff?.parts || []) for (const h of p.hunks || []) {
    const from = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(h.header || '');
    if (!from) continue;
    let o = Number(from[1]), n = Number(from[2]);
    for (const l of h.lines || []) {
      if (l.startsWith('\\')) continue;
      if (l[0] === '-') { if (side === 'old' && o === line) return true; o += 1; continue; }
      if (side === 'new' && n === line) return true;
      n += 1;
      if (l[0] !== '+') o += 1;
    }
  }
  return false;
}

// ---------- 열림(범위마다 하나, 다른 화면으로 갔다 와도 그대로)
const paneEvents = new EventTarget();
const openBy = new Map(); // 범위 키 → 열 때의 요청 { scope, files?, n }
let seq = 0;
const send = (detail) => paneEvents.dispatchEvent(new CustomEvent('review', { detail }));

/** 열기: req.scope(기본 커밋하지 않은 변경), req.files(이 차례의 파일, [검토] 단추가 그 차례 것을 넘김) */
export function openReviewPane(key, req = {}) {
  if (key === undefined || key === null || key === '') return;
  const value = { scope: REVIEW_SCOPES.includes(req.scope) ? req.scope : 'uncommitted', ...(req.files ? { files: req.files } : {}), n: ++seq };
  openBy.set(key, value);
  send({ key });
}
/** ⌘⌥B: 열려 있으면 닫고, 닫혀 있으면 엽니다. */
export function toggleReviewPane(key) {
  if (key === undefined || key === null || key === '') return;
  if (openBy.has(key)) closeReviewPane(key); else openReviewPane(key);
}
export function closeReviewPane(key) {
  if (!openBy.delete(key)) return;
  send({ key });
}
export const reviewPaneOpen = (key) => openBy.get(key) || null;

/** 그 범위(keys 중 하나)의 창 열림 요청(닫혀 있으면 null)과 닫기. 키가 여럿이면 첫 키로 닫습니다(에이전트 탭의 작업 공간 탭: 탭 키·채널 범위 키). */
export function useReviewPane(...keys) {
  const list = keys.filter((k) => k !== undefined && k !== null && k !== '');
  const read = () => list.map((k) => openBy.get(k)).find(Boolean) || null;
  const [req, setReq] = useState(read);
  const id = list.join('\u0000');
  useEffect(() => {
    setReq(read());
    const fn = (e) => { if (list.includes(e.detail.key)) setReq(read()); };
    paneEvents.addEventListener('review', fn);
    return () => paneEvents.removeEventListener('review', fn);
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  return [req, () => { for (const k of list) closeReviewPane(k); }];
}

/** 다 봤다고 표시할 때 적어 두는 파일의 모습. 줄 수가 같아도 내용이 바뀌면 달라지고(mark: electron/gitReview.mjs withSigs), 담거나 커밋한 것만으로는 달라지지 않아요 */
export const seenMark = (f) => `${f.mark || ''}:${f.added}:${f.removed}`;
