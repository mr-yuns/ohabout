// 판정 카드가 무엇을 물었는지 보여 주는지(MA4b-13·DM-99), 셋 다 같은 단추인지(MA4b-11), 스레드 머리표(MA4b-12), 저장된 뒤 막힌 제안의 까닭(MA4b-08·09)
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { createI18n } from '../core/i18n/index.mjs';
import { answerLead, askedLine, sameAnswer } from '../src/lib/consultView.js';
import { flowErrorText } from '../src/lib/flow.js';
import { BRIEF, FakeServer, isBrief, settle, startApp } from './support/flowHarness.mjs';

const ko = createI18n('ko').t;
const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-asked-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
async function bundle(entry, name) {
  const out = path.join(dir, name);
  await build({ entryPoints: [new URL(entry, import.meta.url).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.svg': 'text', '.png': 'dataurl', '.css': 'empty', '.woff2': 'dataurl' } });
  return import(pathToFileURL(out).href);
}
const storage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.localStorage ??= storage;
globalThis.window ??= { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), localStorage: storage };
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');
const { mountMini } = await import('./support/miniDom.mjs');
// 실제로 붙여 그린 뒤 글과 단추를 봐요(초안을 읽는 갈고리가 서버 그리기를 받지 않음). 부를 때마다 새 카드로(key).
async function mounted(t, Message) {
  const { container, render } = await mountMini(t, React.act);
  Object.assign(globalThis.window, { room: {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), localStorage: storage });
  let n = 0;
  return async (props) => {
    await render(React.createElement(Message, { ...props, key: n += 1 }));
    return { text: container.textContent, buttons: container.querySelectorAll('button').map((b) => ({ text: b.textContent, cls: b.className })) };
  };
}

const asked = { id: 10, roomId: 1, kind: 'question', authorId: 2, authorName: '이동료', targetUserId: 1, body: '환불 기한을 7일로 할까요?\n법무 검토는 끝났어요.', meta: { needsDecision: true, decisionKind: 'tech' }, createdAt: '2026-12-01T01:00:00Z' };
const card = (over = {}) => ({ id: 12, roomId: 1, kind: 'decision_request', authorId: 1, authorName: '나', targetUserId: 1, body: '정책상 7일이 맞아요', meta: { questionId: 10, title: '정책상 7일이 맞아요', decisionKind: 'tech' }, createdAt: '2026-12-01T02:00:00Z', ...over });

test('무엇을 물었는지 한 줄: 질문의 첫 줄, 지웠거나 읽지 못한 질문·질문이 아닌 글은 빈 값', () => {
  assert.equal(askedLine(asked, ko), '환불 기한을 7일로 할까요?');
  assert.equal(askedLine({ ...asked, body: '## 배포할까요?' }, ko), '배포할까요?');
  for (const q of [null, { ...asked, deleted: true }, { ...asked, locked: 'waiting' }, { ...asked, kind: 'chat' }]) assert.equal(askedLine(q, ko), '');
  assert.ok(sameAnswer('정책상 7일이…', '정책상 7일이 맞아요') && !sameAnswer('정책상', '') && !sameAnswer('다른 글', '정책상 7일'));
});

test('판정 카드의 답 한 줄: 60자를 넘으면 …로 끝나고 서식 표시가 반쯤 남지 않으며, 짧으면 그대로(첫 줄이 비어도 다음 줄)', async (t) => {
  const long = '환불 항목의 음수 price는 현재 코드에서 그대로 더해지고 있습니다. 환불을 합계에서 빼는 **규칙이 맞다면 그대로** 두면 됩니다.';
  const { default: Message } = await bundle('../src/components/Message.jsx', 'message-lead.mjs');
  const draw = await mounted(t, Message);
  const msgs = { 10: asked, 11: { id: 11, kind: 'ai_draft', authorId: 1, body: long } };
  const ctx = { user: { id: 1, name: '나' }, members: [{ userId: 1, name: '나' }, { userId: 2, name: '이동료' }], names: [], dupNames: new Set(), canPost: true, roomId: 1, getMsg: (id) => msgs[id] || null, decisionOf: () => null };
  const { text } = await draw({ m: card({ body: long, meta: { questionId: 10, draftId: 11, direct: true, title: 'x', decisionKind: 'tech' } }), ctx });
  const shown = /답: ([^…]*…?)/.exec(text)?.[1] || '';
  assert.ok(shown.startsWith('환불 항목의 음수 price는') && shown.endsWith('…'), text);
  assert.doesNotMatch(shown, /\*/);
  // 옛 글: 60자에서 … 없이 잘려 저장된 제목
  const plain = long.replaceAll('*', '');
  const old = (await draw({ m: card({ body: plain, meta: { questionId: 10, title: plain.slice(0, 60), decisionKind: 'tech' } }), ctx })).text;
  assert.ok(old.includes(`답: ${plain.slice(0, 60).trimEnd()}…`), old);
  assert.equal(answerLead({ body: '\n그대로 두면 됩니다.' }, ko), '그대로 두면 됩니다.');
  assert.equal(answerLead({ body: 'x', deleted: true }, ko), '');
});

test('판정 카드: 제목은 물은 것, 사유와 같은 답 제목은 한 번만, 아직 고르지 않은 세 단추는 모두 같은 모양', async (t) => {
  const { default: Message } = await bundle('../src/components/Message.jsx', 'message.mjs');
  const ctx = (q = asked) => ({ user: { id: 1, name: '나' }, members: [{ userId: 1, name: '나' }, { userId: 2, name: '이동료' }], names: [], dupNames: new Set(), canPost: true, roomId: 1, getMsg: (id) => (q && id === q.id ? q : null), decisionOf: () => null });
  const draw = await mounted(t, Message);
  const show = (m, c = ctx()) => draw({ m, ctx: c });
  const once = (all, part) => all.split(part).length - 1;
  const done = (await show(card({ decision: { outcome: 'approve', note: '정책상 7일이 맞아요', decidedBy: 1, decidedByName: '나', createdAt: '2026-12-01T02:00:00Z' } }))).text;
  assert.ok(done.includes('환불 기한을 7일로 할까요?'));
  assert.equal(once(done, '정책상 7일이 맞아요'), 1, '사유는 한 번만');
  const old = (await show(card({ decision: { outcome: 'approve', note: '정책상 7일이 맞아요', decidedBy: 1, decidedByName: '나', createdAt: '2026-12-01T02:00:00Z' } }), ctx(null))).text;
  assert.equal(once(old, '정책상 7일이 맞아요'), 1, '질문이 화면에 없는 옛 카드도 같은 글을 두 번 보이지 않음');
  const other = (await show(card({ decision: { outcome: 'conditional', note: '공지는 먼저', decidedBy: 1, decidedByName: '나', createdAt: '2026-12-01T02:00:00Z' } }))).text;
  assert.ok(other.includes('답: 정책상 7일이 맞아요') && other.includes('공지는 먼저'));
  const picks = (await show(card())).buttons.filter((b) => ['가능', '조건부 가능', '불가'].includes(b.text));
  assert.deepEqual(picks.map((b) => b.cls), ['btn sm', 'btn sm', 'btn sm']);
});

test('조사할 차례를 기다리는 질문 카드: 직접 답하기와 취소가 있고 [다시 조사]는 없음. 남의 줄과 다른 상태에는 [취소]가 없음(검토 3의 낮음 5)', async (t) => {
  const { default: Message } = await bundle('../src/components/Message.jsx', 'message3.mjs');
  const { container, render } = await mountMini(t, React.act);
  Object.assign(globalThis.window, { room: {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), localStorage: storage });
  const lent = { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} }, requestAnimationFrame: (fn) => setTimeout(fn, 0), cancelAnimationFrame: (id) => clearTimeout(id), getComputedStyle: () => ({}) }; // node 에 없는 것
  for (const k of Object.keys(lent)) { if (k in globalThis) continue; globalThis[k] = lent[k]; t.after(() => { delete globalThis[k]; }); }
  const did = [];
  const ctx = { user: { id: 1, name: '나' }, members: [{ userId: 1, name: '나' }, { userId: 2, name: '이동료' }], names: [], dupNames: new Set(), canPost: true, roomId: 1, quickDecision: true, getMsg: () => null, decisionOf: () => null,
    onReinvestigate: async (id) => did.push(['retry', id]), onCancelQuestion: async (id) => did.push(['cancel', id]), onThread: async (m) => did.push(['thread', m.id]), onToast() {} };
  let n = 0;
  const show = async (state, needsDecision = false, userId = 1) => {
    await render(React.createElement(Message, { key: n += 1, m: { ...asked, meta: needsDecision ? asked.meta : {} }, ctx, qstate: [{ userId, name: '나', state }] }));
    return container.querySelectorAll('button').filter((b) => ['취소', '답하기', '글로 답하기', '다시 조사'].includes(b.textContent));
  };
  const names = (list) => list.map((b) => b.textContent).sort();
  const plain = await show('queued');
  assert.deepEqual(names(plain), ['답하기', '취소']);
  for (const b of plain) await React.act(async () => b[Object.keys(b).find((k) => k.startsWith('__reactProps$'))].onClick());
  assert.deepEqual(did.sort(), [['cancel', 10], ['thread', 10]]);
  assert.deepEqual(names(await show('queued', true)), ['글로 답하기', '취소'], '판정 질문도');
  assert.deepEqual(names(await show('failed')), ['다시 조사', '답하기']);
  assert.deepEqual(names(await show('queued', false, 2)), names(await show('awaitingReply', false, 2)), '남의 줄');
});

test('스레드 머리의 질문도 방 본문과 같은 머리표: 판정이 끝났으면 "판정 완료"', async () => {
  const { default: Message } = await bundle('../src/components/Message.jsx', 'message2.mjs');
  const ctx = { user: { id: 1, name: '나' }, members: [{ userId: 1, name: '나' }], names: [], dupNames: new Set(), canPost: true, inThread: true, roomId: 1, getMsg: () => null, decisionOf: () => null };
  const head = (judged) => renderToStaticMarkup(React.createElement(Message, { m: asked, ctx, qstate: null, judged }));
  assert.ok(head([{ userId: 1, state: 'decided', outcome: 'approve' }]).includes('판정 완료'));
  assert.ok(head(null).includes('판정 필요'));
  const thread = fs.readFileSync(new URL('../src/components/ThreadPanel.jsx', import.meta.url), 'utf8');
  assert.match(thread, /questionStates\(\[thread\.root, \.\.\.requests\], members, null, true, \{ userId: user\.id \}\)/);
  assert.match(thread, /qstate=\{null\} judged=\{judged\}/);
});

test('실패 글: 까닭이 있는 거절은 그 까닭, 모르는 오류는 일반 글', () => {
  assert.equal(flowErrorText({ code: 'no_workspace', message: '작업 공간을 먼저 열어 주세요.' }, ko), '작업 공간을 먼저 열어 주세요.');
  for (const e of [null, {}, { code: 'error', message: 'x is undefined' }, { code: 'ENOENT', message: 'ENOENT: no such file' }]) assert.equal(flowErrorText(e, ko), ko('room.info.failedChange'));
});

// ---------- 저장은 됐고 제안만 막힘(작업 공간이 닫혀 있음)
const json = (value) => '\n```json\n' + JSON.stringify(value) + '\n```';
const KIM = { id: 1, name: '김기획', email: 'kim@test.local' };
const ADDED = '- 환불은 앱에서만 받아요';
const isReview = (call) => String(call?.prompt || '').includes('지난 기준 문서에서 바뀐 입력만 반영해 고칩니다');
async function app(t) {
  const server = new FakeServer({ stages: [{ id: 's1', label: '기획', roles: ['기획'] }, { id: 's2', label: '디자인', roles: ['디자인'] }], guide: '주문을 취소하면 환불 안내를 보여 준다.', flow: false, members: [{ userId: 1, name: KIM.name, role: '기획' }, { userId: 2, name: '박디자인', role: '디자인' }] });
  const kim = startApp(server, KIM, { ai: async (call) => (isReview(call)
    ? BRIEF.replace('[정한 것]\n없음', `[정한 것]\n${ADDED}`) + json({ summary: { goal: '환불 안내', scope: [], decided: [], open: [] }, review: { none: false, changes: [{ section: 'decided', op: 'add', before: '', after: ADDED, src: ['M1'], quote: '환불은 앱에서만 받아요' }] } })
    : isBrief(call) ? BRIEF + json({ sources: [], summary: { goal: '환불 안내', scope: [], decided: [], open: [] } }) : '[판단] 있음 — 지침의 미완료 문구\n[할 일]\n- 환불 안내 문구 | 지침 | 문구 1개\n[질문] 없음') });
  t.after(() => kim.orch.stop());
  await kim.orch.flowPlan(1); await settle(kim);
  server.room.flow = true;
  return { server, kim, block: () => { kim.orch.flow.requireWorkspace = () => { throw Object.assign(new Error('작업 공간을 먼저 열어 주세요.'), { code: 'no_workspace' }); }; } };
}

test('검토 [이대로 쓰기]: 작업 공간이 닫혀 있어도 바꾼 것은 저장되고, 실패가 아니라 제안이 아직인 까닭을 돌려줘요(MA4b-09)', async (t) => {
  const { server, kim, block } = await app(t);
  const m1 = server.humanPost(2, '환불은 앱에서만 받아요.').messages[0];
  const r = await kim.orch.flowReview(1, [m1.id]); await settle(kim);
  block();
  const state = await kim.orch.flowReviewAccept(1, r.logId);
  assert.equal(state.planWaits, '작업 공간을 먼저 열어 주세요.');
  assert.equal(kim.disk.store.room(1).brief.logId, r.logId, '바뀐 요약이 지금 것');
  assert.ok('incoming' in state, '화면이 쓰는 흐름 상태 그대로');
});

test('[고칠 곳 알리기]: 다시 정리하지 못하면 적은 내용을 쌓아 두지 않아, 다시 보내도 한 번만 들어가요(MA4b-08)', async (t) => {
  const { kim, block } = await app(t);
  const entry = kim.disk.logs.readLog(1).find((e) => e.type === 'brief');
  kim.disk.store.setRoom(1, { brief: { ...kim.disk.store.room(1).brief, confirm: 'wait' } });
  block();
  for (let i = 0; i < 2; i += 1) await assert.rejects(kim.orch.flowAnswerBrief(1, 'correct', entry.id, '알림 문구는 디자인이 정해요'), { code: 'no_workspace' });
  assert.deepEqual(kim.disk.logs.readLog(1).find((e) => e.id === entry.id).corrections, []);
  assert.equal(kim.disk.store.room(1).brief.confirm, 'wait', '카드가 남아 다시 보낼 수 있음');
});

test('방의 판정 한 줄도 폰과 같은 규칙: 제목은 물은 것, 사유가 답 제목과 같으면 한 번만(WP5b)', async (t) => {
  const { default: Message } = await bundle('../src/components/Message.jsx', 'message-line.mjs');
  const draw = await mounted(t, Message);
  const ctx = (q) => ({ user: { id: 1, name: '나' }, members: [{ userId: 1, name: '나' }, { userId: 2, name: '이동료' }], names: [], dupNames: new Set(), canPost: true, roomId: 1, getMsg: (id) => (q && id === q.id ? q : null), decisionOf: () => null });
  const line = (meta, q = asked) => draw({ m: { id: 13, roomId: 1, kind: 'decision', authorId: 1, authorName: '나', targetUserId: 1, body: '', meta: { questionId: 10, requestId: 12, outcome: 'approve', decisionKind: 'tech', ...meta }, createdAt: '2026-12-01T03:00:00Z' }, ctx: ctx(q) });
  const once = (all, part) => all.split(part).length - 1;
  const same = (await line({ title: '정책상 7일이 맞아요', note: '정책상 7일이 맞아요' }, null)).text;
  assert.equal(once(same, '정책상 7일이 맞아요'), 1, same);
  const asks = (await line({ title: '정책상 7일이 맞아요', note: '정책상 7일이 맞아요' })).text;
  assert.ok(asks.includes('환불 기한을 7일로 할까요?') && once(asks, '정책상 7일이 맞아요') === 1, asks);
  const other = (await line({ title: '정책상 7일이 맞아요', note: '공지는 먼저' }, null)).text;
  assert.ok(other.includes('정책상 7일이 맞아요') && other.includes('공지는 먼저'), other);
});
