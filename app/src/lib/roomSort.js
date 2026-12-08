// 대화 목록(Sidebar.jsx)의 정렬과 "모두 읽음으로 표시" 범위. 시험: test/roomSort.test.mjs
// 묶음(즐겨찾는 그룹 · 그룹 대화(전체 워크스페이스면 워크스페이스별 묶음) · 다이렉트 메시지)은 그대로 두고 묶음 안에서만 정렬합니다.
import { compareNames } from './format.js';
import { t } from '../../core/i18n/index.mjs';

/** 정렬 선택지. 기본(최근순)은 지금까지의 순서와 같아요: 마지막 메시지 시각(activeAt, 서버·App 의 byRecent 와 같은 규칙). */
export const ROOM_SORTS = [
  { value: 'recent', get label() { return t('nav.sort.recent'); } },
  { value: 'name', get label() { return t('nav.sort.name'); } },
];

// 고른 정렬: 에이전트 목록의 '최근순·에이전트별·폴더별'(Home.jsx 의 memo.historyView)과 같게 이 실행 동안 이 Mac 의 화면에만 둡니다.
let chosen = 'recent';
export const readRoomSort = () => chosen;
export function writeRoomSort(value) {
  if (ROOM_SORTS.some((o) => o.value === value)) chosen = value;
}

const nameKey = (r) => String(r?.dm?.name || r?.title || '');
const NAME_ORDER = { numeric: true, sensitivity: 'base' };

/** 정렬한 새 배열. 'recent' 는 받은 순서 그대로(이미 최근순), 'name' 은 이름(다이렉트 메시지는 상대 이름) 가나다순. */
export function sortRooms(rooms, sort = 'recent') {
  const list = [...(rooms || [])];
  if (sort !== 'name') return list;
  return list.sort((a, b) => compareNames(nameKey(a), nameKey(b), NAME_ORDER) || (a.id - b.id));
}

/**
 * 모두 읽음으로 표시할 대화: 지금 목록에 보이는 대화(고른 워크스페이스·즐겨찾는 그룹·이름 거르기를 반영한 것) 가운데
 * 내가 참여했고 안 읽은 글이 있는 것. 보관한 대화는 목록에 따로 펼쳐 보는 것이라 넣지 않습니다. → 대화 번호들
 */
export function readAllTargets(visible) {
  return (visible || []).filter((r) => r && r.joined && !r.archived && Number(r.unread) > 0).map((r) => r.id);
}

/** 모두 읽음 결과 알림. done: 읽음으로 바꾼 수, failed: 실패한 수, rooms: 고른 방 줄(종류로 이름을 정함: 모두 채널·모두 다이렉트 메시지·섞임) */
export function readAllNote(done, failed = 0, rooms = []) {
  const dm = rooms.filter((r) => r?.dm).length;
  const kind = !rooms.length || (dm && dm < rooms.length) ? 'both' : dm ? 'dm' : 'channel';
  if (!failed) return t('nav.readAll.done', { kind, n: done });
  if (!done) return t('nav.readAll.failed', { kind, n: failed });
  return t('nav.readAll.partial', { kind, done, failed });
}
