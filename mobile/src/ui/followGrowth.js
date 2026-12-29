// 대화 화면에서 글이 자랄 때 따라 내려가기. 자란 글의 머리가 화면 위로 밀려 나가지 않을 만큼만 내려가요(긴 글을 펼치면 첫 줄부터 읽게).
import { endOf } from './glide.js';
import { glidesDown, goalFromEnd, keepEnd, putOff, puts, reaim, regainTop, setTop } from './setTop.js';

/** 새 scrollTop. top: 자란 글의 머리가 화면 위에서 얼마나 아래에 있는지(이미 위로 올라가 있거나 끝까지 내려가야 하면 null) */
export function growthTop({ scrollTop, scrollHeight, clientHeight }, top = null) {
  const end = Math.max(0, scrollHeight - clientHeight);
  return top === null || top < 0 ? end : Math.min(end, scrollTop + top);
}

const tops = new WeakMap(); // 목록 칸마다 마지막으로 잰 위 끝

/**
 * 앱이 옮겨 둔 자리에 그대로 있는지(사람이 굴리지 않음). 그동안은 끝까지 남은 거리가 배치 때문에 달라진 것이라,
 * "맨 아래 근처를 보는 중"인지를 다시 재지 않고 옮기기 전 것을 써요.
 */
export function stillPut(el) {
  const put = puts.get(el);
  if (put && Math.abs(put.top - el.scrollTop) <= 1) return true;
  puts.delete(el);
  return false;
}
/** 읽던 글 위쪽의 높이가 바뀐 만큼 굴려요. 키보드·띠가 옮겨 둔 자리면 그 기억도 함께 옮겨, 내렸을 때 제자리로 돌아와요 */
export function shiftBy(el, by, from) { // from: 바뀌기 전 자리(목록이 짧아지면 브라우저가 끝에 맞춰 먼저 당겨요)
  if (from === undefined) { regainTop(el); from = el.scrollTop; } // 옛 글이 연달아 붙음: 앞의 것이 되돌아가 있으면 그것부터
  const put = puts.get(el);
  setTop(el, from + by, { past: [from], going: true, moved: by });
  if (put && Math.abs(put.top - from) <= 1) puts.set(el, { ...put, top: el.scrollTop });
  reaim(el, true);
}
const placeOf = (el) => el.scrollTop + (stillPut(el) ? puts.get(el).short : 0);
/** end: 끝을 보던 중. back: 끝에 걸리면 나중에 읽던 자리로 되돌아갈 것(키보드가 올라올 때). past: 배치를 바꾸기 전의 자리와 끝(setTop.js) */
function putAt(el, top, { end = false, back = true, past } = {}) {
  const was = el.scrollTop;
  setTop(el, top, { follow: end, past, going: true });
  const now = el.scrollTop;
  if (top >= 0 && (back || top <= now + 1)) { puts.set(el, { top: now, short: top - now, end }); return; }
  // 맨 위에 걸렸거나 키보드를 내리다 끝에 걸림: 되돌아갈 자리가 아니라 그냥 여기예요. 화면이 끝 근처인지 다시 재게 하고, 그대로라 굴림 알림이 오지 않으면 대신 알려요
  puts.delete(el);
  if (now === was) el.dispatchEvent?.(new Event('scroll'));
}
/** 앱이 옮겨 둔 읽던 자리인지. 끝과 겹쳐 보여도 끝을 보던 중이 아니에요 */
const isReading = (el) => stillPut(el) && !puts.get(el).end;
/** 목록 칸의 위 끝이 마지막으로 잰 뒤 얼마나 옮겨졌는지 */
function topMoved(el) {
  const area = el.parentNode; // 목록은 .msg-area 를 채워요. offsetTop 은 키보드·당겨 읽기의 transform 에 흔들리지 않아요
  const now = area?.offsetTop;
  if (now === undefined) return 0;
  const by = now - (tops.get(area) ?? now);
  tops.set(area, now);
  return by;
}

/** 머리 아래에 띠(승인·공지)가 생기거나 사라져 목록 칸의 위 끝이 옮겨졌으면, 올려 읽던 글이 화면에서 움직이지 않게 그만큼 굴려요. 맨 아래에 닿아 있으면 그대로. */
export function holdTop(el) {
  regainTop(el); // 굴림 알림이 오기 전이면 아직 되돌아간 자리예요: 그것을 읽던 자리로 여기지 않게
  const by = topMoved(el);
  if (!by) return;
  const reading = isReading(el);
  const far = endOf(el) - el.clientHeight - el.scrollTop;
  if (reading || far > 2) putAt(el, placeOf(el) + by, { end: !reading && far - by <= 2 });
  reaim(el, true);
}

/**
 * 배치를 바꾸고(fit) 읽던 글을 화면에서 lift 만큼 올려요(음수면 내려요). 바꾸기 전 자리에서 셈해요: 칸이 커지면 브라우저가 스크롤을 끝에 맞춰 먼저 당기기도 해서, 그 뒤 자리에 더하면 두 번 옮겨져요.
 * 배치와 함께 머리 아래 띠가 접히거나 카드의 높이가 바뀌어도 그 자리예요. 맨 아래를 보던 중이면 끝에 맞춰요. 맨 아래에서 다른 글로 막 떠난 참이면(goTo) 그 글로, 맨 아래로 굴러가는 중이면(glideEnd) 맨 아래로 이어서 가요.
 * 돌려주는 값: 글이 실제로 올라간 거리(끝에 맞췄으면 null)
 */
export function refit(list, lift, fit) {
  holdTop(list);
  if (glidesDown(list)) { fit(); topMoved(list); reaim(list, true); return null; }
  const was = list.scrollTop;
  const top = placeOf(list);
  const max = list.scrollHeight - list.clientHeight;
  const end = goalFromEnd(list) === null && !isReading(list) && max - was <= 1;
  const past = [was, max];
  fit();
  const by = topMoved(list);
  if (end) putAt(list, Math.max(0, list.scrollHeight - list.clientHeight), { end, past });
  else if (lift || by) putAt(list, top + lift + by, { back: lift >= 0, past });
  reaim(list, true);
  return end ? null : list.scrollTop - was - by;
}

/** ResizeObserver 가 알려 준 것 가운데 전보다 커진 글이나 줄어든 목록 칸이 있고 맨 아래를 보던 중(near)이면 따라 내려가요. 글이 줄거나 빠져 끝을 넘어서 있으면 끝에 맞춰요. heights: 글마다 마지막으로 잰 높이 */
export function followGrowth(el, entries, heights, near) {
  let top = Infinity;
  let end = false; // 보내는 중인 내 글: 붙은 안내 줄까지 늘 다 보이게
  let resized = false;
  for (const { target } of entries) {
    const now = target.offsetHeight;
    const was = heights.get(target);
    heights.set(target, now);
    if (target === el) { // 목록 칸 자신: 딱 맨 아래를 보던 중에 칸이 줄어 맨 아래 글이 그만큼 가려졌으면 따라 내려가요(키보드가 옮긴 것은 keyboard.js 가 이미 맞춤)
      if (was > now && Math.abs(endOf(el) - el.clientHeight - el.scrollTop - (was - now)) <= 2) end = true;
      resized = was !== undefined && was !== now;
      holdTop(el);
      continue;
    }
    if (was === undefined || now <= was) continue;
    if (target.classList.contains('pending')) end = true;
    else top = Math.min(top, target.getBoundingClientRect().top - el.getBoundingClientRect().top);
  }
  if (reaim(el, resized)) return; // 글 하나로 가는 중
  // 아래로 밀린 줄을 옮기는 동안은 scrollHeight 가 그만큼 늘어나 있어 진짜 끝을 써요(glide.js endOf)
  const grown = near && (end || top !== Infinity), tall = grown && endOf(el);
  if (grown && putOff(el, tall - el.clientHeight)) return; // 손으로 끝을 넘겨 튕기는 중
  if (grown) setTop(el, growthTop({ scrollTop: el.scrollTop, scrollHeight: tall, clientHeight: el.clientHeight }, end ? null : top), { follow: true });
  else keepEnd(el);
}
