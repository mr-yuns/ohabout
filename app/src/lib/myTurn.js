// "내 차례"와 판정 기한: 목록을 모으고 줄 세우는 규칙, 기한을 보여 주는 말(화면이 씁니다).
import { clock, handFormatted, intlLocale } from './format.js';
import { t } from '../../core/i18n/index.mjs';
import { botFields } from '../../core/botName.mjs';
import { mentionCount } from './aiRooms.js';

const DAY = 864e5;
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const pad = (n) => String(n).padStart(2, '0');

// 기한을 고르는 값: 그날의 끝(23:59)으로 맞춥니다. 'today' | 'tomorrow' | 'YYYY-MM-DD' → ISO 문자열(잘못된 값이면 null)
export function dueFromChoice(choice, now = new Date()) {
  let day;
  if (choice === 'today') day = startOfDay(now);
  else if (choice === 'tomorrow') day = new Date(startOfDay(now).getTime() + DAY + 3600e3); // 서머타임이 있어도 다음 날이 되게 한 시간 더합니다.
  else {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(choice || ''));
    if (!m) return null;
    day = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (day.getMonth() !== Number(m[2]) - 1) return null; // 2월 31일 같은 없는 날짜
  }
  const end = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 59, 0);
  return Number.isNaN(end.getTime()) ? null : end.toISOString();
}

// 날짜 입력칸(<input type="date">)에 넣는 값
export const dateInputValue = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// 기한의 날짜 글: 올해가 아니면 연도까지(한국어는 time 사전의 조각, 다른 언어는 그 언어의 Intl).
function dueDate(due, now) {
  const sameYear = due.getFullYear() === now.getFullYear();
  if (!handFormatted()) return new Intl.DateTimeFormat(intlLocale(), { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) }).format(due);
  return `${sameYear ? '' : `${t('time.year', { y: due.getFullYear() })} `}${t('time.monthDay', { m: due.getMonth() + 1, d: due.getDate() })}`;
}

// 기한을 보여 주는 말과 급한 정도. tone: 'over'(지남) | 'soon'(하루 안) | ''(여유 있음)
// label: 온 글(글 안의 기한, 화면 낭독) · brief: 목록 줄의 짧은 글(내 차례·받은 질문, Mac·폰이 같은 말)
export function dueInfo(dueAt, now = new Date()) {
  if (!dueAt) return null;
  const due = new Date(dueAt);
  if (Number.isNaN(due.getTime())) return null;
  const days = Math.round((startOfDay(due) - startOfDay(now)) / DAY);
  const date = dueDate(due, now);
  const endOfDay = due.getHours() === 23 && due.getMinutes() >= 59;
  const time = endOfDay ? '' : ` ${clock(due.toISOString())}`;
  if (due.getTime() <= now.getTime()) {
    const late = Math.round((startOfDay(now) - startOfDay(due)) / DAY);
    if (late <= 0) return { tone: 'over', label: t('home.myTurn.due.overToday', { time }), brief: t('home.myTurn.due.brief.overToday', { time }) };
    return { tone: 'over', label: t('home.myTurn.due.overDays', { late, date }), brief: t('home.myTurn.due.brief.overDays', { late }) };
  }
  const soon = due.getTime() - now.getTime() <= DAY;
  if (days === 0) return { tone: 'soon', label: t('home.myTurn.due.today', { time }), brief: t('home.myTurn.due.brief.today', { time }) };
  if (days === 1) return { tone: soon ? 'soon' : '', label: t('home.myTurn.due.tomorrow', { time }), brief: t('home.myTurn.due.brief.tomorrow', { time }) };
  return { tone: '', label: t('home.myTurn.due.later', { date, time, days }), brief: t('home.myTurn.due.brief.later', { date }) };
}

// 줄 세우기: 기한이 있는 것이 먼저, 그 안에서는 임박한(이미 지난 것 포함) 것부터. 기한이 없으면 오래 기다린 것부터.
// 내 차례가 된 단계(type 'stage')와 확인할 AI 제안·결과(type 'flow')는 질문·판정 뒤에, 오래 기다린 것부터 줄을 세웁니다(createdAt 대신 updatedAt).
export function sortTurn(items) {
  return [...(items || [])].sort((a, b) => {
    if (a.dueAt && b.dueAt) return String(a.dueAt).localeCompare(String(b.dueAt)) || a.messageId - b.messageId;
    if (a.dueAt || b.dueAt) return a.dueAt ? -1 : 1;
    return String(a.createdAt ?? a.updatedAt).localeCompare(String(b.createdAt ?? b.updatedAt)) || (a.messageId ?? 0) - (b.messageId ?? 0);
  });
}

const FLOW_TYPES = ['stage', 'advance', 'flow'];
/** 목록 한 줄의 열쇠(React key). 단계·확인·멘션 줄은 글 번호가 없어 방으로, 내 AI 줄은 방과 까닭으로, 터미널·실패 줄은 그 작업으로 구분합니다. */
export const turnKey = (x) => (FLOW_TYPES.includes(x?.type) ? `${x.type}:${x.roomId}:${x.stageId ?? ''}`
  : x?.type === 'game' ? `game:${x.messageId}`
  : ['term', 'failed', 'view'].includes(x?.type) ? `${x.type}:${x.key || ''}`
  : x?.type === 'mention' ? `mention:${x.roomId}`
  : x?.type === 'ai' ? `ai:${x.why}:${x.roomId}` : `${x?.type}${x?.messageId}`);

/** 끝나지 못한 작업의 때 */
export const failedWhen = (r) => { const at = r?.failedAt || r?.at; return at ? new Date(at).toISOString() : ''; };

/** 새로 온 것이 위(때를 모르는 것은 받은 차례 그대로). 알림 판의 같은 묶음 안 차례(DM-50) */
export function newestFirst(list) {
  const known = (list || []).filter((x) => x.createdAt).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return (list || []).map((x) => (x.createdAt ? known.shift() : x)); // 때를 모르는 것이 섞이면 견주기가 어긋나 나머지 차례까지 흐트러졌어요
}

/**
 * 이 Mac 에만 있는 내 할 일(방 서버의 "내 차례"에는 없음).
 * - asks: 내 AI 가 기다리는 승인·선택·입력(답할 때까지 그 차례가 멈춰 있으므로 맨 위). 채널·홈 세션마다 한 줄로 묶습니다.
 * - reviews: 공유하기 전에 내가 확인할 AI 답이 있는 방
 * - reminders: 시각이 된 다시 알림(fired). 아직 시각이 안 된 것은 내 차례가 아닙니다.
 * - terms: 입력을 기다리는 터미널 탭 { key, title } · failed: 마지막 차례가 끝나지 못한 작업 줄 · viewAsks: 내 확인을 기다리는 메시지 보기 요청 수
 * - 알림을 끈 채널에서 나를 멘션한 새 메시지(mentions): 막대의 점은 알림을 끈 방을 세지 않아 여기서 알려요. 알림을 켠 방은 막대와 목록이 알려요.
 * approvals 의 roomId 는 채널 번호이거나 홈 세션 이름(글자)입니다. rooms(방 서버의 내 방 목록: 모든 워크스페이스, 보관한 방은 없음)를
 * 넘기면 그 목록에 없는 채널(지웠거나 나갔거나 보관함)의 줄은 뺍니다.
 */
export function localTurn({ approvals = [], reviews = {}, reminders = [], terms = [], failed = [], viewAsks = 0 } = {}, rooms = null) {
  const roomOf = (id) => (rooms || []).find((r) => r.id === id);
  const live = (id) => { if (!rooms) return true; const r = roomOf(id); return !!r && r.joined !== false && !r.archived; };
  const byScope = new Map();
  for (const a of approvals || []) {
    if (!a?.id || a.roomId == null || (typeof a.roomId === 'number' && !live(a.roomId))) continue;
    const row = byScope.get(String(a.roomId));
    if (row) { row.n += 1; row.createdAt = a.createdAt || row.createdAt; row.requests.push(a); }
    else byScope.set(String(a.roomId), { type: 'ai', why: a.choice ? 'choice' : a.form ? 'form' : 'approval', roomId: a.roomId, roomTitle: a.roomTitle || roomOf(a.roomId)?.title || t('solo.agentTask'), n: 1, createdAt: a.createdAt || '', request: a, requests: [a] }); // requests: 묶은 요청 모두(읽음은 요청마다, lib/readAlerts.js)
  }
  const reviewRows = Object.entries(reviews || {}).filter(([id, n]) => n > 0 && live(Number(id)))
    .map(([id, n]) => ({ type: 'ai', why: 'review', roomId: Number(id), roomTitle: roomOf(Number(id))?.title || t('room.unnamedChannel'), n }));
  const remindRows = (reminders || []).filter((r) => r?.fired && live(r.roomId))
    .map((r) => ({ type: 'remind', roomId: r.roomId, messageId: r.messageId, threadId: r.threadId || null, title: r.body || '', roomTitle: r.roomTitle || roomOf(r.roomId)?.title || t('room.unnamedChannel'), authorName: r.authorName || '', authorId: r.authorId || 0, ...botFields(r), createdAt: r.at }));
  const stopped = [...(terms || []).map((x) => ({ type: 'term', key: x.key, title: x.title })),
    ...newestFirst((failed || []).map((r) => ({ type: 'failed', key: r.key, ai: r.ai, title: r.name || '', createdAt: failedWhen(r), row: r })))];
  const mentions = newestFirst((rooms || []).filter((r) => r.muted && !r.archived && mentionCount(r) > 0).map((r) => ({ type: 'mention', roomId: r.id, roomTitle: r.title, n: mentionCount(r), readTo: r.lastReadId || 0, createdAt: r.last?.createdAt || '' })));
  return { asks: newestFirst([...byScope.values()]), stopped, reviews: reviewRows, reminders: remindRows, mentions, views: viewAsks > 0 ? [{ type: 'view', n: viewAsks }] : [] };
}

// 내가 할 일(내 판정 요청 + 나에게 온 답 없는 질문 + 내 차례가 된 단계 + 확인할 AI 제안·결과)과 내가 기다리는 일(내가 한 질문)로 나눕니다.
// 사이드바의 "내 차례 N"은 내가 할 일의 수입니다(남의 답을 기다리는 것은 내가 줄일 수 없어 세지 않음).
// 이 Mac 에 내용이 없는 글(locked 가 'gone')을 가리키는 줄은 넣지 않습니다(제목을 보여 줄 수 없는 빈 줄이 되므로. 수에도 세지 않음).
// flowChecks: 방 번호 → { plans, results } 그 방에서 내가 확인할 AI 제안·결과 수(없으면 단계 줄만). rooms: 방 목록(제목·공간을 찾는 데만 씀).
// 확인할 것이 있는데 그 방이 "내 차례가 된 단계"에 없으면(예: 할 일이 모두 끝난 단계) 확인 줄을 따로 만듭니다.
// spaces: 공간 목록(방 목록에는 공간 이름이 없어, 확인 줄의 위치 표시에 공간 이름을 넣는 데 씀)
// local: 이 Mac 에만 있는 할 일({ approvals, reviews, reminders, terms, failed, viewAsks }, localTurn 참고). 내 AI 가 기다리는 것이 맨 위, 다시 알림은 질문·판정과 함께 줄 세우고, 확인할 AI 답은 그 뒤에 둡니다.
export function turnLists(turn, flowChecks = null, rooms = null, spaces = null, local = null) {
  const here = (x) => !(x?.locked === 'gone');
  const checks = flowChecks || {};
  // 넘길 차례(advances)는 그 방의 단계 줄 바로 뒤에 둡니다. 확인할 것 수는 단계 줄에만 붙입니다.
  const stages = [...(turn?.stages || []).map((s) => ({ ...s, checks: checks[s.roomId] || null })), ...(turn?.advances || []).filter((s) => !s.pending).map((s) => ({ ...s, checks: null }))]; // 기다리는 중인 줄(pending)은 보이지 않습니다.
  const staged = new Set(stages.map((s) => s.roomId));
  const extra = Object.entries(checks).filter(([id, c]) => !staged.has(Number(id)) && (c?.plans || c?.results || c?.answers || c?.assigned || c?.held || c?.stopped || c?.incoming)).map(([id, c]) => {
    const room = (rooms || []).find((r) => r.id === Number(id));
    return room && room.joined !== false && !room.archived ? { type: 'flow', roomId: Number(id), roomTitle: room.title, spaceId: room.spaceId, spaceName: room.spaceName || (spaces || []).find((sp) => sp.id === room.spaceId)?.name || '', checks: c, updatedAt: room.stageAt || room.updatedAt || '' } : null; // 그 단계가 시작된 시각(링크·지침 변경으로 바뀌지 않게)
  }).filter(Boolean);
  const mac = localTurn(local || {}, rooms);
  const people = sortTurn([...(turn?.decisions || []), ...(turn?.questions || [])].filter(here).concat(mac.reminders));
  // 대화방 게임의 내 차례(초 단위 마감이 있어 사람·단계 줄보다 위에 둡니다). 마감이 가까운 것부터.
  const games = [...(turn?.games || [])].sort((a, b) => String(a.deadline || '9').localeCompare(String(b.deadline || '9')));
  const mine = [...mac.asks, ...mac.stopped, ...games, ...people, ...mac.views, ...mac.mentions, ...mac.reviews, ...sortTurn([...stages, ...extra])];
  const waiting = sortTurn((turn?.waiting || []).filter(here));
  let waitingLabel = waiting.length ? t('home.myTurn.waiting.count', { n: waiting.length }) : '';
  if (turn?.waitingHasMore) waitingLabel = t('home.myTurn.waiting.over', { n: turn.waiting.length });
  else if (turn?.waitingHasMore == null && turn?.waiting?.length === 200) waitingLabel = t('home.myTurn.waiting.shown', { n: waiting.length });
  return { mine, waiting, waitingLabel, count: mine.length };
}

// 기다리는 질문 한 줄의 설명: "윤백엔드 님의 답, 한퍼블 님의 판정을 기다려요"
export function waitingText(item) {
  const parts = (item?.waitingFor || []).map((w) => t(`home.myTurn.waitFor.${w.outdatedQuestion ? 'recheck' : w.what === 'decision' ? 'decision' : 'reply'}`, { name: w.name || t('home.myTurn.owner') }));
  return parts.length ? t('home.myTurn.waitFor.line', { parts: parts.join(', ') }) : '';
}
