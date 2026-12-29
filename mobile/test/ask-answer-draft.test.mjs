// 질문에 쓰던 답(S5P-47): 화면을 나갔다 와도 남고, 카드·시트·목록이 한 값을 함께 쓰고, 끝난 질문의 것은 남지 않아요. 이 폰에 적지 않고 메모리에만 있어요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { load, memoryPrefs, phone } from './support/screen.mjs';

const h = React.createElement;
const { ApprovalCard, ApprovalContext, ApprovalSheet, ApprovalsScreen, useApprovals } = await load('ui/Approvals.jsx');
const { forgetAllAsks } = await load('ui/askDraft.js');
const [MAC, OTHER] = ['mac-a', 'mac-b'];
const opt = (...labels) => labels.map((label) => ({ label }));
const ask = (id, questions, more = {}) => ({ id, ai: 'claude', kind: 'choice', canRespond: true, scope: { kind: 'solo', key: 'claude:k1' }, createdAt: '2026-12-28T00:00:00.000Z', questions, ...more });
const ONE = [{ id: 'q1', question: '어디에 올릴까요?', options: opt('개발', '운영') }];
const THREE = [{ id: 'a', question: '언제 할까요?', options: opt('오늘', '내일') }, { id: 'b', question: '무엇을 고를까요?', multi: true, options: opt('앱', '서버') }, { id: 'c', question: '더 할 말은요?', options: [] }];
const copy = (x) => JSON.parse(JSON.stringify(x)); // Mac 에서 받은 것은 늘 새 객체

/** 요청 목록(waiting)을 가진 Mac 과 폰 화면. view: 'chat'(대화 안 카드) · 'list'(승인 목록) · ''(다른 화면) */
async function world(t, waiting) {
  t.after(forgetAllAsks);
  const s = await phone(t);
  const on = new Map(), prefs = memoryPrefs(), told = [];
  const mac = { sid: MAC, waiting, sent: [], answer: async () => true };
  const remote = {
    mac: { sid: MAC }, on: (ev, fn) => on.set(ev, [...(on.get(ev) || []), fn]), off: (ev, fn) => on.set(ev, (on.get(ev) || []).filter((x) => x !== fn)),
    approvals: { list: async () => copy(mac.waiting), respond: async (id, answer) => { mac.sent.push([id, answer]); return mac.answer(); } },
  };
  const room = { remote, prefs, on() {}, off() {} };
  const toast = (x) => told.push(x);
  let api = null;
  function App({ view, enabled = true }) {
    api = useApprovals({ room, toast, enabled });
    const a = api.list[0];
    return h(ApprovalContext.Provider, { value: api },
      view === 'chat' && a ? h(ApprovalCard, { a, compact: true, onRespond: api.respond, onOpen: api.open }) : null,
      view === 'list' ? h(ApprovalsScreen, { onBack() {} }) : null,
      h(ApprovalSheet, { a: api.current, list: api.list, onOpen: api.open, onClose: api.close, onRespond: api.respond }));
  }
  const go = async (view, more) => { await s.open(App, { view, ...more }); await s.settle(); };
  const fire = (ev, data) => s.run(() => { for (const fn of on.get(ev) || []) fn(data); });
  const at = (sel) => { // 카드·시트 하나에 보이는 것
    const box = s.all(sel).at(-1);
    if (!box) return null;
    const field = box.querySelectorAll('textarea')[0]; // 시험용 문서는 새로 그린 칸의 value 를 채우지 않아, 넘긴 값을 읽어요
    return { typed: (field && s.propsOf(field).value) || '', picked: box.querySelectorAll('.pm-opt').filter((b) => b.getAttribute('aria-checked') === 'true').map((b) => b.textContent) };
  };
  const pick = async (sel, name) => { const b = s.all(sel).at(-1).querySelectorAll('.pm-opt').find((x) => x.textContent === name); await s.on(b, 'onClick'); };
  const write = (sel, text) => s.type(s.all(sel).at(-1).querySelectorAll('textarea')[0], text);
  const gone = async () => { for (let i = 0; i < 40 && s.all('.sheet').length; i += 1) await s.run(() => new Promise((r) => setTimeout(r, 25))); };
  await go('chat');
  return { s, mac, remote, prefs, told, go, fire, at, pick, write, gone, open: (id) => s.run(() => api.open(id)), close: () => s.run(() => api.close()) };
}
const EMPTY = { typed: '', picked: [] };

test('대화를 나갔다 오면 쓰던 답과 고른 보기가 그대로이고, 카드·승인 시트·승인 목록이 같은 값을 보여요', async (t) => {
  const w = await world(t, [ask(7, ONE)]);
  await w.pick('.ap-card', '운영');
  await w.go('');
  await w.go('chat');
  assert.deepEqual(w.at('.ap-card'), { typed: '', picked: ['운영'] });
  await w.write('.ap-card', '둘 다 말고 시험 서버에요');
  await w.go('');
  assert.equal(w.at('.ap-card'), null);
  await w.go('list');
  const mine = { typed: '둘 다 말고 시험 서버에요', picked: [] };
  assert.deepEqual(w.at('.ap-card'), mine, '승인 목록');
  await w.open(7);
  assert.deepEqual(w.at('.sheet'), mine, '승인 시트');
  await w.write('.sheet', '시험 서버요');
  assert.deepEqual([w.at('.sheet').typed, w.at('.ap-card').typed], ['시험 서버요', '시험 서버요'], '시트에서 고치면 뒤의 카드도');
  await w.close();
  await w.gone();
  await w.go('chat');
  assert.equal(w.at('.ap-card').typed, '시험 서버요');
  await w.s.press('답 보내기');
  assert.deepEqual(w.mac.sent, [[7, { q1: '시험 서버요' }]]);
  assert.ok(![...w.prefs.saved.values()].join().includes('시험 서버'), '이 폰에 적지 않음');
});

test('질문이 여럿이면 보던 차례까지 남아요', async (t) => {
  const w = await world(t, [ask(3, THREE)]);
  await w.open(3);
  await w.pick('.sheet', '내일');
  await w.s.run(() => new Promise((r) => setTimeout(r, 260)));
  for (const x of ['앱', '서버']) await w.pick('.sheet', x);
  await w.s.press('다음');
  await w.write('.sheet', '저녁에');
  await w.close();
  await w.gone();
  await w.open(3);
  assert.match(w.s.all('.sheet').at(-1).textContent, /더 할 말은요\?3\/3/);
  assert.equal(w.at('.sheet').typed, '저녁에');
  await w.s.press('이전');
  assert.deepEqual(w.at('.sheet').picked, ['앱', '서버']);
  await w.s.press('이전');
  assert.deepEqual(w.at('.sheet').picked, ['내일']);
});

test('Mac 과 끊겼다 이어져도 같은 질문이면 남고, 번호만 같은 다른 질문이나 다른 Mac 의 질문에는 넣지 않아요', async (t) => {
  const w = await world(t, [ask(1, ONE)]);
  await w.write('.ap-card', '쓰던 답');
  const line = async (sid) => { w.remote.mac = sid && { sid }; await w.fire('macs'); await w.s.settle(); };
  await line(null);
  assert.equal(w.at('.ap-card'), null);
  await line(MAC);
  assert.equal(w.at('.ap-card').typed, '쓰던 답');
  await line(OTHER);
  assert.deepEqual(w.at('.ap-card'), EMPTY, '다른 Mac 의 1번');
  await line(MAC);
  assert.equal(w.at('.ap-card').typed, '쓰던 답', '돌아오면 그대로');
  for (const other of [ask(1, [{ ...ONE[0], question: '비밀번호가 무엇인가요?' }]), ask(1, [{ ...ONE[0], options: opt('개발', '시험') }]), ask(1, ONE, { createdAt: '2026-12-28T01:00:00.000Z' }), ask(1, ONE, { scope: { kind: 'solo', key: 'claude:k2' } })]) {
    w.mac.waiting = [ask(1, ONE)];
    await line(null); await line(MAC);
    await w.write('.ap-card', '쓰던 답');
    await line(null);
    w.mac.waiting = [other];
    await line(MAC);
    assert.deepEqual(w.at('.ap-card'), EMPTY);
    w.mac.waiting = [ask(1, ONE)];
    await line(null); await line(MAC);
    assert.deepEqual(w.at('.ap-card'), EMPTY, '번호가 다른 질문에 쓰였으면 앞의 것은 지움');
  }
});

test('답했거나 닫힌 질문의 글은 바로 지우고, 보내지 못했거나 보내지 않기로 했으면 남겨요', async (t) => {
  const w = await world(t, [ask(5, ONE)]);
  const again = async () => { await w.fire('approval', { approval: copy(ask(5, ONE)), mac: MAC }); return w.at('.ap-card'); };
  const fail = (code) => { w.mac.answer = async () => { throw Object.assign(new Error('안 됨'), { code }); }; };
  await w.write('.ap-card', '쓰던 답');
  for (const code of ['timeout', 'consent_declined']) {
    fail(code);
    await w.s.press('답 보내기').catch(() => {});
    assert.equal(w.at('.ap-card').typed, '쓰던 답', code);
  }
  for (const reason of ['answered', 'abort', 'timeout']) {
    await w.write('.ap-card', '쓰던 답');
    await w.fire('approval_closed', { id: 5, reason, mac: MAC });
    assert.equal(w.at('.ap-card'), null);
    assert.deepEqual(await again(), EMPTY, `${reason} 로 닫힘`);
  }
  await w.write('.ap-card', '쓰던 답');
  fail('answered');
  await w.s.press('답 보내기');
  assert.deepEqual(await again(), EMPTY, '다른 기기가 먼저 답함');
  w.mac.answer = async () => true;
  await w.write('.ap-card', '쓰던 답');
  await w.s.press('답 보내기');
  assert.equal(w.at('.ap-card'), null);
  assert.deepEqual(await again(), EMPTY, '내가 답함');
  // 앱이 뒤에 있는 사이 끝나서 닫힌 소식을 듣지 못함: 다시 받은 목록에 없으면 지워요
  await w.write('.ap-card', '쓰던 답');
  w.mac.waiting = [];
  await w.go('chat', { enabled: false });
  await w.go('chat');
  assert.equal(w.at('.ap-card'), null);
  assert.deepEqual(await again(), EMPTY, '못 보는 사이 끝남');
  // 지금 보지 않는 Mac 의 질문이 끝남
  await w.write('.ap-card', '쓰던 답');
  w.remote.mac = { sid: OTHER };
  await w.fire('macs');
  await w.fire('far_approval_closed', { id: 5, reason: 'answered', mac: MAC });
  w.remote.mac = { sid: MAC };
  w.mac.waiting = [ask(5, ONE)];
  await w.fire('macs');
  await w.s.settle();
  assert.deepEqual(w.at('.ap-card'), EMPTY, '다른 Mac 을 보는 사이 끝남');
});

test('답을 보내고 닫히는 시트는 보낸 모습 그대로 내려가고, 늦게 온 값은 다시 적지 않아요', async (t) => {
  const w = await world(t, [ask(9, THREE.slice(0, 2))]);
  await w.open(9);
  await w.pick('.sheet', '오늘'); // 0.2초 뒤 다음 질문으로 넘어갈 참
  const skip = w.s.button('모두 건너뛰기');
  await w.s.on(skip, 'onClick');
  assert.deepEqual(w.mac.sent, [[9, {}]]);
  const shown = w.at('.sheet');
  if (shown) assert.deepEqual(shown.picked, ['오늘']);
  await w.s.run(() => new Promise((r) => setTimeout(r, 260)));
  await w.gone();
  await w.fire('approval', { approval: copy(ask(9, THREE.slice(0, 2))), mac: MAC });
  await w.open(9);
  assert.deepEqual(w.at('.sheet'), EMPTY);
  assert.match(w.s.all('.sheet').at(-1).textContent, /언제 할까요\?1\/2/);
  await w.s.run(() => new Promise((r) => setTimeout(r, 700))); // 갓 뜬 시트가 누름을 받지 않는 0.6초(pressGuard.js)가 지난 뒤에 끝내요
});

test('로그아웃하거나 계정을 바꾸면 모두 지워요', async (t) => {
  const w = await world(t, [ask(2, ONE)]);
  await w.write('.ap-card', '쓰던 답');
  await w.go('');
  forgetAllAsks();
  await w.go('chat');
  assert.deepEqual(w.at('.ap-card'), EMPTY);
  const app = readFileSync(new URL('../src/ui/MobileApp.jsx', import.meta.url), 'utf8');
  assert.match(app, /const spaceWho = user \? `\$\{room\.serverUrl\}\|\$\{user\.id\}` : '';\n\s*useEffect\(\(\) => forgetAllAsks, \[spaceWho\]\);/);
});
