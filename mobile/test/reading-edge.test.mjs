// 키보드를 내리다 목록의 맨 위나 맨 끝에 걸린 자리: 되돌아갈 자리로 기억하면 새 글을 따라가지 않고 읽음도 되지 않았어요. 셈(followGrowth.js)과 진짜 작업 화면(AiChat)으로 봐요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, phone, quietRoom } from './support/screen.mjs';

const { refit, stillPut, holdTop } = await load('ui/followGrowth.js');
const { AiChat } = await load('ui/AiParts.jsx');
const { fitList } = await load('ui/keyboard.js');

// 브라우저처럼 scrollTop 이 0~끝에 걸리는 목록
const list = (scrollHeight, clientHeight) => { let top = 0; const el = { parentNode: { offsetTop: 100 }, children: [], scrollHeight, clientHeight, get scrollTop() { return (top = Math.max(0, Math.min(top, Math.max(0, this.scrollHeight - this.clientHeight)))); }, set scrollTop(v) { top = v; void this.scrollTop; }, wheel: [], addEventListener(kind, fn) { this[kind]?.push(fn); } }; return el; };
const go = (el, top) => { for (const fn of el.wheel || el.listeners.wheel || []) fn({}); el.scrollTop = top; }; // 사람이 굴림: 손을 댄 신호가 먼저 와요(웹뷰가 되돌린 것과 가려요, setTop.js)
const near = (el, was) => (stillPut(el) ? was : el.scrollHeight - el.scrollTop - el.clientHeight < 80); // RoomScreen·AiChat·SvcBotChat 의 onScroll 과 같은 셈
const kb = (el, by) => refit(el, by, () => { el.clientHeight -= by; });

test('다 들어오는 짧은 대화: 키보드를 띄운 채 올려 읽고 내리면 다시 맨 아래를 보는 중', () => {
  const el = list(519, 519); let at = true;
  kb(el, 302); at = near(el, at); assert.equal(at, true);
  go(el, 100); at = near(el, at); assert.equal(at, false, '올려 읽음');
  kb(el, -302); at = near(el, at);
  assert.equal(el.scrollHeight - el.clientHeight - el.scrollTop, 0, '모든 글이 보임');
  assert.equal(at, true, '모든 글이 보이는데 맨 아래를 보는 중이 아니라고 봄: 새 글을 따라가지 않고 읽음도 되지 않음');
});
test('조금 긴 대화의 맨 위: 키보드를 내렸다 다시 올리면 글이 키보드만큼 올라감', () => {
  const el = list(900, 519); kb(el, 302); go(el, 0); stillPut(el);
  kb(el, -302); assert.equal(el.scrollTop, 0);
  kb(el, 302); assert.equal(el.scrollTop, 302, '움직임(listShift)은 302 올려 두었는데 끝나며 되돌아가 튐');
});
test('맨 위에서 키보드를 내린 뒤 머리 아래 띠가 생기면 읽던 글이 그 자리', () => {
  const el = list(900, 519); holdTop(el); kb(el, 302); go(el, 0); stillPut(el); kb(el, -302);
  el.parentNode.offsetTop += 47; el.clientHeight -= 47; holdTop(el); assert.equal(el.scrollTop, 47);
});
test('올린 글이 키보드 때문에 끝과 1px 안으로 겹쳐도, 내리면 읽던 자리로', () => { // 칸이 키보드보다 덜 줄 때(카드가 함께 줄어 192 만)
  for (const far of [109, 110, 111, 112]) { const el = list(3000, 300); go(el, 2700 - far); let at = near(el, true); assert.equal(at, false);
    refit(el, 302, () => { el.clientHeight -= 192; }); refit(el, -302, () => { el.clientHeight += 192; }); assert.equal(2700 - el.scrollTop, far, `끝에서 ${far}`); }
});
test('맨 처음 글까지 올린 채 내리면(자리가 0 그대로라 굴림 알림이 오지 않음) 화면에 다시 재라고 알림', () => {
  const el = list(519, 519); const heard = []; el.dispatchEvent = (e) => heard.push(e.type);
  kb(el, 302); go(el, 0); assert.equal(near(el, true), false);
  kb(el, -302); assert.deepEqual([heard, near(el, false)], [['scroll'], true]);
});
test('키보드를 내리며 끝에 걸리면(카드가 함께 줄어 칸이 더 커짐) 끝을 보는 중. 올리며 걸린 것은 되돌아갈 자리로 기억', () => {
  const el = list(3000, 300); go(el, 2590); assert.equal(near(el, true), false);
  refit(el, -302, () => { el.clientHeight += 602; }); // 끝 2098 을 넘어 2288 로 셈해짐
  assert.equal(3000 - el.clientHeight - el.scrollTop, 0); assert.equal(near(el, false), true);
  const up = list(3000, 300); go(up, 2580); near(up, true); refit(up, 302, () => { up.clientHeight -= 100; });
  assert.deepEqual([up.scrollTop, near(up, false)], [2800, false]); refit(up, -302, () => { up.clientHeight += 100; }); assert.equal(up.scrollTop, 2580);
});
test('끝을 보던 중에 접은 줄을 펼쳐 글이 길어졌으면, 키보드가 끝으로 데려가지 않음', () => {
  const el = list(3000, 519); go(el, 1e6); kb(el, 302); el.scrollHeight += 600; const was = el.scrollTop;
  kb(el, -302); assert.equal(el.scrollTop, was - 302);
});

async function chat(t, count, height) {
  const rows = Array.from({ length: count }, (_, i) => ({ id: `a${i}`, type: i % 2 ? 'ai' : 'me', text: `말 ${i}`, at: new Date(Date.UTC(2026, 11, 24, 0, i)).toISOString() }));
  const seen = []; const real = globalThis.ResizeObserver; t.after(() => { globalThis.ResizeObserver = real; }); const view = { top: 100, height };
  const s = await phone(t); globalThis.ResizeObserver = class { constructor(fn) { this.fn = fn; } observe(el) { if (el.classList?.contains('ai-thread')) { seen.push(this.fn); this.fn([{ target: el }]); } } unobserve() {} disconnect() {} };
  const subs = {}; const remote = new Proxy({ mac: { sid: 'A', device: 'MacBook', online: true }, macs: [{ sid: 'A', device: 'MacBook', online: true }], macGen: 1, picked: 'A', outdated: new Set(), phoneOff: new Set(), hold: false,
    on: (ev, fn) => { (subs[ev] ||= new Set()).add(fn); }, off: (ev, fn) => { subs[ev]?.delete(fn); }, info: async () => ({}),
    room: { watch: async () => ({ live: null, queued: 0, asked: [] }), unwatch: async () => {}, log: async () => ({ entries: rows, cursor: null }) } }, { get: (o, k) => (k in o ? o[k] : typeof k === 'string' ? new Proxy(async () => ({}), { get: (f, x) => (x === 'then' ? undefined : f[x] ?? (async () => ({}))) }) : undefined) });
  await s.open(AiChat, { room: quietRoom({ remote, epoch: 1, user: { id: 7 } }), scope: { kind: 'room', roomId: 5 }, ai: 'claude', title: '작업 공간', me: { id: 7 }, toast() {}, onBack() {} }); await s.settle();
  const el = s.all('.ai-thread')[0]; const h = () => Math.max(view.height, s.all('.ai-row').length * 100); let top = 0; let told = 0;
  Object.defineProperties(el, { scrollHeight: { get: h }, clientHeight: { get: () => view.height }, scrollTop: { get: () => (top = Math.max(0, Math.min(top, h() - view.height))), set: (v) => { top = v; } } });
  Object.defineProperty(el.parentNode, 'offsetTop', { get: () => view.top });
  const frame = () => s.run(() => { for (let i = 0; i < 3; i += 1) { if (el.scrollTop !== told) { told = el.scrollTop; s.propsOf(el).onScroll({ currentTarget: el }); } for (const fn of seen) fn([{ target: el }]); } });
  const webview = (v) => s.run(() => { el.scrollTop = v; el.listeners.scroll.at(-1)(); told = el.scrollTop; s.propsOf(el).onScroll({ currentTarget: el }); }); // iOS 웹뷰가 자리를 되돌림(setTop.js 가 화면보다 먼저 들음)
  return { s, el, webview, frame, end: () => el.scrollHeight - el.clientHeight - el.scrollTop, kb: async (by) => { fitList(el, by, () => { view.height -= by; }); await frame(); },
    tell: async (id) => { await s.run(() => { for (const fn of subs.entry || []) fn({ scope: { kind: 'room', roomId: 5 }, entry: { id, type: 'ai', text: id, at: new Date().toISOString() } }); }); await frame(); } };
}
test('짧은 대화: 키보드를 내려 모두 보이면 새 답을 따라감', async (t) => {
  const p = await chat(t, 5, 519); assert.equal(p.el.scrollHeight, 519, '다 들어옴');
  await p.kb(302); assert.equal(p.end(), 0); go(p.el, 100); await p.frame(); assert.equal(p.end(), 183);
  await p.kb(-302); assert.equal(p.end(), 0, '모두 보임');
  await p.tell('새 답'); await p.tell('새 답 둘'); assert.equal(p.end(), 0, '새 답이 화면 아래에 가려짐');
});
test('짧은 대화: 맨 처음 글까지 올렸다 내려도 새 답을 따라감', async (t) => {
  const p = await chat(t, 5, 519); p.el.dispatchEvent = (e) => { if (e.type === 'scroll') p.s.propsOf(p.el).onScroll({ currentTarget: p.el }); };
  await p.kb(302); go(p.el, 0); await p.frame(); await p.kb(-302);
  await p.tell('새 답'); await p.tell('새 답 둘'); assert.equal(p.end(), 0);
});
test('에이전트 대화: 답이 온 뒤 웹뷰가 앞 자리로 되돌려도 맨 아래이고, 다음 답도 따라감', async (t) => {
  const p = await chat(t, 12, 519); await p.frame(); assert.equal(p.end(), 0); const now = performance.now(); t.mock.method(performance, 'now', () => now); // 바빠서 늦어져도 바로 뒤의 일로
  const was = p.el.scrollTop; await p.tell('새 답'); assert.equal(p.end(), 0);
  await p.webview(was); assert.equal(p.end(), 0, '새 답이 입력칸 뒤에 남음');
  const up = p.el.scrollTop; await p.kb(302); await p.webview(up); assert.equal(p.end(), 0);
  await p.tell('새 답 둘'); assert.equal(p.end(), 0);
});
