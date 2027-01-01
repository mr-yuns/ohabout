import { t } from '../../core/i18n/index.mjs';
// 방 메뉴(⋯) 맨 아래의 "나가기" 자리에 무엇을 보일지와 방 삭제 확인 창의 글(시험: test/roomExit.test.mjs).
//   · 1:1 대화: "대화 나가기"(대화는 남고 내 화면의 이전 대화만 지움)
//   · 방의 구성원이 나 혼자: "방 삭제하기"(마지막 구성원은 나갈 수 없어, 나가기 대신 삭제를 보임). 보관된 방도 같습니다.
//   · 구성원이 여럿: "방 나가기"
//   · 들어가지 않은 방: 없음
// info 는 방 목록의 한 줄 { joined, dm, memberCount } 입니다.

/**
 * [보관]/[보관 해제]를 보일지. 방 서버가 실어 준 canArchive 를 씁니다(만든 사람이 워크스페이스를 떠난 채널의 워크스페이스 관리자 포함).
 * 싣지 않는 예전 서버면 만든 사람이나 서버 관리자일 때만 보입니다.
 * @param {{ canArchive?: boolean, createdBy?: number }} row 방 목록의 한 줄(또는 스냅숏 값) @param {{ id: number, isAdmin?: boolean }} user
 */
export const canArchiveRoom = (row, user) => (typeof row?.canArchive === 'boolean' ? row.canArchive : row?.createdBy === user?.id || !!user?.isAdmin);

/** 'leaveDm' | 'deleteRoom' | 'leave' | null */
export function roomExitAction(info) {
  if (!info?.joined) return null;
  if (info.dm) return 'leaveDm';
  return info.memberCount === 1 ? 'deleteRoom' : 'leave';
}

/**
 * 방 삭제 확인 창의 글: 질문 한 줄 + 설명 한 줄.
 * last: "방 나가기"를 눌렀는데 그사이 혼자 남아 방 서버가 거절한 경우(last_member). 나가기가 경고 없이 삭제가 되지 않게 까닭과 삭제 경고를 함께 보이며 다시 묻습니다.
 */
export const deleteRoomAsk = (title, { last = false } = {}) => t('room.delete.ask', { title: title || '', last });

/**
 * 멈추는 것을 모두 한 문장으로(되감기 창과 같은 말). 없으면 ''. stops: Mac 이 센 { jobs, repeats }(orchestrator.stopsIn), unsure: 다 세지 못해 더 있을 수 있음.
 * work: 답하는 중인 차례도 멈춤(true), 여러 작업을 함께 다루면 그 가운데 일하는 중인 수 · held: 줄 선 내 요청이 있음
 */
export const stopsLine = (stops) => {
  const told = stops?.work || stops?.jobs || stops?.repeats ? t('ai.chat.rewindStops', { work: stops.work || 0, jobs: stops.jobs || 0, repeats: stops.repeats || 0 }) : '';
  const cut = !stops?.unsure ? told : told ? `${told} ${t('ai.chat.stopsMore')}` : t('ai.chat.stopsMaybe');
  return [cut, stops?.held ? t('main.aiSession.thereWaitingRequestsTry') : ''].filter(Boolean).join(' ');
};
/** 확인 창의 글에 그 한 줄을 이어요 */
export const withStops = (ask, stops) => [ask, stopsLine(stops)].filter(Boolean).join(' ');

/** 백그라운드 작업이나 되풀이를 멈추게 하는 일들(stopsAsk 의 what). platform·fresh 는 같은 일을 묻는 다른 창과 같은 글을 써요 */
export const STOP_ASKS = ['start', 'note', 'chat', 'handoff', 'retry', 'look', 'materials', 'carry', 'terminal', 'claudeApp', 'move', 'archive', 'disconnect', 'platform', 'fresh'];
const SHARED_ASKS = { platform: ['workspace.switchTools.title', 'workspace.switchTools.switch'], fresh: ['workspace.panel.askNew', 'misc.confirm.start'] };
/**
 * 하려던 일이 백그라운드 작업이나 되풀이를 멈추게 할 때의 물음(Mac 의 확인 창·폰의 시트): 하려던 일의 질문, 끊기는 것 한 줄, 그 일의 단추.
 * p: 질문에 넣을 값(name: 플랫폼 이름, count: 보관할 작업 수). working: 답하는 중인 차례도 멈춤(연결 끊기) → { title, go }
 */
export function stopsAsk(what, stops, { working = false, ...p } = {}) {
  if (!STOP_ASKS.includes(what)) throw new Error(`stopsAsk: ${what}`);
  const [ask, go] = SHARED_ASKS[what] || [`session.before.${what}.ask`, `session.before.${what}.go`];
  return { title: withStops(t(ask, p), { ...stops, work: working }), go: t(go, p) };
}

/** 삭제하려는 사이 다른 구성원이 들어와 방 서버가 거절했을 때(has_members)의 알림 */
export const deleteHasMembers = () => t('room.delete.hasMembers');

/**
 * 구성원이 들어오거나 나갔다는 알림(member.changed)을 받은 방의, 목록 줄에 둘 구성원 수.
 * 방 서버가 수를 실어 주면 그 값을 씁니다(열어 두지 않은 방도 맞음). 싣지 않는 옛 서버면 나간 것은 하나 줄이고,
 * 들어온 것은 새 구성원임이 확실할 때만(known === false: 보고 있는 방의 구성원 목록에 없던 사람) 하나 늘립니다.
 * @param {number} current 지금 목록 줄의 수 @param {{ left?: number, member?: object, memberCount?: number }} data @param {{ known?: boolean|null }} [opts]
 */
export function memberCountAfter(current, data, { known = null } = {}) {
  if (Number.isSafeInteger(data?.memberCount) && data.memberCount >= 0) return data.memberCount;
  const now = Number(current) || 0;
  if (data?.left) return Math.max(0, now - 1);
  if (data?.renamed) return now; // 이미 나간 사람의 이름만 바뀜(구성원 수는 그대로)
  return known === false ? now + 1 : now;
}
