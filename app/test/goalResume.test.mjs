// Codex 목표 줄의 [이어 하기]: 스스로 이어 가지 않는 목표(멈춤·막힘·한도)에만 보이고, 누르면 같은 목표를 /goal 로 다시 보내요
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadMac, mac } from './support/macScreen.mjs';

const mods = await loadMac({ AiChat: 'src/components/AiChat.jsx#AiChat' });
if (!globalThis.localStorage) {
  const kept = new Map();
  globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: (k) => { kept.delete(k); }, key: (i) => [...kept.keys()][i] ?? null, get length() { return kept.size; } };
}
globalThis.window ||= { addEventListener() {}, removeEventListener() {} };

async function open(t, goal, { working = false } = {}) {
  const ai = 'codex', entries = [], sent = [];
  const page = await mac(t, mods, { room: { aiInfo: async () => ({ models: [], limits: [], model: '', options: {} }) } });
  const make = page.doc.createElement;
  page.doc.createElement = (tag) => {
    const el = make(tag);
    el.style.setProperty = (k, v) => { el.style[k] = v; };
    if (tag === 'canvas') el.getContext = () => ({ measureText: (text) => ({ width: text.length * 7 }) });
    return el;
  };
  const key = `solo:${ai}:k`, toasts = [];
  const own = { key, folder: '/w', home: false, scope: { kind: 'solo', key }, chat: async (...a) => { sent.push(a); return true; }, stopTask: async () => {}, files: { key, discard: async () => {}, resend: async () => [] } };
  const api = new Proxy(own, { get: (o, k) => (k in o ? o[k] : async () => null) });
  await page.open(mods.AiChat, { api, scopeKey: key, ai, ready: true, working, activity: null, entries, live: { on: false, parts: [], queue: [], extra: { goal } }, approvals: [], draftKey: `k${Math.random()}`, placeholder: '', onToast: (m) => toasts.push(m) });
  await page.settle();
  return { ...page, sent, button: (name) => page.all('button').find((b) => b.textContent === name) };
}

const objective = '시험을 모두 통과시키기';
for (const status of ['paused', 'blocked', 'usageLimited']) {
  test(`${status}: [이어 하기]를 누르면 같은 목표로 다시 시작해요`, async (t) => {
    const p = await open(t, { objective, status });
    const go = p.button('이어 하기');
    await p.run(() => p.propsOf(go).onClick({ currentTarget: go, preventDefault() {}, stopPropagation() {} }));
    await p.settle();
    assert.equal(p.sent.length, 1);
    assert.equal(p.sent[0][0], `/goal ${objective}`);
    assert.ok(p.sent[0].some((x) => x?.op === 'goal'), '보통 말이 아니라 목표로 보냄');
  });
}
for (const status of ['active', 'complete', 'budgetLimited']) {
  test(`${status}: 이어 할 것이 없어 [이어 하기]를 두지 않아요`, async (t) => {
    const p = await open(t, { objective, status });
    assert.ok(p.button('지우기'), '목표 줄은 보임');
    assert.equal(p.button('이어 하기'), undefined);
  });
}
test('다른 일을 하는 중에는 [이어 하기]를 누를 수 없어요', async (t) => {
  const p = await open(t, { objective, status: 'paused' }, { working: true });
  assert.equal(p.propsOf(p.button('이어 하기')).disabled, true);
});
