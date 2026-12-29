// 연 것에 맞춰 창이 가져야 할 크기(D-21, docs/design/principles.md '창 크기')를 정하는 순수 계산. 칸마다의 최소는 lib/layout.js·sessionInfo.js, 칸을 합친 값은
// lib/sessionGeometry.js(deskGeometry 의 roomy·bare·tall), 기본 최소와 창을 넓히는 일은 core/windowSize.mjs·electron/windowFit.mjs.
// 차례: 창을 넓혀요 → 모니터에 자리가 없거나 창을 바꿀 수 없으면(전체 화면·창 정렬) 왼쪽 목록을 접어요 → 그래도 모자라면 열어 둔 옆 칸이 겹쳐 뜨고 본문만 지켜요.
import { DESK_MIN, DESK_MIN_H, AGENT_DESK_FRAME, WORK_PAIR_MIN } from './workspace.js';
import { CHAT_MIN, NARROW_CARD, PANE_GAPS, POPOUT_GAPS, RAIL_W, chatPaneMin } from './layout.js';

const num = (v) => (Number.isFinite(v) ? Math.max(0, v) : 0);

/** 책상이 아직 알려 주지 않았을 때: 나누지 않은 한 칸 */
const one = (frame) => ({ roomy: CHAT_MIN + frame, snug: CHAT_MIN + frame, bare: CHAT_MIN + frame, base: 0, tall: 0 });
const ONE_CHAT = one(PANE_GAPS), ONE_AGENT = one(AGENT_DESK_FRAME);
/** 나누지 않은 한 칸에서 옆 칸을 열면 카드가 NARROW_CARD 보다 넓어야 본문을 덮지 않고 나란히 놓여요(lib/layout.js coverMode). */
const SOLO_SIDE = NARROW_CARD + 1 + PANE_GAPS;

/**
 * 목록을 뺀 본문에 필요한 너비를 넉넉한 차례로 [열어 둔 옆 칸 모두, 포커스 칸의 옆 칸만, 본문만, (두 책상) 칸을 위아래로 접어서라도]. 앞보다 작지 않은 값은 빼요.
 * view: workView 결과, mins: { chat, agent } 책상이 알려 준 { roomy, snug, bare, base, tall, solo }, focus: 'chat' | 'agent'
 */
export function bodyNeeds(view, mins = {}, focus = 'chat') {
  const chat = mins.chat || ONE_CHAT, agent = mins.agent || ONE_AGENT;
  const at = (m, step) => Math.max(DESK_MIN, num(m[step]));
  const [f, o] = focus === 'agent' ? [agent, chat] : [chat, agent];
  let list;
  if (view.show === 'agent') list = [agent.roomy, agent.snug, agent.bare];
  else if (view.show !== 'both') { const side = (w) => (chat.solo && w > chat.bare ? Math.max(w, SOLO_SIDE) : w); list = [side(chat.roomy), side(chat.snug), chat.bare]; }
  else if (view.dir === 'rows') list = ['roomy', 'snug', 'bare'].map((step) => Math.max(at(chat, step), at(agent, step)));
  else list = [at(f, 'roomy') + at(o, 'roomy'), at(f, 'snug') + at(o, 'bare'), at(f, 'bare') + at(o, 'bare'), at(f, 'base') + at(o, 'base')].map((n) => Math.max(WORK_PAIR_MIN, n));
  return list.map((n) => Math.ceil(num(n))).filter((n, i, all) => i === 0 || n < Math.min(...all.slice(0, i)));
}
/** 별도 창(칸을 나누지 않음, 막대·목록 없음)의 본문에 필요한 너비. 스레드와 옆 칸을 함께 열면 둘 다 최소(AI_MIN)로 셈해요(lib/layout.js chatPaneMin 과 같게). */
export const popoutNeeds = ({ side = false, thread = false } = {}) => [...new Set([chatPaneMin({ side, thread }), chatPaneMin()].map((w) => w - PANE_GAPS + POPOUT_GAPS))];

/** 본문에 필요한 높이: 위아래로 나눈 칸 수만큼(두 책상을 위아래로 두면 두 책상 몫). */
export function bodyTall(view, mins = {}) {
  const chat = num(mins.chat?.tall), agent = num(mins.agent?.tall);
  if (view.show !== 'both') return view.show === 'agent' ? agent : chat;
  return view.dir === 'rows' ? Math.max(DESK_MIN_H, chat) + Math.max(DESK_MIN_H, agent) : Math.max(chat, agent);
}

/**
 * 왼쪽 목록을 접을지와 창이 가져야 할 너비.
 * win: 지금 창 너비, max: 창이 커질 수 있는 너비(모니터의 쓸 수 있는 너비, 창을 바꿀 수 없으면 지금 너비), list: 목록 너비(접어 두었으면 0), needs: bodyNeeds
 * asked: 사람이 방금 한 일. 'side' 옆 칸을 열었음(창을 넓히고, 넓힐 수 없으면 목록을 접어서라도 옆 칸까지 자리를 냄), 'split' 칸을 나누거나 목록을 펼쳤음
 *   (창을 넓혀 옆 칸까지 지키되, 옆 칸 때문에 목록을 접지는 않음), 'keep' 보이던 옆 칸을 지킴(keptSide: 'side' 와 같되, 목록을 접은 지금 창에 이미 들어가면 창을 멋대로 키우지 않음),
 *   '' 아무 일도 없음(대화를 옮겨 다니는 것만으로 창이 커지지 않게 지금 창 안에서만)
 * folded: 앞에서 자리가 없어 접어 둔 상태인지(그 칸을 닫거나 창이 넓어질 때까지 이어 가요)
 * @returns {{ fold: boolean, width: number, body: number, level: number }} width 가 win 보다 크면 그만큼 넓어져야 해요. level: 고른 needs 의 자리(0 이면 옆 칸까지 모두)
 */
export function fitWindow({ win, max, rail = RAIL_W, list = 0, needs, asked = '', folded = false }) {
  const most = Math.max(num(win), num(max));
  const limit = asked && !(asked === 'keep' && folded && rail + needs[0] <= num(win)) ? most : num(win);
  const pick = (fold, level) => ({ fold, level, body: needs[level], width: rail + (fold ? 0 : list) + needs[level] });
  for (let i = 0; i < needs.length; i++) {
    if (rail + list + needs[i] <= limit) return pick(false, i);
    if (list > 0 && (asked === 'side' || asked === 'keep' || folded) && rail + needs[i] <= limit) return pick(true, i);
  }
  // 본문만으로도 지금 창에 들어가지 않아요(되살린 배치, 작은 모니터). 넓힐 수 있으면 넓히고, 아니면 목록을 접고, 그래도 모자라면 창을 가장 크게 두고 책상이 옆으로 굴러요.
  for (let i = 0; i < needs.length; i++) {
    const last = i === needs.length - 1;
    if (i > 0 || last) {
      if (rail + list + needs[i] <= most) return pick(false, i);
      if (list > 0 && rail + needs[i] <= most) return pick(true, i);
    }
  }
  return { ...pick(list > 0, needs.length - 1), width: most };
}

/** 지금 보이는 대화들(rooms: 채팅 칸마다 방, tabs: 에이전트 칸마다 탭). 칸을 나눈 방향·자리·너비가 바뀌어도 같고, 다른 대화로 옮기면 달라요. */
export const lookKey = (rooms = [], tabs = []) => [rooms, tabs].map((list) => list.map(String).sort().join()).join('|');
/**
 * 보이던 모습(S2A-69). 다른 대화로 옮기지 않았는데 자리가 모자라게 되면(다시 켬·나눈 방향·확대·작은 모니터로 옮김) 옆 칸을 연 때와 같은 셈으로 자리를 내요(fitWindow 의 'keep').
 * seen: { look, side, fresh } — side 는 'all' 옆 칸까지 모두 보임, 'fold' 목록을 접고 모두 보임, 'tight' 목록을 접어도 옆 칸은 그리지 못함(목록만 접어 둠), '' 지킬 것 없음. look 이 null 이면 다시 켜서 읽은 값(처음 그린 대화들에 이어 씀).
 * fresh: 다시 켠 뒤 옆 칸이 아직 나오지 않았는지(책상이 칸 너비를 알려 주기 전일 수 있어 읽은 값을 이어 가요)
 */
export const readSeen = (saved) => ({ look: null, side: ['all', 'fold', 'tight'].includes(saved) ? saved : '', fresh: true });
export const keptSide = (seen, look) => (seen.look === null || seen.look === look ? seen.side : '');
/** 지금 보이는 책상에 열어 둔 옆 칸이 있는지. 위아래로 놓으면 다른 책상이 더 넓어 needs 가 하나로 줄 수 있어 책상이 알려 준 값으로 봐요. */
export const openBeside = (view, mins = {}) => [view.show === 'agent' ? null : mins.chat, view.show === 'agent' || view.show === 'both' ? mins.agent : null].some((m) => m && num(m.roomy) > num(m.bare));
/** 이번 그림의 모습을 적어요. open: openBeside */
export function nextSeen(seen, look, needs, fit, open = false) {
  const more = open || needs.length > 1; // 옆 칸이나 나눈 칸처럼 자리가 모자라면 먼저 줄어들 것이 있음
  const fresh = seen.fresh && !more && (seen.look === null || seen.look === look);
  const side = fit.fold ? (fit.level === 0 ? 'fold' : 'tight') : more ? (fit.level === 0 ? 'all' : '') : fresh ? seen.side : '';
  return seen.look === look && seen.side === side && seen.fresh === fresh ? seen : { look, side, fresh };
}

/**
 * 넓어지는 동안 고른 모습을 붙잡아요. 창이 한 장면씩 넓어질 때마다 fitWindow 를 다시 부르면 중간 너비에 맞는 더 작은 단계가 골라져, 옆 칸이 사라졌다 나오고 창이 덜 넓어진 채 멈춰요.
 * 셈의 바탕(key: 필요한 너비·목록 너비·모니터·확대 배율)이 그대로인데 창이 고른 너비보다 좁으면 아직 가는 중이에요(전체 화면에서 나올 때도 앱 본체가 그 너비로 되돌려 놓음).
 * 넓어지지 못하면 App 이 모니터 값을 지금 크기로 바꿔 key 가 달라지므로 여기서 멈춰 있지 않아요.
 * held: 앞에서 돌려준 값, next: 새로 고르는 함수. @returns {{ key: string, fit: object }}
 */
export const holdFit = (held, key, win, next) => (held && held.key === key && num(win) < held.fit.width ? held : { key, fit: next() });

/** 목록 너비를 끌 때 넓힐 수 있는 끝: 지금 창에서 본문이 최소를 지키는 만큼(끄는 동안 창이 흔들리거나 목록이 접히지 않게) */
export const listMax = ({ win, rail = RAIL_W, body, min, max }) => Math.max(min, Math.min(max, num(win) - rail - num(body)));
