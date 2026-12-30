// 아래 탭마다 보던 화면 묶음(stack)을 기억하는 규칙. 다른 탭에 다녀와도 보던 대화가 그대로이고, 보는 탭을 다시 누르면 그 탭의 목록으로 돌아가요(iOS 탭과 같음).
// nav: { tab 지금 탭, stack 보이는 화면 묶음(첫 칸은 늘 HOME), parked 다른 탭에 둔 묶음 { [탭]: stack } }. 화면 없이 시험할 수 있게 따로 둬요(test/tab-stacks.test.mjs).
export const TAB_IDS = ['channel', 'dm', 'ai', 'svc'];
/** 아래 탭이 보이는 화면: 목록과 대화. 설정·찾기·고르기처럼 잠깐 들르는 화면에는 두지 않아요 */
export const TABBED = new Set(['home', 'room', 'thread', 'channelAi.room', 'homeAi.chat', 'svcBot.chat']);

export const HOME = { key: 'home', kind: 'home', params: {} };
export const startNav = (tab = 'channel') => ({ tab, stack: [HOME], parked: {} });

const swapped = new WeakSet(); // 밀지 않고 바로 바꿀 묶음(Nav.jsx 가 봐요)
const swap = (stack) => { swapped.add(stack); return stack; };
export const isSwap = (stack) => swapped.has(stack);

/** 이 화면이 어느 탭의 것인지(잠깐 들르는 화면이면 ''). isDm: 방 번호 → 다이렉트 메시지인지 */
export function tabOfScreen(e, isDm, base = 'channel') {
  if (e?.kind === 'homeAi.chat') return 'ai';
  if (e?.kind === 'svcBot.chat') return 'svc';
  if (e?.kind === 'channelAi.room') return base === 'ai' ? 'ai' : 'channel'; // 에이전트 목록에서 연 채널 작업은 그 탭 그대로
  if (e?.kind === 'room' || e?.kind === 'thread') return isDm(Number(e.params?.roomId)) ? 'dm' : 'channel';
  return '';
}
/** 고른 것으로 보일 탭: 지금 보는 대화의 탭(다른 탭에서 넘어온 대화도), 목록이면 그 목록 */
export const shownTab = (nav, isDm) => tabOfScreen(nav.stack.at(-1), isDm, nav.tab) || nav.tab;

const without = (parked, ...ids) => Object.fromEntries(Object.entries(parked).filter(([k]) => !ids.includes(k)));
// to 탭으로 갈 때 남겨 둘 묶음: 지금 탭에 쌓인 것이 있으면 그것까지
const park = (nav, to) => {
  const kept = nav.stack.slice(0, nav.stack.findLastIndex((e) => TABBED.has(e.kind)) + 1); // 위에 잠깐 들른 화면(알림·찾기)은 두고 오지 않아요
  return { ...without(nav.parked, to, nav.tab), ...(to !== nav.tab && kept.length > 1 ? { [nav.tab]: kept } : {}) };
};

/** 아래 탭을 누름. 보는 탭이면 그 목록으로(이미 목록이면 그대로 돌려줘요: 맨 위로 올리는 것은 화면이) */
export function pickTab(nav, id, isDm) {
  const own = (stack = nav.stack, tab = nav.tab) => stack.slice(0, stack.findLastIndex((e, i) => i === 0 || tabOfScreen(e, isDm, tab) === tab) + 1); // 그 탭의 것이던 데까지
  if (id === shownTab(nav, isDm)) {
    if (nav.stack.length < 2) return nav;
    if (id === nav.tab) return { tab: id, stack: [HOME], parked: without(nav.parked, id) };
    const kept = own(); // 다른 탭에서 넘어온 대화를 보던 중: 그 탭이 보던 데까지는 두고 가요
    return { tab: id, stack: swap([HOME]), parked: { ...without(nav.parked, id, nav.tab), ...(kept.length > 1 ? { [nav.tab]: kept } : {}) } };
  }
  if (id === nav.tab) return { ...nav, stack: swap(own()) }; // 이 탭에서 다른 탭의 대화를 열어 보던 중
  const kept = nav.parked[id];
  return { tab: id, stack: swap(kept ? own(kept, id) : [HOME]), parked: park(nav, id) };
}

/** 그 탭에서 새로 엶(알림·왼쪽 목록): 보던 묶음은 그 탭에 두고, 열 탭의 묶음은 새것으로 */
export function openIn(nav, id, entries, { slide = true } = {}) {
  const stack = [HOME, ...entries];
  return { tab: id, stack: slide ? stack : swap(stack), parked: park(nav, id) };
}

/** 보이는 묶음만 바꿔요(그대로면 받은 것을) */
export const withStack = (nav, next) => { const stack = typeof next === 'function' ? next(nav.stack) : next; return stack === nav.stack ? nav : { ...nav, stack }; };
/** 둔 묶음까지 모두 거름(나간 방·지운 권한): 비면 두지 않아요 */
export function mapStacks(nav, fn) {
  const stack = fn(nav.stack);
  let changed = stack !== nav.stack;
  const parked = {};
  for (const [id, s] of Object.entries(nav.parked)) { const left = fn(s); changed ||= left !== s; if (left.length > 1) parked[id] = left; }
  return changed ? { ...nav, stack, parked } : nav;
}
/** 방의 종류를 뒤늦게 알았을 때(앱을 막 켜며 알림으로 연 다이렉트 메시지): 맨 아래 대화가 다이렉트 메시지면 탭만 맞춰요 */
export const settleDm = (nav, isDm) => (nav.tab === 'channel' && nav.stack[1]?.kind === 'room' && isDm(Number(nav.stack[1].params?.roomId)) ? { ...nav, tab: 'dm', parked: without(nav.parked, 'dm') } : nav);
/** 워크스페이스를 바꿈: 다른 곳의 대화가 탭에 남아 있지 않게 */
export const dropRoomTabs = (nav) => ({ ...nav, parked: without(nav.parked, 'channel', 'dm') });
