// 대화 목록의 자리를 정하는 한 곳. 이미 있던 글이 자라거나 목록 칸이 줄어든 바로 그때 정한 자리를 iOS 웹뷰가 25ms쯤 뒤에 앞 자리로 되돌려요
// (2026-12-27 시뮬레이터에서 잼: 반응이 달려 1368 → 1332, 글을 밀어 답장하면 2020 → 1719). 그러면 맨 아래를 보던 중인데 마지막 글이 입력칸 뒤에 남아요.
// 되돌아갈 때도 굴림 알림이 와요. 화면(onScroll)이 사람이 굴린 것으로 읽기 전에 먼저 받아 다시 맞춰요. 알림이 오지 않으면 아무것도 재지 않아요.
import { scrollBehavior } from '@app/lib/scrollBehavior.js';
import { endOf, slideRows } from './glide.js';
import { prefersReducedMotion } from './motion.js';

const BACK_MS = 200; // 되돌리는 것은 자리를 정한 바로 뒤예요
const AGAIN_MS = 1000; // 지나온 바로 그 자리면 조금 늦게 와도(긴 글을 그리느라 바쁨) 되돌린 것이에요
const BEEN_MS = 2000; // 끝을 따라가던 중이면 이만큼 전의 자리까지 기억해요(2026-12-28 잼: 새 글이 몰려 0.36초 바쁜 뒤 0.4초 전 자리로 되돌림)
const MOVE_MS = 1000; // 관성이 앞 배치의 자리로 거듭 덮어써도 이만큼까지만 맞서요
const MOVE_PX = 24; // 이보다 조금 붙거나 빠진 것은 앞 자리 그대로 되돌린 것만 봐요(past)
const TRAIL_MS = 100; // 넘기는 빠르기는 마지막 이만큼으로 셈해요
const SLOW = 0.998; // 관성은 1ms 마다 이만큼으로 느려져요(iOS 의 보통 감속)
const BLIND_PX = 48; // 손가락이 움직인 거리를 모를 때, 앞 배치의 제자리로 볼 폭(조금 붙었으면 그 4분의 1)
const REST_MS = 150; // 굴림 알림이 이만큼 끊기면 멈춘 것 같아요
const SURE_MS = 50; // 화면이 바빠 끊겼던 것이면 이 몇 장면 안에 알림이 다시 와요
const ROLL_MS = 5000; // 손을 뗀 뒤 관성으로 구르고 끝에서 튕겼다 돌아오기까지. 손을 댄 채 아무 신호가 없어도 이만큼이면 뗀 것으로 봐요
const KEEP_MAX = 5; // 웹뷰가 거듭 덮어써도 배치가 한 번 바뀔 때마다 이만큼까지만 맞서고, 멈춘 뒤 한 번 더 보고 그만둬요
const PULL = 0.6; // 끝을 넘겨 당기면 목록은 손가락의 이만큼까지만 따라와요(iOS 는 0.55 에서 점점 줄어요)
const GOAL_MS = 1200; // 닿은 뒤 키보드가 다 내려가고 늦게 받은 사진이 자리 잡기까지
const GLIDE_MS = 300; // 부드럽게 굴러가는 시간
const OLDER_PX = 160; // 맨 위에서 이만큼이면 옛 글을 받아요
const AHEAD = 1.5; // 위로 넘기는 중이면 화면의 이만큼 앞에서 미리
const holds = new WeakMap(); // 목록 → { want: 앱이 정한 자리, follow: 끝을 따라가는 중, past: [{ top, at, moved, pass }] 웹뷰가 되돌릴 수 있는 앞 자리들(moved: 위쪽이 바뀌기 전, pass: 굴러가며 지나친 자리),
//   move: { by, speed, last, when, at, till } 읽던 글 위쪽이 by 만큼 바뀐 바로 뒤. speed: 넘기던 빠르기(px/ms, 모르면 NaN), last·when: 새 배치로 셈한 자리와 그때, old: 마지막 알림이 앞 배치로 센 것,
//   trail: [{ top, at }] 방금 지나온 자리들, drag: [{ y, at }] 닿아 있는 손가락이 지나온 자리들(손가락이 내려가면 목록은 위로 가요),
//   again: 앱이 정하지 않았는데 굴림이 멈췄거나 웹뷰가 되돌린 마지막 자리,
//   down: 손가락이 닿아 있는 요소, roll: 손으로 굴린 뒤 아직 멈추지 않음, base: 손을 댈 때의 끝, tall: 그 뒤로 가장 길었던 끝(줄면 그 끝), last: 마지막으로 본 자리, cut: { at, over, gone, left, slide } 목록이 줄어 바로 끝에 맞춘 뒤 웹뷰가 되돌리는지 볼 것(over: 넘친 만큼, gone: 그 뒤로 손가락이 간 만큼, left: 맞설 수, slide: 튕기던 만큼), still: 멈춘 것 같던 때의 끝, due: 튕기는 동안 미룬 '맨 아래로'(멈춘 자리가 이 아래면 해요), hand: 마지막으로 손이 움직이거나 뗀 때, seen: 마지막 굴림 알림, fixes: 끝으로 되돌린 수, timer: 멈춘 뒤 볼 차례, later: 멈추기를 기다리는 일들(stopped) }
const goals = new WeakMap(); // 목록 → { row: 가는 글(없으면 맨 아래), how, top: 겨눈 자리, till, left·start: 굴러가기 시작할 때 남은 거리와 그때, frame: 굴러가는 중 }

/** 자리는 그대로여도 굴러가던 것이 끝났음을 화면(onScroll)에 알려요: 끝을 보는 중인지 다시 재고, 끝에 닿았으면 그때 읽음으로 봐요 */
const tell = (el) => el.dispatchEvent?.(new Event('scroll'));
const letGo = (el) => { const hold = holds.get(el); if (hold) hold.past = []; };
/** 배치가 바뀌어 앱이 옮겨 둔 목록 { top: 그 자리, short: 끝에 걸려 덜 옮긴 만큼, end: 끝을 보던 중이라 끝에 맞춤 }(followGrowth.js putAt) */
export const puts = new WeakMap();
/** 사람이 손을 댐: 정한 자리를 더 지키지 않아요. 위쪽이 바뀐 만큼(move)은 자리를 지키는 것이 아니라 세는 법이라, 이어서 넘기는 중에도 맞춰요 */
const handOn = (el) => { letGo(el); const gliding = !!goals.get(el)?.frame; goals.delete(el); const hold = holds.get(el); if (hold) { hold.again = NaN; hold.fixes = 0; } return gliding; };
/** 지나온 자리를 적어 둬요. 굴림 알림마다 읽는 것은 이 자리 하나예요 */
const mark = (el, hold, at) => { hold.trail = hold.trail.filter((p) => at - p.at <= TRAIL_MS); hold.trail.push({ top: hold.last = el.scrollTop, at }); };
/** 지나온 자리들의 끝에서의 빠르기(px/ms). 셈할 만큼 지나오지 않았으면 undefined */
const speedOf = (trail, at, key = 'top') => {
  const near = trail.filter((p) => at - p.at <= TRAIL_MS), first = near[0], last = near.at(-1), took = last ? last.at - first.at : 0;
  return took >= 10 ? (last[key] - first[key]) / took : undefined;
};
/** 그 빠르기로 관성에 맡겨 ms 동안 가는 거리 */
const coast = (speed, ms) => speed * (1 - SLOW ** ms) / -Math.log(SLOW);
/** 앱이 정한 자리를 더 지키지 않아요: 다른 글이 보이게 옮기기(scrollIntoView)나 맨 아래로 굴리기 바로 앞 */
export const freeTop = (el) => { if (!el) return; const hold = holds.get(el) || watch(el); handOn(el); hold.move = null; hold.trail = []; hold.want = hold.due = hold.still = NaN; hold.roll = false; };

/** 위쪽이 바뀐 뒤 앞 배치로 세는지 더 볼 때가 지났는지 */
const spent = (move, at) => at - move.at >= BACK_MS || at > move.till;
/**
 * 위로 넘기던 중에 옛 글이 붙으면, 웹뷰는 관성으로 굴러가던 자리를 붙기 전의 높이로 센 채 몇 번 더 알려요(2026-12-27 시뮬레이터에서 잼: 2,400px 튀어 맨 처음 글까지 감).
 * 앞 배치로 센 자리면 바뀐 높이만큼 옮겨요. 그사이 손이나 관성으로 더 굴러간 만큼은 살려요. 새 배치로 센 자리면 그대로 두고 false.
 * 둘 가운데 넘기던 빠르기로 갔을 자리(going)에 가까운 쪽으로 봐요: 적게 붙고 알림이 늦으면, 새 배치로 멀리 간 것이 앞 배치로 조금 간 것처럼 보여요. 다시 손을 대면 그때부터는 손가락이 움직인 만큼(dragged).
 */
function recount(el, hold) {
  const move = hold.move, at = performance.now();
  if (!(held(hold) && move.old) && spent(move, at)) { hold.move = null; return false; } // 앞 배치로 알리던 중이면, 손가락이 닿아 있는 동안 뗄 때까지 그러기도 해요: 도중에 그만두면 붙은 만큼 튀어요(S5P-68)
  const now = el.scrollTop, blind = Number.isNaN(move.speed), ms = Math.max(0, at - move.when), going = move.last + (blind ? 0 : coast(move.speed, ms));
  move.speed *= SLOW ** ms;
  move.when = at;
  // 앞 배치로는 맨 위(0, 새 배치로는 by)에 먼저 닿아 멈춰요. 이미 그보다 위(새로 붙은 글)에 와 있었으면 그만큼 앞 배치일 리가 없어요
  const old = Math.abs(now - Math.max(0, going - move.by)) + Math.max(0, move.by - move.last);
  if (blind ? old > Math.min(BLIND_PX, Math.abs(move.by) / 4) : old >= Math.abs(now - Math.max(0, going))) { move.last = now; move.old = false; return false; }
  el.scrollTop = now + move.by;
  hold.want = move.last = el.scrollTop;
  move.at = at;
  move.old = true;
  return true;
}

/** 웹뷰가 되돌린 자리면 앱이 정한 자리로 다시 맞춰요. 사람이 굴렸거나 다른 까닭으로 옮겨졌으면 그대로 두고 그만 지켜요. */
export function regainTop(el) {
  if (goals.get(el)?.frame) return; // 굴러가는 중: 다음 장면이 제 자리로 옮겨요
  const hold = holds.get(el);
  if (hold?.move && recount(el, hold)) { reaim(el, true); return; }
  if (!hold?.past.length) return;
  const now = el.scrollTop;
  if (Math.abs(now - hold.want) <= 1) return;
  const at = performance.now();
  const seen = hold.past.filter((p) => !(p.moved && hold.move) && (!p.pass || at - p.at < BACK_MS || at - hold.landed < AGAIN_MS)), past = seen.filter((p) => at - p.at < BACK_MS).map((p) => p.top); // 위쪽이 바뀐 것은 recount 가 봤어요
  const same = (top) => Math.abs(top - now) <= 1;
  // 끝을 따라가던 중이면 앞 자리와 새 끝 사이 어디든(자라기 전의 끝), 읽던 자리를 지키던 중이면 바로 그 앞 자리일 때만. 끝보다 아래로 간 것은 keepEnd 가 봐요
  // '맨 아래로'로 부드럽게 내려온 뒤에는 배치가 바뀔 때마다 그때 닿은 자리로 거듭 되돌리기도 해요(again): 보낸 글이 붙을 때와 서버가 받았을 때, 200ms 넘게 떨어져서도
  // 새 글이 몰려 화면이 바쁘면 한참 전 자리로도 되돌려요. ⌄ 로 굴러가며 지나친 자리(pass)는 닿은 뒤 잠깐(AGAIN_MS)까지만. 지나온 바로 그 자리로 한 번에 간 때만이라, 화면 읽기(VoiceOver)나 상태 막대로 굴린 것은 사람이 굴린 것으로 남아요
  const back = past.some(same)
    || (hold.follow && ((at - hold.past.at(-1).at < AGAIN_MS && (same(hold.again) || seen.some((p) => same(p.top)))) || (now >= Math.min(...past) - 1 && now < hold.want)));
  if (back) { hold.again = now; el.scrollTop = hold.want; reaim(el, true); } else letGo(el);
}

/** 손을 대면 굴러가던 것이 멈추고, 그 뒤로는 손가락이 움직인 만큼 가요. 떼면 손가락의 빠르기로 굴러가요 */
function dragged(hold, kind, e) {
  if (kind === 'wheel') return;
  const { move } = hold, was = hold.drag.at(-1), y = kind === 'touchstart' || kind === 'touchmove' ? e?.touches?.[0]?.clientY : undefined;
  const at = Math.abs(hold.hand - e?.timeStamp) < MOVE_MS ? e.timeStamp : hold.hand; // 화면이 바빠 몰려서 온 알림도 진짜 그때로
  if (kind === 'touchstart') {
    hold.trail = [];
    hold.drag = [];
    if (move && spent(move, at)) hold.move = null;
    else if (move) { move.speed = y === undefined ? NaN : 0; move.when = at; }
  }
  if (y !== undefined) {
    if (kind === 'touchmove' && was && move) move.last += was.y - y;
    if (kind === 'touchmove' && was && hold.cut) hold.cut.gone += was.y - y;
    hold.drag.push({ y, at });
  } else if (kind !== 'touchmove') { // 뗌
    if (was && move) { move.speed = -(speedOf(hold.drag, at, 'y') || 0); move.when = at; }
    if (move?.old) { move.at = at; move.till = at + MOVE_MS; } // 떼기까지 앞 배치로 셌으면 관성도 그럴 수 있어 이제부터 다시 봐요
    hold.drag = [];
  }
}

/** 맨 아래를 볼 때의 자리(새 글이 아래에서 미끄러져 들어오는 동안은 다 온 뒤의 것) */
const lastTop = (el) => Math.max(0, endOf(el) - el.clientHeight);
/** 손가락이 닿아 있거나 손으로 굴린 것이 아직 멈추지 않았는지(끝에서 고무줄처럼 튕기는 것까지). 화면이 바빠 알림이 끊긴 것은 멈춘 것이 아니에요(restEnd 가 가려요). 누르고 있던 글이 지워지면 손을 뗀 신호가 목록에 오지 않으니 닿아 있는 것으로 보지 않아요 */
const held = (hold) => !!hold.down && hold.down.isConnected !== false;
const rolling = (hold, at) => at - hold.hand < ROLL_MS && (hold.roll || held(hold));

/**
 * 손으로 굴리거나 튕기는 사이 목록이 줄어 보던 자리가 새 끝(end)을 넘었는지. 이때는 멈추기를 기다리지 않고 그리기 전에 맞춰요: 당겨서 새로 고쳐 옛 줄이 정리되면 0.1~0.27초 하얗게 비었어요(S5P-66).
 * 자리를 정하면 iOS 의 튕김은 끊겨요. 앱은 끝을 넘은 자리를 정하지도 못하니(브라우저가 끝에서 잘라요), 튕기던 만큼은 보이는 줄들을 옮겨 두었다가 제자리로 미끄러뜨려 이어요.
 */
function cutShort(el, hold, end) {
  if (end >= hold.tall - 1) { hold.tall = Math.max(hold.tall, end); return false; }
  const { last, tall } = hold;
  hold.tall = end;
  if (last <= end + 1) return false; // 줄어든 끝에 아직 못 미침: 이 뒤로 끝을 넘으면 새 끝에서 튕기는 것
  hold.cut = { at: performance.now(), over: last - end, gone: 0, left: KEEP_MAX, slide: Math.max(0, last - tall) };
  if (!held(hold)) hold.roll = false; // 자리를 정하면 구르던 것이 멈춰요
  clearTimeout(hold.timer);
  hold.timer = 0;
  restEnd(el, hold); // 되돌린 알림이 오지 않아도 한 번은 다시 봐요
  return true;
}
/** 튕기던 만큼 밀린 자리에서 줄들을 미끄러뜨려요. 새 끝에 맞춘 뒤에 불러요: 그 전에는 줄들이 화면 밖에 있어 옮길 줄을 찾지 못해요 */
function slideCut(el, { cut }) {
  const by = cut?.slide;
  if (!by) return;
  cut.slide = 0;
  if (by > 1 && performance.now() - cut.at < BACK_MS && !prefersReducedMotion()) slideRows(el, -by);
}
/** 그 뒤에 웹뷰가 줄기 전 자리로 되돌린 것인지. 손가락이 아직 닿아 있으면 새 끝에서 다시 당기는 것일 수도 있어, 손가락이 간 것보다 많이 넘쳤을 때만 */
function putBack(el, hold, end) {
  const { cut } = hold;
  return !!cut?.left && performance.now() - cut.at < AGAIN_MS && el.scrollTop - end - cut.gone * PULL > cut.over / 2;
}

/**
 * 끝을 넘어서 있으면(입력칸 위가 빔) 끝에 맞춰요. 글이 지워져 목록이 줄면 iOS 웹뷰가 줄기 전 자리로 되돌려요(2026-12-27 시뮬레이터에서 잼: 끝 3725 → 4008, 그대로 머묾).
 * 그때 읽는 자리는 이미 새 끝으로 당겨져 있어 앞 자리로는 알 수 없지만, 끝을 넘어선 자리에 머무는 일은 없어요. 손으로 끝을 넘겨 튕기는 동안은 두고 멈춘 뒤에 한 번만 봐요(줄어서 넘친 것은 바로, cutShort).
 * rested: 멈춘 뒤에 다시 보는 것. 그사이 새 글이 와서 미룬 '맨 아래로'가 있으면 이때 해요(위로 넘겨 떠났으면 버려요)
 */
export function keepEnd(el, rested = false) {
  const hold = holds.get(el);
  if (!hold || !el.clientHeight || goals.get(el)?.frame) return;
  const end = lastTop(el), { due } = hold;
  const roll = !rested && rolling(hold, performance.now()), cut = roll && cutShort(el, hold, end);
  if (roll && !cut) {
    if (!putBack(el, hold, end)) { restEnd(el, hold); return; }
    hold.cut.left -= 1;
  }
  const now = el.scrollTop;
  if (rested) hold.due = NaN;
  if (rested && now >= due - 1) { toEnd(el); return; }
  if (!(Math.abs(now - hold.want) <= 1)) hold.again = now;
  const drawn = cut && Math.abs(now - end) <= 1; // 막 줄어 이미 끝으로 읽힘. 그래도 정해야 웹뷰도 구르던 것을 멈추고 거기 있어요
  if (now <= end + 1 && !drawn) return;
  if (!drawn && now <= el.scrollHeight - el.clientHeight + 1) { restEnd(el, hold); return; } // 새 글이 아래에서 미끄러져 들어오는 중(endOf): 다 온 뒤에 봐요
  if (hold.fixes >= KEEP_MAX + (rested ? 1 : 0)) { if (hold.fixes === KEEP_MAX) restEnd(el, hold); return; }
  hold.fixes += 1;
  hold.trail = [];
  el.scrollTop = hold.want = hold.last = end;
  slideCut(el, hold);
  reaim(el, true);
}
/** 멈춘 뒤에 끝을 봐요. 구르는 동안은 때와 끝만 보고 자리는 다시 재지 않아요. 손으로 굴린 것은 멈춘 것 같아도 몇 장면 더 봐요(sure): 화면이 막혔다 풀리면 이 차례가 밀린 굴림 알림보다 먼저 와요 */
function restEnd(el, hold, sure = false) {
  if (hold.timer) return;
  const from = performance.now(), ms = sure ? SURE_MS : hold.roll && !held(hold) ? Math.max(16, REST_MS - from + Math.max(hold.hand, hold.seen)) : REST_MS;
  hold.timer = setTimeout(() => {
    hold.timer = 0;
    if (el.isConnected === false) { for (const go of hold.later.splice(0)) go(); return; }
    const bottom = el.scrollHeight - el.clientHeight, end = lastTop(el), at = performance.now(), quiet = !held(hold) && at - Math.max(hold.hand, hold.seen) >= REST_MS, late = at - from > ms + SURE_MS; // late: 이 차례도 막혀 있었음
    hold.tall = Math.max(hold.tall, end);
    // 목록이 줄지 않았는데 끝을 넘어 있으면 아직 튕기는 중이에요(되돌린 자리에 머무는 것은 줄었을 때뿐)
    if (rolling(hold, at) && !putBack(el, hold, end) && (!quiet || !sure || late || (end >= hold.tall - 1 && el.scrollTop > end + 1))) { restEnd(el, hold, quiet); return; }
    if (hold.roll && !held(hold)) { hold.roll = false; hold.still = bottom; }
    keepEnd(el, true);
    letIn(hold);
  }, ms);
}
const letIn = (hold) => { if (hold.later.length && !busy(hold)) for (const go of hold.later.splice(0)) go(); };
const busy = (hold) => rolling(hold, performance.now()) && (held(hold) || hold.last > 1);
/**
 * 넘기던 것이 멈출 때까지 기다려요. 옛 글은 받아 두었다가 이때 붙여요: iOS 는 구르는 중에 자리를 정하면 그 자리에 멎고(S5P-63), 손가락이 닿은 채면 웹뷰가 붙기 전 자리로 거듭 되돌려 튀어요(S5P-68).
 * 손을 뗀 채 맨 위에 닿았으면 더 갈 곳이 없으니 바로예요. 멈춰 있으면 null
 */
export function stopped(el) {
  const hold = holds.get(el);
  if (!hold || !busy(hold)) return null;
  restEnd(el, hold);
  return new Promise((go) => { hold.later.push(go); });
}
/** 손으로 끝(end)을 넘겨 튕기는 중이면 '맨 아래로'를 멈춘 뒤로 미뤄요. 높이가 막 바뀌었으면 읽는 자리가 이미 새 끝으로 당겨져 있어 마지막으로 본 자리도 봐요. 목록이 줄어서 넘친 것은 미루지 않아요(cutShort) */
export function putOff(el, end) {
  const hold = holds.get(el);
  if (!hold || !rolling(hold, performance.now()) || cutShort(el, hold, end) || Math.max(el.scrollTop, hold.last) <= end + 1 || putBack(el, hold, end)) return false;
  hold.due = Math.min(end, ...[hold.due, hold.base].filter(Number.isFinite));
  restEnd(el, hold);
  return true;
}

function watch(el) {
  const hold = { want: 0, follow: false, past: [], move: null, trail: [], drag: [], again: NaN, landed: NaN, down: null, roll: false, base: NaN, tall: 0, last: 0, cut: null, still: NaN, due: NaN, hand: 0, seen: 0, fixes: 0, timer: 0, later: [] };
  holds.set(el, hold);
  el.addEventListener?.('scroll', () => {
    const at = performance.now();
    hold.seen = at;
    if (hold.still >= 0 && at - hold.hand < ROLL_MS && hold.still === el.scrollHeight - el.clientHeight) hold.roll = true; // 배치가 그대로인데 이어서 구름: 멈춘 것이 아니라 알림이 끊겼던 것
    hold.still = NaN;
    regainTop(el);
    keepEnd(el); // 지나온 자리로 적기 전에: 줄기 전에 어디였는지(last) 봐야 해요
    mark(el, hold, at);
    letIn(hold);
  }, { capture: true, passive: true });
  for (const kind of ['touchstart', 'touchmove', 'touchend', 'touchcancel', 'wheel']) el.addEventListener?.(kind, (e) => {
    const halted = handOn(el);
    hold.hand = performance.now();
    if (!hold.roll || kind === 'touchstart') { hold.base = hold.tall = lastTop(el); hold.still = NaN; }
    if (kind === 'touchmove' || kind === 'wheel') hold.roll = true; // 길게 누르기만 한 것은 굴린 것이 아니에요
    else hold.down = Array.from(e?.touches || []).find((finger) => finger?.target && el.contains(finger.target))?.target || (kind === 'touchstart' ? e?.target || el : null);
    dragged(hold, kind, e);
    if (!hold.down) { restEnd(el, hold); letIn(hold); }
    if (halted) tell(el); // 굴러가던 것이 그 자리에 멈춤
  }, { passive: true });
  return hold;
}

/**
 * 목록의 자리를 정해요. follow: 끝을 따라가는 중. past: 배치를 바꾸기 전의 자리와 끝(바꾼 뒤에 정하는 때만. 브라우저가 이미 끝에 맞춰 당겼을 수 있어요)
 * going: 글 하나나 맨 아래로 가는 중이면 그대로 가요(배치 때문에 옮긴 것). 아니면 새로 정한 자리가 먼저예요. moved: 읽던 글 위쪽이 바뀐 높이(followGrowth.js shiftBy). pass: 굴러가며 지나치는 자리
 */
export function setTop(el, top, { follow = false, past = [], going = false, moved = 0, pass = false } = {}) {
  if (!going) goals.delete(el);
  const hold = holds.get(el) || watch(el);
  const at = performance.now();
  const shifts = Math.abs(moved) >= MOVE_PX;
  hold.past = [...hold.past.filter((p) => at - p.at < (follow ? BEEN_MS : BACK_MS)), ...[el.scrollTop, ...past].map((was) => ({ top: was, at, moved: shifts, pass }))];
  hold.follow = follow;
  hold.fixes = 0;
  hold.due = hold.still = NaN;
  el.scrollTop = top;
  hold.want = hold.last = el.scrollTop;
  if (shifts) {
    const last = hold.trail.at(-1), speed = hold.drag.length ? 0 : speedOf(hold.trail, at) ?? hold.move?.speed ?? 0;
    hold.move = { by: moved, speed, last: hold.want, when: last && speed ? last.at : at, at, till: at + MOVE_MS };
  } else if (hold.move) hold.move.last = hold.want;
  hold.trail = [];
  slideCut(el, hold);
}

/** 맨 아래로 맞춰요. 굴러가는 중이면 이어서 굴러가고, 손으로 끝을 넘겨 튕기는 중이면 그대로 둬요(당겨서 새로 고치는 사이 답이 와도 튕김이 끊기지 않게) */
export function toEnd(el) {
  if (glidesDown(el)) { step(el, goals.get(el)); return; }
  const end = endOf(el);
  if (putOff(el, end - el.clientHeight)) return;
  setTop(el, end === el.scrollHeight ? end : end - el.clientHeight, { follow: true });
}

const goalOf = (el) => {
  const goal = goals.get(el);
  if (goal && goal.row?.isConnected !== false && (goal.frame || performance.now() < goal.till)) return goal;
  goals.delete(el);
  return null;
};
/** 겨눈 자리를 지금 배치에서 다시 재요: 글은 목록 가운데, 글이 없으면 맨 아래 */
function aim(el, { row }) {
  if (!row) return lastTop(el);
  const box = row.getBoundingClientRect();
  return Math.max(0, Math.min(el.scrollTop + box.top - el.getBoundingClientRect().top - (el.clientHeight - box.height) / 2, el.scrollHeight - el.clientHeight));
}
/**
 * 부드럽게 굴러가는 것은 장면마다 앱이 자리를 정해요. 브라우저의 부드러운 굴림(scrollTo)을 한 번 쓴 목록은 iOS 웹뷰가 그 뒤 배치가 바뀔 때마다 옛 자리로 되돌리거나(S5P-33)
 * 옛 자리로 그려 하얗게 비고(S5P-59), 도중에 배치가 바뀌면 끊겨요(S5P-61). 남은 거리를 줄여 가는 것이라 가는 사이 글이 붙거나 줄고 키보드가 내려가도 이어져요
 */
function step(el, goal) {
  const at = performance.now(), gone = goal.start ? Math.min(1, (at - goal.start) / GLIDE_MS) : 0;
  goal.top = aim(el, goal);
  if (gone < 1 && Math.abs(goal.left) > 1) {
    setTop(el, Math.round(goal.top - goal.left * (1 - gone) ** 3), { follow: !goal.row, going: true, pass: true });
    goal.frame ||= requestAnimationFrame(() => nextFrame(el, goal));
    return;
  }
  goal.frame = 0; // 닿음
  if (!goal.row) { goals.delete(el); toEnd(el); const hold = holds.get(el); if (hold) hold.landed = at; tell(el); return; }
  goal.how = 'instant';
  goal.till = at + GOAL_MS;
  setTop(el, goal.top, { going: true });
}
function nextFrame(el, goal) {
  if (goals.get(el) !== goal) return; // 손을 댔거나 앱이 다른 자리로 다시 정함
  if (el.isConnected === false || !el.clientHeight || goal.row?.isConnected === false) { goals.delete(el); return; }
  goal.frame = 0;
  goal.start ||= performance.now() - 16; // 누른 뒤 화면이 바빴어도 첫 장면부터 차례로
  step(el, goal);
}
const glide = (el, goal) => { goal.left = aim(el, goal) - el.scrollTop; goal.start = 0; step(el, goal); };
/** 맨 아래로 굴러가는 중인지 */
export const glidesDown = (el) => { const goal = goals.get(el); return !!goal?.frame && !goal.row; };
/** 맨 아래로 부드럽게 굴러가요('맨 아래로' 단추). 손을 대면 바로 멈춰요. 움직임 줄이기면 바로 맨 아래 */
export function glideEnd(el) {
  freeTop(el);
  puts.delete(el); // 키보드가 옮겨 둔 자리에서 떠나요: 한 장면 안에 손을 대도 맨 아래를 보는 것으로 남지 않게
  if (scrollBehavior() === 'instant' || !el.clientHeight) { toEnd(el); return; }
  const goal = { row: null, how: 'smooth', top: -1, till: 0, frame: 0 };
  goals.set(el, goal);
  glide(el, goal);
}
/** 글 하나를 목록 가운데로(찾은 글·답장 원문·알림에서 열기). how: scrollBehavior() 나 'instant'.
 *  가는 사이에 키보드가 내려가 목록 칸이 커지거나 위의 글이 자라면 다른 글에 멈춰요: 배치가 바뀔 때마다 다시 겨눠요(reaim). 손을 대면 그만둬요 */
export function goTo(el, row, how) {
  freeTop(el);
  goals.set(el, { row, how, top: -1, till: performance.now() + GOAL_MS, frame: 0 });
  reaim(el, true);
}
/** 글 하나나 맨 아래로 가는 중이면 지금 배치에서 다시 겨눠요. moved: 목록 칸이나 자리가 바뀌었을 수 있음. 가는 중이 아니면 false */
export function reaim(el, moved = false) {
  const goal = goalOf(el);
  if (!goal) return false;
  if (!el.clientHeight) return true; // 아직 보이지 않는 목록
  if (!goal.row) { step(el, goal); return true; }
  const top = aim(el, goal);
  if (!moved && Math.abs(top - goal.top) <= 1) return true;
  goal.top = top;
  goal.till = performance.now() + GOAL_MS;
  if (goal.how === 'instant') setTop(el, top, { going: true }); else glide(el, goal);
  return true;
}
/** 글 하나나 맨 아래로 가는 중이면 닿을 자리에서 끝까지의 거리. 아니면 null: 떠나는 자리가 맨 아래라고 새 글을 따라가거나 읽음으로 보지 않게 */
export const goalFromEnd = (el) => { const goal = goalOf(el); return goal && (goal.row ? el.scrollHeight - el.clientHeight - goal.top : 0); };

/**
 * 위로 넘기다 옛 글을 이어 받을 자리인지: 맨 위에 거의 다 왔거나, 사람이 위로 넘기는 중이면 한 화면 반 앞에서 미리(받는 사이 맨 위에 닿아 걸리지 않게).
 * ahead 가 거짓이면(받아도 줄이 늘지 않는 옛 기록) 맨 위에 거의 다 왔을 때만.
 * 앱이 옮긴 것이나 끝에서 튕겨 돌아오는 것은 넘기는 것이 아니에요: 글이 적은 방에서 저절로 거듭 받지 않게. 맨 아래로 굴러가는 중에는 받지 않아요
 */
export function wantsOlder(el, ahead = true) {
  if (glidesDown(el)) return false;
  const now = el.scrollTop;
  if (now < OLDER_PX || !ahead) return now < OLDER_PX;
  const [was, last] = holds.get(el)?.trail.slice(-2) || [];
  return !!last && last.top < was.top && performance.now() - last.at < TRAIL_MS && now < el.clientHeight * AHEAD && now < el.scrollHeight - el.clientHeight - 1;
}
