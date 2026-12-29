// 승인·거절한 요청을 그 도구의 줄과 한 줄로(순수 함수, Mac·폰·내보내기가 함께 씀. 정함 151·166). 시험: test/askRows.test.mjs
// - 기록의 조각은 그대로 두고 그릴 때만 묶어요. 승인 조각은 어느 도구 호출의 요청인지(call)를 실행부에게 받아 가져요(orchestrator.approvalFor).
// - 짝은 호출 번호로만 지어요. 번호가 없거나(옛 기록, 번호를 주지 않는 에이전트) 그 번호의 조각이 없으면 승인 줄이 따로 남아요.
// - 거절한 요청은 그 도구가 돌지 않고 끝났을 때만 묶어요. Codex 는 거절한 MCP·컴퓨터 사용을 실패로 알려서, 묶을 때 거절함으로 봐요. 멈춤·기다림과 계획 승인은 묶지 않아요.
// 묶은 도구 조각에는 asked(그 도구의 승인 조각들)와, 승인 줄에만 있던 짧은 정보(site: 브라우저의 사이트, target: 조작한 앱(승인 조각의 app))가 붙어요.

import { siteHost } from '../../core/browserUse.mjs';
import { blockedBy } from '../../electron/ai/denyText.mjs';

const GIVEN = new Set(['once', 'room', 'rule']);
const isToolAsk = (p) => p?.kind === 'approval' && p.plan !== true && !p.planText && p.tool !== 'ExitPlanMode';
/** 사람이 승인한 요청인지(계획 승인은 아님) */
export const isGiven = (p) => isToolAsk(p) && GIVEN.has(p.state);
const NOT_RUN = new Set(['denied', 'error']); // 거절한 도구가 끝나는 상태
const isRefused = (p) => isToolAsk(p) && p.state === 'deny';
/** 그 도구의 줄로 들어갈 수 있는 요청인지: 승인했거나 거절한 것 */
export const canJoin = (p) => isGiven(p) || isRefused(p);
/**
 * 승인 조각에 더 실을 것(메인). req: 실행부가 보낸 요청(call: 그 요청을 낸 도구 호출의 번호), item: 카드에 실은 것.
 * 번호는 이 Mac 의 기록에만 있고 카드·폰의 승인 요청에는 싣지 않아요(main.mjs askApproval 이 아는 칸만 옮김)
 */
export function askRow(req = {}, item = {}) {
  if (item.kind === 'plan' || req.refine === true || typeof req.call !== 'string' || !req.call) return {};
  const site = item.parts?.ask === 'browse' ? siteHost(item.parts.site) : '';
  const app = item.parts?.ask === 'control' ? String(item.parts.fields?.find((r) => r[0] === 'app')?.[1] || '') : '';
  return { call: req.call, ...(site ? { site } : {}), ...(app ? { app } : {}) };
}
/**
 * 답한 뒤 승인 줄에 남길 이름: 카드의 요약, 요약이 없는 요청(Codex·ACP 의 명령·파일)은 명령의 첫 줄이나 파일 이름.
 * 따로 남은 줄이 무엇을 거절했는지 말하게 해요("거절함 · npm run deploy"). 기다리는 동안은 카드가 내용을 다 보여 주니 답이 난 뒤에만 실어요
 */
export function askedName(item = {}) {
  if (item.kind === 'plan') return '';
  const given = String(item.summary || '').trim();
  if (given) return given;
  const p = item.parts || {};
  const line = String(p.script || p.command || '').split('\n').map((x) => x.trim()).find(Boolean) || '';
  const files = (Array.isArray(p.files) ? p.files : []).map((f) => String(f?.path || '').split('/').pop()).filter(Boolean).join(', ');
  return (line || files).slice(0, 200);
}
const isWork = (p) => p?.kind === 'tool' || p?.kind === 'diff';
const ranBadly = (p) => p.status === 'error' && Number.isInteger(p.exit); // 종료 코드가 있는 실패: 정말로 돌았어요
// 한 번의 호출이 파일 여럿을 고치면 조각 번호가 "호출:몇째"(Codex)·"호출#몇째"(ACP)예요
const callOfDiff = (id) => /^([\s\S]+)[:#]\d+$/.exec(String(id))?.[1] || '';

/**
 * 승인 조각 → 그 요청을 낸 도구·고친 파일 조각의 번호들. 짝이 없으면 들어 있지 않아요.
 * call: 호출 번호(이 Mac 의 기록) · calls: 조각 번호들(폰이 받는 기록 줄은 번호가 p1… 이라 Mac 이 짝을 지어 보냄, remoteAi.mjs)
 */
export function askHomes(parts) {
  const homes = new Map();
  const asks = (parts || []).filter((p) => canJoin(p) && (p.call || p.calls?.length));
  if (!asks.length) return homes;
  const work = new Map(); // 조각 번호 → 상태
  const byCall = new Map();
  for (const p of parts) {
    if (!isWork(p)) continue;
    work.set(p.id, ranBadly(p) ? 'ran' : p.status); // 종료 코드가 있는 실패는 돈 것: 안쪽 명령 하나를 거절했어도 바깥 명령은 "실패"예요
    const call = p.kind === 'diff' ? callOfDiff(p.id) : '';
    if (call) byCall.set(call, [...(byCall.get(call) || []), p.id]);
  }
  for (const p of asks) {
    const all = p.call ? (work.has(p.call) ? [p.call] : byCall.get(p.call) || []) : p.calls.filter((id) => work.has(id));
    const ids = isRefused(p) ? all.filter((id) => NOT_RUN.has(work.get(id))) : all;
    if (ids.length) homes.set(p.id, ids);
  }
  return homes;
}

// 컴퓨터 사용은 한 호출이 여러 앱을 물을 수 있어, 승인한 앱을 모두 이름에 넣어요("컴퓨터 사용 · 계산기, 메모")
// 앱 이름(app)이 없는 예전 기록은 카드의 이름("계산기 조작")을 써요. 그 이름이 이미 말하는 앱은 되풀이하지 않아요
const isControl = (a) => !!(a.control || a.app);
const appsOf = (p, asked) => {
  const at = String(p.target || '');
  const names = asked.filter(isControl).map((a) => String(a.app || (at && String(a.tool || '').includes(at) ? '' : a.tool) || ''));
  return [...new Set([...names, at])].filter(Boolean).join(', ');
};
const siteOf = (asked) => asked.find((a) => a.site)?.site || '';

const joinedPart = new WeakMap(); // 도구 조각 → { asked, part }: 새 조각이 붙어도 앞선 줄은 같은 객체라 다시 그리지 않아요
function withAsks(p, asked, blocked = '') {
  const old = joinedPart.get(p);
  if (old && old.blocked === blocked && old.asked.length === asked.length && old.asked.every((a, i) => a === asked[i])) return old.part;
  const site = siteOf(asked);
  const part = { ...p, ...(asked.length ? { asked } : {}), ...(blocked ? { blocked } : {}), ...(asked.some(isRefused) ? { status: 'denied' } : {}), ...(site ? { site } : {}), ...(asked.some(isControl) ? { target: appsOf(p, asked) } : {}) };
  joinedPart.set(p, { asked, blocked, part });
  return part;
}

const joinedList = new WeakMap(); // 받은 목록 → 묶은 목록
/** 짝을 아는 승인 조각을 그 도구 조각에 붙인 목록. 묶을 것이 없으면 받은 목록 그대로 */
export function joinAsks(parts) {
  if (!Array.isArray(parts) || !parts.some(canJoin)) return parts;
  const old = joinedList.get(parts);
  if (old) return old;
  const homes = askHomes(parts);
  let out = parts;
  if (homes.size) {
    const asks = new Map(); // 도구 번호 → 승인 조각들(물은 차례)
    for (const p of parts) for (const id of homes.get(p?.id) || []) asks.set(id, [...(asks.get(id) || []), p]);
    out = parts.filter((p) => !homes.has(p?.id)).map((p) => (isWork(p) && asks.has(p.id) ? withAsks(p, asks.get(p.id)) : p));
  }
  joinedList.set(parts, out);
  return out;
}

// 같은 도구를 대화와 그 보조 에이전트의 기록에서 견줄 번호: 대화 쪽에는 보조 에이전트 칸의 번호가 앞에(Codex "칸/번호"), 기록에서 읽은 일에는 차례가 앞에("e0:번호") 붙을 수 있어요.
// 폰이 받은 대화 기록은 번호가 p1… 이라 Mac 이 원래 번호를 ref 로 함께 보내요(remoteAi.mjs slimTurnParts)
const bareId = (p, from = '') => { const id = String(p?.ref || p?.id || ''); return from && id.startsWith(`${from}/`) ? id.slice(from.length + 1) : id.replace(/^e\d+:/, ''); };
/**
 * 보조 에이전트의 기록에서 읽은 일(items)에 대화의 같은 일(kids, joinAsks 를 거친 것)의 승인과, 무엇이 막았는지(blocked)를 옮겨 붙여요.
 * 막은 것은 대화의 조각에만 있어요(Codex 자동 검토: 기록에는 거절로만 남음). 돌지 않고 끝난 일에만 옮겨요.
 * from: 그 보조 에이전트 줄의 번호 · cut: 기록의 앞부분이 빠졌는지. 빠졌으면 붙일 곳이 없는 승인을 제 줄로 맨 앞에 둬요([되돌리기]에 닿게)
 */
export function moveAsks(items, kids, { from = '', cut = false } = {}) {
  const asks = new Map(), blocks = new Map();
  for (const p of kids || []) {
    if (p?.asked) asks.set(bareId(p, from), p.asked);
    const by = blockedBy(p);
    if (by) blocks.set(bareId(p, from), by);
  }
  if ((!asks.size && !blocks.size) || !Array.isArray(items)) return items;
  const lost = new Map(asks);
  const out = items.map((p) => {
    if (!isWork(p)) return p;
    const id = bareId(p), asked = asks.get(id);
    lost.delete(id);
    const idle = NOT_RUN.has(p.status) && !ranBadly(p); // 돌지 않고 끝난 일. 돌았거나 멈춘 일에는 거절도 막힘도 붙이지 않아요
    const told = !asked || p.asked ? [] : idle ? asked : asked.filter((a) => !isRefused(a));
    const by = idle && !p.asked && !blockedBy(p) ? blocks.get(id) || '' : '';
    return told.length || by ? withAsks(p, told, by) : p;
  });
  return cut && lost.size ? [...new Map([...lost.values()].flat().map((a) => [a.id, a])).values(), ...out] : out;
}

/**
 * 제 줄로 보일 거절한 일과 막힌 일을 가리는 함수(묶은 목록에서). 하지 않은 일이라 묶음에도 셈에도 넣지 않아요.
 * 짝을 모르는 거절 줄이 따로 남은 옛 기록에서는 짝지은 것만 그래요: 어느 도구의 것인지 몰라 "거절함"이 두 번 나오지 않게.
 */
export function refusedIn(parts) {
  const lone = (parts || []).some(isRefused);
  return (p) => isWork(p) && (!!blockedBy(p) || (p.status === 'denied' && (!lone || !!p.asked?.some(isRefused))));
}

/**
 * 펼친 자리에 적을 요청들. 거절은 줄이 이미 말하고, 거절이 섞인 일은 하지 않은 일이라 앞서 한 승인도 적지 않아요("거절함" 아래 "이번만 승인했어요"가 나오지 않게).
 * 한 호출이 여러 앱을 물었으면(컴퓨터 사용) 어느 앱을 승인하고 거절했는지 모두 적어요
 */
export const toldAsks = (p) => {
  const all = p?.asked || [];
  return !all.some(isRefused) || (all.length > 1 && (p.group === 'control' || all.some((a) => a.control))) ? all : [];
};

/** 묶지 않은 목록의 셈에서도 거절한 도구는 실패가 아니라 거절함으로(차례는 그대로: 셈은 처음 나온 순서로 적어요) */
export function markRefused(parts) {
  const homes = askHomes(parts);
  const no = new Set((parts || []).filter(isRefused).flatMap((p) => homes.get(p.id) || []));
  return no.size ? parts.map((p) => (no.has(p.id) && isWork(p) ? { ...p, status: 'denied' } : p)) : parts;
}

/** 묶은 목록에서 승인 조각을 다시 꺼내요(셈은 묶기 전과 같아야 해요: "브라우저 2번 사용함, 승인 2번") */
export function splitAsks(parts) {
  if (!(parts || []).some((p) => p?.asked)) return parts || [];
  const seen = new Set(parts.filter((p) => p?.kind === 'approval').map((p) => p.id)); // 이미 꺼낸 목록을 다시 받아도 두 번 세지 않게
  return parts.flatMap((p) => (p?.asked ? [p, ...p.asked.filter((a) => !seen.has(a.id) && seen.add(a.id))] : [p]));
}
