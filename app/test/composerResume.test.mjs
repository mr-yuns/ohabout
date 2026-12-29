// 입력칸이 "저절로 이어서" 하는 일이 뜻하지 않은 결과를 내지 않는지: 질문에 붙는 인용, 저장을 기다린 보내기, 단축키 한 번, 기다리는 사이 바뀐 질문.
// 화면 없이 실제 파일의 줄을 잘라 React 로 돌려요(베껴 쓴 사본이 아니라 지금 코드가 돎).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React, { act } from 'react';
import { mountMini } from './support/miniDom.mjs';
import { quoteRequestStep, quotesWhileAsking } from '../src/lib/quoteFlow.js';
import { sendBlockReason, WAIT_THEN_SEND } from '../src/lib/sendBlock.js';
import { createHeldAsks } from '../src/lib/heldAsks.js';
import { createSendLine } from '../src/lib/sendLine.js';
import { afterSaved, lastSave, noteSaving, saveWait } from '../src/lib/saveWait.js';
import { heldAskKey } from '../src/lib/useHeldSend.js';
import { dropRecovered, swapRecovered, withSeq, withoutSeq } from '../src/lib/unsent.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const composer = read('../src/components/Composer.jsx');
const chat = read('../src/components/AiChat.jsx');
const cut = (src, from, to) => { const a = src.indexOf(from); assert.ok(a >= 0, from); const b = src.indexOf(to, a); assert.ok(b > a, to); return src.slice(a, b + to.length); };
const fn = (name) => cut(composer, `  function ${name}(`, '\n  }\n');
globalThis.requestAnimationFrame ??= (f) => setTimeout(f, 0);

// ---- 질문 모드에 붙는 인용
async function asker(t) {
  const m = await mountMini(t, act);
  const out = {};
  const body = `const { useState, useRef, useEffect } = React;
  ${cut(composer, 'const BLANK_OPTIONS = ', '\n')}
  return function Probe({ quoteReq }) {
    const threadMode = false, others = [], askable = [{ userId: 1 }, { userId: 2 }], targetMember = null, MAX_QUESTION_TARGETS = 5, mention = { start: 0 };
    const [text, updateDraftText] = useState('@김하늘 '); const [reply, setReply] = useState(null); const onReplyCancel = () => {};
    const [asking, setAsking] = useState(false), [quotes, setQuotes] = useState([]), [droppedQuotes, setDroppedQuotes] = useState([]), [, setTargets] = useState([]);
    const [, setDue] = useState(''), [, setNeedsDecision] = useState(false), [, setDecisionKind] = useState(''), [, setAskOptions] = useState(false), [, setOptionRows] = useState([]), [, setDueError] = useState(''), [, setAnchor] = useState(null), [, setMention] = useState(null);
    const input = useRef({ selectionStart: 1, focus() {}, setSelectionRange() {} }), picker = useRef(null), picked = useRef([]), pickerWanted = useRef(false);
    const resolveMentions = () => [], removeMention = () => ({ text: '', caret: 0 }), openWantedPicker = () => {};
    ${cut(composer, '  const lastReq = useRef(quoteReq?.nonce || 0);', '}, [quoteReq?.nonce]);')}
    ${cut(composer, '  useEffect(() => {\n    if (asking) openWantedPicker();', '}, [asking]);')}
    ${fn('startAsking')}${fn('bringQuotes')}${fn('stopAsking')}${fn('askMention')}${fn('toggleAsking')}
    Object.assign(out, { asking, quotes: quotes.map((q) => q.body), toggle: toggleAsking, shiftEnter: () => askMention({ userId: 1 }) });
    return null;
  };`;
  const Probe = new Function('React', 'quoteRequestStep', 'quotesWhileAsking', 'out', body)(React, quoteRequestStep, quotesWhileAsking, out);
  let n = 0;
  const pick = (...names) => m.render(React.createElement(Probe, { quoteReq: names.length ? { nonce: ++n, quotes: names.map((x) => ({ id: x, body: x })) } : null }));
  await pick();
  return { out, pick, press: (name) => act(async () => out[name]()) };
}

test('질문을 껐다가 새 글을 골라 질문하면 새로 고른 글만 붙음(예전에 고른 글이 이기지 않음)', async (t) => {
  const a = await asker(t);
  await a.pick('글 A'); assert.deepEqual([a.out.asking, a.out.quotes], [true, ['글 A']]);
  await a.press('toggle'); assert.deepEqual([a.out.asking, a.out.quotes], [false, []]);
  await a.pick('글 B'); assert.deepEqual([a.out.asking, a.out.quotes], [true, ['글 B']]);
  await a.press('toggle'); await a.press('toggle');
  assert.deepEqual(a.out.quotes, ['글 B'], '다시 켜면 마지막에 고른 글');
});

test('질문을 껐다가 질문 단추나 @ 목록의 Shift+Enter 로 다시 켜면 고른 글이 그대로 붙음', async (t) => {
  const a = await asker(t);
  await a.pick('글 A');
  for (const how of ['toggle', 'shiftEnter']) { await a.press('toggle'); assert.deepEqual(a.out.quotes, []); await a.press(how); assert.deepEqual([a.out.asking, a.out.quotes], [true, ['글 A']], how); }
  await a.press('shiftEnter'); assert.deepEqual(a.out.quotes, ['글 A'], '켜져 있을 때 사람을 더해도 그대로');
});

// ---- 모델·승인 방식 저장을 기다린 보내기
const later = () => new Promise((r) => setTimeout(r, 5));
test('저장이 안 된 일이 끝난 뒤에 누른 보내기는 막히지 않음(그때 저장 중이던 것만 기다림)', async () => {
  const saves = saveWait(); const ref = { current: null };
  for (const bad of [{ ok: false, quiet: true }, { ok: false }]) {
    noteSaving(ref, saves.begin()); await later(); saves.end(bad.ok, bad); await later();
    await afterSaved(ref); // 던지면 시험 실패
  }
  noteSaving(ref, saves.begin()); saves.end(true); await later(); await afterSaved(ref);
  assert.equal(ref.current, null);
});

test('저장을 기다리다 안 되면 보내지 않고, 까닭은 어디선가 한 번 보임(확인 창을 취소한 때는 보내기가 말함)', async () => {
  const saves = saveWait(); const ref = { current: null };
  const send = () => afterSaved(ref).then(() => '보냄', (e) => [e.code, e.untold === true]);
  noteSaving(ref, saves.begin()); let p = send(); saves.end(false); assert.deepEqual(await p, ['cancelled', false], '저장한 쪽이 이미 알림');
  noteSaving(ref, saves.begin()); p = send(); saves.end(false, { quiet: true }); assert.deepEqual(await p, ['cancelled', true], '아무도 알리지 않았으니 보내기가 알림');
  assert.match(chat, /if \(e\.untold\) onToast\(t\('ai\.chat\.notSentKept'\), null, 'note'\);/);
  assert.match(chat, /const setOptionsSaving = useCallback\(\(saved\) => noteSaving\(optionsSaved, saved\), \[optionsSaved\]\);/);
  assert.match(chat, /saves\.current\.end\(ok, \{ quiet \}\);/);
});

test('앞 대화의 저장은 옮겨 온 대화의 보내기를 막지 않고, 저장을 기다리는 동안 [다시 받기]를 또 눌러도 한 번만 감', async () => {
  const cut = (a, b) => { const i = chat.indexOf(a); const j = chat.indexOf(b, i); assert.ok(i > 0 && j > i, a); return chat.slice(i, j + b.length); };
  const savings = { current: new Map() };
  const at = (scopeKey) => new Function('savings', 'scopeKey', `${cut('  const optionsSaved = savings', ';\n')} return optionsSaved;`)(savings, scopeKey);
  assert.equal(at('A'), at('A')); assert.notEqual(at('A'), at('B'));
  const saves = saveWait(); noteSaving(at('A'), saves.begin());
  await afterSaved(at('B')); // A 가 아직 저장 중이어도 바로
  const sent = [];
  const retryRef = {}; const retried = { current: null };
  const heldAsks = createHeldAsks({ store: () => assert.fail('이미 기록에 있는 말이라 초안에는 남기지 않음') }); const shown = () => heldAsks.all().map((x) => x.text);
  const inTurn = new Function('sendLine', 'api', 'heldAsks', 'keyRef', 'optionsSaved', `${cut('  async function inTurn(', '\n  }\n')}\nreturn inTurn;`)(createSendLine(), { key: 'A' }, heldAsks, { current: 'draft:A' }, at('A'));
  const draw = new Function('retryRef', 'retried', 'lastMeEntry', 'submit', 'tellUnsent', 'heldAsks', 'inTurn', 'optionsSaved', 'isCommand', 'commandAsked', cut('  retryRef.current = lastMeEntry?.text', '} : null;'));
  const submit = async (text) => { await afterSaved(at('A')); sent.push(text); };
  draw(retryRef, retried, { id: 'm1', text: '정리해 줘' }, submit, () => {}, heldAsks, inTurn, at('A'), () => false, async () => false);
  const both = [retryRef.current(), retryRef.current()];
  assert.deepEqual(shown(), ['정리해 줘'], '기다리는 동안 대화 끝에 보임');
  saves.end(true); await Promise.all(both);
  assert.deepEqual([sent, shown()], [['정리해 줘'], []]);
  await retryRef.current();
  assert.equal(sent.length, 2, '끝난 뒤에는 다시 받을 수 있음');
});

test('설정을 연달아 바꾸고 바로 옮기면 마지막에 고른 값까지 저장한 뒤 이어서 감', async () => {
  const log = []; let done;
  const first = new Promise((r) => { done = r; }).then(() => log.push('앞 값'));
  const last = lastSave({ waiting: { model: 'b' }, inFlight: first, save: async (v) => { log.push(v.model); } });
  await later(); assert.deepEqual(log, [], '앞 저장이 끝나기를 기다림');
  done(); await last; assert.deepEqual(log, ['앞 값', 'b']);
  await lastSave({ waiting: { model: 'c' }, inFlight: Promise.reject(new Error('x')), save: async (v) => { log.push(v.model); } });
  assert.equal(log.at(-1), 'c', '앞 저장이 안 됐어도 마지막 값은 저장');
  assert.equal(lastSave({ waiting: null, inFlight: null, save() { throw new Error('저장할 것이 없음'); } }), null);
  assert.equal(lastSave({ waiting: null, inFlight: first, save() { throw new Error('저장할 것이 없음'); } }), first);
  assert.match(chat, /const last = lastSave\(\{ waiting: waitingSave\.current, inFlight: saveInFlight\.current, save: \(v\) => window\.room\.aiSetOptions\(ai, v, scope\) \}\);/);
});

// ---- 단축키 한 번은 그 칸에서 한 번
test('다른 채널에서 누른 단축키는 옮겨 온 칸에서 다시 실행되지 않고, 이 칸에서 누른 것만 한 번 실행됨', async (t) => {
  const m = await mountMini(t, act); const log = []; const seen = new Map();
  const eff = cut(chat, '  // "/model"·"/permissions" 로 부르면 그 메뉴를 열고', '}, [openReq?.n, !!info]);');
  const Meter = new Function('React', 'log', 'seen', `const { useState, useRef, useEffect } = React; return function Meter({ openReq, scope, ai = 'claude' }) {
    const [info, setInfo] = useState(() => seen.get(scope) || null); const modelBtn = useRef(null), modeBtn = useRef(null); const setMenu = () => {}, setModeMenu = () => {}, t = (k) => k, onToast = () => log.push('알림');
    const acp = false, opts = {}, choices = {}, modeNow = 'default', nextMode = () => 'acceptEdits', toggleValue = () => null, change = () => {}, pickMode = () => log.push(scope);
    ${eff}
    useEffect(() => { const h = setTimeout(() => { seen.set(scope, {}); setInfo({}); }, 5); return () => clearTimeout(h); }, []);
    return null; }`)(React, log, seen);
  const at = async (scope, openReq) => { await m.render(React.createElement(Meter, { key: scope, scope, openReq })); await act(() => new Promise((r) => setTimeout(r, 15))); return log.splice(0); };
  const one = { what: 'cycleMode', n: 1 };
  assert.deepEqual(await at('A', null), []);
  assert.deepEqual(await at('A', one), ['A']);
  assert.deepEqual(await at('B', one), [], '처음 여는 채널로 옮김');
  assert.deepEqual(await at('A', one), [], '돌아옴');
  assert.deepEqual(await at('A', { what: 'cycleMode', n: 2 }), ['A'], '다시 누르면 한 번');
});

// ---- 기다리는 사이 바뀐 질문
test('질문받을 사람이 없으면 파일을 올리는 중이어도 기다리지 않고 바로 알림', () => {
  const ask = { connected: true, asking: true, targetCount: 0, uploading: 1, queueOffline: true };
  assert.equal(sendBlockReason(ask), 'noTarget');
  assert.equal(sendBlockReason({ ...ask, keyWaiting: true }), 'noTarget');
  assert.equal(sendBlockReason({ ...ask, targetCount: 1, anyTargetDisabled: true }), 'disabledTarget');
  assert.equal(sendBlockReason({ ...ask, failedUploads: 1, targetCount: 1 }), 'failedUploads', '고칠 것이 있으면 그것부터');
  assert.ok(WAIT_THEN_SEND.includes(sendBlockReason({ ...ask, targetCount: 1 })));
  assert.match(composer, /stopped: \(!!waitMark\.current && !composerMemo\.valid\(waitMark\.current\)\) \|\| \(!!blocked && blocked !== 'offline' && !WAIT_THEN_SEND\.includes\(blocked\)\) \|\| !hasContent \|\| !!reply\?\.error,/);
  // 되살린 답장의 원문이 지워진 것을 뒤늦게 알면 단추가 계속 돌지 않게 그만둠
  const stopped = new Function('blocked', 'WAIT_THEN_SEND', 'hasContent', 'reply', 'waitMark', 'composerMemo', `return ${/stopped: (.+), \/\//.exec(composer)[1]};`);
  assert.deepEqual([{ id: 3 }, { id: 3, loading: true }, { id: 3, error: '볼 수 없음' }, null].map((r) => stopped('uploading', WAIT_THEN_SEND, true, r, { current: null }, null)), [false, false, true, false]);
  // 누른 뒤 계정이 바뀌는 등 기억이 비워졌으면 그만둠
  assert.deepEqual([true, false].map((valid) => stopped('uploading', WAIT_THEN_SEND, true, null, { current: {} }, { valid: () => valid })), [false, true]);
});

test('기다리는 동안 받는 사람·판정·기한·선택지·인용이 바뀌면 다른 보내기로 봄(Mac·폰 같은 열쇠)', () => {
  const base = { asking: true, targets: [1], needsDecision: false, due: '', decisionKind: 'tech', options: [{ text: '가', impact: '' }], quotes: [{ id: 7 }] };
  const key = heldAskKey(base);
  assert.equal(heldAskKey(structuredClone(base)), key);
  for (const over of [{ targets: [1, 2] }, { targets: [2] }, { needsDecision: true }, { due: '2026-12-31' }, { decisionKind: 'plan' }, { options: [{ text: '나', impact: '' }] }, { options: null }, { quotes: [] }, { asking: false }]) assert.notEqual(heldAskKey({ ...base, ...over }), key, JSON.stringify(over));
  assert.match(composer, /heldAskKey\(\{ asking, targets, needsDecision, due, decisionKind, options: askOptions \? optionRows : null, quotes \}\)/);
  assert.match(read('../../mobile/src/ui/Composer.jsx'), /heldAskKey\(/);
});

// ---- 보내지 못한 글(별도 창을 닫으면 그 창의 글이 이 목록으로 옮겨 와요)
test('다른 곳에서 바뀐 목록을 다시 읽으면 자리 번호가 겹치지 않고, 지울지 묻던 자리도 비워요(15번 검토 낮음 1)', async (t) => {
  const m = await mountMini(t, act); const out = {}; const on = []; const store = {};
  const env = {
    React, out, dropRecovered, swapRecovered, withSeq, withoutSeq, localStorage: store, window: { addEventListener: (_, f) => on.push(f), removeEventListener: () => {} },
    recoveredQueueKey: (k) => `${k}:unsent:drafts`, replyDraftKey: (k) => `${k}:reply`, readRecovered: (x) => JSON.parse(x || '[]'), loadReplyTarget: () => null, saveDraft: () => {}, saveReplyTarget: () => {}, onReplyCancel: null,
  };
  const Probe = new Function('env', `with (env) { return function Probe() {
    const { useState, useRef, useEffect } = React; const draftKey = 'd', sending = useRef(false), movedWhileSending = useRef(null), input = useRef(null), picked = useRef([]), pickedAi = useRef([]);
    const [text, setText] = useState(''), [reply, setReply] = useState(null), [dropAsk, setDropAsk] = useState(null), openedSeq = useRef(null);
    const [recovered, setRecovered] = useState(() => withSeq([{ text: 'a' }, { text: 'b' }, { text: 'c' }]));
    ${cut(composer, '  // 별도 창을 닫아 그 창의 글을 이 입력칸으로 옮기면', '}, [draftKey]);').replace('const movedWhileSending = useRef(null);', '')}
    ${fn('openRecovered')}
    Object.assign(out, { open: openRecovered, ask: setDropAsk, dropAsk, recovered });
    return null;
  }; }`)(env);
  await m.render(React.createElement(Probe));
  await act(async () => out.open(1));
  await act(async () => out.ask(0));
  await act(async () => { for (const f of on) f({ storageArea: store, key: 'd:unsent:drafts', newValue: JSON.stringify([{ text: 'a' }, { text: 'c' }, { text: 'new' }]) }); });
  assert.equal(out.dropAsk, null, '자리가 다른 글을 가리켜요');
  await act(async () => out.open(0));
  assert.deepEqual(out.recovered.map((x) => [x.text, x.seq]), [['c', 1], ['new', 2], ['b', 3]]);
});
