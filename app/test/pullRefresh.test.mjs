// 목록 새로 고침은 위로 당겨서(docs/features.md "목록 새로 고침은 위로 당겨서"): lib/usePullRefresh.js 의 당기기 판정·진행·조용한 새로 읽기와
// components/PullRefresh.jsx 표시, 그리고 목록 화면에서 새로 고침 단추를 없앴는지를 확인합니다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { readKoSource } from './koSource.mjs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import {
  PULL_IDLE_MS, PULL_WHEEL_AT, atPullEdge, attachPull, pickVisiblePulls, pullRefresher, refreshVisible, refreshVisibleJobs, registerPull, touchProgress, watchStale, wheelDelta, wheelPull,
} from '../src/lib/usePullRefresh.js';

const src = (p) => fs.readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

// 휠 입력 묶음을 차례로 넣어 본 결과(마지막 progress·불렀는지)
function roll(steps, start = null) {
  let state = start;
  let fired = 0;
  let progress = 0;
  for (const step of steps) {
    const r = wheelPull(state, step);
    state = r.state;
    progress = r.progress;
    if (r.fire) fired += 1;
  }
  return { state, fired, progress };
}

test('휠: 맨 위에서 시작한 당기기만 세고, 임계값을 넘는 순간 한 번 새로 읽음', () => {
  const steps = Array.from({ length: 10 }, (_, i) => ({ dy: -20, atTop: true, now: i * 16 }));
  const r = roll(steps);
  assert.equal(r.fired, 1, '140px 를 넘으면 한 번(같은 묶음의 나머지 관성 입력으로 또 부르지 않음)');
  const half = roll(steps.slice(0, 3));
  assert.equal(half.fired, 0);
  assert.ok(half.progress > 0.4 && half.progress < 0.5, '당긴 만큼 자람(60/140)');
});

test('휠: 아래에서 위로 굴려 맨 위에 닿은 뒤 이어지는 관성 입력으로는 새로 읽지 않음', () => {
  const steps = [
    { dy: -40, atTop: false, now: 0 }, { dy: -40, atTop: false, now: 16 },
    ...Array.from({ length: 20 }, (_, i) => ({ dy: -30, atTop: true, now: 32 + i * 16 })),
  ];
  assert.equal(roll(steps).fired, 0);
  // 입력이 끊긴 뒤(손을 뗐다가) 맨 위에서 다시 당기면 셈
  const again = roll(Array.from({ length: 8 }, (_, i) => ({ dy: -30, atTop: true, now: 1000 + i * 16 })), roll(steps).state);
  assert.equal(again.fired, 1);
});

test('휠: 아래로 굴리면 줄고, 맨 위를 벗어나면 그 묶음은 세지 않으며, 끊기면 새 묶음', () => {
  const back = roll([{ dy: -100, atTop: true, now: 0 }, { dy: 60, atTop: true, now: 16 }]);
  assert.ok(Math.abs(back.progress - 40 / PULL_WHEEL_AT) < 1e-9);
  const left = roll([{ dy: -100, atTop: true, now: 0 }, { dy: 50, atTop: false, now: 16 }, { dy: -200, atTop: true, now: 32 }]);
  assert.equal(left.fired, 0, '같은 묶음에서 맨 위를 벗어났다 돌아온 것은 세지 않음');
  const gap = roll([{ dy: -100, atTop: true, now: 0 }, { dy: -100, atTop: true, now: PULL_IDLE_MS + 50 }]);
  assert.equal(gap.fired, 0, '손을 뗐다 다시 당기면 처음부터 셈');
});

test('휠 거리: 줄 단위 마우스도 px 로 맞추고, 터치는 손가락의 절반만 따라옴', () => {
  assert.equal(wheelDelta({ deltaY: -3, deltaMode: 1 }), -48);
  assert.equal(wheelDelta({ deltaY: -1, deltaMode: 2 }, 600), -600);
  assert.equal(wheelDelta({ deltaY: -7, deltaMode: 0 }), -7);
  assert.equal(touchProgress(-10), 0);
  assert.equal(touchProgress(64), 0.5);
  assert.equal(touchProgress(400), 1);
});

function harness(call, opts = {}) {
  const states = [];
  const errors = [];
  let t = 0;
  const ctl = pullRefresher({ call, setState: (s) => states.push(s), onFail: (e) => errors.push(e), now: () => t, minBusyMs: 0, doneMs: 0, ...opts });
  return { ctl, states, errors, advance: (ms) => { t += ms; } };
}

test('진행: 직접 당기면 busy → done → idle, 겹쳐 당겨도 한 번만 읽음', async () => {
  let calls = 0;
  let release;
  const h = harness(() => { calls += 1; return new Promise((resolve) => { release = resolve; }); });
  const a = h.ctl.refresh();
  const b = h.ctl.refresh();
  assert.equal(calls, 1);
  assert.equal(h.ctl.shown, true);
  release();
  assert.equal(await a, true);
  assert.equal(await b, true);
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(h.states, ['busy', 'done', 'idle']);
  assert.deepEqual(h.errors, [false], '성공하면 안내 띠의 실패를 내림');
});

test('진행: 직접 당겨 실패하면 앱 맨 위 안내 띠에 올리고(화면 안 줄 없음), 조용히 읽다 실패하면 알리지 않음', async () => {
  const h = harness(async () => { throw new Error('서버가 답하지 않아요.'); });
  assert.equal(await h.ctl.refresh(), false);
  assert.deepEqual(h.errors, [true]);
  const q = harness(async () => { throw new Error('x'); });
  assert.equal(await q.ctl.refresh({ silent: true }), false);
  assert.deepEqual(q.errors, []);
  assert.deepEqual(q.states, [], '조용히 읽을 때는 진행 표시도 없음');
});

test('아래 끝 당기기(대화 칸): 맨 아래에서 아래로 더 굴려야 새로 읽고, 맨 위 규칙과 같게 관성·벗어남은 세지 않음', () => {
  const down = Array.from({ length: 10 }, (_, i) => ({ dy: 20, atEdge: true, now: i * 16, edge: 'bottom' }));
  assert.equal(roll(down).fired, 1);
  assert.equal(roll(down.map((x) => ({ ...x, dy: -20 }))).fired, 0, '위로 굴리면(이전 메시지 쪽) 새로 읽지 않음');
  assert.equal(roll([{ dy: 50, atEdge: false, now: 0, edge: 'bottom' }, ...down.map((x) => ({ ...x, now: x.now + 16 }))]).fired, 0, '굴러 내려와 닿은 관성은 세지 않음');
  assert.equal(atPullEdge({ scrollTop: 400, clientHeight: 600, scrollHeight: 1000 }, 'bottom'), true);
  assert.equal(atPullEdge({ scrollTop: 300, clientHeight: 600, scrollHeight: 1000 }, 'bottom'), false);
  assert.equal(atPullEdge({ scrollTop: 0, clientHeight: 600, scrollHeight: 1000 }), true);
});

test('보이는 칸 등록부(⌘R·F5): 보이는 칸만 새로 읽고, 맨 위 창 안에 칸이 있으면 그 창 것만, 아무 칸도 없으면 false', () => {
  const calls = [];
  const box = (name, shown, el = null) => ({ visible: () => shown, refresh: async () => { calls.push(name); }, el });
  const inDialog = { id: 'in' };
  const dialog = { contains: (el) => el === inDialog };
  const list = [box('home', true), box('hidden', false), box('settings', true, inDialog)];
  assert.deepEqual(pickVisiblePulls(list).map((c) => c.visible() && list.indexOf(c)), [0, 2]);
  assert.deepEqual(pickVisiblePulls(list, dialog).map((c) => list.indexOf(c)), [2], '설정 창이 떠 있으면 그 안의 칸만');
  assert.deepEqual(pickVisiblePulls(list.slice(0, 2), dialog).map((c) => list.indexOf(c)), [0], '창 안에 칸이 없으면(확인 창) 뒤의 보이는 칸');
  assert.deepEqual(pickVisiblePulls([{ visible: () => { throw new Error('x'); } }]), []);
  assert.equal(refreshVisible({ doc: null }), false, '등록된 칸이 없으면 false');
  const off = [registerPull(list[0]), registerPull(list[1])];
  assert.equal(refreshVisible({ doc: null }), true);
  assert.deepEqual(calls, ['home']);
  off.forEach((f) => f());
  assert.equal(refreshVisible({ doc: null }), false, '빼면 다시 없음');
});

test('안내 띠 ↻(refreshVisibleJobs): 보이는 칸마다 당긴 것처럼 읽는 Promise, reveal 이면 칸을 맨 위로 올린 뒤 읽음', async () => {
  const seen = [];
  const box = (name, shown) => ({ visible: () => shown, refresh: async () => { seen.push(name); return true; }, reveal: () => seen.push(`reveal:${name}`) });
  const off = [registerPull(box('list', true)), registerPull(box('hidden', false))];
  const jobs = refreshVisibleJobs({ doc: null, reveal: true });
  assert.equal(jobs.length, 1);
  assert.deepEqual(await Promise.all(jobs), [true]);
  assert.deepEqual(seen, ['reveal:list', 'list'], '먼저 맨 위로 올려 당기는 표시가 보이게');
  seen.length = 0;
  await Promise.all(refreshVisibleJobs({ doc: null }));
  assert.deepEqual(seen, ['list'], 'reveal 없이 부르면(⌘R) 자리는 그대로');
  off.forEach((f) => f());
  assert.deepEqual(refreshVisibleJobs({ doc: null }), []);
});

test('오래됨: 마지막으로 읽은 뒤 staleMs 가 지나야 오래된 것, markFresh 로 다시 셈', async () => {
  const h = harness(async () => {});
  assert.equal(h.ctl.stale(1000), false);
  h.advance(1500);
  assert.equal(h.ctl.stale(1000), true);
  h.ctl.markFresh();
  assert.equal(h.ctl.stale(1000), false);
  h.advance(2000);
  await h.ctl.refresh({ silent: true });
  assert.equal(h.ctl.stale(1000), false, '읽기에 성공하면 새것');
});

// 시험용 표시 요소·스크롤 칸(Node 의 EventTarget 에 필요한 것만)
function fakeAnchor() {
  const attrs = new Map();
  const vars = new Map();
  return {
    attrs, vars,
    setAttribute: (k, v) => attrs.set(k, v), removeAttribute: (k) => attrs.delete(k),
    style: { setProperty: (k, v) => vars.set(k, v) },
  };
}
function fakeScroller(scrollTop = 0) {
  const el = new EventTarget();
  el.scrollTop = scrollTop;
  el.clientHeight = 600;
  return el;
}
const ev = (type, props) => Object.assign(new Event(type, { cancelable: true }), props);

test('당기기: 맨 위에서 휠로 당기면 표시가 자라고, 임계값을 넘으면 새로 읽음(그 모양은 진행 표시가 이어받음)', async () => {
  let calls = 0;
  const h = harness(async () => { calls += 1; });
  const anchor = fakeAnchor();
  const el = fakeScroller(0);
  let t = 0;
  const off = attachPull({ anchor, el, ctl: h.ctl, clock: () => t });
  el.dispatchEvent(ev('wheel', { deltaY: -50, deltaX: 0, deltaMode: 0 }));
  assert.equal(anchor.attrs.get('data-pull'), 'pull');
  assert.equal(anchor.vars.get('--pull'), (50 / PULL_WHEEL_AT).toFixed(3));
  t = 16; el.dispatchEvent(ev('wheel', { deltaY: -50, deltaX: 0, deltaMode: 0 }));
  t = 32; el.dispatchEvent(ev('wheel', { deltaY: -50, deltaX: 0, deltaMode: 0 }));
  assert.equal(calls, 1);
  await tick();
  off();
});

test('당기기: 맨 위가 아니거나 확대·가로 스크롤이면 아무것도 하지 않음, 모자라게 당기고 떼면 제자리로', async () => {
  let calls = 0;
  const h = harness(async () => { calls += 1; });
  const anchor = fakeAnchor();
  const el = fakeScroller(120);
  const off = attachPull({ anchor, el, ctl: h.ctl, idleMs: 5, clock: () => 0 });
  el.dispatchEvent(ev('wheel', { deltaY: -500, deltaX: 0, deltaMode: 0 }));
  el.scrollTop = 0;
  el.dispatchEvent(ev('wheel', { deltaY: -500, deltaX: 0, ctrlKey: true }));
  el.dispatchEvent(ev('wheel', { deltaY: -5, deltaX: -80 }));
  assert.equal(calls, 0);
  assert.equal(anchor.attrs.has('data-pull'), false);
  off();
  const off2 = attachPull({ anchor, el, ctl: h.ctl, idleMs: 5, clock: () => 10_000 });
  el.dispatchEvent(ev('wheel', { deltaY: -30, deltaX: 0, deltaMode: 0 }));
  assert.equal(anchor.attrs.get('data-pull'), 'pull');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(anchor.attrs.has('data-pull'), false, '입력이 끊기면 표시가 돌아감');
  assert.equal(calls, 0);
  off2();
});

test('당기기: 터치는 충분히 끌어 놓을 때 새로 읽고(놓으면 새로 고침 안내), 모자라면 취소', async () => {
  let calls = 0;
  const h = harness(async () => { calls += 1; });
  const anchor = fakeAnchor();
  const el = fakeScroller(0);
  const off = attachPull({ anchor, el, ctl: h.ctl });
  const touch = (type, y) => el.dispatchEvent(ev(type, { touches: y === undefined ? [] : [{ clientY: y }] }));
  touch('touchstart', 100); touch('touchmove', 140); touch('touchend');
  assert.equal(calls, 0);
  assert.equal(anchor.attrs.has('data-pull'), false);
  touch('touchstart', 100); touch('touchmove', 300);
  assert.equal(anchor.attrs.get('data-pull'), 'ready');
  touch('touchend');
  assert.equal(calls, 1);
  await tick();
  off();
});

test('당기기: 아래 끝 칸은 맨 아래에서 아래로 굴리면 자라며 칸을 맨 아래에 붙이고, 터치는 위로 끌어 놓을 때', async () => {
  let calls = 0;
  const h = harness(async () => { calls += 1; });
  const anchor = fakeAnchor();
  const el = fakeScroller(400);
  el.scrollHeight = 1000;
  let t = 0;
  const off = attachPull({ anchor, el, ctl: h.ctl, edge: 'bottom', clock: () => t });
  el.dispatchEvent(ev('wheel', { deltaY: 60, deltaX: 0, deltaMode: 0 }));
  assert.equal(anchor.attrs.get('data-pull'), 'pull');
  assert.equal(el.scrollTop, 1000, '자란 표시가 보이게 맨 아래로');
  el.scrollTop = 400;
  t = 16; el.dispatchEvent(ev('wheel', { deltaY: 100, deltaX: 0, deltaMode: 0 }));
  assert.equal(calls, 1);
  await tick();
  off();
  const off2 = attachPull({ anchor: fakeAnchor(), el, ctl: harness(async () => { calls += 1; }).ctl, edge: 'bottom' });
  el.scrollTop = 400;
  const touch = (type, y) => el.dispatchEvent(ev(type, { touches: y === undefined ? [] : [{ clientY: y }] }));
  touch('touchstart', 500); touch('touchmove', 200); touch('touchend');
  assert.equal(calls, 2);
  await tick();
  off2();
});

test('당기기: 목록 칸에서 F5 로도 새로 읽음(당기기를 못 하는 사람도)', async () => {
  let calls = 0;
  const h = harness(async () => { calls += 1; });
  const el = fakeScroller(300);
  const off = attachPull({ anchor: fakeAnchor(), el, ctl: h.ctl });
  const key = ev('keydown', { key: 'F5' });
  el.dispatchEvent(key);
  assert.equal(calls, 1);
  assert.equal(key.defaultPrevented, true);
  el.dispatchEvent(ev('keydown', { key: 'F5', metaKey: true }));
  el.dispatchEvent(ev('keydown', { key: 'r' }));
  await tick();
  off();
});

test('다시 보일 때: 오래된 목록만, 보이는 동안만 조용히 새로 읽음(창 포커스·앱이 앞으로·칸이 다시 보임)', async () => {
  const silents = [];
  const h = harness(async ({ silent }) => { silents.push(silent); });
  const doc = new EventTarget();
  doc.hidden = false;
  const win = new EventTarget();
  let observe;
  class Observer { constructor(cb) { observe = cb; } observe() {} disconnect() {} }
  let shown = true;
  const off = watchStale({ el: {}, ctl: h.ctl, staleMs: 1000, visible: () => shown, doc, win, Observer });
  win.dispatchEvent(new Event('focus'));
  assert.deepEqual(silents, [], '방금 읽은 목록은 그대로');
  h.advance(2000);
  shown = false;
  win.dispatchEvent(new Event('focus'));
  assert.deepEqual(silents, [], '보이지 않으면 읽지 않음');
  shown = true;
  win.dispatchEvent(new Event('focus'));
  await tick();
  assert.deepEqual(silents, [true]);
  h.advance(2000);
  doc.dispatchEvent(new Event('visibilitychange'));
  await tick();
  assert.equal(silents.length, 2);
  h.advance(2000);
  observe([{ isIntersecting: false }]);
  observe([{ isIntersecting: true }]);
  await tick();
  assert.equal(silents.length, 3, '숨겨 둔 칸이 다시 보임');
  off();
});

// ---------- 표시와 적용한 화면
const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-pull-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
async function bundle(entry, name) {
  const out = path.join(dir, name);
  await build({ entryPoints: [new URL(entry, import.meta.url).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.svg': 'text', '.png': 'dataurl' } });
  return import(pathToFileURL(out).href);
}
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');

test('표시: 쉴 때는 숨은 자리(읽기 프로그램에도 숨김), 읽는 중에는 상태 알림, 실패 줄은 없음(안내 띠)', async () => {
  const { default: PullRefresh } = await bundle('../src/components/PullRefresh.jsx', 'pull.mjs');
  const draw = (pull) => renderToStaticMarkup(React.createElement(PullRefresh, { pull: { anchorRef: () => {}, state: 'idle', error: '', ...pull } }));
  const idle = draw({});
  assert.match(idle, /class="pull-refresh" data-state="idle" aria-hidden="true"/);
  assert.doesNotMatch(idle, /위로 당겨 새로 고침|놓으면/, '글자 안내 없이 아이콘만');
  assert.doesNotMatch(idle, /role="alert"|role="status"/);
  assert.match(draw({ state: 'busy' }), /role="status">새로고침하는 중</);
  // 2026-12-14: 당기는 동안은 새로고침 아이콘이 당긴 만큼 돌고, 놓으면 같은 아이콘이 다 읽을 때까지 돌아요(폰과 같음, 글자 없음)
  assert.match(idle, /<span class="pull-refresh-icon"><svg/);
  assert.doesNotMatch(idle, /class="spin/);
  assert.match(draw({ state: 'busy' }), /<i class="spin icon-spin" aria-hidden="true"><svg/);
  assert.doesNotMatch(draw({ state: 'busy' }), /pull-refresh-icon/);
  // 2026-12-15: 실패는 화면 안 줄로 두지 않고 앱 맨 위 안내 띠 하나(lib/appNotice.js). 표시에는 실패 줄이 없어요.
  assert.doesNotMatch(draw({ error: '신고 목록을 새로 읽지 못했어요.' }), /error|role="alert"|다시 시도/);
  const bottom = draw({ edge: 'bottom' });
  assert.match(bottom, /class="pull-refresh bottom" data-state="idle"/);
  const { ErrorLine } = await bundle('../src/ui.jsx', 'ui.mjs');
  const { createElement: h } = React;
  let retried = 0;
  const line = renderToStaticMarkup(h(ErrorLine, { text: '불러오지 못했어요.', onRetry: () => { retried += 1; } }));
  assert.match(line, /^<div class="error-text error-line" role="alert"><span class="fail-retry"><span id="([^"]+)">불러오지 못했어요\.<\/span> <button type="button" class="btn sm retry-btn" aria-describedby="\1"><svg [^>]*aria-hidden="true">[\s\S]*?<\/svg>다시 시도<\/button><\/span><\/div>$/, "U-010: 칸 안 불러오기 실패 줄은 실패 글 + 바로 오른쪽 '↻ 다시 시도' 한 단추(2026-12-21 소유자)");
  assert.doesNotMatch(renderToStaticMarkup(h(ErrorLine, { text: 'x' })), /<button/, '다시 할 수 없으면 글만');
  assert.equal(retried, 0);
});

test('표시 CSS: 쉴 때 자리 없음, 당긴 만큼 자람, 움직임 줄이기에도 스피너는 돎, 글자·둥글기는 토큰만', () => {
  const css = src('components/pullRefresh.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /\.pull-refresh\[data-state="idle"\]:not\(\[data-pull\]\) \{ display: none; \}/);
  assert.match(css, /\.pull-refresh\[data-pull\] \{ height: calc\(var\(--pull\) \* 36px\); transition: none; \}/);
  assert.match(css, /margin-bottom: calc\(var\(--pull-gap, 0px\) \* -1\)/, '간격 있는 칸에서 나타날 때 튀지 않게');
  // 2026-11 불러오기 표시 통일: 새로 읽는 동안은 하나뿐인 스피너(.spin.md)가 돌고, 움직임 줄이기에서도 멈추지 않아요(자라고 줄어드는 움직임만 없앰).
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\n  \.pull-refresh, \.pull-refresh-slot \{ transition: none; \}/);
  assert.doesNotMatch(css, /animation|@keyframes/);
  assert.match(css, /\.pull-refresh-icon \{[^}]*transform: rotate\(calc\(var\(--pull\) \* 270deg\)\)/, '당긴 만큼 돎');
  for (const m of css.matchAll(/font-size:\s*([^;}]+)/g)) assert.match(m[1].trim(), /^var\(--fs-/);
  assert.doesNotMatch(css, /border-radius/);
});

test('적용: 목록 새로 고침 단추를 없애고 위로 당겨서 새로 고침을 씀', () => {
  const report = src('components/ReportHistory.jsx');
  assert.doesNotMatch(report, /'목록 새로 고침'|onClick=\{refresh\}/, '내 신고의 큰 [목록 새로 고침] 단추 없음(폰 설정 › 내 신고도 같은 부품)');
  assert.match(report, /<PullRefresh pull=\{pull\} \/>/);
  const home = src('components/Home.jsx');
  assert.doesNotMatch(home, /에이전트 목록 새로 고침/);
  assert.match(home, /<div className=\{`solo-rows[^\n]*ref=\{box\}[^\n]*\n\s*<PullRefresh pull=\{pull\} \/>/, '에이전트 목록 맨 위');
  const info = src('components/SessionInfo.jsx');
  assert.doesNotMatch(info, /대화 정보 새로 고침/);
  assert.match(info, /<div className="sinfo-scroll">\n\s*<PullRefresh pull=\{pull\} \/>/);
  const invite = src('dialogs/InviteLinkForm.jsx');
  assert.doesNotMatch(invite, /초대 링크 목록 새로고침|Icon\.Refresh/);
  assert.match(invite, /<Field label=\{t\('chat\.invite\.state'\)\}>\n\s*<PullRefresh pull=\{pull\} \/>/);
  assert.match(invite, /useScreenFail\(active && loadState === 'failed' \? t\('chat\.invite\.loadFail'\) : '', \(\) => refresh\(\)\)/, '처음 읽기 실패는 안내 띠, ↻ 는 같은 다시 읽기');
  assert.doesNotMatch(invite, /onRetry=\{refresh\}/, '창 안의 [다시 시도] 없음');
  const blocks = src('components/UserBlocks.jsx');
  assert.match(blocks, /<PullRefresh pull=\{pull\} \/>/);
  assert.match(koSrc('components/UserBlocks.jsx'), /차단 상태 다시 확인/, '한 사람의 차단 상태 재확인(목록 아님)은 단추로 둠');
  const feedback = src('dialogs/FeedbackAdmin.jsx');
  assert.match(feedback, /<h2 ref=\{headRef\} tabIndex=\{-1\}>\{t\('chat\.feedback\.title'\)\}<\/h2>\n\s*<PullRefresh pull=\{pull\} \/>/);
});

const koSrc = (p) => readKoSource(new URL(`../src/${p}`, import.meta.url), 'utf8');
test('남기는 단추: 목록이 아닌 상태 재확인·동작은 그대로', () => {
  // 작은 링의 사용량 창과 바닥 사용 한도 창은 글 항목 대신 머리의 '↻ 새로고침' 한 단추(받는 동안 ↻ 가 돌아요, 2026-12-21 소유자: ↻ + 글자)
  assert.doesNotMatch(koSrc('components/AiChat.jsx'), />사용량 새로고침<\/MenuItem>/);
  assert.match(koSrc('components/AgentLimits.jsx'), /<RetryButton className="btn sm usage-refresh" busy=\{busy\} onClick=\{onRefresh\}>새로고침<\/RetryButton>/, "사용량 창 머리의 '↻ 새로고침'");
  assert.match(koSrc('components/McpList.jsx'), />다시 연결<\/RetryButton>/);
  assert.match(koSrc('components/FlowBrief.jsx'), /자료 다시 확인<\/RetryButton>/);
  // 입력칸 칩 칸의 플랫폼 머리 '↻ 새로고침'(연결한 플랫폼 상태 다시 읽기)
  assert.match(koSrc('components/AiOptionsPanel.jsx'), /<RetryButton className="btn sm mode-refresh" busy=\{platforms\.checking\} onClick=\{platforms\.recheck\}>새로고침<\/RetryButton>/);
});
