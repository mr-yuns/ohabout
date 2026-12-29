// 키보드가 올라온 좁은 화면의 자리 나누기: 대화가 세 줄은 보이게 해요.
// 모자라면 덜 급한 것부터 줄여요: 1 머리 아래 띠(실행할 Mac·공지·한도 알림) → 2 큰 글씨면 머리의 둘째 줄 → 입력칸(글 세 줄까지, 나머지는 그 안에서 굴러가요) → 3 승인 띠(다른 곳의 승인을 알리는 하나뿐인 자리라 맨 나중에).
// 접은 단계는 화면 칸의 data-kb-fold 로 둬요(모양은 mobile.css). 쓰는 동안 들락거리지 않게 1·2 는 키보드가 내려갈 때 함께 돌아와요.
// 승인 띠는 자리가 다시 나면(글을 보내 입력칸이 한 줄로 돌아온 때) 바로 돌아오고, 키보드가 떠 있는 동안 새로 온 승인은 대화가 세 줄이 안 돼도 보여요: 답해야 일이 이어져요.
// 새 승인이어도 [보내기]까지 키보드 뒤로 밀리면 띠의 글은 접고 방패만 남겨요(data-kb-ask). 띠 높이만큼 자리가 나면 바로 펴요.
import { followGrowth, refit } from './followGrowth.js';

export const ROOM_EVENT = 'ohabout-kb-room'; // 남은 자리가 바뀌었으니 입력칸 높이를 다시 맞추라는 신호(parts.jsx useAutoGrow)
const LINES = 4.5; // rem. 글 세 줄
const STRIP = 3; // 승인 띠를 접는 단계
const STRIP_BAR = ':scope > .ap-strip';
const BANDS = ':scope > :is(.mac-row, .room-chips, .limit-note)';

let at = null; // 지금 쓰는 화면 { screen, area, list, dock, due, cap, strip, keep, typed, card, full }. due: 키보드가 오르는 동안 아직 배치에 반영하지 않은 높이 · cap: 자리와 상관없는 입력칸 한도 · strip: 승인 띠의 높이 · keep: 새 승인이라 [보내기]가 가려질 때만 접어요 · typed: 쓰던 글이 있음 · card, full: 승인 카드와 눌리지 않았을 때의 높이
let watch = null;
let frame = 0;
const heights = new Map(); // followGrowth 가 보는, 목록 칸을 마지막으로 잰 높이
const asks = new Set(); // 승인 띠로 이미 보여 준 승인(askMark)
let askMac = null; // 그 승인들을 보낸 Mac(remote.mac.sid. 계정이 다르면 이 번호도 달라요)

const need = () => LINES * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16);
/** 대화 h 가 세 줄이 되는지. 목록 높이는 정수로 재는데 세 줄은 소수(17px 글자에서 76.5)라 1px 까지는 봐줘요: 그 차이로 승인 띠가 접혔어요 */
const enough = (h) => h >= need() - 1;
/** 목록 칸이 머리와 입력창 뒤로 더 이어진 길이(sidePanel.css --lap). 가려져 보이지 않는 만큼이에요 */
const lapOf = (list) => { const s = getComputedStyle(list); return Math.max(0, -px(s.marginTop)) + Math.max(0, -px(s.marginBottom)); };
const seen = () => at.list.clientHeight - at.lap - at.due;
const folded = () => Number(at.screen.dataset.kbFold) || 0;
/** 입력칸 묶음이 화면 아래(키보드 뒤)로 넘친 높이. 키보드를 따라 움직이는 동안(transform)에도 흔들리지 않게 offsetTop 으로 */
const overOf = () => Math.max(0, at.dock.offsetTop + at.dock.offsetHeight - at.screen.clientHeight);
/** 대화 칸에 남은 높이(키보드가 오르며 줄어들 것까지 뺌). 음수면 그만큼 [보내기]가 키보드 뒤에 있어요 */
const spareOf = () => at.area.offsetHeight - overOf() - at.due;
const px = (v) => parseFloat(v) || 0;
/** 입력칸이 n 줄일 때의 높이 */
const linesOf = (field, n) => {
  const s = getComputedStyle(field);
  return n * parseFloat(s.lineHeight) + parseFloat(s.paddingTop) + parseFloat(s.paddingBottom) || 44;
};
const cardOf = () => at.screen.querySelector(':scope > .ai-dock:has(> .pm-card)');
/** 승인 띠가 차지하는 높이(접어 둔 동안은 마지막으로 잰 값). 이 화면에 띠가 없거나 다른 까닭으로 숨겼으면(카드가 있는 작업 화면, permit.css) 0 */
function stripOf() {
  const el = at.screen.querySelector(STRIP_BAR);
  if (el?.offsetHeight && folded() < STRIP) { const s = getComputedStyle(el); at.strip = el.offsetHeight + px(s.marginTop) + px(s.marginBottom); } else if (!el || folded() < STRIP || cardOf()) at.strip = 0;
  return at.strip;
}
/** 카드가 있는 작업 화면: 카드가 안에서 굴러가며 내줄 수 있는 높이(제목과 단추가 보이는 6rem 까지, permit.css). 이미 그보다 눌렸거나 입력칸이 화면 아래로 넘쳤으면 음수라, 그만큼 입력칸이 돌려줘요. 카드가 없으면 null */
function cardRoom() {
  const card = cardOf();
  if (!card) return null;
  const least = px(getComputedStyle(card).minHeight) || need() * 6 / LINES; // 큰 글씨로 낮은 화면은 가장 낮은 높이를 정해 두지 않아요
  const under = Math.max(0, at.list.clientHeight - at.lap - at.area.offsetHeight); // 자리가 모자라 카드 밑에 깔린 목록의 여백
  const ask = card.firstElementChild;
  if (at.card !== ask) { at.card = ask; at.full = Infinity; }
  if (at.area.offsetHeight) at.full = card.offsetHeight; // 대화가 남아 있으면 카드는 눌리지 않은 제 높이예요. 그것이 6rem 보다 낮으면(짧은 카드) 거기까지가 가장 낮은 높이
  return card.offsetHeight - Math.min(least, at.full) - under - overOf();
}

/** 대화 칸과 입력칸 묶음을 봐요. 카드가 있으면 대화가 이미 가장 낮아서, 사진·답장 줄이 붙거나 빠져도 대화의 높이는 그대로예요. 카드에 답해 숨었던 승인 띠가 나타날 때도 그래서 띠도 봐요 */
function observe() { for (const el of [at.area, at.dock, at.screen.querySelector(STRIP_BAR)]) if (el) watch?.observe(el); }
/** 지켜보는 칸을 다음 장면부터 다시 봐요(다시 보면 그때 한 번 알려 줘요) */
function rewatch() {
  watch?.disconnect();
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => { if (at) observe(); });
}

/** 입력칸이 커져도 되는 높이(cap 까지): 승인 띠를 둔 채 대화 세 줄(자리가 그 두 배도 안 되면 반)을 남겨요. 그 자리에 글 세 줄이 안 들어가면 승인 띠의 자리까지 써요(새 승인이면 띠 대신 대화를 한 줄까지 줄여 세 줄). 카드가 있으면 대화와 카드가 차례로 내준 자리로 세 줄 */
export function fieldRoom(field, cap = Infinity) {
  if (!field || !at?.list.isConnected || !at.dock.contains(field)) return cap;
  at.cap = cap;
  if (at.typed !== !!field.value) rewatch(); // 한 줄짜리 글을 보냈거나 지웠으면 칸의 높이가 그대로라 따로 살펴요. 쓰기 시작할 때는 아래 단추가 두 줄이 됐다 한 줄로 돌아온 뒤에 한 번 더
  at.typed = !!field.value;
  const strip = stripOf();
  const bands = [...at.screen.querySelectorAll(BANDS)].reduce((sum, el) => sum + el.offsetHeight, 0); // 접으면 생길 자리
  const all = seen() + field.offsetHeight + bands + (folded() < STRIP ? 0 : -strip); // 승인 띠를 둔 채 대화와 입력칸이 나눌 높이
  const share = (h) => Math.max(h - need(), h / 2);
  const three = linesOf(field, 3);
  const card = cardRoom();
  let room = share(all);
  if (room < three && strip) room = Math.max(room, at.keep ? Math.min(three, all - need() / 2) : share(all + strip));
  if (card !== null) room = Math.min(Math.max(room, three), all + card); // 글을 먼저 쓰든 사진을 먼저 붙이든 같은 높이
  return Math.min(cap, Math.max(linesOf(field, 1), room));
}

/** 입력칸 높이가 지금 자리와 맞지 않는지: 한도보다 크거나, 더 커질 수 있는데 글이 가려져 있어요(글을 넣는 순간 아래 단추가 두 줄이 됐다 한 줄로 돌아온 때) */
function misfit() {
  const field = at.dock.querySelector('textarea');
  if (!field) return false;
  const max = fieldRoom(field, at.cap);
  return field.offsetHeight > max + 1 || (field.offsetHeight < max - 1 && field.scrollHeight > field.offsetHeight + 1);
}

/** 접어 둔 승인 띠를 펴도 되는지: 새 승인이면 띠가 들어갈 자리만 있으면 되고, 아니면 펴도 대화가 세 줄. 쓰던 글이 있으면 한 줄 더 남을 때만(줄 하나를 오갈 때마다 들락거리지 않게) */
function canOpen() {
  if (folded() < STRIP) return false;
  if (!at.screen.querySelector(STRIP_BAR)) return true;
  if (at.keep) return spareOf() >= at.strip;
  const field = at.dock.querySelector('textarea');
  const spare = field?.value ? linesOf(field, 2) - linesOf(field, 1) : 0;
  return enough(seen() - at.strip - spare);
}

const again = () => { if (misfit()) window.dispatchEvent(new Event(ROOM_EVENT)); };
/** 대화가 세 줄이 안 보이면 보일 때까지 접고 입력칸을 남은 자리에 맞춰요. 목록 자리는 부르는 쪽이 지켜요(followGrowth.js refit) */
function fold() {
  stripOf();
  if (canOpen()) at.screen.dataset.kbFold = STRIP - 1;
  for (let step = folded() + 1; step < STRIP && !enough(seen()); step++) at.screen.dataset.kbFold = step;
  again();
  if (!enough(seen()) && !(at.keep && spareOf() >= -1) && at.strip && folded() < STRIP) { at.screen.dataset.kbFold = STRIP; again(); }
  heights.set(at.list, at.list.offsetHeight);
}

// 쓰는 동안 줄이 늘거나 답장 줄·사진·상태 줄이 생겨 목록 칸이 줄었을 때, 보낸 뒤 다시 늘었을 때
function look() {
  if (!at?.list.isConnected || at.due) return;
  followGrowth(at.list, [{ target: at.list }], heights, true); // 화면의 관찰자보다 먼저 불려도, 맨 아래를 보던 중이면 끝에 맞춘 뒤 접어요
  if (enough(seen()) && !misfit() && !canOpen()) return;
  const now = () => `${at.area.offsetHeight} ${at.dock.offsetHeight} ${folded()}`;
  const was = now();
  refit(at.list, 0, fold);
  if (now() === was) return;
  rewatch(); // 지켜보는 칸을 여기서 바꿨어요: 이번 장면에 또 알리지 않게
}

const UNDATED = '?';
/** 승인을 알아보는 표시. 번호는 Mac 앱을 켤 때마다 1부터라 생긴 시각을 함께 봐요. 시각을 보내지 않는 옛 Mac 은 무엇을 묻는지로 */
export const askMark = (a) => (a.createdAt ? `${a.id} ${a.createdAt}` : UNDATED + JSON.stringify([a.id, a.kind, a.tool, a.scope?.key ?? a.scope?.roomId, a.svcBot?.botId, a.summary, a.questions?.[0]?.question]));
/** 승인을 보내는 Mac 이 바뀜(aiFeed.js ApprovalQueue). 다른 Mac·계정이면 모두 잊고, 꺼졌으면(null) 시각이 없는 것만: 다시 켜진 옛 Mac 의 같은 번호는 새 승인이에요 */
export function askFrom(mac) {
  if (mac && mac !== askMac) { asks.clear(); askMac = mac; }
  if (!mac) for (const m of asks) if (m.startsWith(UNDATED)) asks.delete(m);
}
/** 승인 띠가 그려질 때마다(Approvals.jsx ApprovalStrip) 띠가 알리는 승인(askMark)을 받아요. 키보드가 떠 있는 동안 처음 온 것이 있으면 띠를 펴 두고, [보내기]가 가려질 만큼 좁으면 방패만 남겨요 */
export function seeAsks(marks) {
  const fresh = marks.some((m) => !asks.has(m));
  for (const m of marks) asks.add(m);
  if (!fresh || !at) return;
  at.keep = true;
  at.screen.dataset.kbAsk = ''; // 접혀도 방패는 보이게(mobile.css)
  look();
  rewatch(); // 띠가 방금 생겼을 수 있어요
}

/** 키보드를 올린 화면. parts: keyboard.js partsOf. due: 키보드가 다 오르면 줄어들 높이 */
export function openRoom(screen, parts, due = 0) {
  if (!parts?.list || !parts.dock) return;
  if (at?.screen === screen && (at.dock === parts.dock || due < 0)) { at.due = due; return; } // 내려가는 중이면 접은 것은 배치와 함께(closeRoom) 되돌려요
  closeRoom();
  at = { screen, area: parts.area, list: parts.list, dock: parts.dock, due, lap: lapOf(parts.list), cap: Infinity, strip: 0, keep: false, typed: false, card: null, full: Infinity };
  heights.set(at.list, at.list.offsetHeight);
  watch = typeof ResizeObserver === 'function' ? new ResizeObserver(look) : null;
  observe();
}

/** 배치를 바꾸며 부르는 것(refit 안에서): due 만큼 더 줄어들 것까지 보고 접어요 */
export function makeRoom(due = 0) {
  if (!at?.list.isConnected) return;
  at.due = due;
  fold();
}

/** 키보드가 내려갔어요: 접은 것을 함께 되돌려요 */
export function closeRoom() {
  watch?.disconnect();
  cancelAnimationFrame(frame);
  if (at) { delete at.screen.dataset.kbFold; delete at.screen.dataset.kbAsk; heights.delete(at.list); }
  at = null;
}
