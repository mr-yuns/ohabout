// 알림 판의 '모두 읽음': 새 답글 스레드(방 서버 읽음 API)와 에이전트 새 답변(이 Mac 의 읽음 기록)을 읽음으로 표시하는 순수 계산.
// 내 차례의 줄(서비스 봇 확인·외부 요청 포함)은 처리해야 빠지는 일이라 남지만, 읽으면 점과 굵기가 없어지고 배지에서도 빠져요(이 기기의 기록, 2026-12-28 소유자).
// 같은 줄이라도 새로 온 것이면(다시 물음·새 요청·다음 차례) 다시 안 읽음이에요. 폰 알림 화면도 이 파일을 써요. 시험: test/readAlerts.test.mjs
import { t } from '../../core/i18n/index.mjs';
import { failedWhen, turnKey } from './myTurn.js';

export const READ_ALL_MAX = 50; // 한 묶음에 표시하는 줄 수(요청이 한꺼번에 몰리지 않게). 남은 것은 앞 묶음이 끝나면 저절로 이어서 표시해요.

// 읽은 내 차례 줄(서비스 봇 확인·외부 요청 포함). 키가 계정의 쓰던 글(draft:<서버>:<계정>:)로 시작해 계정을 바꿔도 남고, 로그아웃하거나 계정을 빼면 함께 지워져요(lib/draftKey.js).
export const ASKS_SEEN_KEPT = 1000;
export const askSeenKey = (serverUrl, userId) => (serverUrl && userId ? `draft:${serverUrl}:${userId}:askSeen` : '');
export function readAskSeen(key, storage) {
  try {
    const list = key ? JSON.parse((storage || window.localStorage).getItem(key) || '[]') : [];
    return Array.isArray(list) ? list.filter((x) => typeof x === 'string') : [];
  } catch { return []; }
}
export function writeAskSeen(key, seen, storage) {
  if (!key) return;
  try { (storage || window.localStorage).setItem(key, JSON.stringify(seen.slice(-ASKS_SEEN_KEPT))); } catch { /* 저장하지 못해도 이번 화면에서는 읽은 것으로 */ }
}
// 내 AI 요청·확인할 것 수처럼 한 줄에 여럿이 모이는 것은 키 끝에 "=수"를 붙여, 읽은 때의 수까지만 읽은 것으로 쳐요(더 늘면 다시 안 읽음).
const COUNTED = /^(.*)=(\d+)$/;
const split = (key) => { const m = COUNTED.exec(key); return m ? { id: m[1], n: Number(m[2]) } : { id: key, n: 0 }; };
const seenOf = (seen, id) => seen.findIndex((x) => x.startsWith(`${id}=`) && split(x).id === id);
/** 이미 읽은 키인지 */
export function askWasSeen(seen, key) {
  if (seen.includes(key)) return true;
  const { id, n } = split(key);
  const at = n ? seenOf(seen, id) : -1;
  return at >= 0 && split(seen[at]).n >= n;
}
/** 읽은 것을 더한 목록(이미 있으면 같은 목록). keys: 키 하나 또는 여럿 */
export function withAskSeen(seen, keys) {
  let out = seen;
  for (const key of [keys].flat()) {
    if (askWasSeen(out, key)) continue;
    const { id, n } = split(key);
    const at = n ? seenOf(out, id) : -1;
    out = [...(at >= 0 ? out.filter((_, i) => i !== at) : out), key];
  }
  return out;
}
// 봇 확인의 번호는 앱을 켤 때마다 1부터라 생긴 때를 함께 써요(앞서 읽은 1번이 새 1번의 점을 지우지 않게). 외부 요청은 서버가 매긴 번호와 끝나는 때:
// 답하기 전에 같은 사람이 새로 부탁하면 서버가 앞 요청에 합쳐 번호와 생긴 때는 그대로고 끝나는 때만 늘어나요(svcConnect.js holdAsk). 새 부탁이니 점이 다시 떠요.
export const askKey = (a) => `svc:${a.id}:${a.createdAt || ''}`;
export const extAskKey = (a) => `ext:${a.id}:${a.expiresAt || ''}`;

const CHECKS = ['plans', 'results', 'answers', 'assigned', 'held', 'stopped', 'incoming']; // 그 방에서 내가 확인할 것(myTurn.js 의 checks)
/** 내 AI 가 기다리는 요청 하나의 키(폰은 요청마다 한 줄) */
export const aiAskKey = (a) => `ai:${a.id}:${a.createdAt || ''}`;
/**
 * 내 차례 한 줄(lib/myTurn.js turnLists 의 mine)의 읽음 키들. 하나라도 읽지 않았으면 그 줄은 안 읽음이에요.
 * 새로 온 것을 가르는 값: 내 AI 는 요청마다, 질문·판정은 온 때(질문이 고쳐져 다시 봐야 하면 새것), 다시 알림은 울린 때, 게임은 이번 차례의 마감, 단계는 시작된 때.
 * 확인할 답·제안·결과와 멘션·보기 요청은 번호가 없어 수로 봐요(settleSeen 이 줄어든 만큼 낮춰, 다 처리한 뒤 새로 온 하나를 놓치지 않게).
 */
export function turnSeenKeys(x) {
  if (x?.type === 'ai') return x.why === 'review' ? [`turn:${turnKey(x)}=${x.n || 1}`] : (x.requests || [x.request]).filter(Boolean).map(aiAskKey);
  if (x?.type === 'mention') return [`turn:${turnKey(x)}:${x.readTo || 0}=${x.n || 1}`]; // 어디까지 읽었는지가 달라지면 그 뒤에 온 새 멘션이에요(다른 기기에서 읽은 뒤 온 것)
  if (x?.type === 'view') return [`turn:${turnKey(x)}=${x.n || 1}`];
  const checks = CHECKS.flatMap((k) => (Number(x?.checks?.[k]) > 0 ? [`turn:checks:${x.roomId}:${k}=${Number(x.checks[k])}`] : []));
  if (x?.type === 'flow') return checks;
  const when = { game: x?.deadline, stage: x?.updatedAt, advance: x?.updatedAt }[x?.type] ?? x?.createdAt ?? '';
  return [`turn:${turnKey(x)}:${when}${x?.outdatedQuestion ? ':again' : ''}`, ...checks];
}
/** 끝나지 못한 작업은 한 번 보면 종에서 빠져요(에이전트 목록에는 표시가 남음). 다시 시킨 차례가 또 실패하면 때가 달라 새 줄이에요 */
export const failedNew = (rows, askSeen = []) => (rows || []).filter((r) => !askWasSeen(askSeen, failedKey(r)));
export const failedKey = (r) => `turn:failed:${r.key}:${failedWhen(r)}`;
/** 아직 읽지 않은 내 차례 줄인지 */
export const turnIsNew = (x, askSeen = []) => turnSeenKeys(x).some((k) => !askWasSeen(askSeen, k));
/**
 * 내 차례가 before → after 로 바뀐 뒤의 읽은 기록: 수로 세는 것이 줄면 그 수까지만 읽은 것으로 낮추고, 차례가 되풀이되는 게임과 입력을 기다리는 터미널은 끝나면 잊어요
 * (그래야 다음에 온 것이 다시 안 읽음이 돼요). 바뀐 것이 없으면 같은 목록.
 */
export function settleSeen(seen, before, after) {
  const counts = (list) => new Map((list || []).flatMap(turnSeenKeys).filter((k) => COUNTED.test(k)).map((k) => { const { id, n } = split(k); return [id, n]; }));
  const now = counts(after);
  let out = seen;
  for (const id of counts(before).keys()) {
    const at = seenOf(out, id), left = now.get(id) || 0;
    if (at < 0 || split(out[at]).n <= left) continue;
    out = left ? out.map((x, i) => (i === at ? `${id}=${left}` : x)) : out.filter((_, i) => i !== at);
  }
  const games = (list) => (list || []).filter((x) => ['game', 'term'].includes(x.type)).flatMap(turnSeenKeys);
  const playing = new Set(games(after));
  const over = games(before).filter((k) => !playing.has(k) && out.includes(k));
  return over.length ? out.filter((k) => !over.includes(k)) : out;
}

/** 아직 읽지 않은 내 차례 줄마다 그 줄의 키들(서비스 봇 확인·외부 요청 포함) */
export const newAsks = ({ turn, svcAsks, svcExtAsks, askSeen = [] } = {}) => [
  ...(svcAsks || []).map((a) => [askKey(a)]), ...(svcExtAsks || []).filter((a) => a.state === 'pending').map((a) => [extAskKey(a)]), ...(turn?.mine || []).map(turnSeenKeys),
].filter((keys) => keys.some((k) => !askWasSeen(askSeen, k)));

/** 읽음으로 표시할 수 있는 줄 수(내 차례·스레드·에이전트 새 답변). */
export const readableCount = ({ threads, agents, ...asks } = {}) => newAsks(asks).length + (threads?.items || []).filter((t) => t.lastId).length + (agents || []).filter((r) => r.unreadReply).length;

/** 안 읽은 줄 수(새 점이 있는 줄): 종 배지·판 머리 숫자·폰 알림 단추의 수. */
export const freshCount = ({ threads, agents = [], ...asks } = {}) => newAsks(asks).length + (threads?.items?.length || 0) + (agents?.length || 0);

/**
 * 모두 읽음. readAsk(그 줄의 키들)·readThread(t)·readAgent(row) 는 각각 읽음 요청(스레드는 실패하면 throw, 에이전트는 false 면 못 한 것으로 셈).
 * 내 차례는 이 기기의 기록이라 먼저 모두 표시해요. 요청을 보내는 스레드·에이전트는 max 개씩 나눠 끝까지 표시하고, 한 묶음이 모두 실패하면(연결이 끊긴 때) 멈춰 남은 줄도 못 한 것으로 세요.
 * alive(): 요청 도중 계정·세션이 바뀌지 않았는지(바뀌었으면 거기서 멈추고 stale 로 돌려 알리지 않음).
 * → { total, done, failed, stale }
 */
export async function readAllAlerts({ threads, agents, readAsk, readThread, readAgent, alive = () => true, max = READ_ALL_MAX, ...asks }) {
  const read = async (runs) => (await Promise.allSettled(runs.map((run) => run()))).filter((d) => d.status === 'fulfilled').length;
  const local = newAsks(asks).map((keys) => async () => readAsk(keys));
  const jobs = [
    ...(threads?.items || []).filter((t) => t.lastId).map((t) => () => readThread(t)),
    ...(agents || []).filter((r) => r.unreadReply).map((r) => async () => { if (!(await readAgent(r))) throw new Error('not read'); }),
  ];
  const total = local.length + jobs.length;
  let done = await read(local);
  for (let i = 0; i < jobs.length; i += max) {
    const ok = await read(jobs.slice(i, i + max));
    done += ok;
    if (!ok || !alive()) break;
  }
  return { total, done, failed: total - done, stale: !alive() };
}

/** 결과를 사용자에게 알릴 글 → { text, tone } | null(알리지 않음). 모두 됐으면 목록에서 빠지는 것으로 보이니 말하지 않아요. */
export function readAllNotice({ done, failed, stale }) {
  if (stale || !failed) return null;
  return done > 0 ? { text: t('alerts.read.partial', { done, failed }), tone: 'error' } : { text: t('alerts.read.failed'), tone: 'error' };
}
