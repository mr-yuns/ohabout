// 채팅 책상 너비가 1px 마다 바뀌어도 옆 칸의 모습이 같으면 App 을 다시 그리지 않아요(lib/deskWidths.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sideShape, widthGate } from '../src/lib/deskWidths.js';
import { computeLayout } from '../src/lib/layout.js';

const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');

function gateOf(options) {
  const env = { draws: 0, timers: new Map(), last: 0 };
  const gate = widthGate(() => { env.draws++; }, { set: (fn) => { env.timers.set(++env.last, fn); return env.last; }, unset: (id) => env.timers.delete(id) });
  const draw = (more = {}) => { Object.assign(options, more); gate.settle((width, deskW) => sideShape({ aiWidth: 320, ...options, width, deskW }), gate.pane, gate.desk); };
  const rest = () => { for (const [id, fn] of [...env.timers]) { env.timers.delete(id); fn(); } };
  return { env, gate, draw, rest };
}

test('옆 칸이 없으면 너비가 움직이는 동안 한 번도 다시 그리지 않아요', () => {
  const { env, gate, draw, rest } = gateOf({});
  gate.report(1000, 1000);
  assert.equal(env.draws, 1); // 처음 잰 너비
  draw();
  for (let w = 999; w >= 740; w--) gate.report(w, w);
  rest();
  assert.equal(env.draws, 1);
  assert.equal(gate.pane, 740); // 다른 까닭으로 다시 그릴 때는 지금 너비로
});

test('놓는 방식·옆 칸 너비가 달라지는 너비에서는 바로 다시 그려요', () => {
  for (const byPane of [false, true]) for (const thread of [false, true]) for (const side of [false, true]) {
    const { env, gate, draw } = gateOf({ byPane, thread, side });
    gate.report(1300, 1300); draw();
    const seen = (w) => { const l = computeLayout({ width: w, sidebar: 0, ai: side, thread, aiWidth: 320, squeeze: !byPane, overWidth: byPane ? 1300 : 0 }); return JSON.stringify([l.aiMode, l.threadMode, l.aiWidth, l.threadWidth, l.threadAlone]); };
    let shown = seen(1300);
    for (let w = 1299; w >= 300; w--) {
      const before = env.draws;
      gate.report(w, 1300);
      if (seen(w) !== shown) assert.equal(env.draws, before + 1, `${w} ${byPane} ${thread} ${side}`);
      if (env.draws !== before) { draw(); shown = seen(w); }
    }
  }
});

test('경계를 끌 수 있는 범위만 달라지면 너비가 멈춘 뒤 한 번만 다시 그려요', () => {
  const { env, gate, draw, rest } = gateOf({ side: true });
  gate.report(1300, 1300); draw();
  const before = env.draws;
  for (let w = 1299; w >= 1100; w--) gate.report(w, w);
  assert.equal(env.draws, before);
  assert.equal(env.timers.size, 1);
  rest(); draw();
  assert.equal(env.draws, before + 1);
  assert.equal(env.timers.size, 0);
});

test('자리가 모자라 닫을 칸이 생기는 너비에서도 바로 다시 그려요', () => {
  const { env, gate, draw } = gateOf({ side: true, thread: true, closing: { ai: true, thread: true } });
  gate.report(1300, 1300); draw();
  const before = env.draws;
  gate.report(900, 900);
  assert.equal(env.draws, before + 1);
});

test('그리는 사이에 바뀐 너비는 그린 뒤에 다시 봐요', () => {
  const { env, gate } = gateOf({});
  gate.report(1000, 1000);
  const before = env.draws;
  gate.settle((width) => sideShape({ width, side: true, byPane: true, aiWidth: 320 }), 300, 300); // 300 으로 그렸는데 지금은 1000
  assert.equal(env.draws, before + 1);
});

test('App 은 그린 뒤마다 너비와 모습의 계산을 적어 둬요', () => {
  assert.match(app, /const \{ pane: deskPaneW, desk: chatDeskW, report: onDeskWidths, settle: settleDeskWidths \} = useDeskWidths\(\);/);
  assert.match(app, /useLayoutEffect\(\(\) => \{ if \(widthsDrawn\.current\) settleDeskWidths\(\.\.\.widthsDrawn\.current\); \}\);/);
  assert.match(app, /onFocusWidth=\{onDeskWidths\}/);
});
