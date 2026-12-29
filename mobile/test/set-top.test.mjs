// iOS 웹뷰는 이미 있던 글이 자라거나 목록 칸이 줄어든 바로 그때 정한 자리를 25ms쯤 뒤에 앞 자리로 되돌려요(손을 대지 않아도 굴림 알림이 와요). 되돌림을 흉내 내 셈(setTop.js)과 진짜 화면으로 봐요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load, phone, quietRoom } from './support/screen.mjs';
import { anchoring, frames, openRoom } from './support/roomWorld.mjs';

const { freeTop, glideEnd, glidesDown, setTop, stopped, toEnd, wantsOlder } = await load('ui/setTop.js');
const { followGrowth, holdTop, refit, shiftBy } = await load('ui/followGrowth.js');
const { fitList } = await load('ui/keyboard.js');
const { SvcBotChat } = await load('ui/SvcBots.jsx');

/** 브라우저처럼 0~끝에 걸리는 목록. back(자리): 웹뷰가 되돌림 · hear(이름): 손가락·바퀴 · reads: 자리를 읽은 수 · loose: iOS 처럼 높이가 바뀔 때만 새 끝으로 당겨지고, 웹뷰는 끝을 넘은 자리로도 되돌림 */
function list(scrollHeight, clientHeight, top = 1e6, loose = false) {
  const hands = {};
  let at = top, reads = 0;
  const clamp = () => (at = Math.max(0, Math.min(at, el.scrollHeight - el.clientHeight)));
  const end = () => el.scrollHeight - el.clientHeight; let room;
  const real = () => { if (!loose || room !== end()) { room = end(); clamp(); } return at; };
  const el = { parentNode: { offsetTop: 100 }, children: [], scrollHeight, clientHeight, get offsetHeight() { return this.clientHeight; }, getBoundingClientRect: () => ({ top: 0 }),
    get scrollTop() { reads += 1; return real(); }, set scrollTop(v) { at = v; clamp(); }, addEventListener(kind, fn) { (hands[kind] ||= []).push(fn); }, contains: (node) => !!node?.mine };
  clamp(); // 처음부터 끝에 걸린 자리
  const hear = (kind, e) => { for (const fn of hands[kind] || []) fn(e); };
  return { el, hear, at: real, put: (v) => { real(); at = v; }, back: (v) => { real(); at = v; real(); hear('scroll'); }, reads: (fn) => { reads = 0; fn(); return reads; } };
}
const KB = 302; // 키보드로 목록이 올라가는 거리
// 시계를 붙들어 둬요: 되돌리는 것은 자리를 정한 바로 뒤만이라(200ms), 컴퓨터가 바빠 시험이 늦어지면 다른 때로 읽혀요
const clock = (t, p = {}) => { let now = performance.now() + 10000; t.mock.method(performance, 'now', () => now); return (p.later = (ms) => { now += ms; }); };

test('맨 아래를 따라 내려간 자리를 웹뷰가 되돌려도 다시 맨 아래. 두 번 되돌려도 같음', () => {
  const p = list(1932, 600);
  p.el.scrollHeight += 36; toEnd(p.el);
  assert.equal(p.at(), 1368);
  p.back(1332); assert.equal(p.at(), 1368, '마지막 글이 36px 가려진 채 남음');
  p.back(1332); assert.equal(p.at(), 1368);
});
test('끝에서 조금 위를 보던 중이면 자라기 전의 끝으로 되돌아오기도 함: 그래도 새 끝', () => {
  const p = list(1932, 600, 1312), heights = new WeakMap(), row = { offsetHeight: 48, classList: { contains: () => false }, getBoundingClientRect: () => ({ top: 560 }) };
  followGrowth(p.el, [{ target: row }], heights, true);
  p.el.scrollHeight += 36; row.offsetHeight += 36; followGrowth(p.el, [{ target: row }], heights, true);
  assert.equal(p.at(), 1368);
  p.back(1332); assert.equal(p.at(), 1368);
});
test('손가락이 닿았거나 바퀴로 굴렸으면 건드리지 않음', () => {
  for (const kind of ['touchstart', 'touchmove', 'touchend', 'wheel']) {
    const p = list(1932, 600); p.el.scrollHeight += 36; toEnd(p.el);
    p.hear(kind); p.back(1332); assert.equal(p.at(), 1332, kind);
  }
});
test('이미 굴러가던 것(관성)이 앞 자리를 지나 위로 가면 사람이 굴린 것: 그 뒤로도 그만둠', () => {
  const p = list(1932, 600); p.el.scrollHeight += 36; toEnd(p.el);
  p.back(1320); assert.equal(p.at(), 1320);
  p.back(1332); assert.equal(p.at(), 1332);
});
test('한참 뒤에 앞 자리로 온 것은 되돌린 것이 아님', (t) => {
  const wait = clock(t), p = list(1932, 600); p.el.scrollHeight += 36; toEnd(p.el);
  wait(1100); p.back(1332); assert.equal(p.at(), 1332);
});
test('연달아 정하면 마지막 자리만: 더 앞의 자리로 되돌아와도, 다른 글로 옮긴 뒤에도 앞의 것을 되살리지 않음', () => {
  const p = list(1932, 600);
  p.el.scrollHeight += 36; toEnd(p.el); p.el.scrollHeight += 40; toEnd(p.el);
  p.back(1332); assert.equal(p.at(), 1408);
  p.back(1368); assert.equal(p.at(), 1408);
  setTop(p.el, 300); p.back(1408); assert.equal(p.at(), 300, '끝이 아니라 새로 정한 자리');
  freeTop(p.el); p.back(1332); assert.equal(p.at(), 1332, '다른 글이 보이게 옮기는 중(scrollIntoView)');
});
const flick = (p) => { p.hear('touchstart'); p.hear('touchmove'); p.hear('touchend'); }; // 손가락으로 넘김
test('손으로 넘기는 동안은 알림마다 지금 자리만 한 번 읽음', (t) => {
  const wait = clock(t), p = list(1932, 600); p.el.scrollHeight += 36; toEnd(p.el);
  assert.ok(p.reads(() => p.hear('scroll')) <= 3, '자리를 정한 바로 뒤의 알림');
  wait(250); flick(p); p.back(900);
  assert.equal(p.reads(() => { for (let i = 0; i < 200; i += 1) { wait(16); p.hear('scroll'); } }), 200, '사람이 굴리는 동안');
});
// 위로 빠르게 넘기는 중에 옛 글이 붙으면 웹뷰는 관성으로 굴러가던 자리를 붙기 전 높이로 센 채 몇 번 더 알려요. 그대로 두면 붙은 만큼(수천 px) 옛날로 건너뛰어요(S5P-38)
const older = (top = 100, by = 3000) => { const p = list(4000, 600, top); p.el.scrollHeight += by; shiftBy(p.el, by); return p; };
test('옛 글을 위에 붙인 자리: 붙기 전 높이로 센 자리면 붙은 만큼 옮기고, 관성으로 더 넘긴 만큼은 살림', (t) => {
  clock(t);
  const p = older(); assert.equal(p.at(), 3100);
  p.back(100); assert.equal(p.at(), 3100, '보던 글이 3000px 달아남');
  p.back(62); assert.equal(p.at(), 3062, '38px 더 넘긴 채 되돌아옴');
  p.back(0); assert.equal(p.at(), 3000, '맨 위에 닿았던 것');
  p.back(2950); assert.equal(p.at(), 2950, '새 높이로 이어서 넘김');
  p.back(2700); assert.equal(p.at(), 2700, '빠르게 넘김');
});
test('그사이 손가락이 다시 닿아도(이어서 넘기기) 붙은 만큼은 맞춤', (t) => {
  clock(t);
  for (const kind of ['touchstart', 'touchmove', 'touchend']) {
    const p = older(); p.hear(kind); p.back(80); assert.equal(p.at(), 3080, kind);
    p.hear(kind); p.back(3020); assert.equal(p.at(), 3020, `${kind}: 손을 따라감`);
  }
});
test('한 번 더 붙은 바로 뒤에 온 것도, 알림이 오기 전에 또 붙은 것도 붙은 만큼', (t) => {
  clock(t);
  const p = older(); p.back(40); assert.equal(p.at(), 3040);
  p.el.scrollHeight += 2000; shiftBy(p.el, 2000); assert.equal(p.at(), 5040);
  p.back(3000); assert.equal(p.at(), 5000);
  const q = older(); q.el.scrollTop = 60; // 되돌아갔지만 아직 알림이 오지 않음
  q.el.scrollHeight += 2000; shiftBy(q.el, 2000); assert.equal(q.at(), 5060);
});
test('붙은 지 한참 뒤에 옛 글 쪽으로 멀리 간 것은 사람이 간 것. 앱이 다른 곳으로 옮길 때도 그만둠', (t) => {
  const wait = clock(t);
  let p = older(); wait(250); p.back(100); assert.equal(p.at(), 100);
  p = older(); for (let i = 0; i < 20; i += 1) { wait(100); p.back(100); } assert.equal(p.at(), 100, '끝없이 맞서지 않음');
  p = older(); freeTop(p.el); p.back(100); assert.equal(p.at(), 100, '맨 아래로·다른 글로 굴러가기');
});
test('조금 붙었어도 넘기던 빠르기로 가림: 앞 자리와 우연히 겹친 것은 끌어내리지 않음', (t) => {
  const wait = clock(t);
  const run = (gap, to) => { // 16ms 마다 80px 씩 넘기던 중 200px 이 붙음
    const p = list(4000, 600, 920); freeTop(p.el); wait(6000); flick(p); for (let y = 840; y >= 600; y -= 80) { wait(16); p.back(y); }
    p.el.scrollHeight += 200; shiftBy(p.el, 200); assert.equal(p.at(), 800); wait(gap); p.back(to); return p.at();
  };
  assert.equal(run(40, 600), 600, '새 배치로 200px 더 넘겨 붙기 전 자리와 같아짐'); assert.equal(run(16, 520), 720, '앞 배치로 센 것');
  const p = older(100, 200); p.back(100); assert.equal(p.at(), 300, '멈춘 채 앞 자리 그대로 되돌림');
});
// 손가락: 목록 위의 touch 알림(y 는 화면에서의 높이, ms 는 앞 알림에서 지난 때)
const finger = (p, wait, y) => { const mine = { mine: true, isConnected: true }, tell = (kind, y) => p.hear(kind, { target: mine, touches: kind === 'touchend' ? [] : [{ target: mine, clientY: y }] });
  tell('touchstart', y); return { to: (y, ms = 16) => { wait(ms); tell('touchmove', y); }, up: () => tell('touchend') }; };
test('맨 위에서 옛 글이 조금 붙은 바로 뒤 손으로 빠르게 넘겨도 끌어내리지 않음. 앞 배치로 센 자리면 맞춤', (t) => {
  const wait = clock(t), top = () => older(0, 400);
  let p = top(), hand = finger(p, wait, 200); hand.to(350); hand.to(500); p.back(100); assert.equal(p.at(), 100, '300px 끌어 올린 것');
  hand.to(530); p.back(70); assert.equal(p.at(), 70);
  p = top(); hand = finger(p, wait, 200); for (const y of [250, 300, 350]) hand.to(y); hand.up(); wait(60); p.back(75); assert.equal(p.at(), 75, '손을 뗀 뒤 관성으로 더 감');
  p = top(); hand = finger(p, wait, 200); hand.to(260); p.back(0); assert.equal(p.at(), 400, '앞 배치로는 맨 위라 끌려 올라가지 않음');
  p = older(1000, 400); hand = finger(p, wait, 200); hand.to(260); p.back(940); assert.equal(p.at(), 1340, '앞 배치로 센 채 손을 따라옴');
});
test('두 번 연달아 붙어도 빠르게 넘긴 것은 그대로', (t) => {
  const wait = clock(t), p = list(4000, 600, 1000); freeTop(p.el); wait(6000); flick(p); for (let y = 900; y >= 600; y -= 100) { wait(16); p.back(y); }
  p.el.scrollHeight += 400; shiftBy(p.el, 400); p.el.scrollHeight += 400; shiftBy(p.el, 400); assert.equal(p.at(), 1400);
  wait(60); p.back(1050); assert.equal(p.at(), 1050);
});
test('새로 붙은 글까지 넘겨 올라간 뒤에는 맨 위 가까이에서도 앞 배치로 읽지 않음', (t) => {
  const wait = clock(t), p = list(4000, 600, 1000); freeTop(p.el); wait(6000); flick(p); for (let y = 900; y >= 600; y -= 100) { wait(16); p.back(y); }
  p.el.scrollHeight += 400; shiftBy(p.el, 400); for (let y = 900; y >= 200; y -= 100) { wait(16); p.back(y); assert.equal(p.at(), y); }
  wait(30); p.back(10); assert.equal(p.at(), 10);
});
test('옛 글이 붙은 뒤 이어서 넘겨도 끌어당기지 않고, 1초 뒤로는 지금 자리만 읽음', (t) => {
  const wait = clock(t), p = older(); flick(p);
  for (let y = 3050; y > 2000; y -= 50) { wait(16); const at = y; assert.ok(p.reads(() => p.back(at)) <= 3); assert.equal(p.at(), at); }
  for (let i = 0; i < 70; i += 1) { wait(16); p.hear('scroll'); } p.back(900); assert.equal(p.reads(() => { for (let i = 0; i < 60; i += 1) { wait(16); p.hear('scroll'); } }), 60);
});
test('적게 붙고 알림이 늦게 와도 넘기던 빠르기로 어느 배치의 자리인지 가림', (t) => {
  const wait = clock(t);
  const run = (from, gap, to, touch) => { // 16ms 마다 80px 씩 넘기던 중 400px 이 붙고, gap 뒤에 to 로 알림
    const p = list(4000, 600, from + 320); freeTop(p.el); wait(6000); flick(p);
    for (let y = from + 240; y >= from; y -= 80) { wait(16); p.back(y); }
    p.el.scrollHeight += 400; shiftBy(p.el, 400); assert.equal(p.at(), from + 400); if (touch) p.hear('touchstart');
    wait(gap); p.back(to); return p.at();
  };
  assert.equal(run(1180, 100, 1120), 1120, '새 배치로 460px 더 넘긴 것: 끌어내리지 않음');
  assert.equal(run(1180, 100, 720), 1120, '앞 배치로 센 것');
  assert.equal(run(160, 100, 70), 70); assert.equal(run(160, 100, 0), 400, '앞 배치로는 맨 위에 닿아 멈춤');
  assert.equal(run(1180, 100, 1180, true), 1580, '손을 대 멈춘 채 앞 배치로 옴');
  // 다른 글로 건너뛴 것은 넘기던 빠르기가 아님
  const p = list(4000, 600, 200); freeTop(p.el); p.back(200); wait(16); freeTop(p.el); p.back(1500); p.el.scrollHeight += 400; shiftBy(p.el, 400);
  wait(16); p.back(1900); assert.equal(p.at(), 1900); wait(16); p.back(1500); assert.equal(p.at(), 1900);
});
// 글이 지워지면 읽는 자리는 그 자리에서 새 끝으로 당겨져 있고, 25ms쯤 뒤 웹뷰가 줄기 전 자리로 되돌려 입력칸 위가 비어요(S5P-33). 앞 자리가 어디에도 남지 않아 "끝을 넘어 있음"으로 봐요
test('맨 아래를 보던 중에 큰 글이 지워져 줄어도 입력칸 위가 비지 않음', (t) => {
  const wait = clock(t), p = list(4608, 600, 1e6, true); assert.equal(p.at(), 4008);
  p.el.scrollHeight -= 283; toEnd(p.el); assert.equal(p.at(), 3725);
  p.back(3725); wait(16); p.back(4008); assert.equal(p.at(), 3725, '283px 빈 채 남음');
  wait(16); p.back(4008); assert.equal(p.at(), 3725, '한 번 더 되돌려도');
  wait(2000); p.back(4008); assert.equal(p.at(), 3725, '늦게 되돌려도');
});
// '맨 아래로'(⌄)의 부드러운 굴림 뒤에는 배치가 바뀔 때마다 그때 닿은 자리로 되돌려요: 보낸 글이 붙은 때와 서버가 받은 때가 200ms 넘게 떨어져 있어도
test('맨 아래로 단추로 내려온 자리는 나중에 거듭 되돌려도 따라감. 손으로 굴린 뒤에는 잊음', (t) => {
  const wait = clock(t), p = list(4608, 600, 1e6, true); toEnd(p.el); wait(1000);
  const down = () => { freeTop(p.el); for (const y of [3600, 3900, 4008]) { wait(30); p.back(y); assert.equal(p.at(), y, '굴러가는 중'); } wait(1000); };
  down(); p.el.scrollHeight += 917; toEnd(p.el); assert.equal(p.at(), 4925);
  wait(25); p.back(4008); assert.equal(p.at(), 4925); wait(700);
  p.el.scrollHeight += 20; toEnd(p.el); wait(25); p.back(4008); assert.equal(p.at(), 4945, '보낸 글이 화면 아래로 917px 숨음');
  wait(600); p.back(4008); assert.equal(p.at(), 4945, '그리느라 바빠 늦게 옴');
  wait(1100); p.back(4008); assert.equal(p.at(), 4008, '배치가 바뀐 바로 뒤가 아니면 되돌린 것이 아님');
  toEnd(p.el); wait(700); p.hear('touchstart'); p.hear('touchmove'); p.hear('touchend'); wait(700);
  p.el.scrollHeight += 20; toEnd(p.el); wait(25); p.back(4008); assert.equal(p.at(), 4008, '손으로 굴린 뒤');
});
test('여러 글이 잇달아 빠져도 마지막 끝. 다 빠져 화면보다 짧아지면 맨 위', (t) => {
  const wait = clock(t), p = list(4608, 600, 1e6, true);
  for (const cut of [283, 43, 19]) { p.el.scrollHeight -= cut; toEnd(p.el); }
  assert.equal(p.at(), 3663); wait(20); p.back(4008); assert.equal(p.at(), 3663); wait(20); p.back(3725); assert.equal(p.at(), 3663);
  p.el.scrollHeight = 500; toEnd(p.el); wait(20); p.back(3663); assert.equal(p.at(), 0);
});
test('끝에서 조금 위를 읽던 중에 아래 글이 빠져 끝을 넘어도 끝까지만', (t) => {
  clock(t);
  const p = list(4608, 600, 3850, true), heights = new WeakMap(), row = { offsetHeight: 48, classList: { contains: () => false }, getBoundingClientRect: () => ({ top: 300 }) };
  freeTop(p.el); followGrowth(p.el, [{ target: row }], heights, false); assert.equal(p.at(), 3850);
  p.el.scrollHeight -= 283; followGrowth(p.el, [{ target: { ...row } }], heights, false); assert.equal(p.at(), 3725);
  p.back(3850); assert.equal(p.at(), 3725);
  // 굴림 알림 없이 끝을 넘어 있는 채로 글 크기 알림만 옴
  p.el.scrollTop = 3700; p.el.scrollHeight -= 100; p.at(); const q = list(4608, 600, 1e6, true); freeTop(q.el); q.el.scrollHeight -= 283; q.at(); q.put(4008);
  followGrowth(q.el, [{ target: row }], heights, false); assert.equal(q.at(), 3725);
  // 위를 읽던 중이면 그대로
  const r = list(4608, 600, 700, true); freeTop(r.el); r.el.scrollHeight -= 283; followGrowth(r.el, [{ target: row }], heights, false); r.back(700); assert.equal(r.at(), 700);
});
test('여섯 번째 되돌림 뒤에 웹뷰가 멈추면 그때 끝으로', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const tick = clock(t), wait = (ms) => { tick(ms); t.mock.timers.tick(ms); }, p = list(4608, 600, 1e6, true); p.el.scrollHeight -= 283; toEnd(p.el);
  for (let i = 0; i < 6; i += 1) { wait(16); p.back(4008); } assert.equal(p.at(), 4008); wait(200); assert.equal(p.at(), 3725);
});
test('손으로 끝을 넘겨 튕기는 동안은 그대로 둠. 멈춘 뒤에도 끝을 넘어 있으면 그때 끝으로', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const tick = clock(t), wait = (ms) => { for (let i = 0; i < ms; i += 10) { tick(10); t.mock.timers.tick(10); } };
  const p = list(4608, 600, 1e6, true); toEnd(p.el); wait(500);
  p.hear('touchstart'); p.hear('touchmove');
  for (const y of [4030, 4060, 4090]) { wait(20); assert.equal(p.reads(() => p.back(y)), 1); assert.equal(p.at(), y, '손을 따라감'); }
  wait(1000); assert.equal(p.at(), 4090, '끝을 넘긴 채 누르고 있음');
  p.hear('touchend');
  for (const y of [4080, 4060, 4040, 4020, 4010, 4008]) { wait(20); assert.equal(p.reads(() => p.back(y)), 1); assert.equal(p.at(), y, '튕겨 돌아오는 중'); }
  wait(400); assert.equal(p.at(), 4008);
  // 관성으로 끝에 닿아 튕기는 사이 글이 지워짐: 기다리지 않고 새 끝으로
  p.hear('touchstart'); p.hear('touchmove'); p.hear('touchend'); wait(20); p.back(4030); wait(20); p.back(4008);
  p.el.scrollHeight -= 283; toEnd(p.el); assert.equal(p.at(), 3725); wait(20); p.back(4020); assert.equal(p.at(), 3725); wait(300); assert.equal(p.at(), 3725);
});
/** 시계와 기다리는 일을 함께 넘겨요. block: 화면이 그만큼 막혔다 풀림(밀린 차례가 굴림 알림보다 먼저) */
const hands = (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const tick = clock(t), block = (ms) => { tick(ms); t.mock.timers.tick(ms); };
  return { block, wait: (ms) => { for (let i = 0; i < ms; i += 2) block(2); } };
};
test('구르다 화면이 막혀 알림이 끊겨도 끝에서 튕기는 것을 끊지 않음. 멈춘 뒤에도 끝을 넘어 있으면 그때 끝으로', (t) => {
  // idle: 화면은 돌고 알림만 끊김
  for (const [idle, ...stall] of [[0, 160], [0, 200], [0, 400], [0, 170, 190], [0, 1200], [1, 160], [1, 210], [1, 400], [1, 1200]]) {
    t.mock.restoreAll(); t.mock.timers.reset(); const { wait, block } = hands(t), pause = idle ? wait : block, p = list(4608, 600, 1e6, true); setTop(p.el, 2000); wait(500);
    p.hear('touchstart'); p.hear('touchmove'); wait(16); p.back(2600); p.hear('touchend');
    for (const y of [3000, 3300, 3600]) { wait(16); p.back(y); }
    for (const ms of stall) pause(ms);
    for (const y of [4030, 4070, 4090]) { wait(6); p.back(y); p.last = y; assert.equal(p.at(), y, `${idle} ${stall} 끊긴 뒤 튕김이 끊김`); wait(10); }
    pause(stall[0]); for (const y of [4060, 4030, 4012]) { assert.equal(p.at(), p.last, `${idle} ${stall} 튕기다 끊긴 사이 옮김`); wait(6); p.back(y); assert.equal(p.at(), y); p.last = y; wait(10); }
    p.back(4008); wait(400); assert.equal(p.at(), 4008);
    // 다 멈춘 뒤 글이 지워진 것은 바로 맞춤
    p.el.scrollHeight -= 283; toEnd(p.el); wait(20); p.back(4008); assert.equal(p.at(), 3725, `${idle} ${stall} 멈춘 뒤`);
  }
});
test('구르는 사이 글이 붙었다 지워져 줄어든 끝을 넘어도 바로 끝으로. 끝을 넘긴 채 5초 넘게 잡고 있다 놓아도 튕김은 그대로', (t) => {
  const { wait } = hands(t), p = list(4608, 600, 1e6, true); toEnd(p.el); wait(500);
  p.hear('touchstart'); p.hear('touchmove'); p.hear('touchend'); wait(20); p.back(4000); p.el.scrollHeight += 300; toEnd(p.el); wait(20); p.el.scrollHeight -= 283; toEnd(p.el); wait(20); p.back(4308); assert.equal(p.at(), 4025); wait(260); assert.equal(p.at(), 4025);
  p.hear('touchstart'); p.hear('touchmove'); wait(16); p.back(4100); wait(6000); p.hear('touchend');
  for (const y of [4090, 4060, 4030]) { wait(16); p.back(y); assert.equal(p.at(), y, '놓은 뒤 튕김이 끊김'); }
});
// 당겨서 새로 고쳐 옛 줄이 정리되면(48 → 40) 손을 뗀 바로 뒤라 "튕기는 중"으로 보고 0.1~0.27초 하얗게 비었어요(S5P-66, 2026-12-28 시뮬레이터에서 잰 자리 그대로)
const pullEnd = (t, y = 500) => {
  t.mock.restoreAll(); t.mock.timers.reset(); const w = hands(t), p = list(3884, 480, 1e6, true), on = { mine: true, isConnected: true }; toEnd(p.el); w.wait(700);
  const tell = (kind, touches) => p.hear(kind, { target: on, touches }), f = { down: (at) => tell('touchstart', [{ target: on, clientY: y = at }]), move: (at) => tell('touchmove', [{ target: on, clientY: y = at }]), up: () => tell('touchend', []) };
  f.down(y); return { ...p, ...w, f, pull: (...tops) => { for (const top of tops) { w.wait(16); f.move(y - 2 * (top - p.at())); p.back(top); assert.equal(p.at(), top, '손을 따라감'); } } };
};
const cuts = { '맨 아래로 맞춤': (p) => toEnd(p.el), '글 크기 알림만': (p) => { p.put(p.at()); followGrowth(p.el, [], new WeakMap(), false); } };
for (const [how, fit] of Object.entries(cuts)) test(`당겨서 새로 고친 바로 뒤 옛 줄이 정리돼도 하얗게 비지 않음(S5P-66): ${how}`, (t) => {
  for (const later of [16, 40, 120]) {
    const p = pullEnd(t); p.pull(3416, 3438, 3458, 3477, 3494); p.wait(14); p.f.up();
    p.el.scrollHeight += 52; p.el.scrollTop = p.el.scrollHeight; p.wait(8); p.back(3456); p.wait(later); // 도는 표시가 열림
    p.el.scrollHeight = 3112; fit(p); assert.equal(p.at(), 2632);
    p.wait(24); p.back(3456); assert.equal(p.at(), 2632, `${later} 뒤 정리되면 824px 비어 있음`); p.wait(16); p.back(3456); assert.equal(p.at(), 2632, '거듭 되돌려도');
    p.put(3456); toEnd(p.el); assert.equal(p.at(), 2632, '되돌아간 채 다른 것이 바뀜');
    p.put(3456); p.wait(250); assert.equal(p.at(), 2632, '알림 없이 되돌려도 멈춘 뒤에는');
    p.el.scrollHeight -= 52; fit(p); p.wait(20); p.back(2632); assert.equal(p.at(), 2580, '도는 표시가 닫힘');
    p.f.down(500); p.f.move(480); p.wait(16); p.back(2620); assert.equal(p.at(), 2620, '다음에 당기는 것은 그대로'); p.f.up(); p.wait(16); p.back(2600); assert.equal(p.at(), 2600);
  }
});
test('손가락이 닿은 채 목록이 줄면 바로 새 끝. 되돌린 자리만 다시 맞추고, 새 끝에서 이어 당기는 것은 손을 따라감', (t) => {
  for (const [cut, over] of [[824, 60], [43, 60], [43, 0]]) {
    const p = pullEnd(t), end = 3404 - cut, was = 3404 + over; p.pull(3404 + over / 2, was);
    p.el.scrollHeight -= cut; toEnd(p.el); assert.equal(p.at(), end, `${cut}·${over}`);
    p.wait(16); p.back(was); assert.equal(p.at(), end, `${cut}·${over} 닿은 채 비어 있음`);
    p.put(was); toEnd(p.el); assert.equal(p.at(), end, `${cut}·${over} 되돌아간 채 다른 것이 바뀜`);
    p.pull(end + 10, end + 20, end + 30); toEnd(p.el); assert.equal(p.at(), end + 30, '당기던 것이 끊김');
    p.back(was + 30); assert.equal(p.at(), end, '더 당긴 뒤 되돌린 자리'); p.pull(end + 12); p.wait(1200); assert.equal(p.at(), end + 12, '끝을 넘긴 채 누르고 있음');
    p.f.up(); for (const top of [end + 8, end + 3, end]) { p.wait(16); p.back(top); assert.equal(p.at(), top, '놓은 뒤 튕김이 끊김'); }
    p.wait(400); assert.equal(p.at(), end);
  }
  // 웹뷰가 끝없이 되돌려도 몇 번까지만
  const p = pullEnd(t); p.pull(3464); p.el.scrollHeight -= 824; toEnd(p.el); let won = 0; for (let i = 0; i < 40; i += 1) { p.wait(8); p.f.move(440 - i % 2); p.back(3464); if (p.at() === 2580) won += 1; }
  assert.ok(won >= 2 && won <= 6, `맞선 수 ${won}`);
});
test('관성으로 구르는 사이 목록이 줄어도: 새 끝을 넘었으면 바로 새 끝, 아직 못 미쳤으면 그대로 굴러가 새 끝에서 튕김', (t) => {
  const roll = (...tops) => { const p = pullEnd(t); setTop(p.el, 2000); p.f.up(); p.f.down(500); p.wait(16); p.f.move(300); p.f.up(); for (const top of tops) { p.wait(16); p.back(top); assert.equal(p.at(), top); } return p; };
  const over = roll(2600, 3000, 3300); over.el.scrollHeight -= 824; followGrowth(over.el, [], new WeakMap(), false); over.wait(16); over.back(3350); assert.equal(over.at(), 2580, '구르다 빈 곳에 머묾');
  const short = roll(2100, 2300, 2500); short.el.scrollHeight -= 824; followGrowth(short.el, [], new WeakMap(), false);
  for (const top of [2560, 2600, 2630, 2610, 2590, 2580]) { short.wait(16); short.back(top); assert.equal(short.at(), top, '새 끝에서 튕기는 것이 끊김'); }
  const up = roll(3300, 3100, 2900); up.el.scrollHeight -= 283; followGrowth(up.el, [], new WeakMap(), false); for (const top of [2800, 2700]) { up.wait(16); up.back(top); assert.equal(up.at(), top, '위로 떠나는 중'); }
});
test('튕기는 중에 조금 줄어도(반응 한 줄·글 하나) 바로 새 끝. 튕기던 만큼은 줄들이 그 자리에서 제자리로 미끄러져 이어짐', (t) => {
  for (const cut of [20, 43, 300]) {
    const p = pullEnd(t), moves = [], { get, set } = Object.getOwnPropertyDescriptor(p.el, 'scrollTop'); let away = false; // 새 끝에 맞추기 전에는 줄들이 화면 위로 벗어나 있어요
    const row = { offsetHeight: 60, style: {}, getBoundingClientRect: () => ({ top: away ? -700 : 100, bottom: away ? -640 : 160 }), animate: (frames) => { moves.push(frames.map((f) => f.transform)); return { cancel() {} }; } };
    p.el.children.push(row); p.el.getBoundingClientRect = () => ({ top: 0, bottom: 480 }); Object.defineProperty(p.el, 'scrollTop', { get, set(v) { away = false; set.call(this, v); } });
    p.pull(3440, 3480); p.f.up(); p.wait(16); p.back(3470); p.el.scrollHeight -= cut; away = true; toEnd(p.el); assert.equal(p.at(), 3404 - cut, `${cut}`);
    assert.deepEqual(moves, [['translate(0px, -66px)', 'translate(0px, 0px)']], `${cut} 튕기던 만큼 한 장면에 튐`);
    p.wait(16); p.back(3465); assert.equal(p.at(), 3404 - cut, `${cut} 되돌린 채 비어 있음`);
    p.wait(16); p.back(3404); assert.equal(p.at(), 3404 - cut, `${cut} 줄기 전 끝으로 되돌린 채 비어 있음`); assert.equal(moves.length, 1);
  }
  const still = pullEnd(t); still.pull(3405, 3404); still.f.up(); still.el.scrollHeight -= 20; toEnd(still.el); still.wait(16); still.back(3404); assert.equal(still.at(), 3384, '튕기지 않는데 기다림');
});
test('튕기는 중에 옛 줄이 빠지고 새 글이 한 장면에 붙어도: 줄었으면 바로 새 끝, 늘었으면 튕김 그대로', (t) => {
  for (const [parts, end] of [[[-824, 70], 2650], [[70, -824], 2650], [[-824 + 70], 2650], [[-100, 130], null]]) {
    const p = pullEnd(t); p.pull(3440, 3480); p.f.up(); p.wait(16); p.back(3470);
    if (end === null) { p.el.scrollHeight += 30; toEnd(p.el); for (const top of [3460, 3440, 3404]) { p.wait(16); p.back(top); assert.equal(p.at(), top, '튕김이 끊김'); } p.wait(230); assert.equal(p.at(), 3434); continue; }
    for (const by of parts) { p.el.scrollHeight += by; toEnd(p.el); }
    assert.equal(p.at(), end, `${parts}`); p.wait(24); p.back(3470); assert.equal(p.at(), end, `${parts} 비어 있음`);
  }
});
test('튕기는 사이 새 글이 오면 멈춘 뒤 바로 새 끝. 위로 떠났거나 앱이 다른 자리로 갔으면 버리고, 뒤늦게 옮기지 않음', (t) => {
  const pulled = () => { t.mock.restoreAll(); t.mock.timers.reset(); const w = hands(t), p = list(4608, 600, 1e6, true); toEnd(p.el); w.wait(500); p.hear('touchstart'); p.hear('touchmove'); w.wait(16); p.back(4040); w.wait(16); p.back(4080);
    p.el.scrollHeight += 36; toEnd(p.el); w.wait(16); p.back(4078); assert.equal(p.at(), 4078, '튕김이 끊김'); return { ...p, ...w }; };
  const back = (p, ...tops) => { for (const y of tops) { p.wait(16); p.back(y); assert.equal(p.at(), y); } };
  for (const rest of [4008, 4044]) { const p = pulled(); p.hear('touchend'); back(p, 4060, 4050, rest); p.wait(230); assert.equal(p.at(), 4044, `${rest} 에 멈춘 뒤`);
    p.hear('touchstart'); p.hear('touchmove'); back(p, 3900, 3700); p.hear('touchend'); p.wait(1500); assert.equal(p.at(), 3700, '뒤늦게 옮김'); }
  const up = pulled(); back(up, 4000, 3800); up.hear('touchend'); back(up, 3600); up.wait(1500); assert.equal(up.at(), 3600, '위로 떠남');
  const app = pulled(); app.hear('touchend'); setTop(app.el, 1000); app.wait(1500); assert.equal(app.at(), 1000, '앱이 정한 자리');
  // 튕기다 그대로 다시 손을 대면 그때의 끝이 기준: 조금만 위로 올려도 따라가지 않음
  const twice = pulled(); twice.hear('touchend'); twice.wait(20); twice.el.scrollHeight += 300; toEnd(twice.el); twice.wait(20); assert.equal(twice.at(), 4344);
  twice.hear('touchstart'); twice.hear('touchmove'); back(twice, 4400); twice.el.scrollHeight += 20; toEnd(twice.el); back(twice, 4390, 4300, 4200); twice.hear('touchend'); twice.wait(1500); assert.equal(twice.at(), 4200, '다시 손을 대 위로 떠남');
  // 새 글이 튕긴 거리보다 크면 미루지 않음
  const big = pulled(); big.el.scrollHeight += 300; toEnd(big.el); assert.equal(big.at(), 4344);
  // 돌아오다 알림이 잠깐 끊겨도(화면이 막혔거나 알림만) 이어진 뒤 멈춰야 맨 아래로
  for (const [idle, stuck] of [[160, 0], [0, 300], [160, 120]]) {
    const p = pulled(); p.hear('touchend'); back(p, 4060, 4040); p.wait(idle); p.block(stuck); assert.equal(p.at(), 4040, `${idle}·${stuck} 끊긴 사이 옮김`); p.wait(6); p.back(4030); assert.equal(p.at(), 4030); back(p, 4008); p.wait(230); assert.equal(p.at(), 4044, `${idle}·${stuck}`);
  }
  // 글이 자라는 중(에이전트의 답)에도 같음
  const grow = pulled(), row = { offsetHeight: 48, classList: { contains: () => false }, getBoundingClientRect: () => ({ top: 200 }) }, heights = new WeakMap([[row, 48]]); grow.el.scrollHeight += 10; row.offsetHeight += 10; grow.put(4078);
  followGrowth(grow.el, [{ target: row }], heights, true); assert.equal(grow.at(), 4078, '자라는 글이 튕김을 끊음'); grow.wait(16); grow.back(4070); assert.equal(grow.at(), 4070); grow.hear('touchend'); back(grow, 4060, 4054); grow.wait(230); assert.equal(grow.at(), 4054);
});
test('길게 눌러 지운 것은 굴린 것이 아니라 바로 맞춤(누르다 손이 조금 움직였어도)', (t) => {
  const { wait } = hands(t), p = list(4608, 600, 1e6, true); toEnd(p.el);
  p.hear('touchstart'); p.hear('touchmove'); wait(600); p.hear('touchend'); wait(900);
  p.el.scrollHeight -= 283; toEnd(p.el); wait(20); p.back(4008); assert.equal(p.at(), 3725);
});
test('누르고 있던 글이 지워지면 손을 뗀 신호가 오지 않아도 바로 맞춤. 다른 손가락이 아직 목록에 있으면 기다림', (t) => {
  const wait = clock(t), p = list(4608, 600, 1e6, true), row = { mine: true, isConnected: true }, other = { mine: true, isConnected: true }; toEnd(p.el);
  p.hear('touchstart', { target: row, touches: [{ target: row }] }); wait(700);
  row.isConnected = false; p.el.scrollHeight -= 283; toEnd(p.el); wait(20); p.back(4008); assert.equal(p.at(), 3725, '지운 글을 누르고 있었음');
  p.hear('touchstart', { target: other, touches: [{ target: other }] }); wait(700); p.back(3740); assert.equal(p.at(), 3740, '누르고 있음');
  p.hear('touchend', { target: other, touches: [{ target: {} }] }); wait(700); p.back(3740); assert.equal(p.at(), 3725, '목록 밖의 손가락은 상관없음');
});
test('웹뷰가 끝없이 되돌려도 한 번에 몇 번까지만 맞섬', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const tick = clock(t), wait = (ms) => { tick(ms); t.mock.timers.tick(ms); }, p = list(4608, 600, 1e6, true); p.el.scrollHeight -= 283; toEnd(p.el);
  let won = 0; for (let i = 0; i < 400; i += 1) { wait(16); p.back(4008); if (p.at() === 3725) won += 1; }
  assert.ok(won >= 2 && won <= 6, `맞선 수 ${won}`);
  p.el.scrollHeight -= 20; toEnd(p.el); wait(16); p.back(4008); assert.equal(p.at(), 3705, '다음에 바뀌면 다시 맞춤');
});
test('키보드를 내려 목록 칸이 커질 때도 끝을 넘지 않음', (t) => {
  const wait = clock(t), p = list(2319, 298, 1e6, true); assert.equal(p.at(), 2021);
  refit(p.el, -302, () => { p.el.clientHeight += 302; }); assert.equal(p.at(), 1719);
  wait(20); p.back(2021); assert.equal(p.at(), 1719); wait(20); p.back(1900); assert.equal(p.at(), 1719);
});
// '맨 아래로'는 앱이 장면마다 굴려요. 브라우저의 부드러운 굴림을 쓴 목록은 줄을 정리할 때 하얗게 비고(S5P-59), 키보드가 내려가면 끊겼어요(S5P-61)
const gliding = (t, p) => { const wait = clock(t, p), draw = frames(t); return (ms = 16) => { wait(ms); return draw(); }; };
test('맨 아래로: 처음부터 움직여 갈수록 느려지고 0.3초에 닿음. 웹뷰가 앞 장면의 자리로 되돌려도 이어짐', (t) => {
  const p = list(9000, 600, 7000), frame = gliding(t, p), tops = [7000];
  glideEnd(p.el); assert.equal(p.at(), 7000);
  while (frame()) { tops.push(p.at()); if (glidesDown(p.el)) assert.equal(p.reads(() => p.hear('scroll')), 1, '굴러가는 중에는 알림마다 자리 하나만 읽음'); if (tops.length === 5) p.back(tops[2]); assert.ok(tops.length < 30, '닿지 않음'); }
  assert.equal(p.at(), 8400); assert.ok(tops.length >= 18 && tops.length <= 21, `${tops.length - 1}장면`);
  const steps = tops.slice(1).map((top, i) => top - tops[i]); assert.ok(steps[0] > 100, `첫 장면 ${steps[0]}`);
  steps.slice(1).forEach((step, i) => assert.ok(step >= 0 && step <= steps[i] + 1, `${i + 2}번째 장면이 더 빠르거나 거꾸로 감: ${steps}`));
  p.back(tops.at(-6)); assert.equal(p.at(), 8400, '닿은 바로 뒤 되돌림');
});
test('맨 아래로: 굴러가다 화면이 막혔다 풀린 뒤 지나온 자리로 되돌려도 닿은 뒤 1초까지는 맨 아래. 그 뒤나 지나지 않은 자리, 손을 댄 뒤는 사람이 간 것', (t) => {
  const go = () => { const p = list(9000, 600, 7000), frame = gliding(t, p), tops = []; glideEnd(p.el); frame(); frame(); tops.push(p.at()); frame(); assert.ok(p.at() > tops[0]); while (frame(420)); assert.equal(p.at(), 8400); return { ...p, wait: (ms) => p.later(ms), top: tops[0] }; };
  const p = go(); p.wait(500); p.back(p.top); assert.equal(p.at(), 8400, '가운데에 남음');
  for (const [name, ms, at, hand] of [['한참 뒤', 1100, 0], ['지나지 않은 자리', 500, -40], ['손을 댐', 500, 0, true]]) { t.mock.restoreAll(); const q = go(); if (hand) q.hear('touchstart'); q.wait(ms); q.back(q.top + at); assert.equal(q.at(), q.top + at, name); }
});
test('맨 아래로: 누른 뒤 화면이 한참 바빴어도 첫 장면부터 차례로. 가는 사이 글이 붙거나 줄고 옛 글이 위에 붙어도 튀지 않고 끝까지', (t) => {
  const p = list(9000, 600, 7000), frame = gliding(t, p), left = () => p.el.scrollHeight - 600 - p.at();
  glideEnd(p.el); frame(400); assert.ok(left() > 1000, `한 번에 감: ${left()}`);
  frame(); const one = left(); p.el.scrollHeight += 300; toEnd(p.el); assert.ok(Math.abs(left() - one) <= 1, '새 글이 붙으면 남은 거리 그대로');
  frame(); const two = left(); p.el.scrollHeight += 3000; shiftBy(p.el, 3000); assert.ok(Math.abs(left() - two) <= 1, '옛 글이 위에 붙음');
  assert.equal(refit(p.el, -KB, () => { p.el.clientHeight += KB; }), null, '키보드가 내려가는 사이에도 맨 아래를 보는 것으로'); p.el.clientHeight -= KB;
  p.el.scrollHeight -= 900; followGrowth(p.el, [], new WeakMap(), true); frame(); assert.ok(left() >= 0 && left() < two);
  while (frame()); assert.equal(left(), 0);
});
test('맨 아래로: 손가락이나 바퀴가 닿으면 바로 멈추고 화면에 알림. 움직임 줄이기면 굴리지 않고 바로', (t) => {
  for (const kind of ['touchstart', 'wheel']) {
    const p = list(9000, 600, 7000), frame = gliding(t, p); let told = 0; p.el.dispatchEvent = (e) => { told += e.type === 'scroll'; };
    glideEnd(p.el); frame(); frame(); const at = p.at(); assert.ok(at > 7000 && at < 8400);
    p.hear(kind); assert.equal(told, 1); frame(); frame(); assert.equal(p.at(), at, kind);
    p.el.scrollHeight += 100; followGrowth(p.el, [], new WeakMap(), false); assert.equal(p.at(), at); t.mock.restoreAll();
  }
  const was = globalThis.matchMedia; t.after(() => { globalThis.matchMedia = was; }); globalThis.matchMedia = () => ({ matches: true });
  const q = list(9000, 600, 7000), frame = gliding(t, q); glideEnd(q.el); assert.equal(q.at(), 8400); assert.equal(frame(), false);
});
test('손으로 끝을 넘겨 튕기는 중에 온 답은 튕김을 끊지 않음. 멈추면 끝', async (t) => {
  const p = list(3000, 600, 1e6, true), wait = clock(t), { mock } = t; toEnd(p.el); p.hear('touchstart'); p.hear('touchmove'); p.back(2520);
  toEnd(p.el); assert.equal(p.at(), 2520, '손을 놓기 전에 확 당겨짐');
  p.hear('touchend'); wait(400); p.back(2400); toEnd(p.el); assert.equal(p.at(), 2400); mock.restoreAll();
});
test('새 글이 몰려 화면이 바쁜 뒤 한참 전 자리로 되돌아가도 끝을 따라감(S5P-62). 다른 자리로 갔거나 손을 댔거나 한참 뒤면 사람이 굴린 것', (t) => {
  const busy = () => { const p = list(3156, 600), wait = clock(t); toEnd(p.el); wait(24); p.el.scrollHeight += 120; toEnd(p.el); wait(356); p.el.scrollHeight += 108; toEnd(p.el); return { ...p, wait }; };
  const p = busy(); p.wait(49); p.back(2556); assert.equal(p.at(), 2784, '0.4초 전 자리에 남음'); p.wait(60); p.back(2676); assert.equal(p.at(), 2784);
  for (const top of [2540, 2300, 0]) { t.mock.restoreAll(); const q = busy(); q.wait(210); q.back(top); assert.equal(q.at(), top, `사람이 간 자리 ${top}`); q.wait(16); q.back(2556); assert.equal(q.at(), 2556, '그 뒤에도'); }
  t.mock.restoreAll(); const late = busy(); late.wait(1100); late.back(2556); assert.equal(late.at(), 2556);
  t.mock.restoreAll(); const hand = busy(); hand.hear('touchstart'); hand.wait(49); hand.back(2556); assert.equal(hand.at(), 2556);
});
test('받아 둔 옛 글은 넘기던 것이 멈춘 뒤에 붙여요(S5P-63·68). 손을 뗀 채 맨 위에 닿았으면 바로', async (t) => {
  const { wait } = hands(t), on = { mine: true, isConnected: true }, got = [], ask = async (p, name) => { stopped(p.el).then(() => got.push(name)); };
  const tell = (p, kind, y) => p.hear(kind, { target: on, touches: y === undefined ? [] : [{ target: on, clientY: y }] }), had = async (...names) => { await null; await null; assert.deepEqual(got.splice(0), names); };
  const p = list(9000, 600, 1500); freeTop(p.el); assert.equal(stopped(p.el), null, '손대지 않음');
  tell(p, 'touchstart', 100); tell(p, 'touchmove', 200); wait(16); p.back(1400); ask(p, '끌기'); wait(1200); await had(); // 가만히 쥐고 있어도 손가락이 닿은 동안은
  tell(p, 'touchmove', 300); wait(16); p.back(1300); ask(p, '이어 끌기'); tell(p, 'touchend'); for (const top of [1200, 1100, 1040, 1010]) { wait(40); p.back(top); } await had();
  wait(400); await had('끌기', '이어 끌기'); assert.equal(stopped(p.el), null, '멈춤');
  tell(p, 'touchstart', 100); tell(p, 'touchmove', 300); tell(p, 'touchend'); wait(16); p.back(300); ask(p, '맨 위'); await had(); wait(16); p.back(0); await had('맨 위');
  tell(p, 'touchstart', 100); tell(p, 'touchmove', 300); wait(16); p.back(0); ask(p, '당긴 채'); await had(); tell(p, 'touchend'); await had('당긴 채');
  tell(p, 'touchstart', 100); tell(p, 'touchmove', 300); wait(16); p.back(200); ask(p, '닫힘'); p.el.isConnected = false; wait(400); await had('닫힘');
});
test('손가락이 닿은 동안은 1초가 넘어도 붙은 만큼 맞추고, 뗀 뒤의 관성까지 이어 맞춤(S5P-68)', (t) => {
  for (const by of [3666, 1820]) {
    const wait = clock(t), p = list(3763, 519, 820); freeTop(p.el); const f = finger(p, wait, 100); let raw = 820, y = 100;
    const drag = (ms, px) => { f.to(y += px, ms); raw -= px; p.back(raw); };
    for (let i = 0; i < 4; i += 1) drag(90, 14);
    p.el.scrollHeight += by; shiftBy(p.el, by); assert.equal(p.at(), raw + by);
    for (let i = 0; i < 28; i += 1) { if (i === 4 || i === 20) wait(250); drag(90, 14); assert.equal(p.at(), raw + by, `붙은 지 ${(i + 1) * 90}ms 뒤 거꾸로 튐`); } // 웹뷰가 뗄 때까지 붙기 전 높이로 셈
    f.up(); for (const px of [12, 10, 8, 6]) { wait(16); raw -= px; p.back(raw); assert.equal(p.at(), raw + by, '뗀 뒤 거꾸로 튐'); }
    wait(1200); p.back(200); assert.equal(p.at(), 200, '한참 뒤에 간 것은 사람이 간 것'); t.mock.restoreAll();
  }
});
test('옛 글은 위로 넘기는 중이면 한 화면 반 앞에서 미리 받음(S5P-63). 멈췄거나 내려가거나 앱이 옮겼거나 끝에서 튕긴 것은 아님', (t) => {
  const go = (p, wait, ...tops) => tops.map((top) => { wait(16); p.back(top); return wantsOlder(p.el); });
  const p = list(9000, 600, 1500), wait = clock(t); freeTop(p.el);
  assert.deepEqual(go(p, wait, 1300, 1000, 880), [false, false, true]);
  wait(200); assert.equal(wantsOlder(p.el), false, '멈춤'); assert.deepEqual(go(p, wait, 700, 780, 860), [false, false, false], '내려감');
  setTop(p.el, 400); assert.equal(wantsOlder(p.el), false, '앱이 옮김'); p.back(400); assert.equal(wantsOlder(p.el), false); p.back(150); assert.equal(wantsOlder(p.el), true, '맨 위 가까이면 늘');
  t.mock.restoreAll(); const q = list(1000, 600, 1e6, true), later = clock(t); toEnd(q.el); q.hear('touchstart'); q.hear('touchmove');
  assert.deepEqual(go(q, later, 440, 420, 405, 400), [false, false, false, false], '끝에서 튕겨 돌아옴');
});
for (const threadId of [0, 5]) test(`${threadId ? '스레드' : '채널'}: 위로 빠르게 넘기는 중에 옛 글이 붙어도 보던 글에서 이어짐`, async (t) => {
  const p = await openRoom(t, { total: 700, threadId, base: threadId ? 10 : 0 }); clock(t, p); // 스레드는 한 번에 더 많이 받아요
  p.server.hold = true;
  await p.scroll(120); const first = p.ids().find((id) => id !== threadId), was = p.where(first), n = p.n();
  p.server.hold = false; await p.let();
  assert.ok(p.n() > n + 30); assert.equal(p.where(first), was);
  p.server.hold = true; const asked = p.asked.length;
  await p.webview(85); assert.equal(p.where(first), was + 35, '붙은 만큼 옛날 글로 건너뜀');
  await p.touch(1); await p.webview(60); assert.equal(p.where(first), was + 60); await p.touch(0);
  assert.equal(p.asked.length, asked, '그 바람에 또 받지 않음');
});
for (const threadId of [0, 5]) test(`${threadId ? '스레드' : '채널'}: 손가락을 댄 채·관성으로 넘기는 동안 온 옛 글은 멈춘 뒤에 붙고 보던 글은 그대로(S5P-63·68)`, async (t) => {
  const p = await openRoom(t, { total: 700, threadId, base: threadId ? 10 : 0 }), wait = clock(t, p); p.server.hold = true;
  for (const held of [true, false]) {
    await p.scroll(1500); await p.touch(1, 100); for (let i = 1; i < 9; i += 1) { wait(16); await p.drag(100 + i * 100); p.el.scrollTop -= 100; await p.rest(); }
    if (!held) await p.touch(0); const n = p.n(), top = p.el.scrollTop; assert.equal(p.held.length, 1); await p.let(); assert.equal(p.n(), n, '넘기는 중에 붙음'); assert.equal(p.el.scrollTop, top);
    wait(16); p.el.scrollTop -= 40; await p.rest(); assert.equal(p.n(), n); if (held) await p.touch(0);
    const first = p.ids().find((id) => id !== threadId), was = p.where(first); wait(400); await p.rest(400); assert.ok(p.n() > n + 30, '멈춘 뒤에 붙음'); assert.equal(p.where(first), was, '보던 글이 움직임');
  }
});
for (const threadId of [0, 5]) test(`${threadId ? '스레드' : '채널'}: 스스로 자리를 지키는 브라우저에서도 옛 글이 붙으면 한 번만 옮김`, async (t) => {
  const p = await openRoom(t, { total: 700, threadId, base: threadId ? 10 : 0 }); clock(t, p);
  p.server.hold = true; await p.scroll(120); const first = p.ids().find((id) => id !== threadId), was = p.where(first), n = p.n();
  const moves = anchoring(p.el, () => p.ids().find((id) => id !== threadId));
  p.server.hold = false; await p.let(); assert.ok(p.n() > n + 30); assert.equal(p.where(first), was); assert.equal(moves(), 0);
  assert.equal(p.el.hasAttribute('data-still'), false, '다 붙은 뒤에는 브라우저가 다시 지킴(위의 사진이 길어짐)');
  assert.match(readFileSync(new URL('../src/mobile.css', import.meta.url), 'utf8'), /\n\.scroll\.messages\[data-still\] \{ overflow-anchor: none; \}/);
});
test('채널: 맨 위에서 옛 글이 몇 개 붙은 바로 뒤 손으로 빠르게 넘겨도 그대로', async (t) => {
  const p = await openRoom(t, { total: 46 }), wait = clock(t, p), n = p.n(); p.server.hold = true; await p.scroll(0); p.server.hold = false; await p.let();
  const by = (p.n() - n) * 100; assert.ok(by >= 300 && by <= 1000, `붙은 높이 ${by}`); assert.equal(p.el.scrollTop, by);
  await p.touch(1, 200); wait(32); await p.drag(200 + by * .8); await p.webview(by * .2); assert.equal(p.el.scrollTop, by * .2, '붙은 만큼 도로 내려감');
});
const gone = (p, id) => p.event('message.updated', { ...p.server.list.find((m) => m.id === id), body: '', deleted: true, bodyRev: 1 });
for (const threadId of [0, 5]) for (const [how, cut] of Object.entries({
  '사진 글을 지우면': (p) => gone(p, 40),
  '여러 글이 한꺼번에 지워지면': async (p) => { for (const id of [36, 38, 39, 40]) await gone(p, id); },
  '긴 글을 짧게 고치면': (p) => p.event('message.updated', { ...p.server.list.find((m) => m.id === 40), body: '짧게', bodyRev: 1, editedAt: new Date().toISOString() }),
  '차단한 사람의 글이 한 줄로 모이면': (p) => p.say({ type: 'blocks.changed', userId: 1, blockedUserIds: [5, 6] }),
})) test(`${threadId ? '스레드' : '채널'}: 맨 아래에서 ${how} 마지막 글이 입력칸 바로 위까지 내려옴`, async (t) => {
  let small = false; const big = [36, 38, 39, 40];
  const p = await openRoom(t, { total: threadId ? 30 : 40, base: threadId ? 10 : 0, watch: true, loose: true, threadId, high: (id) => (big.includes(id) && !small ? 315 : 60) }); clock(t, p);
  const was = p.el.scrollTop; assert.equal(p.fromEnd(), 0);
  small = true; await cut(p); await p.lay();
  assert.equal(p.fromEnd(), 0); assert.ok(p.el.scrollTop < was - 200, '줄어듦');
  await p.webview(was); assert.equal(p.fromEnd(), 0, '줄어든 만큼 비어 있음');
  assert.ok(!p.bottomButton()); await p.come(70); assert.equal(p.fromEnd(), 0, '새 글도 따라감');
});
for (const threadId of [0, 5]) test(`${threadId ? '스레드' : '채널'}: 맨 아래로 단추로 내려온 뒤 마지막 글이 지워지고 긴 글을 보내도 늘 끝`, async (t) => {
  let small = false;
  const p = await openRoom(t, { total: threadId ? 30 : 40, base: threadId ? 10 : 0, watch: true, loose: true, smooth: true, threadId, high: (id) => (id === 0 || id === 41 ? 1200 : id === 40 && !small ? 315 : 60) }); const wait = clock(t, p);
  await p.scroll(p.el.scrollTop - 700); wait(1000); assert.ok(p.bottomButton());
  await p.s.run(() => { p.s.propsOf(p.bottomButton()).onClick({}); }); await p.arrive(); wait(1000);
  const was = p.el.scrollTop; assert.equal(p.fromEnd(), 0); assert.ok(!p.bottomButton());
  small = true; await gone(p, 40); await p.lay(); wait(25); await p.webview(was); assert.equal(p.fromEnd(), 0, '지운 만큼 비어 있음'); wait(1000);
  p.server.hold = true; await p.send('긴 글'); await p.lay(); wait(25); await p.webview(was); assert.equal(p.fromEnd(), 0, '보낸 글이 숨음'); assert.ok(p.el.scrollTop > was); wait(700);
  p.server.hold = false; await p.letAll(); await p.lay(); wait(25); await p.webview(was); assert.equal(p.fromEnd(), 0, '서버가 받은 뒤 숨음'); wait(700);
  await p.come(70); wait(25); await p.webview(was); assert.equal(p.fromEnd(), 0, '새 글'); assert.ok(!p.bottomButton());
});
for (const threadId of [0, 5]) for (const hold of [false, true]) test(`${threadId ? '스레드' : '채널'}: ${hold ? '당긴 손가락이 닿은 채' : '당겨 놓은 바로 뒤'} 목록이 줄어도 하얗게 비지 않음(S5P-66)`, async (t) => {
  let small = false; const p = await openRoom(t, { total: threadId ? 30 : 40, base: threadId ? 10 : 0, watch: true, loose: true, threadId, high: (id) => (id === 40 && !small ? 824 : 60) }), wait = clock(t, p);
  const was = p.el.scrollTop; assert.equal(p.fromEnd(), 0); wait(1000);
  await p.touch(1, 500); wait(16); await p.drag(420); await p.webview(was + 40); wait(16); await p.drag(380); await p.webview(was + 60); assert.equal(p.fromEnd(), -60, '당기는 동안은 손을 따라감'); if (!hold) await p.touch(0);
  wait(16); small = true; await gone(p, 40); assert.equal(p.fromEnd(), 0, '멈추기를 기다리는 동안 비어 있음'); await p.lay();
  wait(24); await p.webview(was + 58); assert.equal(p.fromEnd(), 0, '웹뷰가 되돌린 뒤 비어 있음'); assert.ok(!p.bottomButton()); if (hold) await p.touch(0);
  wait(1000); await p.come(70); assert.equal(p.fromEnd(), 0, '새 글도 따라감');
});
test('채널: 안 읽은 첫 글부터 연 바로 뒤에 아래 글이 지워져 끝을 넘어도 끝까지만', async (t) => {
  let small = false;
  const p = await openRoom(t, { total: 40, unread: 33, watch: true, loose: true, opening: true, high: (id) => (id === 40 && !small ? 315 : 60) }); clock(t, p);
  p.server.hold = false; await p.letAll(); const was = p.el.scrollTop, over = p.fromEnd(); assert.ok(over < 200, `끝까지 ${over}`);
  small = true; await gone(p, 40); await p.lay(); await p.webview(was);
  assert.equal(p.fromEnd(), 0);
});
test('채널: 공지처럼 목록을 덮은 화면에서 온 글은 굴러가지 않고 바로 그 자리에. 덮개가 걷히며 칸이 커져도 가운데', async (t) => {
  const pins = [{ messageId: 20, body: '공지예요', authorName: '김하나', pinnedAt: '2026-12-20T00:00:00.000Z' }];
  const p = await openRoom(t, { total: 40, watch: true, smooth: true, pins }); clock(t, p);
  p.size.h -= KB; await p.lay();
  await p.s.on('.notice-chip', 'onClick'); await p.s.press('메시지로 이동');
  assert.equal(p.where(20), (p.size.h - 100) / 2, '부드럽게 가는 중');
  p.size.h += KB; await p.lay(); assert.equal(p.where(20), 250);
});

// 맨 아래에서 다른 글로 가는데(찾은 글·답장 원문·고정한 글은 모두 RoomScreen jump) 키보드가 내려가며 목록 칸이 커지면, 맨 아래로 다시 붙잡혀 그 글에 가지 못했어요(S5P-32)
const quote = (at, to) => (id) => (id === at ? { meta: { replyTo: to, replyPreview: { id: to, authorName: '김하나', body: '원문' } } } : null);
for (const [how, down] of Object.entries({
  '이 채널의 키보드': (p) => fitList(p.el, -KB, () => { p.size.h += KB; }),
  '위에 뜬 찾기 칸의 키보드': (p) => { p.size.h += KB; },
})) for (const threadId of [0, 5]) test(`${threadId ? '스레드' : '채널'}: 맨 아래에서 다른 글로 가는 사이 ${how}가 내려가도 그 글이 가운데`, async (t) => {
  const p = await openRoom(t, { total: 40, watch: true, smooth: true, threadId, base: threadId ? 10 : 0, extra: quote(threadId ? 48 : 38, 20) }); clock(t, p);
  fitList(p.el, KB, () => { p.size.h -= KB; }); await p.lay();
  assert.equal(p.fromEnd(), 0);
  await p.s.on('.reply-head', 'onClick'); // 부드럽게 떠남
  down(p); await p.lay(); await p.arrive();
  assert.equal(p.where(20), (p.size.h - 100) / 2, '맨 아래에 남음');
  const at = p.el.scrollTop;
  await p.come(60); assert.equal(p.el.scrollTop, at, '새 글이 와도 그 자리');
  assert.ok(p.bottomButton(), '맨 아래로 단추');
});
const press = (p) => p.s.on('.to-bottom', 'onClick');
for (const threadId of [0, 5]) {
  const where = threadId ? '스레드' : '채널', open = (t, more) => openRoom(t, { total: 40, base: threadId ? 10 : 0, watch: true, loose: true, smooth: true, threadId, ...more });
  test(`${where}: 키보드를 띄우고 올려 읽다가 [맨 아래로]를 눌러 키보드가 내려가도 맨 아래(S5P-61). 읽음은 닿은 뒤에`, async (t) => {
    const p = await open(t); clock(t, p); const last = p.ids().at(-1);
    await p.scroll(p.el.scrollTop - 900); fitList(p.el, KB, () => { p.size.h -= KB; }); await p.lay(); assert.ok(p.bottomButton());
    await p.come(last + 1); assert.ok(p.fromEnd() > 700); const reads = p.reads.length;
    await press(p); fitList(p.el, -KB, () => { p.size.h += KB; }); await p.lay(); await p.frame(); await p.frame();
    assert.ok(p.fromEnd() > 100, `굴러가지 않고 바로 감 ${p.fromEnd()}`); assert.ok(!p.bottomButton(), '내려가는 동안 단추가 깜빡임');
    await p.come(last + 2); assert.ok(p.fromEnd() > 100); assert.equal(p.reads.length, reads, '아직 보지 않은 글이 읽음');
    await p.arrive(); assert.equal(p.fromEnd(), 0); assert.ok(!p.bottomButton()); assert.equal(p.reads.at(-1), last + 2);
  });
  test(`${where}: [맨 아래로]로 내려가다 손을 대면 그 자리. 새 글이 와도 끌려가지 않고 읽음도 아님`, async (t) => {
    const p = await open(t); clock(t, p); const last = p.ids().at(-1);
    await p.scroll(p.el.scrollTop - 1500); await press(p); for (let i = 0; i < 3; i += 1) await p.frame();
    const at = p.el.scrollTop; await p.touch(1, 300); await p.arrive(); assert.equal(p.el.scrollTop, at); assert.ok(p.bottomButton(), '다시 뜬 단추');
    await p.touch(0); await p.come(last + 1); assert.equal(p.el.scrollTop, at); assert.notEqual(p.reads.at(-1), last + 1);
  });
  test(`${where}: 위로 넘기면 맨 위에 닿기 한 화면 반 앞에서 옛 글을 받고, 받은 뒤 저절로 더 받지 않음`, async (t) => {
    const p = await open(t, { total: 400, smooth: false }); const wait = clock(t, p), asks = () => p.asked.filter((x) => /before=/.test(x)).length, was = asks();
    await p.scroll(1500); await p.scroll(700); assert.equal(asks(), was, '그 자리에 머무는 동안'); await p.scroll(1500); await p.touch(1, 100); await p.drag(140);
    let top; for (let i = 0; i < 20 && asks() === was; i += 1) { wait(16); top = p.el.scrollTop -= 100; await p.rest(); }
    assert.ok(top >= 600 && top < 900, `받기 시작한 자리 ${top}`); const head = () => p.ids()[threadId ? 1 : 0], old = head(); // 스레드의 맨 앞은 늘 첫 글
    await p.touch(0); const settle = async (n) => { for (let i = 0; i < n; i += 1) { wait(300); await p.rest(250); } }; await settle(2); const first = head(); assert.ok(first < old, '멈춘 뒤에도 안 붙음');
    await settle(4); assert.equal(asks(), was + 1); assert.equal(head(), first);
  });
}
for (const [what, locked] of [['잠긴', 'waiting'], ['사라진', 'gone']]) test(`채널: ${what} 글뿐인 옛 기록은 넘기는 중에 미리 받지 않음. 맨 위에 거의 닿으면 받음`, async (t) => {
  const p = await openRoom(t, { total: 1500, extra: (id) => (id <= 1470 ? { locked, body: '' } : null) }), wait = clock(t, p), asks = () => p.asked.filter((x) => /before=/.test(x)).length;
  const calm = async () => { for (let i = 0; i < 6; i += 1) { wait(300); await p.rest(250); } };
  await calm(); if (locked === 'gone') { const from = p.el.scrollTop; await p.scroll(100); await calm(); assert.ok(asks() > 0); await p.scroll(from); await calm(); } // 사라진 글뿐인지는 한 번 받아 보아야 알아요
  await p.touch(1, 100); await p.drag(140); const was = asks(); let high = 0;
  for (let i = 0; i < 60 && p.el.scrollTop > 240; i += 1) { wait(16); p.el.scrollTop -= 60; await p.rest(); if (i === 4) await p.touch(0); high = asks(); }
  assert.ok(p.el.scrollTop > 160 && p.el.scrollTop <= 240, `${p.el.scrollTop}`); assert.equal(high, was, '넘기는 내내 받음');
  wait(16); p.el.scrollTop = 100; await p.rest(); assert.equal(asks(), was + 1, '맨 위 근처');
});
test('채널: [맨 아래로]로 굴러가는 사이 앱이 다시 앞에 와도 읽음은 닿은 뒤에', async (t) => {
  const p = await openRoom(t, { total: 40, watch: true, loose: true, smooth: true }); clock(t, p); const last = p.ids().at(-1);
  await p.scroll(p.el.scrollTop - 1500); await press(p); await p.frame(); p.back(); await p.come(last + 1); await p.fore(); await p.frame();
  assert.ok(p.fromEnd() > 100); assert.notEqual(p.reads.at(-1), last + 1, '아직 보지 않은 글이 읽음'); await p.arrive(); assert.equal(p.reads.at(-1), last + 1);
});
test('채널: 키보드가 옮겨 둔 자리에서 [맨 아래로]를 누른 바로 그 장면에 손을 대도 보지 않은 글은 읽음이 아님', async (t) => {
  const p = await openRoom(t, { total: 40, watch: true, loose: true, smooth: true }); clock(t, p); const last = p.ids().at(-1);
  await p.scroll(p.el.scrollTop - 1500); fitList(p.el, KB, () => { p.size.h -= KB; }); await p.lay(); await p.come(last + 1);
  await press(p); await p.touch(1, 300); await p.rest(); assert.ok(p.fromEnd() > 1000); assert.notEqual(p.reads.at(-1), last + 1); assert.ok(p.bottomButton(), '단추가 다시 뜨지 않음');
});
test('채널: 받아 둔 범위 밖의 글이나 최신 쪽으로 갈 때 0.3초 넘게 걸리면 도는 표시. 빨리 오면 없음', async (t) => {
  const p = await openRoom(t, { total: 400, extra: quote(400, 20) }), spin = () => p.s.all('.room-wait').length, ms = (n) => p.s.run(() => new Promise((ok) => { setTimeout(ok, n); }));
  p.server.hold = true; await p.s.on('.reply-head', 'onClick'); assert.equal(spin(), 0); await ms(350); assert.equal(spin(), 1); assert.equal(p.fromEnd(), 0, '받는 동안은 그 자리');
  await p.letAll(); assert.equal(p.where(20), 250); await ms(520); assert.equal(spin(), 0);
  await p.scroll(p.el.scrollTop + 300); await p.s.on('.to-bottom', 'onClick'); await ms(350); assert.equal(spin(), 1); while (p.held.length) await p.let(0, false); await ms(520); assert.equal(spin(), 0, '받지 못해도 거둠');
  p.server.hold = false; await p.s.on('.to-bottom', 'onClick'); await p.rest(350); assert.equal(spin(), 0); assert.equal(p.fromEnd(), 0);
});
test('채널: 다른 글로 가는 사이 손을 대면 그 자리에 멈춤', async (t) => {
  const p = await openRoom(t, { total: 40, watch: true, smooth: true, extra: quote(40, 5) }); clock(t, p);
  await p.s.on('.reply-head', 'onClick');
  await p.touch(1); p.el.scrollTop = 2000; await p.rest();
  p.size.h -= 100; await p.lay(); await p.arrive();
  assert.equal(p.el.scrollTop, 2000);
});
test('채널: 다른 글로 간 바로 뒤 [맨 아래로]를 누르면 맨 아래로. 앞의 글로 되돌아가지 않음', async (t) => {
  const p = await openRoom(t, { total: 40, watch: true, smooth: true, extra: quote(40, 5) }); clock(t, p);
  await p.s.on('.reply-head', 'onClick'); await p.arrive(); assert.equal(p.where(5), 250);
  await p.s.on('.to-bottom', 'onClick'); await p.arrive(); assert.equal(p.fromEnd(), 0);
  p.size.h -= 100; await p.lay(); await p.arrive(); assert.equal(p.fromEnd(), 0);
});
test('알림이나 찾기에서 연 채널: 연 뒤에 키보드가 내려가거나 위의 글이 자라도 그 글이 가운데', async (t) => {
  let more = 0;
  const p = await openRoom(t, { total: 60, watch: true, start: 40, opening: true, high: (id) => (id === 36 ? 100 + more : 100) }); clock(t, p);
  p.server.hold = false; await p.letAll();
  assert.equal(p.where(40), 250);
  p.size.h -= KB; await p.lay(); assert.equal(p.where(40), (p.size.h - 100) / 2);
  p.size.h += KB; more = 180; await p.lay(); assert.equal(p.where(40), 250);
});

for (const alone of [false, true]) test(`서비스 봇 대화: 위로 빠르게 넘기는 중에 옛 줄이 붙어도 보던 줄에서 이어짐${alone ? '(스스로 자리를 지키는 브라우저)' : ''}`, async (t) => {
  const id = alone ? 2 : 1, run = (n) => ({ id: n, kind: 'manual', state: 'done', askId: `n${n}`, summary: { text: `답 ${n}` } });
  const remote = { mac: { sid: 'm1', device: 'MacBook', online: true }, macs: [{ sid: 'm1', device: 'MacBook', online: true }], on() {}, off() {},
    svcBots: { newId: () => 'n1', open: async (_id, before) => ({ bot: { id, name: '말벗', state: 'on', thisMac: true, hasHost: true, host: 'MacBook', live: [], last: null }, runs: before ? Array.from({ length: 30 }, (_, i) => run(i + 1)) : [run(31), run(32)], active: [], triggers: [], more: !before }) } };
  const s = await phone(t);
  await s.open(SvcBotChat, { room: quietRoom({ remote, serverUrl: 'https://a.example', user: { id: 7 } }), botId: id, active: true, me: { id: 7 }, toast() {}, onBack() {} });
  const el = s.all('.ai-thread')[0]; let top = 0; const tall = () => 1000 + s.all('.ai-row').length * 100;
  Object.defineProperties(el, { scrollHeight: { get: tall }, clientHeight: { get: () => 600 }, scrollTop: { configurable: true, get: () => top, set: (v) => { top = Math.max(0, Math.min(v, tall() - 600)); } } });
  clock(t); const was = tall(); top = 120; if (alone) anchoring(el, () => s.all('.ai-row')[0].textContent); await s.run(() => { s.propsOf(el).onScroll({ currentTarget: el }); }); await s.settle();
  const by = tall() - was; assert.ok(by >= 2000, `붙은 높이 ${by}`); assert.equal(top, 120 + by);
  top = 85; await s.run(() => { el.listeners.scroll.at(-1)(); }); assert.equal(top, 85 + by);
});
test('서비스 봇 대화: [맨 아래로]로 굴러가는 사이 온 답까지 맨 아래. 손을 대면 멈춤. 위로 넘기면 미리 받음', async (t) => {
  const on = {}, asks = [], run = (n, text = '답') => ({ id: n, kind: 'manual', state: 'done', askId: `n${n}`, summary: { text } }); let runs = [run(31), run(32)], tall = 5000, top = 0;
  const remote = { mac: { sid: 'm1', device: 'MacBook', online: true }, macs: [{ sid: 'm1', device: 'MacBook', online: true }], on() {}, off() {},
    svcBots: { newId: () => 'n1', open: async (_id, before) => { if (before) asks.push(before); return { bot: { id: 3, name: '말벗', state: 'on', thisMac: true, hasHost: true, host: 'MacBook', live: [], last: null }, runs: before ? [] : runs, active: [], triggers: [], more: true }; } } };
  const s = await phone(t);
  await s.open(SvcBotChat, { room: quietRoom({ remote, on: (type, fn) => { (on[type] ||= []).push(fn); }, serverUrl: 'https://a.example', user: { id: 7 } }), botId: 3, active: true, me: { id: 7 }, toast() {}, onBack() {} });
  const el = s.all('.ai-thread')[0], wait = clock(t), draw = frames(t), seen = () => s.run(() => { el.listeners.scroll.at(-1)(); s.propsOf(el).onScroll({ currentTarget: el }); });
  Object.defineProperties(el, { scrollHeight: { get: () => tall }, clientHeight: { get: () => 600 }, scrollTop: { get: () => (top = Math.max(0, Math.min(top, tall - 600))), set: (v) => { top = Math.round(v); } } });
  const move = async (v) => { wait(16); el.scrollTop = v; await seen(); }, frame = async () => { wait(16); let more; await s.run(() => { more = draw(); }); await seen(); return more; };
  const down = () => s.on('.to-bottom', 'onClick'), more = async (text) => { tall += 300; runs = [...runs, run(runs.at(-1).id + 1, text)]; await s.run(() => { for (const fn of on.foreground) fn(); }); await s.settle(); };
  await move(2000); await down(); await frame(); await frame(); assert.ok(top > 2000 && top < 4200, `굴러가는 중 ${top}`);
  await more('사이에 온 답'); assert.ok(top < 4600); while (await frame()); assert.equal(top, 4700);
  wait(1100); await move(2000); await down(); await frame(); await s.run(() => { for (const fn of el.listeners.touchstart) fn({ target: el, touches: [{ target: el, clientY: 100 }] }); }); const at = top; await frame(); await more('또 온 답'); await frame(); assert.equal(top, at);
  wait(1000); await move(800); wait(1000); await move(800); assert.deepEqual(asks, []); await move(1100); await move(950); assert.deepEqual(asks, []); await move(860); assert.equal(asks.length, 1);
});
test('서비스 봇 대화: 손가락을 댄 채 넘기는 동안 온 옛 줄은 멈춘 뒤에 붙음(S5P-68)', async (t) => {
  const run = (n) => ({ id: n, kind: 'manual', state: 'done', askId: `n${n}`, summary: { text: `답 ${n}` } }), wants = [];
  const remote = { mac: { sid: 'm1', device: 'MacBook', online: true }, macs: [{ sid: 'm1', device: 'MacBook', online: true }], on() {}, off() {},
    svcBots: { newId: () => 'n1', open: async (_id, before) => { if (before) wants.push(before); return { bot: { id: 4, name: '말벗', state: 'on', thisMac: true, hasHost: true, host: 'MacBook', live: [], last: null }, runs: before ? Array.from({ length: 30 }, (_, i) => run(i + 1)) : [run(31), run(32)], active: [], triggers: [], more: !before }; } } };
  const s = await phone(t); await s.open(SvcBotChat, { room: quietRoom({ remote, serverUrl: 'https://a.example', user: { id: 7 } }), botId: 4, active: true, me: { id: 7 }, toast() {}, onBack() {} });
  const el = s.all('.ai-thread')[0], wait = clock(t); let top = 1500; const n = () => s.all('.ai-row').length, tall = () => 3000 + n() * 100;
  Object.defineProperties(el, { scrollHeight: { get: tall }, clientHeight: { get: () => 600 }, scrollTop: { get: () => top, set: (v) => { top = Math.max(0, Math.min(v, tall() - 600)); } } });
  const hand = (kind, y) => s.run(() => { for (const fn of el.listeners[kind]) fn({ target: el, touches: y === undefined ? [] : [{ target: el, clientY: y }] }); });
  const move = async (v) => { wait(16); el.scrollTop = v; await s.run(() => { el.listeners.scroll?.at(-1)(); s.propsOf(el).onScroll({ currentTarget: el }); }); };
  await s.run(() => { setTop(el, 1500); }); await hand('touchstart', 100); for (const v of [1300, 1100, 900, 800]) { await hand('touchmove', 1600 - v); await move(v); }
  await s.settle(); const was = n(); assert.equal(wants.length, 1); assert.equal(top, 800); await move(760); assert.equal(n(), was, '넘기는 중에 붙음'); await hand('touchend'); assert.equal(n(), was);
  const before = tall(); wait(400); await s.run(() => new Promise((ok) => { setTimeout(ok, 400); })); await s.settle(); assert.ok(n() > was + 20, '멈춘 뒤에 붙음'); assert.equal(top, 760 + tall() - before);
});
test('서비스 봇 대화: 답이 길어진 뒤 되돌아가도 맨 아래', async (t) => {
  const on = {}; let runs = [{ id: 1, kind: 'manual', state: 'running', askId: 'n1' }], tall = 900, top = 0;
  const remote = { mac: { sid: 'm1', device: 'MacBook', online: true }, macs: [{ sid: 'm1', device: 'MacBook', online: true }], on() {}, off() {},
    svcBots: { newId: () => 'n1', open: async () => ({ bot: { id: 1, name: '말벗', state: 'on', thisMac: true, hasHost: true, host: 'MacBook', live: [], last: null }, runs, active: [], triggers: [], more: false }) } };
  const s = await phone(t);
  await s.open(SvcBotChat, { room: quietRoom({ remote, on: (type, fn) => { (on[type] ||= []).push(fn); }, serverUrl: 'https://a.example', user: { id: 7 } }), botId: 1, active: true, me: { id: 7 }, toast() {}, onBack() {} });
  const el = s.all('.ai-thread')[0];
  Object.defineProperties(el, { scrollHeight: { get: () => tall }, clientHeight: { get: () => 600 }, scrollTop: { get: () => (top = Math.max(0, Math.min(top, tall - 600))), set: (v) => { top = v; } } });
  clock(t); el.scrollTop = 300; tall = 1200; runs = [{ ...runs[0], state: 'done', summary: { text: '했어요' } }];
  await s.run(() => { for (const fn of on.foreground) fn(); });
  assert.equal(el.scrollTop, 600);
  el.scrollTop = 300; await s.run(() => { el.listeners.scroll.at(-1)(); s.propsOf(el).onScroll({ currentTarget: el }); });
  assert.equal(el.scrollTop, 600, '답의 끝이 입력칸 뒤에 남음');
});
test('서비스 봇 대화: 답이 짧아져도(실패로 바뀜) 끝을 넘어 비지 않음', async (t) => {
  const on = {}; let runs = [{ id: 1, kind: 'manual', state: 'running', askId: 'n1' }], tall = 1500, top = 0, room = 900;
  const remote = { mac: { sid: 'm1', device: 'MacBook', online: true }, macs: [{ sid: 'm1', device: 'MacBook', online: true }], on() {}, off() {},
    svcBots: { newId: () => 'n1', open: async () => ({ bot: { id: 1, name: '말벗', state: 'on', thisMac: true, hasHost: true, host: 'MacBook', live: [], last: null }, runs, active: [], triggers: [], more: false }) } };
  const s = await phone(t);
  await s.open(SvcBotChat, { room: quietRoom({ remote, on: (type, fn) => { (on[type] ||= []).push(fn); }, serverUrl: 'https://a.example', user: { id: 7 } }), botId: 1, active: true, me: { id: 7 }, toast() {}, onBack() {} });
  const el = s.all('.ai-thread')[0], end = () => tall - 600;
  Object.defineProperties(el, { scrollHeight: { get: () => tall }, clientHeight: { get: () => 600 }, scrollTop: { get: () => { if (room !== end()) { room = end(); top = Math.min(top, room); } return top; }, set: (v) => { top = Math.max(0, Math.min(v, end())); } } });
  clock(t); el.scrollTop = 900; tall = 1200; runs = [{ ...runs[0], state: 'failed', error: 'x' }];
  await s.run(() => { for (const fn of on.foreground) fn(); });
  assert.equal(el.scrollTop, 600);
  top = 900; await s.run(() => { el.listeners.scroll.at(-1)(); s.propsOf(el).onScroll({ currentTarget: el }); });
  assert.equal(el.scrollTop, 600);
  // 당겨 놓은 바로 뒤에 줄어도(S5P-66)
  const see = (v) => s.run(() => { top = v; el.listeners.scroll.at(-1)(); s.propsOf(el).onScroll({ currentTarget: el }); }), hand = (kind, touches) => s.run(() => { for (const fn of el.listeners[kind]) fn({ target: el, touches }); });
  await hand('touchstart', [{ target: el, clientY: 500 }]); await hand('touchmove', [{ target: el, clientY: 400 }]); await see(660); assert.equal(el.scrollTop, 660, '손을 따라감'); await hand('touchend', []);
  tall = 900; runs = [{ ...runs[0], error: 'y' }]; await s.run(() => { for (const fn of on.foreground) fn(); }); assert.equal(el.scrollTop, 300);
  await see(655); assert.equal(el.scrollTop, 300, '줄어든 만큼 비어 있음');
});
