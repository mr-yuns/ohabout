// 홈 대시보드(막대의 홈, 2026-12-03 사용자 결정)의 순수 계산. Mac(components/HomeBoard.jsx)과 폰(mobile/src/ui/Home.jsx)이 같은 규칙을 써요.
// 홈은 둘째 칸 목록 없이 오른쪽 화면 전체에 섹션으로 보여요.
// 줄: 내 메모(한 줄 전체) / 안 읽은 것 · 채널 · 다이렉트 메시지 · 에이전트(같은 너비 네 칸, 좁으면 두 칸·한 칸) /
// 서비스 봇(한 줄 전체, 내 확인 필요 → 진행 중·기다리는 중 · 다가오는 예정 · 최근 결과, lib/serviceBots.js).
// 채널·다이렉트 메시지는 최근 BOARD_MAX 개, 에이전트는 손이 가야 할 것을 먼저 두고 최근 것으로 BOARD_MAX 개까지 채워요.
// 시험: test/homeBoard.test.mjs
import { plainPreview } from '../../core/notificationPreview.mjs';
import { systemText } from '../../core/systemText.mjs';
import { countsUnread } from '../../electron/notifyRules.mjs';
import { isGone, lockedText } from './locked.js';

/** 첫 로그인 안내: 연결 확인(window.room.checkAi 결과)이 끝났고 연결한 에이전트가 하나도 없을 때만(확인 전에는 깜빡이지 않게 false) */
export const needsAgentConnect = (check) => !!check && !Object.values(check).some((s) => s?.connected);

/** 섹션마다 보이는 줄 수: 폰은 한 줄로 길게 내려가 5개(+ 더 보기), Mac 카드는 20개까지 카드 안에서 스크롤(2026-12-03 사용자 결정) */
export const BOARD_MAX = 5;
export const BOARD_SHOWN = 20;

/** 방의 마지막 시각(최근순 정렬과 같은 값) */
export const roomWhen = (r) => r?.last?.createdAt || r?.activeAt || r?.updatedAt || '';

/** 홈의 '안 읽은' 방: 알림을 켠 채 안 읽은 글이 있거나 내 판정을 기다리는 방(막대 배지·예전 홈의 안 읽은 것과 같은 규칙) */
export const roomNeedsLook = (r) => (countsUnread(r) && (r.unread || 0) > 0) || (r.openRequests || 0) > 0;

const joinedRooms = (rooms) => (rooms || []).filter((r) => r && r.joined && !r.archived);
const newestFirst = (a, b) => String(roomWhen(b)).localeCompare(String(roomWhen(a)));

/** '안 읽은 것' 카드: 채널·다이렉트 메시지를 가리지 않고 안 읽은 방(예전 둘째 칸 홈의 안 읽은 것과 같은 방), 최근 것부터. 수는 자르지 않아요(카드 안에서 스크롤). */
export function boardUnread(rooms = []) {
  return joinedRooms(rooms).filter(roomNeedsLook).sort(newestFirst);
}

/** '채널'·'다이렉트 메시지' 카드: 그 종류에서 가장 최근의 max 개(안 읽은 수는 줄의 배지로). kind: 'channel' | 'dm' */
export function boardRecent(rooms = [], kind = 'channel', max = BOARD_MAX) {
  return joinedRooms(rooms).filter((r) => (kind === 'dm' ? !!r.dm : !r.dm)).sort(newestFirst).slice(0, Math.max(0, max));
}

/** 줄의 마지막 글 한 줄(폰 대화 목록 줄과 같은 정리): 채널은 "글쓴이: 내용", 다이렉트 메시지는 내용만 */
export function roomPreview(r) {
  const last = r?.last;
  if (!last || isGone(last)) return r?.description || '아직 메시지가 없어요.';
  if (last.locked) return lockedText(last);
  if (last.kind === 'system') { const line = systemText(last); return `${line.who && last.authorName ? `${last.authorName} 님이 ` : ''}${line.text}`; }
  const who = !r.dm && last.authorName ? `${last.authorBotAlias || last.authorName}: ` : '';
  const body = plainPreview(String(last.body || '')).replace(/\s+/g, ' ').trim();
  return `${who}${body || '첨부'}`;
}

/**
 * 에이전트 섹션의 작업: 손이 가야 할 것(답을 기다림·실패·새 답이 와 읽지 않음)을 먼저, 그다음 최근에 쓴 작업으로 max 개까지.
 * 보관한 작업은 빼요. 같은 무리 안에서는 최근 것부터.
 * rows: 작업 목록 줄({ key, at, archived, unreadReply|unread, busy }) · waiting: Map(작업 키 → 기다리는 까닭) · failed: { 작업 키: 까닭 }
 * → [{ row, need: 'wait' | 'failed' | 'unread' | '' }]
 */
export function boardAgents(rows = [], { waiting = new Map(), failed = {}, max = BOARD_MAX } = {}) {
  const need = (r) => (waiting?.has?.(r.key) ? 'wait' : failed?.[r.key] ? 'failed' : r.unreadReply || r.unread ? 'unread' : '');
  const list = (rows || []).filter((r) => r && r.key && !r.archived).sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));
  const marked = list.map((row) => ({ row, need: need(row) }));
  return [...marked.filter((x) => x.need), ...marked.filter((x) => !x.need)].slice(0, Math.max(0, max));
}
