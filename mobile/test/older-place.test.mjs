// 위로 올려 옛 쪽을 받을 때 보던 줄이 그 자리에 있는지. 진짜 화면(AiParts.jsx AiChat)을 그리고, 기록 칸의 높이만 줄 수로 흉내 내요(한 줄 100).
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, phone, quietRoom } from './support/screen.mjs';
import { anchoring, frames, openRoom } from './support/roomWorld.mjs';

const { AiChat } = await load('ui/AiParts.jsx');
const rows = (from, to) => Array.from({ length: to - from }, (_, i) => ({ id: `a${from + i}`, type: (from + i) % 2 ? 'ai' : 'me', text: `말 ${from + i}`, at: new Date(Date.UTC(2026, 11, 24, 0, from + i)).toISOString() }));

async function chat(t, view = null) { // view: { top, height } 목록 칸의 자리(키보드·띠에 따라 바뀜)
  const s = await phone(t); if (view) globalThis.ResizeObserver = view.Watch; const subs = {}; const waiting = []; const all = rows(0, 80);
  const remote = new Proxy({
    mac: { sid: 'A', device: 'MacBook', online: true }, macs: [{ sid: 'A', device: 'MacBook', online: true }], macGen: 1, picked: 'A', outdated: new Set(), phoneOff: new Set(), hold: false,
    on: (ev, fn) => { (subs[ev] ||= new Set()).add(fn); }, off: (ev, fn) => { subs[ev]?.delete(fn); }, info: async () => ({}),
    room: {
      watch: async () => ({ live: null, queued: 0, asked: [] }), unwatch: async () => {},
      log: (_id, cursor) => { const end = cursor ?? all.length; const start = Math.max(0, end - 30); const page = { entries: all.slice(start, end), cursor: start || null }; return remote.hold ? new Promise((ok) => { waiting.push([cursor == null ? '새' : '옛', () => ok(page)]); }) : Promise.resolve(page); },
    },
  }, { get: (o, k) => (k in o ? o[k] : typeof k === 'string' ? new Proxy(async () => ({}), { get: (f, x) => (x === 'then' ? undefined : f[x] ?? (async () => ({}))) }) : undefined) });
  const room = quietRoom({ remote, epoch: 1, user: { id: 7 } });
  await s.open(AiChat, { room, scope: { kind: 'room', roomId: 5 }, ai: 'claude', title: '작업 공간', me: { id: 7 }, toast() {}, onBack() {} }); await s.settle();
  const el = s.all('.ai-thread')[0]; const n = () => s.all('.ai-row').length;
  let top = 0; const max = () => n() * 100 - view.height; // 브라우저처럼 칸이 커지면 스크롤이 끝에 걸려요
  Object.defineProperties(el, { scrollHeight: { configurable: true, get: () => n() * 100 }, clientHeight: { get: () => view?.height ?? 600 },
    scrollTop: { configurable: true, get: () => (view ? (top = Math.max(0, Math.min(top, max()))) : top), set: (v) => { top = v; } } });
  if (view) Object.defineProperty(el.parentNode, 'offsetTop', { get: () => view.top });
  return {
    s, remote, n, el, waits: () => waiting.length, tell: (id) => s.run(() => { for (const fn of subs.entry) fn({ scope: { kind: 'room', roomId: 5 }, entry: { id, type: 'ai', text: id, at: new Date().toISOString() } }); }),
    scroll: async (v) => { for (const fn of el.listeners.wheel || []) fn({}); top = v; await s.run(() => { s.propsOf(el).onScroll({ currentTarget: el }); }); },
    go: async (name) => { await s.run(() => waiting.splice(waiting.findIndex((x) => x[0] === name), 1)[0][1]()); await s.settle(); if (name === '옛') await s.run(() => new Promise((ok) => { setTimeout(ok, 260); })); }, // 굴린 것이 멈춘 뒤에 붙어요
    foreground: () => s.run(() => { for (const fn of subs.macs) { remote.macGen += 1; remote.mac = null; fn(); remote.mac = { sid: 'A', device: 'MacBook', online: true }; fn(); } }),
  };
}

test('옛 쪽을 기다리는 사이 새 줄이 오거나 더 올려 보아도 보던 줄이 그대로', async (t) => {
  const p = await chat(t); const was = p.n(); assert.ok(was >= 30, `그린 줄 ${was}`);
  p.remote.hold = true; await p.scroll(100); await p.tell('새 답'); assert.equal(p.el.scrollTop, 100, '새 줄이 와도 끌려가지 않음');
  await p.scroll(40); const before = p.n(); await p.go('옛');
  assert.ok(p.n() >= before + 29); assert.equal(p.el.scrollTop, 40 + (p.n() - before) * 100, '위에 붙은 만큼만 내려감');
  await p.tell('또 새 답'); assert.equal(p.el.scrollTop, 40 + (p.n() - 1 - before) * 100, '그 뒤에도 그대로');
});

test('위로 빠르게 넘기는 중에 옛 줄이 붙어도 보던 줄에서 이어짐(웹뷰가 붙기 전 높이로 센 자리를 알려도)', async (t) => {
  const p = await chat(t); t.mock.method(performance, 'now', () => 1000); const before = p.n(); await p.scroll(120); await p.s.settle();
  const by = (p.n() - before) * 100; assert.ok(by >= 2000); assert.equal(p.el.scrollTop, 120 + by);
  p.el.scrollTop = 85; await p.s.run(() => { p.el.listeners.scroll.at(-1)(); }); assert.equal(p.el.scrollTop, 85 + by);
});

test('위로 넘기면 맨 위에 닿기 한 화면 반 앞에서 옛 줄을 미리 받음. 그 자리에 머물면 받지 않음', async (t) => {
  const p = await chat(t); let now = 1000; t.mock.method(performance, 'now', () => now); p.remote.hold = true;
  const move = (top) => p.s.run(() => { now += 16; p.el.scrollTop = top; p.el.listeners.scroll.at(-1)(); p.s.propsOf(p.el).onScroll({ currentTarget: p.el }); });
  await move(700); now += 1000; await move(700); assert.equal(p.waits(), 0); await move(1300); await move(1100); await move(1000); assert.equal(p.waits(), 0);
  await move(860); assert.equal(p.waits(), 1); const before = p.n(); await p.go('옛'); assert.equal(p.el.scrollTop, 860 + (p.n() - before) * 100); await move(p.el.scrollTop); assert.equal(p.waits(), 0);
});

test('손가락을 댄 채 넘기는 동안 온 옛 줄은 멈춘 뒤에 붙고 보던 줄은 그대로(S5P-68)', async (t) => {
  const p = await chat(t), { el } = p; let now = 1000; t.mock.method(performance, 'now', () => now); p.remote.hold = true;
  const hand = (kind, y) => p.s.run(() => { for (const fn of el.listeners[kind]) fn({ target: el, touches: y === undefined ? [] : [{ target: el, clientY: y }] }); });
  const move = (top) => p.s.run(() => { now += 16; el.scrollTop = top; el.listeners.scroll.at(-1)(); p.s.propsOf(el).onScroll({ currentTarget: el }); });
  await move(1500); await hand('touchstart', 100); for (const top of [1300, 1100, 900, 800]) { await hand('touchmove', 1600 - top); await move(top); }
  assert.equal(p.waits(), 1); const n = p.n(); await p.go('옛'); assert.equal(p.n(), n, '넘기는 중에 붙음'); assert.equal(el.scrollTop, 800); await move(760); await hand('touchend'); assert.equal(p.n(), n);
  now += 400; await p.s.run(() => new Promise((ok) => { setTimeout(ok, 400); })); await p.s.settle(); assert.ok(p.n() >= n + 29, '멈춘 뒤에 붙음'); assert.equal(el.scrollTop, 760 + (p.n() - n) * 100);
});

test('스스로 자리를 지키는 브라우저에서도 옛 줄이 붙으면 한 번만 옮김', async (t) => {
  const p = await chat(t); t.mock.method(performance, 'now', () => 1000); const before = p.n(), moves = anchoring(p.el, () => p.s.all('.ai-row')[0].textContent);
  await p.scroll(120); await p.s.settle(); assert.ok(p.n() >= before + 29); assert.equal(p.el.scrollTop, 120 + (p.n() - before) * 100);
  assert.equal(moves(), 0); assert.equal(p.el.hasAttribute('data-still'), false);
});

test('맨 아래에서 진행 줄이 접혀 줄어도 끝을 넘어 비지 않음(웹뷰가 줄기 전 자리로 되돌려도)', async (t) => {
  const p = await chat(t); let now = 1000; t.mock.method(performance, 'now', () => now); const draw = frames(t), { el } = p; let tall = 3000, top = 2400, room = 2400;
  Object.defineProperties(el, { scrollHeight: { configurable: true, get: () => tall }, scrollTop: { configurable: true, get: () => { if (room !== tall - 600) { room = tall - 600; top = Math.min(top, room); } return top; }, set: (v) => { top = Math.max(0, Math.min(v, tall - 600)); } } });
  tall = 2700; await p.tell('끝'); assert.equal(el.scrollTop, 2100);
  top = 2400; await p.s.run(() => { el.listeners.scroll.at(-1)(); p.s.propsOf(el).onScroll({ currentTarget: el }); }); assert.equal(el.scrollTop, 2100);
  const tell = () => p.s.run(() => { el.listeners.scroll.at(-1)(); p.s.propsOf(el).onScroll({ currentTarget: el }); });
  // 당겨 놓은 바로 뒤에 줄어도(S5P-66)
  const pull = (kind, touches) => p.s.run(() => { for (const fn of el.listeners[kind]) fn({ target: el, touches }); });
  await pull('touchstart', [{ target: el, clientY: 500 }]); await pull('touchmove', [{ target: el, clientY: 400 }]); now += 16; top = 2160; await tell(); assert.equal(el.scrollTop, 2160, '손을 따라감'); await pull('touchend', []);
  now += 16; tall = 2400; await p.tell('또 접힘'); assert.equal(el.scrollTop, 1800); now += 24; top = 2155; await tell(); assert.equal(el.scrollTop, 1800, '줄어든 만큼 비어 있음'); now += 1000; tall = 2700; await p.tell('다시 길어짐');
  // 맨 아래로 단추로 내려온 뒤에도
  top = 900; await tell();
  await p.s.run(() => { p.s.propsOf(p.s.all('.to-bottom')[0]).onClick({}); });
  const frame = async () => { now += 16; let more; await p.s.run(() => { more = draw(); }); await tell(); return more; };
  await frame(); await frame(); assert.ok(el.scrollTop > 900 && el.scrollTop < 2000, `굴러가는 중 ${el.scrollTop}`);
  tall = 2900; await p.tell('굴러가는 사이 온 답'); while (await frame()); assert.equal(el.scrollTop, 2300, '그사이 온 답까지');
  // 가는 중에 손을 대면 그 자리. 그 뒤에 온 답에도 끌려가지 않음
  const hand = (kind, touches) => p.s.run(() => { for (const fn of el.listeners[kind]) fn({ target: el, touches }); });
  now += 1100; top = 900; await tell(); await p.s.run(() => { p.s.propsOf(p.s.all('.to-bottom')[0]).onClick({}); }); await frame(); await frame(); await hand('touchstart', [{ target: el, clientY: 300 }]);
  const at = el.scrollTop; assert.ok(at > 900 && at < 2200, `멈춘 자리 ${at}`); await tell(); await frame(); await p.tell('멈춘 뒤 온 답'); await frame(); assert.equal(el.scrollTop, at); await hand('touchend', []); now += 6000; top = 2300; await tell();
  tall = 2600; await p.tell('짧게'); top = 2300; await tell(); assert.equal(el.scrollTop, 2000);
  tall = 3400; await p.tell('길게'); top = 2100; await tell(); assert.equal(el.scrollTop, 2800);
  tall = 2500; top = 2100; room = 1900; await p.s.run(() => { el.listeners.scroll.at(-1)(); }); assert.equal(el.scrollTop, 1900, '눌러 접은 줄: 다시 그리지 않아도');
});

test('다시 읽는 답이 옛 쪽보다 먼저 와도 보던 줄이 그대로', async (t) => {
  const p = await chat(t); p.remote.hold = true;
  await p.foreground(); await p.scroll(100); await p.scroll(60); const before = p.n(); await p.go('새'); assert.equal(p.el.scrollTop, 60);
  await p.go('옛'); assert.ok(p.n() > before); assert.equal(p.el.scrollTop, 60 + (p.n() - before) * 100);
});

// 키보드가 오르내리면 카드가 떠 있는 작업 화면은 머리 아래 띠도 접혀 목록 칸의 위 끝과 높이가 함께 바뀌어요. 값은 390×844·글자 23px 에서 잰 것(키보드로 올라가는 거리 302)
const [UP, DOWN] = [{ top: 92, height: 20 }, { top: 306, height: 71 }];
async function reading(t) {
  const seen = []; const real = globalThis.ResizeObserver; t.after(() => { globalThis.ResizeObserver = real; });
  const view = { ...DOWN };
  view.Watch = class { constructor(fn) { this.fn = fn; } observe(el) { if (el.classList?.contains('ai-thread')) { seen.push(this.fn); this.fn([{ target: el }]); } } unobserve() {} disconnect() {} };
  const { fitList } = await load('ui/keyboard.js');
  const p = await chat(t, view); const { el } = p;
  let told = 0;
  assert.equal(seen.length, 1, '목록 칸의 크기를 지켜봐요');
  const frame = () => p.s.run(() => { for (let i = 0; i < 4; i += 1) { if (el.scrollTop !== told) { told = el.scrollTop; p.s.propsOf(el).onScroll({ currentTarget: el }); } for (const fn of seen) fn([{ target: el }]); } }); // 굴림 알림, 크기 알림 차례
  return { ...p, line: () => view.top + 1500 - el.scrollTop, end: () => el.scrollHeight - el.clientHeight - el.scrollTop, frame,
    go: async (far) => { for (const fn of el.listeners.wheel || []) fn({}); el.scrollTop = el.scrollHeight - el.clientHeight - far; await frame(); },
    kb: async (on, to = on ? UP : DOWN) => { fitList(el, on ? 302 : -302, () => Object.assign(view, to)); await frame(); } };
}

test('올려 읽던 중에 키보드가 오르내려도 읽던 줄이 그 자리(끝에서 가까워도)', async (t) => {
  const p = await reading(t);
  for (const far of [82, 100, 200, 300, 400, 500, 600, 900]) {
    await p.go(far); const was = p.line();
    await p.kb(true); assert.equal(p.line(), was - 302, `끝에서 ${far}: 입력칸과 함께 올라감`);
    await p.kb(false); assert.equal(p.line(), was, `끝에서 ${far}: 내리면 제자리`);
    await p.kb(true); await p.tell(`새 ${far}`); await p.kb(false); assert.equal(p.line(), was, `끝에서 ${far}: 그사이 새 답이 와도 끌려가지 않음`);
  }
});

test('띠가 접히지 않고 카드만 줄어 목록 끝에 걸려도, 키보드를 내리면 읽던 줄로 돌아옴', async (t) => {
  const p = await reading(t);
  await p.go(120); const was = p.line();
  await p.kb(true, { top: 306, height: 20 }); assert.equal(p.end(), 0, '더 올릴 글이 없음');
  await p.kb(false); assert.equal(p.line(), was);
  // 떠 있는 동안 손으로 굴렸으면 그 자리에서
  await p.kb(true); await p.go(700); const now = p.line(); await p.kb(false); assert.equal(p.line(), now + 302);
});

test('끝에서 80 안을 보던 중이면 키보드가 오르내려도 끝을 따라가고, 떠 있는 동안 올려 읽으면 멈춤', async (t) => {
  const p = await reading(t);
  for (const far of [0, 40, 78]) {
    await p.go(far); await p.kb(true); assert.equal(p.end(), 0, `끝에서 ${far}`);
    await p.tell(`답 ${far}`); assert.equal(p.end(), 0);
    await p.kb(false); assert.equal(p.end(), 0);
  }
  await p.kb(true); await p.go(400); await p.tell('더 온 답'); assert.equal(p.end(), 500);
});

test('날이 바뀌는 줄 위에 날짜: 지난 글이 시각만으로 보이지 않아요(S2M-19)', async (t) => {
  const s = await phone(t);
  const at = (back, h) => { const d = new Date(); d.setDate(d.getDate() - back); d.setHours(h, 0, 0, 0); return d.toISOString(); };
  const entries = [{ id: 'a', type: 'me', text: '첫날 말', at: at(30, 9) }, { id: 'b', type: 'ai', text: '첫날 답', at: at(30, 10) }, { id: 'c', type: 'me', text: '어제 말', at: at(1, 9) }, { id: 'x', type: 'session', text: '때를 모름' }, { id: 'd', type: 'me', text: '오늘 말', at: at(0, 0) }];
  const mac = { sid: 'A', device: 'MacBook', online: true };
  const remote = new Proxy({ mac, macs: [mac], macGen: 1, picked: 'A', outdated: new Set(), phoneOff: new Set(), on() {}, off() {}, info: async () => ({}),
    room: { watch: async () => ({ live: null, queued: 0, asked: [] }), unwatch: async () => {}, log: async () => ({ entries, cursor: null }) } },
  { get: (o, k) => (k in o ? o[k] : typeof k === 'string' ? new Proxy(async () => ({}), { get: (f, x) => (x === 'then' ? undefined : f[x] ?? (async () => ({}))) }) : undefined) });
  await s.open(AiChat, { room: quietRoom({ remote, epoch: 1, user: { id: 7 } }), scope: { kind: 'room', roomId: 5 }, ai: 'claude', title: '작업 공간', me: { id: 7 }, toast() {}, onBack() {} }); await s.settle();
  const days = s.all('.day').map((x) => x.textContent);
  assert.equal(days.length, 3, days.join());
  assert.deepEqual(days.slice(1), ['어제', '오늘']);
  assert.match(days[0], /월 \d+일 .요일$/);
});

test('적은 옛 글이 붙은 바로 뒤 손을 대고 아래로 끌어도 튀지 않음(손가락 알림이 0.2초에 한 번인 Android)', async (t) => {
  const p = await openRoom(t, { total: 42, high: () => 100 }), { el } = p; let now = performance.now(); t.mock.method(performance, 'now', () => now);
  await p.rest(); now += 3000; await p.touch(1, 100); now += 16; await p.drag(140); await p.touch(0); el.scrollTop = 0; await p.rest(); now += 96; await p.rest(80);
  assert.equal(p.n(), 42, '옛 글 둘이 붙음');
  let y = 400, since = 0; await p.touch(1, y);
  for (let ms = 0; ms < 1000; ms += 16) {
    now += 16; y -= 9.6; since += 16;
    if (since >= 200) { since = 0; await p.drag(y); }
    const to = el.scrollTop = Math.min(el.scrollHeight - 600, el.scrollTop + 9.6); await p.rest(0);
    assert.ok(Math.abs(el.scrollTop - to) <= 1, `${ms}ms: ${to} → ${el.scrollTop}`);
  }
});

for (const [name, open] of [['채널', (t) => openRoom(t, { total: 40 })], ['AI 대화', chat]]) {
  test(`${name}에서 맨 아래로 단추만 나타날 때 지난 글들의 날짜를 다시 비교하지 않음`, async (t) => {
    const p = await open(t);
    const calls = t.mock.method(Date.prototype, 'toDateString');
    await p.scroll(1400);
    assert.ok(p.s.all('.to-bottom').length);
    assert.ok(p.n() >= 30);
    assert.ok(calls.mock.callCount() < p.n(), `날짜 확인 ${calls.mock.callCount()}회, 글 ${p.n()}개`);
  });
}
