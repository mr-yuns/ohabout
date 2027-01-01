// macOS 알림을 띄울지 정하는 규칙(메인 프로세스가 씁니다).
// - 알림을 꺼 두었거나 방해 금지면 띄우지 않습니다(배지는 따로 셉니다).
// - 알림을 끈 방이라도 나를 부른 글, 나에게 온 질문, 내 판정 요청, 판정 기한(하루 전·지남), 내 차례가 된 단계(turn)는 알립니다.
// - 내가 기다리던 것도 알립니다: 내 질문의 답(answer), 내 판정 요청의 결과(decision), 내 글에 달린 스레드 댓글(thread 이고 own).
//   스레드 알림은 댓글만 단 사람에게도 가므로, 서버가 원글 작성자에게 붙여 준 own 이 있을 때만 끈 방에서 알립니다.
// - 지금 보고 있는 방의 알림은 띄우지 않습니다.
// - 방 알림이 켜져 있으면 일반 새 글(kind 'chat')도 알립니다(내가 쓴 글 제외).
import { messagePreview } from '../core/notificationPreview.mjs';
import { keywordList } from '../core/settings.mjs';
import { svcNameOf } from '../core/botName.mjs';
import { t } from '../core/i18n/index.mjs';

// game_turn: 대화방 게임의 내 차례(design.md 1.4, 방 알림을 꺼도 받음). 방 서버의 PUSH_ALWAYS 와 같아요.
// stage_nominated: 단계 담당자로 지목받음(내 차례·분담 요청처럼 알림을 끈 채널이면 서버가 보내지 않아요).
export const ALWAYS_NOTIFY = ['mention', 'question', 'reply', 'decision_request', 'due', 'answer', 'decision', 'turn', 'assign', 'returned', 'stage_nominated', 'game_turn'];
// 알림 끔(방 알림 방식 'off', 키워드만): 멘션·질문·답장·판정 요청과 스레드 답글도 막습니다. 방 서버 server.js 의 OFF_SILENT 와 같음.
export const OFF_SILENT = ['mention', 'question', 'reply', 'decision_request'];
const always = (m) => ALWAYS_NOTIFY.includes(m.kind) || (m.kind === 'thread' && m.own === true);

// 판정 요청은 같은 방·같은 종류라도 요청 카드가 다르면 별도 알림이어야 합니다.
// 다른 알림 종류는 기존의 사람·방 단위 억제 기준을 유지합니다.
export function notificationKey(m) {
  const scope = m.roomId || m.spaceId || '';
  if (m.kind === 'decision_request' && m.messageId != null) return `${m.kind}:${scope}:message:${m.messageId}`;
  return `${m.kind}:${scope}:${m.from || m.name || ''}`;
}

// 같은 키의 알림이 gapMs 안에 또 왔으면 false, 아니면 시각을 적고 true. seen 은 키 → 마지막 시각(500개를 넘으면 비움).
export function passGap(seen, key, now, gapMs) {
  if (now - (seen.get(key) || 0) < gapMs) return false;
  if (seen.size > 500) seen.clear();
  seen.set(key, now);
  return true;
}

// - 알림 받는 시간(notifyHours) 밖이면 배너·Dock 튀기기를 하지 않습니다(배지·앱 안 표시는 그대로). 시각은 now 로 받습니다(시험용).
// - 키워드 알림: 알림을 끈 방이라도 남이 쓴 일반 새 글의 본문에 내 키워드가 들어 있으면(m.keyword) 알립니다.
export function shouldNotify(m, prefs = {}, { focusedRoom = null, now = new Date() } = {}) {
  // 새 기기 로그인 요청(device_request)은 10분만 기다리고 새 기기 앞에 사람이 서 있어, 승인 요청처럼 알림 받는 시간은 보지 않아요.
  if (prefs.notifications === false || prefs.dnd || m.mine || (m.kind !== 'device_request' && !inNotifyHours(prefs, now))) return false;
  if (m.muteOff && m.muted && (OFF_SILENT.includes(m.kind) || m.kind === 'thread')) return false;
  if (m.muted && !always(m) && !(m.kind === 'chat' && m.keyword)) return false;
  if (focusedRoom && m.roomId === focusedRoom) return false;
  return true;
}

// 내 AI 가 비공개 대화의 답을 다 썼을 때의 macOS 알림: 앱이 뒤에 있을 때만, 알림을 꺼 두었거나 방해 금지면 띄우지 않습니다.
// 내가 부탁한 일의 결과라 알림을 끈 방이어도 알립니다(내 질문의 답 answer 와 같은 규칙).
export function shouldNotifyAiDone(prefs = {}, { appFocused = false, now = new Date() } = {}) {
  return osNotifyAllowed(prefs, now) && !appFocused;
}

// 내 AI 가 띄우는 macOS 알림(승인 요청·초안 확인·작업 흐름의 확인할 것·다시 알림)을 띄울 수 있는 설정인지.
// 설정의 "알림"을 끄거나 방해 금지면 띄우지 않습니다. 승인 요청은 앱 안 카드로 그대로 남아 잃는 것은 없습니다.
// 알림 받는 시간 밖이면 초안 확인·작업 흐름·다시 알림·답 다 씀은 띄우지 않고 일정이 다시 시작될 때 묶어 알립니다.
// 승인 요청(approval)만은 일정을 보지 않습니다. 기한은 없지만 답할 때까지 그 차례가 멈춰 있어, 묶어 알리면 그만큼 일이 늦어지기 때문입니다.
export const osNotifyAllowed = (prefs = {}, now = new Date(), { approval = false } = {}) =>
  prefs.notifications !== false && !prefs.dnd && (approval || inNotifyHours(prefs, now));

// 알림 받는 시간(설정 › 알림): mode 'off'(기본, 늘 받음)·'weekdays'(월~금)·'daily'(매일), start·end 는 'HH:MM'.
export const NOTIFY_HOURS_DEFAULT = { mode: 'off', start: '09:00', end: '18:00' };
const minuteOf = (t) => {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(typeof t === 'string' ? t : '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
/** 저장된 값을 맞춥니다: 모르는 모드·잘못된 시각은 기본값으로. */
export function notifyHoursOf(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    mode: ['off', 'weekdays', 'daily'].includes(r.mode) ? r.mode : NOTIFY_HOURS_DEFAULT.mode,
    start: minuteOf(r.start) == null ? NOTIFY_HOURS_DEFAULT.start : r.start,
    end: minuteOf(r.end) == null ? NOTIFY_HOURS_DEFAULT.end : r.end,
  };
}
/**
 * 지금(now, 이 Mac 의 현지 시각)이 알림 받는 시간 안인지. 끔이면 늘 안입니다.
 * - 구간은 [시작, 끝)입니다. 끝 시각이 되는 순간부터 밖입니다.
 * - 시작 = 끝이면 하루 종일로 봅니다(평일만이면 평일 하루 종일).
 * - 자정을 넘는 구간(예: 22:00~07:00)은 시작한 날의 구간입니다. 평일만이면 금요일 22:00~토요일 07:00 은 안, 일요일 22:00~월요일 07:00 은 밖입니다.
 */
export function inNotifyHours(prefs = {}, now = new Date()) {
  const h = notifyHoursOf(prefs.notifyHours);
  if (h.mode === 'off') return true;
  const start = minuteOf(h.start), end = minuteOf(h.end);
  const t = now.getHours() * 60 + now.getMinutes();
  const day = now.getDay(); // 0 일요일 … 6 토요일
  const open = (d) => h.mode === 'daily' || (d >= 1 && d <= 5);
  if (start === end) return open(day);
  if (start < end) return t >= start && t < end && open(day);
  if (t >= start) return open(day);
  return t < end && open((day + 6) % 7);
}

export { KEYWORD_MAX, KEYWORD_LEN, keywordList } from '../core/settings.mjs';
/** 본문에 든 첫 키워드(대소문자 무시, 낱말 부분 일치). 없으면 빈 글자. 본문은 이 Mac 에서 푼 것만 넘깁니다. */
export function matchKeyword(body, keywords) {
  const text = typeof body === 'string' ? body.toLowerCase() : '';
  if (!text) return '';
  return keywordList(keywords).find((k) => text.includes(k.toLowerCase())) || '';
}

// 내가 쓴 글은 알리지 않습니다(m.mine).
// Dock 아이콘 튀기기: 배너를 띄울 조건과 같고, 설정(dockBounce)에서 끄지 않았을 때만 합니다.
// 앱이 앞에 있어도 다른 방을 보는 중이면 튀깁니다. 앞에 있고 그 방을 보고 있으면 아무것도 하지 않습니다.
export function shouldBounce(m, prefs = {}, ctx = {}) {
  return prefs.dockBounce !== false && !m.mine && shouldNotify(m, prefs, ctx);
}

// 안 읽은 글을 "센다"의 기준 하나: 참여 중이고 보관되지 않았고 알림을 켠 방. 홈·공간 전환기·Dock 배지가 모두 이 기준을 씁니다.
export const countsUnread = (r) => !!(r && r.joined && !r.archived && !r.muted);

// Dock 배지: 알림이 켜진 방의 안 읽은 글 수 합(알림을 끈 방·방해 금지·알림 끄기·배지 끄기면 0).
// 내가 판정할 요청(openRequests)은 알림을 꺼 둔 방이어도 기존처럼 셉니다(방해 금지·배지 끄기일 때는 제외).
export function badgeCount(rooms, prefs = {}) {
  if (!badgeAllowed(prefs)) return 0;
  return rooms.reduce((n, r) => n + (r.joined ? (countsUnread(r) ? r.unread || 0 : 0) + (r.openRequests || 0) : 0), 0);
}

// 배지를 보일 수 있는 설정인지(배지 끄기·방해 금지·알림 끄기면 보이지 않음). badgeCount 와 같은 기준입니다.
export const badgeAllowed = (prefs = {}) => !(prefs.dockBadge === false || prefs.dnd || prefs.notifications === false);

// 봇 글의 보낸이 이름: 별칭이 있으면 별칭, 없으면 "○○님의 봇"(영어는 "Ann's bot"). 문장 하나로 만들어 언어마다 어순·표기를 따릅니다.
const botFrom = (authorName, alias) => (typeof alias === 'string' && alias.trim() ? alias.trim() : (authorName.trim() ? t('desktop.notify.botOf', { name: authorName.trim() }) : t('desktop.notify.botNameless')));

const mentionsUser = (meta, userId) => (meta?.mentions || []).includes(userId) || meta?.mentionAll === true;

/**
 * 실시간 새 글(message.created)을 macOS 알림으로 넘길 값. 알릴 필요가 없으면 null.
 * 화면(src/lib/newMessage.js 가 다시 내보냄)과, 주 창을 닫아 둔 동안의 메인이 같은 규칙을 씁니다.
 * - 내가 참여한 방의 남이 쓴 글만(방 목록에 없으면 알림을 끈 방인지 알 수 없어 알리지 않습니다).
 * - 판정 결과·안내 줄은 제외. 나를 부른 글(이름·전체 언급)과 나에게 온 질문은 서버 알림이 따로 오므로 이중으로 알리지 않습니다.
 * - 아직 열쇠를 받지 못해 못 푼 글(locked)도 알립니다. 내용 없이 누가 썼는지만 보입니다.
 * - keywords(설정의 키워드 알림): 이 Mac 에서 푼 본문 전체에 키워드가 들어 있으면 keyword 를 붙입니다(알림을 끈 방이어도 알리게, shouldNotify).
 *   못 푼 글은 본문이 없어 키워드를 보지 못합니다. 스레드 답글은 지금처럼 여기서 다루지 않습니다.
 */
export function shouldTellMain(data, room, user, keywords = []) {
  if (!data || data.blockedByViewer || !room?.joined || !user) return null;
  if (data.authorId === user.id || ['decision', 'system'].includes(data.kind) || data.threadId) return null;
  const keyword = data.locked ? '' : matchKeyword(String(data.body || ''), keywords);
  const off = !!room.muted && room.mute === 'off';
  // 나를 부른 글·나에게 온 질문과 답글은 서버 알림이 따로 오지만, 알림 끔 방에서는 그 알림이 막히므로 키워드가 맞을 때만 여기서 알립니다.
  if ((data.replyToMe || mentionsUser(data.meta, user.id) || data.targetUserId === user.id) && !(off && keyword)) return null;
  return {
    roomId: room.id,
    // 봇 글이면 봇 이름(새 글 알림에 실린 별칭, 없으면 "○○님의 봇")과 fromBot(알림 글의 조사를 봇 이름에 맞춤)
    // 서비스 봇 글(meta.svcBot)은 봇 이름과 fromSvc(알림·토스트가 "서비스 봇" 꼬리표를 붙임)
    from: svcNameOf(data) || (data.authorIsAi ? botFrom(String(data.authorName || ''), data.authorBotAlias) : String(data.authorName || '')),
    ...(data.authorIsAi ? { fromBot: true } : {}),
    ...(svcNameOf(data) ? { fromSvc: true } : {}),
    roomTitle: String(room.title || ''),
    body: messagePreview(data),
    muted: !!room.muted,
    ...(off ? { muteOff: true } : {}),
    mine: false,
    ...(keyword ? { keyword } : {}),
  };
}

/**
 * 주 창을 닫아 둔 동안 새 글 하나로 Dock 배지가 몇 늘어나는지. 화면이 방 목록의 안 읽은 수·판정 요청 수를 고치는 규칙과
 * badgeCount 를 합친 것입니다: 알림을 켠 방(countsUnread)의 남의 글(판정 결과·안내 줄 제외, 스레드 답글은 내가 따르거나 나를 부른 것만)
 * + 나에게 온 판정 요청(알림을 끈 방이어도). 배지 끄기·방해 금지·알림 끄기면 0.
 */
export function badgeDelta(data, room, userId, prefs = {}) {
  if (!badgeAllowed(prefs) || !data || data.blockedByViewer || !room?.joined || userId == null) return 0;
  // 판정 요청은 내 AI 가 내 이름으로 올린 답에서 생겨 글쓴이도 나입니다. 그래서 글쓴이 검사보다 먼저 셉니다(화면의 openRequests 와 같은 규칙).
  const request = data.kind === 'decision_request' && data.targetUserId === userId ? 1 : 0;
  if (data.authorId === userId) return request;
  if (data.threadId) return countsUnread(room) && ((data.followers || []).includes(userId) || mentionsUser(data.meta, userId)) ? 1 : 0;
  const unread = countsUnread(room) && !['decision', 'system'].includes(data.kind) ? 1 : 0;
  return unread + request;
}

/** 메인이 기억하는 방 상태(참여·알림 끔·보관·이름·다이렉트 메시지인지: 화면 글의 방 종류, core/roomTerms.mjs): 방 목록 응답으로 통째로 바꾸고, room.prefs 이벤트로 그 방만 고칩니다. */
export class RoomStates {
  constructor() { this.rooms = new Map(); }
  replace(list) {
    this.rooms = new Map(RoomStates.rows(list));
  }
  /**
   * 일부 방만 받은 목록(쪽·ids=)은 그 방만 바꾸고 나머지는 그대로 둬요.
   * gone: 물었는데 답에 없는 방(ids= 의 구성원이 아님·나감)이나 이 앱에서 나간 방이에요. 그 방은 지워요(창을 닫은 뒤 알림·배지에 남지 않게).
   */
  merge(list, gone = []) {
    const rows = RoomStates.rows(list);
    for (const [id, r] of rows) this.rooms.set(id, r);
    const got = new Set(rows.map(([id]) => id));
    for (const id of gone) if (!got.has(id)) this.rooms.delete(id);
  }
  static rows(list) {
    return (Array.isArray(list) ? list : []).filter((r) => r && Number.isSafeInteger(r.id))
      .map((r) => [r.id, { id: r.id, title: String(r.title || ''), joined: !!r.joined, muted: !!r.muted, mute: r.mute === 'off' || r.mute === 'mention' ? r.mute : r.muted ? 'mention' : 'on', archived: !!r.archived, dm: !!r.dm || r.kind === 'dm', spaceId: Number.isSafeInteger(r.spaceId) ? r.spaceId : null, ...(Number.isSafeInteger(r.dm?.userId) ? { with: r.dm.userId } : {}) }]); // with: 다이렉트 메시지의 상대
  }
  patch(roomId, patch) {
    const r = this.rooms.get(roomId);
    if (r) this.rooms.set(roomId, { ...r, ...patch });
  }
  get(roomId) { return this.rooms.get(roomId) || null; }
  clear() { this.rooms = new Map(); }
}

/**
 * 화면이 방 목록을 아직 받지 못한 방의 이름(끊긴 채 다시 불러온 화면의 탭): 이 Mac 이 이미 아는 것만 알려 줘요. 새로 저장하지 않아요.
 * states: RoomStates, index: 찾기 색인(rooms: 방 번호 → { title }, kinds: 방 번호 → 다이렉트 메시지인지). 모르는 방은 빠져요.
 */
export function knownRooms(ids, states, index) {
  return (Array.isArray(ids) ? ids : []).filter((id) => Number.isSafeInteger(id) && id > 0).slice(0, 100).flatMap((id) => {
    const room = states.get(id);
    const title = room?.title || index.rooms.get(id)?.title;
    if (!title) return [];
    const dm = room?.dm ?? index.kinds.get(id);
    return [{ id, title, ...(dm === undefined ? {} : { dm: dm ? { ...(room?.with ? { userId: room.with } : {}) } : null }) }];
  });
}

/** 내가 있는 채널인지 묻는 자리(ipcGuard.mjs aiOptionScope 의 rooms). 색인(index.rooms)은 목록을 받을 때마다 새 Map 이라 물을 때마다 읽어요 */
export const joinedIn = (index, states) => ({ has: (id) => index.rooms.has(id) || states.get(id)?.joined === true });

/** 로그인 직후에는 채널 목록을 아직 못 받아 내가 있는 채널도 모르는 곳으로 보여요. 목록이 올 때까지만 잠깐 기다려요 */
export async function whenListed(index, states, roomId, { tries = 50, ms = 100 } = {}) {
  const rooms = joinedIn(index, states);
  for (let i = 0; i < tries && !index.rooms.size && !rooms.has(roomId); i += 1) await new Promise((r) => { setTimeout(r, ms); });
}

// 99 을 넘으면 "99+", 0 이면 빈 글(배지 지움).
export function badgeLabel(count) {
  const n = Number(count) || 0;
  return n <= 0 ? '' : n > 99 ? '99+' : String(n);
}

/**
 * 서버가 보낸 알림 하나를 처리합니다: 보여 줄 글을 채우고(describe), 화면의 알림 줄과 macOS 알림에 차례로 넘깁니다(steps).
 * 글을 채우지 못해도 받은 그대로 알리고, 한 단계가 실패해도(닫힌 창, 알림 생성 오류) 다음 단계는 그대로 합니다.
 */
export async function deliverNotify(describe, raw, steps) {
  let filled = raw;
  try { filled = (await describe(raw)) || raw; } catch {}
  for (const step of steps) {
    try { step(filled); } catch {}
  }
}
