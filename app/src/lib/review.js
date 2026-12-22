// 변경 사항 창(components/ReviewPane.jsx)의 순수 계산과 이 창의 작은 상태(열림·줄 의견).
// - 열림: 범위(세션 키·채널 번호)마다 하나. 바뀐 파일 카드의 [검토]·작업 정보의 변경 사항·⌘⌥B 가 같은 길(openReviewPane·toggleReviewPane)로 엽니다.
// - 줄 의견: 보내거나 지우기 전까지 이 창이 켜져 있는 동안 범위마다 기억합니다(창을 닫아도 남음).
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
const shownTurn = (f) => ({ key: f.key, path: f.path || '', file: f.file, added: f.added, removed: f.removed, created: f.created, diff: f.diff });

/** 파일 경로를 폴더·이름으로(목록 줄: 이름은 진하게, 폴더는 흐리게) */
export function splitPath(path) {
  const s = String(path || '');
  const i = s.lastIndexOf('/');
  return i < 0 ? { dir: '', name: s } : { dir: s.slice(0, i + 1), name: s.slice(i + 1) };
}

/** 동작·diff 가 없는 항목(하위 저장소·묶인 폴더·이름을 읽을 수 없는 파일) */
export const inertFile = (f) => !!(f?.nested || f?.dir || f?.unreadable);
/** 묶음 하나를 DiffText 가 읽는 글로(머리 줄 + 본문) */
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
    line: c.line,
    text: String(c.text || '').replace(/\s*\n\s*/g, ' ').trim(),
  }));
  return [t('review.send.intro'), ...items].join('\n');
}

// ---------- 줄 의견(범위마다, 메모리)
const commentsBy = new Map();
const commentSubs = new Set();
const EMPTY = Object.freeze([]);
export const reviewComments = (key) => commentsBy.get(key) || EMPTY;
export function setReviewComments(key, list) {
  if (list?.length) commentsBy.set(key, list); else commentsBy.delete(key);
  for (const fn of commentSubs) fn();
}
export function addReviewComment(key, comment) {
  setReviewComments(key, [...reviewComments(key), { id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, ...comment }]);
}
export const removeReviewComment = (key, id) => setReviewComments(key, reviewComments(key).filter((c) => c.id !== id));
const subscribe = (fn) => { commentSubs.add(fn); return () => commentSubs.delete(fn); };
export function useReviewComments(key) {
  return useSyncExternalStore(subscribe, () => reviewComments(key), () => reviewComments(key));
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
