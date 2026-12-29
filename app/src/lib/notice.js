// 방 상단 공지: 방에 고정된 글(서버 pins) 가운데 보일 것을 고르고, 접어 둔 기록과 새 공지를 견줍니다.
import { isGone, lockedText } from './locked.js';
import { plainPreview } from '../../electron/plainText.mjs';
import { authorLabelIn } from '../../core/botName.mjs';
import { t as tNow } from '../../core/i18n/index.mjs';
import { renderL10n } from '../../core/l10n.mjs';

/** 공지로 보일 글 목록: 이 Mac 에 없는 글과 아직 열리지 않은 글(열리면 저절로 나옴)은 건너뛰고, 가장 최근에 고정한 글이 맨 앞. */
export function noticeList(pins) {
  return (pins || []).filter((p) => !isGone(p) && (p.locked !== 'waiting' || p.deleted))
    .sort((a, b) => pinnedTime(b) - pinnedTime(a) || (Number(b.messageId) || 0) - (Number(a.messageId) || 0));
}

// 서버의 새 응답은 ISO 시각, 오래된 보관소와 시험 데이터는 숫자 시각을 사용할 수 있습니다.
// 파싱할 수 없는 값은 0으로 두고 메시지 번호를 두 번째 기준으로 사용합니다.
export function pinnedTime(value) {
  const raw = value?.pinnedAt;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string') {
    const numeric = Number(raw);
    if (Number.isFinite(numeric)) return numeric;
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

/** 펼쳐 보는 글: 고른 것이 아직 목록에 있으면 그것, 아니면 가장 최근 공지. */
export function pickNotice(list, selectedId) {
  return list.find((p) => p.messageId === selectedId) || list[0] || null;
}

/** 공지 줄에 보일 첫 줄(Markdown 기호는 걷어 냄). 잠긴 글은 기존의 잠금 문구. */
export function noticeLine(p) {
  if (!p) return '';
  const locked = lockedText(p);
  if (locked) return locked;
  // 번역 칸이 있는 글은 보는 사람 언어로(core/l10n.mjs). 글이 바뀌지 않으면 지금처럼 한 줄 미리보기(body)에서 찾아요.
  const shown = renderL10n({ text: p.full, l10n: p.l10n }, tNow);
  const first = String((shown !== (p.full ?? '') ? shown : p.body) || p.title || '').split('\n').find((l) => plainPreview(l).trim());
  return plainPreview(first || '').trim();
}

/** 고정한 사람·글쓴이 표시. 같은 사람이면 한 번만. people: 그 방의 구성원 줄(배열이나 Map, 봇 글의 이름을 대화와 같게) */
export function noticeWho(p, people = null) {
  if (!p) return '';
  const author = authorLabelIn(p, people, tNow); // 서비스 봇 글은 봇 이름(svcName), 사람의 봇 글은 별칭이나 "○○님의 봇"
  return p.pinnedByName && p.pinnedByName !== p.authorName ? tNow('misc.notice.pinnedBy', { author, name: p.pinnedByName }) : author;
}

// 이번 실행에서 접은 기록: 공지 번호 → 기준 시각. 접은 뒤 그 공지를 내려도 기준을 잃지 않게 기억합니다.
const foldRefs = new Map();

/**
 * 접어 둔 기록이 지금도 맞는지. 접은 뒤에 새로 고정된 공지가 있을 때만 false 라서 다시 펼쳐 보입니다.
 * 최근 공지를 내리기만 한 것(남은 공지가 모두 접을 때보다 먼저 고정됨)은 접힌 채로 둡니다.
 * folded: loadFolded 가 돌려준 기록({ id, at }) 또는 방금 접은 공지 번호(예전 저장 형식도 번호)
 * 기준 시각: 접은 공지의 고정 시각(서버 시각). 그 공지가 목록에 없으면 이번 실행에서 기억한 값, 그것도 없으면 접은 시각(at).
 */
export function isNoticeFolded(list, folded) {
  if (!list.length || folded == null) return false;
  const id = typeof folded === 'object' ? Number(folded.id) : Number(folded);
  if (!Number.isFinite(id)) return false;
  const top = list.find((p) => p.messageId === id);
  if (top && pinnedTime(top)) foldRefs.set(id, pinnedTime(top));
  const ref = foldRefs.get(id) ?? (typeof folded === 'object' && Number.isFinite(folded.at) ? folded.at : null);
  // 기준을 모르는 예전 기록: 접은 공지가 그대로 가장 최근일 때만 접힘(예전과 같음).
  if (ref == null) return list[0].messageId === id;
  return list.every((p) => p.messageId === id || pinnedTime(p) <= ref);
}

// 공지 줄이 닫힌 채널 머리와 읽기 전용 미리보기는 같은 칩을 그려요.
export function noticeChipFor(list, folded, open = false) {
  return list.length && !open ? { unseen: !isNoticeFolded(list, folded) } : null;
}

export const noticeKey = (scope) => `notice:${scope}`;
const defaultStore = () => { try { return globalThis.localStorage || null; } catch { return null; } };

// 저장 형식: {"id":공지 번호,"at":접은 시각}. 예전 형식(공지 번호만)도 읽습니다(번호로 돌려줌).
export function loadFolded(scope, store = defaultStore()) {
  try {
    const v = store?.getItem(noticeKey(scope));
    if (!v) return null;
    if (v.startsWith('{')) {
      const o = JSON.parse(v);
      return Number.isFinite(o?.id) ? { id: o.id, at: Number.isFinite(o.at) ? o.at : null } : null;
    }
    return Number.isFinite(Number(v)) ? Number(v) : null;
  } catch { return null; }
}
export function saveFolded(scope, messageId, store = defaultStore(), now = Date.now()) {
  try {
    if (messageId == null) store?.removeItem(noticeKey(scope));
    else store?.setItem(noticeKey(scope), JSON.stringify({ id: Number(messageId), at: now }));
  } catch { /* 저장 못 해도 이번에만 접힘 */ }
}
