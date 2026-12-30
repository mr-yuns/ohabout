// 사람 목록(왼쪽 두 번째 칸)과 이름·아바타 누르기 규칙의 순수 함수. 시험: test/people.test.mjs
import { compareNames } from './format.js';
import { t } from '../../core/i18n/index.mjs';

/** 서버가 사람 목록을 한 번에 주는 수의 상한(GET /api/users limit, 서버 LIM.usersListMax). 이만큼 받았으면 더 있을 수 있어 검색어로 서버에서 다시 찾아 합쳐요. */
export const PEOPLE_LIST_MAX = 500;

/** 한 번 누르기와 두 번 누르기를 가르는 시간(ms): 이 안에 한 번 더 누르면 두 번 누르기입니다. */
export const CLICK_GAP = 220;

/**
 * 한 번 누르면 gap 뒤에 onSingle, 그 안에 또 누르면 onSingle 은 취소하고 onDouble 을 부릅니다.
 * 키마다(예: 사람 번호) 따로 셉니다. cancel() 은 기다리는 한 번 누르기를 버립니다(화면이 사라질 때).
 * @param {{ onSingle: (key:any)=>void, onDouble: (key:any)=>void, gap?: number, setT?: Function, clearT?: Function }} o
 */
export function createClickGate({ onSingle, onDouble, gap = CLICK_GAP, setT = setTimeout, clearT = clearTimeout }) {
  const waiting = new Map();
  return {
    click(key) {
      if (waiting.has(key)) {
        clearT(waiting.get(key));
        waiting.delete(key);
        onDouble(key);
        return;
      }
      waiting.set(key, setT(() => { waiting.delete(key); onSingle(key); }, gap));
    },
    cancel() { for (const t of waiting.values()) clearT(t); waiting.clear(); },
  };
}

/** 사람 순서: 나 먼저, 나머지는 가나다순 */
export function sortPeople(users, meId) {
  return [...(users || [])].sort((a, b) => (a.id === meId ? -1 : b.id === meId ? 1 : compareNames(a.name || '', b.name || '')));
}

/** 이름·직함·메일에 검색어(대소문자 무시)가 들어 있는 사람만. 검색어가 비면 모두. found: 그 검색어로 서버가 찾은 사람 번호(이메일이 비공개인 사람은 주소를 쳐도 받은 정보로는 가릴 수 없어요). */
export function filterPeople(users, query = '', found = null) {
  const key = String(query).trim().toLowerCase();
  if (!key) return users || [];
  return (users || []).filter((u) => found?.has(u.id) || [u.name, u.title, u.email].some((v) => typeof v === 'string' && v.toLowerCase().includes(key)));
}

/** 사람 고르는 창의 순서: 즐겨찾기(가나다) 먼저, 나머지(가나다). 나(meId)는 뺍니다. */
export function splitFavorites(users, favorites = [], meId = null) {
  const fav = new Set(favorites);
  const rows = sortPeople((users || []).filter((u) => u.id !== meId), null);
  return { favorites: rows.filter((u) => fav.has(u.id)), others: rows.filter((u) => !fav.has(u.id)) };
}

/** 목록에서 고른 줄을 위·아래로 옮깁니다(끝에서 멈춤). 고른 것이 없으면 아래는 첫 줄, 위는 마지막 줄. */
export function moveActive(ids, current, step) {
  if (!ids.length) return null;
  const i = ids.indexOf(current);
  if (i < 0) return step > 0 ? ids[0] : ids[ids.length - 1];
  return ids[Math.max(0, Math.min(ids.length - 1, i + step))];
}

/** 그룹 대화 이름을 비워 두었을 때 쓸 이름: 고른 사람 이름을 ", " 로 이어 max 자까지(넘으면 …) */
export function groupDefaultName(names, max = 40) {
  const text = (names || []).filter(Boolean).join(', ');
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** 줄 둘째 칸(시안 dlg.newRoom): 직함 · (사용 중지 / 접속 중 / 이메일). 모두 없으면 접속 중/자리 비움 */
export function peopleSub(u, isOnline) {
  const parts = [u.title, u.disabled ? t('room.people.disabled') : isOnline ? t('room.presence.online') : u.email].filter(Boolean);
  return parts.length ? parts.join(' · ') : isOnline ? t('room.presence.online') : t('room.people.away');
}

/** 즐겨찾기 켜고 끄기(새 배열) */
export const toggleFavorite = (list, id) => (list.includes(id) ? list.filter((n) => n !== id) : [...list, id]);
