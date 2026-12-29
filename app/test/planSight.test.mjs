// 계획에 답하는 단추 줄: 계획 글이 화면에 보인 적이 없으면 [진행하기]가 아니라 [계획 보기](lib/planSight.js, 두 앱 공용)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { STEPS, isWriting, planMove, planShown } from '../src/lib/planSight.js';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('보인 것으로 치는 높이: 120px, 짧은 글은 전부', () => {
  assert.equal(planShown(0, 500), false);
  assert.equal(planShown(60, 500), false, '끝자락만 걸침');
  assert.equal(planShown(120, 500), true);
  assert.equal(planShown(50, 50), true);
  assert.equal(planShown(20, 50), false);
  assert.equal(planShown(0, 0), false, '접혀 그려지지 않은 글');
});

test('재는 눈금: 글이 아무리 길어도(수만 px) 화면에 300px 보이기 전에 한 번은 보인 것으로 쳐요', () => {
  for (const h of [130, 300, 900, 5000, 20000, 100000]) assert.ok(STEPS.some((r) => r * h <= Math.min(300, h) && planShown(r * h, h)), String(h));
});

test('답할 차례가 되면: 칸을 눌러 바뀌었거나 맨 아래를 보던 중이면 데려가고, 읽거나 쓰는 중이면 그대로 두고 [계획 보기]', () => {
  const at = (o) => planMove({ found: true, shown: false, pressed: false, bottom: false, writing: false, ...o });
  assert.equal(at({ shown: true }), 'seen');
  assert.equal(at({ pressed: true }), 'go', '앞 요청에 답함');
  assert.equal(at({ bottom: true }), 'go');
  assert.equal(at({}), 'offer', '위로 올려 읽는 중');
  assert.equal(at({ bottom: true, writing: true }), 'offer', '글을 쓰는 중');
  assert.equal(at({ pressed: true, writing: true }), 'offer');
  assert.equal(at({ found: false, pressed: true }), 'none', '대화에 글이 없으면 칸이 글까지 보임');
  assert.equal(isWriting({ tagName: 'TEXTAREA', value: '이어서' }), true);
  assert.equal(isWriting({ tagName: 'TEXTAREA', value: ' ' }), false);
  assert.equal(isWriting({ tagName: 'DIV', isContentEditable: true, textContent: 'x' }), true);
  assert.equal(isWriting({ tagName: 'BUTTON', value: 'x' }), false);
  assert.equal(isWriting(null), false);
});

test('두 앱의 승인 칸: 보이기 전에는 [진행하기]를 그리지 않고, 바뀌는 순간의 누름은 받지 않으며, 데려간 뒤 답하면 다시 맨 아래를 따라가요', () => {
  const mac = read('src/components/AiParts.jsx');
  assert.match(mac, /\{onSee \? <button type="button" className="btn primary" disabled=\{busy\} onClick=\{onSee\}>\{t\('ai\.parts\.planSee'\)\}<\/button> : <span className="pm-split">/);
  assert.match(mac, /read=\{cur\.read && plan\.sight !== 'none'\} onSee=\{plan\.sight === 'away' \? plan\.go : null\} wait=\{!plan\.sight\}/);
  assert.match(read('src/components/AiChat.jsx'), /const onPlanShown = \(id\) => \{ if \(stick\.current\) tookPlan\(id\); stick\.current = false;/);
  const phone = read('../mobile/src/ui/Approvals.jsx');
  assert.match(phone, /\{onSee \? <button type="button" className="btn primary"[^\n]*planSee'\)\}<\/button>\n\s*: <Busy className="btn primary"[^\n]*approveGo'\)\}<\/Busy>\}/);
  assert.match(read('../mobile/src/ui/AiSteps.jsx'), /bar=\{current\.read && plan\.sight !== 'none'\} onSee=\{plan\.sight === 'away' \? plan\.go : null\} wait=\{!plan\.sight\}/);
  for (const f of ['src/components/AiParts.jsx', '../mobile/src/ui/AiSteps.jsx']) assert.match(read(f), /usePlanSight\([^\n]*\{ onShow: onPlanShown, gate(?:: ctx\.gate)? \}\)/, f);
  const hook = read('src/lib/planSight.js');
  assert.match(hook, /if \(!first\) door\.current\?\.hold\(null\);/);
  assert.match(hook, /late\.current = setTimeout\(\(\) => \{ if \(!seen\.current\.has\(id\)\) none\(\); \}, GO_MS\)/, '저절로든 눌러서든 데려가도 보이지 않으면 칸이 글까지 보임');
});

test('답한 뒤 맨 아래로: 사람이 멀리 옮겨 읽지 않았을 때만, 계획 글이 접히며 굴림 자리가 바뀐 것은 사람이 옮긴 것으로 치지 않아요', async () => {
  const React = (await import('react')).default;
  const { usePlanReturn } = await import('../src/lib/planSight.js');
  // 훅을 그리지 않고 돌리는 작은 자리: 효과는 의존 값이 바뀐 것만 다시 부름
  const cells = [];
  let n = 0;
  let queue = [];
  const same = (a, b) => a && b && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
  const fake = {
    useRef: (v) => (cells[n] ||= { current: v, k: n }) && cells[n++],
    useCallback: (f, d) => { const c = (cells[n] ||= {}); n += 1; if (!same(c.d, d)) Object.assign(c, { f, d }); return c.f; },
    useEffect: (f, d) => { const c = (cells[n] ||= {}); n += 1; if (!same(c.d, d)) { c.d = d; queue.push(f); } },
  };
  const inner = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const run = (list, ids, down) => { const was = inner.H; inner.H = fake; n = 0; try { const took = usePlanReturn(list, ids, down); const q = queue; queue = []; q.forEach((f) => f()); return took; } finally { inner.H = was; } };
  const scene = () => {
    cells.length = 0;
    let top = 0;
    const plan = { isConnected: true, getBoundingClientRect: () => ({ top }) };
    const on = new Set();
    const el = { clientHeight: 500, querySelector: (q) => (q === '[data-plan="7"]' ? plan : null), getBoundingClientRect: () => ({ top: 0 }), addEventListener: (_, f) => on.add(f), removeEventListener: (_, f) => on.delete(f) };
    let downs = 0;
    const list = { current: el };
    const draw = (ids) => run(list, ids, () => { downs += 1; });
    return { draw, move: (y) => { top = y; on.forEach((f) => f()); }, fold: () => { plan.isConnected = false; top = -900; on.forEach((f) => f()); }, downs: () => downs, on };
  };
  let s = scene();
  s.draw([7])(7);
  s.move(40);
  s.fold();
  s.draw([]);
  assert.equal(s.downs(), 1, '그대로 읽고 답함 → 맨 아래로');
  assert.equal(s.on.size, 0);
  s = scene();
  s.draw([7])(7);
  s.move(-800);
  s.draw([]);
  assert.equal(s.downs(), 0, '멀리 옮겨 읽는 중 → 그대로');
  s = scene();
  s.draw([7]);
  s.draw([]);
  assert.equal(s.downs(), 0, '데려간 적이 없으면 그대로');
});
