// 대화를 보다가 보낼 Mac 을 바꾸면: 앞 Mac 의 대화는 바로 가리고 처음 여는 모양, 앞 Mac 으로 간 글은 화면에서 빠지고 알림 한 줄. 진짜 화면(AiParts.jsx AiChat)을 그려요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, phone, quietRoom } from './support/screen.mjs';

const { AiChat } = await load('ui/AiParts.jsx');
const MACS = [{ sid: 'A', device: 'MacBook', online: true }, { sid: 'B', device: 'iMac', online: true }];
const line = (id, type = 'ai') => ({ id, type, text: id, at: new Date(Date.UTC(2026, 11, 24)).toISOString() });

async function chat(t, locale) {
  const s = await phone(t, locale); const subs = {}; const waiting = {}; const told = []; const logs = { A: [line('A 의 말', 'me'), line('A 의 답')], B: [line('B 의 답')] };
  const later = (name) => new Promise((ok, no) => { waiting[name] = { ok, no: () => no(Object.assign(new Error('Mac 이 답하지 않아요'), { code: 'timeout' })) }; });
  const remote = new Proxy({
    mac: MACS[0], macs: MACS, macGen: 1, picked: 'A', outdated: new Set(), phoneOff: new Set(), phoneUseOff: false, hold: false,
    on: (ev, fn) => { (subs[ev] ||= new Set()).add(fn); }, off: (ev, fn) => { subs[ev]?.delete(fn); }, info: async () => ({ steer: true }),
    room: {
      watch: async () => ({ live: null, queued: 0, asked: [] }), unwatch: async () => {}, ask: () => later('보냄'),
      log: async () => { const { sid } = remote.mac; if (remote.hold) await later(`${sid} 기록`); return { entries: logs[sid], cursor: null }; },
    },
  }, { get: (o, k) => (k in o ? o[k] : typeof k === 'string' ? new Proxy(async () => ({}), { get: (f, x) => (x === 'then' ? undefined : f[x] ?? (async () => ({}))) }) : undefined) });
  await s.open(AiChat, { room: quietRoom({ remote, epoch: 1, user: { id: 7 } }), scope: { kind: 'room', roomId: 5 }, ai: 'claude', title: '작업 공간', me: { id: 7 }, toast: (...a) => told.push(a), onBack() {} }); await s.settle(); await s.settle();
  return {
    s, remote, told, rows: () => s.all('.ai-row').map((x) => x.textContent), text: () => s.all('.ai-thread')[0].textContent, waits: () => s.all('.skeleton').length > 0,
    pick: async (i) => { await s.run(() => { remote.mac = MACS[i]; remote.picked = MACS[i].sid; remote.macGen += 1; for (const fn of [...subs.macs]) fn(); }); await s.settle(); },
    go: async (name, how = 'ok') => { await s.run(() => waiting[name][how]({ queued: true })); await s.settle(); await s.settle(); },
    press: async (name) => { const b = s.button(name); assert.ok(b && !s.propsOf(b).disabled, name); await s.run(() => { void s.propsOf(b).onClick({ preventDefault() {} }); }); await s.settle(); }, // 답을 기다리지 않음
    write: async (v) => { const el = s.all('textarea')[0]; await s.run(() => { s.propsOf(el).onChange({ target: { value: v }, currentTarget: { value: v } }); }); await s.settle(); },
  };
}

test('다른 Mac 을 고르면 앞 대화를 바로 가리고 불러오는 모양을 보이고, 읽지 못하면 평소의 실패 모양, 돌아오면 앞 대화가 다시. 쓰던 글은 남음', async (t) => {
  const p = await chat(t); assert.deepEqual([p.rows().length, p.waits()], [2, false]); await p.write('쓰던 글');
  p.remote.hold = true; await p.pick(1);
  assert.deepEqual([p.rows(), p.waits(), p.s.all('.load-fail').length], [[], true, 0]);
  await p.go('B 기록', 'no'); assert.deepEqual([p.rows(), p.waits(), p.s.all('.load-fail').length], [[], false, 1]);
  await p.pick(0); assert.deepEqual([p.waits(), p.s.all('.load-fail').length], [true, 0]);
  await p.go('A 기록'); assert.deepEqual([p.rows().length, p.waits(), p.s.all('textarea')[0].value], [2, false, '쓰던 글']); assert.match(p.text(), /A 의 답/); assert.deepEqual(p.told, []);
});

test('보낸 글의 답이 온 때 다른 Mac 을 보고 있으면 그 글을 빼고 "{mac}에 보냈어요" 한 줄(한국어·영어). 같은 Mac 이면 알리지 않음', async (t) => {
  for (const [locale, send, want] of [['ko', '보내기', 'MacBook에 보냈어요'], ['en', 'Send', 'Sent to MacBook']]) await t.test(locale, async (t2) => {
    const p = await chat(t2, locale); await p.write('배포'); await p.press(send); assert.match(p.text(), /배포/);
    await p.pick(1); assert.match(p.text(), /배포/, '보내는 중인 글은 남음'); await p.go('보냄');
    assert.doesNotMatch(p.text(), /배포/); assert.match(p.text(), /B 의 답/); assert.deepEqual(p.told, [[want]]);
    await p.write('둘'); await p.press(send); await p.go('보냄'); assert.match(p.text(), /둘/); assert.equal(p.told.length, 1);
  });
});

test('앞 대화를 위로 올려 보던 중이었어도 고른 Mac 의 대화는 맨 아래부터 보임', async (t) => {
  const p = await chat(t); const el = p.s.all('.ai-thread')[0]; let top = 1000;
  Object.defineProperties(el, { scrollHeight: { get: () => 2000 + p.rows().length * 100 }, clientHeight: { value: 600 }, scrollTop: { get: () => top, set: (v) => { top = v; } } });
  await p.s.run(() => { p.s.propsOf(el).onScroll({ currentTarget: el }); }); await p.pick(1); assert.deepEqual([p.rows().length, top], [1, 2100]);
});
