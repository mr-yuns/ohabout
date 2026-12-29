// 입력칸의 승인 방식 단추(S2A-25·28), 대기 요청의 [지금 보내기](S2A-21)와 붙인 파일, 계획·질문·강도의 글(S2A-22·24)을 실제로 그려 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadMac, mac } from './support/macScreen.mjs';
import { t as say, setLocale } from '../core/i18n/index.mjs';
import { EFFORT_LABEL } from '../electron/aiOptions.mjs';
import { koOptionName } from '../electron/ai/acpKo.mjs';

const mods = await loadMac({ AiChat: 'src/components/AiChat.jsx#AiChat' });
if (!globalThis.localStorage) {
  const kept = new Map();
  globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: (k) => { kept.delete(k); }, key: (i) => [...kept.keys()][i] ?? null, get length() { return kept.size; } };
}
globalThis.window ||= { addEventListener() {}, removeEventListener() {} };
const SCOPE = 'solo:codex:chip';

/** 대화 하나. info: ai:info 의 답 · queue(번호, 할 일): 대기 요청에 한 일 */
async function open(t, { info = {}, queue = async () => ({ ok: true }), ...props } = {}) {
  let options = info.options || {};
  const saved = [];
  const room = {
    aiInfo: async () => ({ models: [], limits: [], model: '', planMode: true, userMode: 'auto', ...info, options }),
    aiSetOptions: async (ai, next) => { saved.push(next); options = next; return next; },
  };
  const page = await mac(t, mods, { room });
  const make = page.doc.createElement;
  page.doc.createElement = (tag) => {
    const el = make(tag);
    el.style.setProperty = (k, v) => { el.style[k] = v; };
    if (tag === 'canvas') el.getContext = () => ({ measureText: (text) => ({ width: text.length * 7 }) });
    return el;
  };
  const did = [], toasts = [];
  const own = { key: SCOPE, folder: '/w', home: false, scope: { kind: 'solo', key: SCOPE }, chat: async () => true, files: { key: `solo:${SCOPE}`, discard: async () => {} }, queue: async (...a) => { did.push(a); return queue(...a); } };
  const api = new Proxy(own, { get: (o, k) => (k in o ? o[k] : async () => null) });
  const shown = { api, scopeKey: SCOPE, ai: 'codex', ready: true, working: false, activity: null, entries: [], live: { on: false, parts: [], queue: [] }, approvals: [], draftKey: `k${Math.random()}`, folder: '/w', loaded: true, onToast: (text) => toasts.push(text), ...props };
  const show = async (more) => { await page.open(mods.AiChat, { ...shown, ...more }); await page.settle(); };
  await show({});
  const click = (el) => page.run(() => page.propsOf(el).onClick({ currentTarget: el, preventDefault() {}, stopPropagation() {} }));
  return { ...page, click, show, elsewhere: (next) => { options = next; }, did, toasts, saved, chip: () => page.all('.mode-picker')[0] };
}
const running = (extra, queue = []) => ({ working: true, live: { on: true, streamId: 's1', startedAt: 1, parts: [], queue, extra } });
const waiting = (id, more = {}) => ({ id, kind: 'chat', text: `요청 ${id}`, files: [], quotes: 0, canSteer: true, steerAi: 'codex', ...more });

test('계획만 세우기를 켜 두면 승인 방식 단추에 보이고, 메뉴에서 다른 방식을 고르면 꺼짐', async (t) => {
  const p = await open(t, { info: { options: { approval: 'auto', collab: 'plan' } } });
  assert.match(p.chip().getAttribute('aria-label'), new RegExp(say('main.aiOptions.codexMode.plan.label')));
  await p.click(p.chip());
  const names = p.all('.mode-name').map((x) => x.textContent);
  assert.ok(names.includes(say('main.aiOptions.codexMode.plan.label')), '지금 값이 목록에도 있음');
  await p.click(p.all('button').find((b) => b.querySelectorAll('.mode-name')[0]?.textContent === say('main.aiOptions.codexMode.readOnly.label')));
  await p.run(() => new Promise((r) => { setTimeout(r, 30); }));
  assert.deepEqual([p.saved.at(-1).approval, p.saved.at(-1).collab || ''], ['read-only', '']);
});

test('계획을 켜지 않았으면 승인 방식 그대로이고, 목록에 계획 줄이 없음', async (t) => {
  const p = await open(t, { info: { options: { approval: 'auto' } } });
  assert.match(p.chip().getAttribute('aria-label'), new RegExp(say('main.aiOptions.codexMode.auto.label')));
  await p.click(p.chip());
  assert.ok(!p.all('.mode-name').some((x) => x.textContent === say('main.aiOptions.codexMode.plan.label')));
});

test('좁힌 방식이 다음 답부터일 때만 단추에 그 말이 붙음', async (t) => {
  const info = { options: { approval: 'read-only' } };
  const p = await open(t, { info, ...running({ modeLater: true }) });
  assert.match(p.chip().getAttribute('aria-label'), /다음 답부터/);
  await p.show(running({}));
  assert.doesNotMatch(p.chip().getAttribute('aria-label'), /다음 답부터/);
});

const sendNow = (p) => p.all('.ai-queue-note').flatMap((x) => [...x.querySelectorAll('button')]).filter((b) => /보내기/.test(b.textContent));
test('다른 창에서 좁혔으면 단추의 이름도 새 방식으로 바뀜', async (t) => {
  const p = await open(t, { info: { options: { approval: 'full-access' } }, ...running({}) });
  p.elsewhere({ approval: 'read-only' });
  await p.show(running({ modeLater: true }));
  assert.match(p.chip().getAttribute('aria-label'), new RegExp(`${say('main.aiOptions.codexMode.readOnly.label')} · 다음 답부터`));
});

test('대기 요청: 맨 앞 것에만 글자뿐인 [지금 보내기]가 있고, 누르면 지금 하는 일에 이어 보냄', async (t) => {
  const p = await open(t, running({ steer: 'now', steerAi: 'codex' }, [waiting('q1'), waiting('q2')]));
  assert.deepEqual([sendNow(p).map((b) => b.textContent), sendNow(p)[0]?.querySelectorAll('svg').length], [['지금 보내기'], 0]);
  await p.click(sendNow(p)[0]);
  assert.deepEqual(p.did, [['q1', 'steer']]);
});

test('계획 카드가 떠 있으면 [계획에 고칠 점으로 보내기]. 이어 보낼 수 없으면 단추가 없음', async (t) => {
  const p = await open(t, running({ steer: 'plan', steerAi: 'codex' }, [waiting('q1')]));
  assert.deepEqual(sendNow(p).map((b) => b.textContent), ['계획에 고칠 점으로 보내기']);
  for (const [extra, item] of [[{}, {}], [{ steer: 'now', steerAi: 'claude' }, {}], [{ steer: 'now', steerAi: 'codex' }, { canSteer: false }]]) {
    await p.show(running(extra, [waiting('q1', item)]));
    assert.equal(sendNow(p).length, 0);
  }
});

test('이어 보내지 못했으면 대기 줄이 그대로 남고, 오류는 알림', async (t) => {
  const p = await open(t, { ...running({ steer: 'now', steerAi: 'codex' }, [waiting('q1')]), queue: async () => { throw new Error('이미 시작했어요.'); } });
  await p.click(sendNow(p)[0]);
  assert.deepEqual([p.all('.ai-queued').length, p.toasts], [1, ['이미 시작했어요.']]);
});

test('대기 요청에 붙인 파일은 보낸 말풍선 아래와 같은 모양으로 보이고, 글이 없으면 말풍선 없이 파일만', async (t) => {
  const files = [{ name: '아주 긴 이름의 분기 보고서 최종본 (수정 3).pdf', size: 2048, image: false, file: '01.pdf' }, { name: '화면.png', size: 9, image: true, file: '02.png' }];
  const read = [], own = { key: SCOPE, folder: '/w', home: false, scope: { kind: 'solo', key: SCOPE }, files: { key: `solo:${SCOPE}`, discard: async () => {}, thumb: async (f) => { read.push([f.batch, f.file]); return 'data:image/png;base64,AA=='; } } };
  const p = await open(t, { ...running({}, [waiting('q1', { files, batch: 'b1' })]), api: new Proxy(own, { get: (o, k) => (k in o ? o[k] : async () => null) }) });
  const seen = () => p.all('.ai-queued').map((x) => [x.querySelectorAll('.ai-me')[0]?.textContent, x.querySelectorAll('.file-chip')[0]?.getAttribute('title'), x.querySelectorAll('.att-image').length + x.querySelectorAll('.att-loading').length]);
  assert.deepEqual([seen(), read], [[['요청 q1', files[0].name, 1]], [['b1', '02.png']]]);
  await p.show(running({}, [waiting('q1', { text: '', files, batch: 'b1' }), waiting('q2', { quotes: 2 }), waiting('q3', { text: '', files: files.slice(0, 1), batch: 'b2', quotes: 1 })]));
  assert.deepEqual(seen(), [[undefined, files[0].name, 1], ['요청 q2 · 선택한 메시지 2개', undefined, 0], ['선택한 메시지 1개', files[0].name, 0]]);
});

test('계획·질문·강도의 글: 조사가 맞고, 채널이 아닌 곳에서도 맞는 말이며, 새 강도도 우리말', () => {
  assert.equal(say('ai.parts.planGoHint', { mode: '지금 승인 방식' }), '지금 승인 방식으로 시작해요');
  assert.equal(say('ai.parts.planGoHint', { mode: '매번 묻기' }), '매번 묻기로 시작해요');
  assert.equal(say('ai.parts.question'), '에이전트의 질문');
  assert.equal(EFFORT_LABEL.persistent, '지속');
  const thought = { id: 'thought_level', category: 'thought_level', name: 'Thought level', options: [{ value: 'persistent', name: 'persistent' }] };
  assert.equal(koOptionName('cursor', thought, 'persistent'), '지속', 'ACP 에이전트의 생각 수준도');
  setLocale('en');
  try { assert.deepEqual([EFFORT_LABEL.persistent, say('ai.parts.question')], ['Persistent', 'Question from the agent']); } finally { setLocale('ko'); }
});

for (const [mode, how, name] of [['plan', 'steer', '계획 카드가 기다리면 Enter 로 보낸 글도 줄을 서지 않고 그 카드의 답으로 감(S2A-43)'], ['now', 'chat', '보통 일하는 중에는 Enter 가 끝난 뒤 보내기']]) {
  test(name, async (t) => {
    const went = [];
    const p = await open(t, { ...running({ steer: mode, steerAi: 'codex' }) });
    const own = { key: SCOPE, folder: '/w', home: false, scope: { kind: 'solo', key: SCOPE }, files: { key: `solo:${SCOPE}`, discard: async () => {} }, chat: async (text) => { went.push(['chat', text]); return true; }, steer: async (text) => { went.push(['steer', text]); return { ok: true }; } };
    await p.show({ ...running({ steer: mode, steerAi: 'codex' }), api: new Proxy(own, { get: (o, k) => (k in o ? o[k] : async () => null) }) });
    const box = () => p.all('.composer-input')[0];
    await p.run(() => p.propsOf(box()).onChange({ target: { value: '2번은 빼 줘', selectionStart: 7, selectionEnd: 7 }, currentTarget: box() }));
    await p.run(() => p.propsOf(box()).onKeyDown({ key: 'Enter', currentTarget: box(), target: box(), nativeEvent: {}, preventDefault() {}, stopPropagation() {} }));
    await p.settle();
    await p.run(() => new Promise((r) => { setTimeout(r, 30); }));
    assert.deepEqual(went, [[how, '2번은 빼 줘']]);
  });
}
