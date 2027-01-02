// 폰 판정 카드도 Mac 과 같이(WP5b): 판정이 끝난 카드는 [숨기기](이 기기에만 기억, @app/lib/decisionView.js)로 대화에서 빼고, 채널 정보의 "판정 기록"에서 다시 보여요.
// 판정할 차례의 카드에는 Mac 과 같은 [다시 조사] 창이 있어 메모를 적으면 내 봇이 답을 다시 써요(room.redraft). 질문이 바뀐 카드는 그 말을 먼저 채워 둬요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, loadApp, phone } from './support/screen.mjs';

const { default: Message } = await load('ui/Message.jsx');
const { RoomDecisions } = await load('ui/RoomDetails.jsx');
const view = await loadApp('src/lib/decisionView.js');
const me = { id: 2, name: '한지수' };
const noop = () => {};
const question = { id: 10, roomId: 7, kind: 'question', authorId: 1, authorName: '박검증', targetUserId: 2, body: '배포해도 될까요?', createdAt: '2026-12-19T09:00:00Z', reactions: [], meta: { needsDecision: true, decisionKind: 'review' } };
const card = (over = {}) => ({ id: 12, roomId: 7, kind: 'decision_request', authorId: 2, authorName: '한지수', targetUserId: 2, body: '오늘 배포해도 돼요', createdAt: '2026-12-19T09:10:00Z', reactions: [], meta: { questionId: 10, title: '오늘 배포해도 돼요', decisionKind: 'review' }, ...over });
const decided = { outcome: 'approve', note: '', decidedBy: 2, decidedByName: '한지수', createdAt: '2026-12-19T09:20:00Z' };
const props = (m, roomId, extra = {}) => ({ m, room: {}, roomId, me, names: [], byId: new Map([[10, question]]), people: new Map(), mine: { decision: true }, canPost: true, onMenu: noop, onReply: noop, onThread: noop, onReact: noop, onFile: noop, onDecide: async () => {}, onAnswer: noop, onClose: noop, ...extra });
const kept = (t) => {
  const had = globalThis.localStorage, saved = new Map();
  globalThis.localStorage = { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, String(v)), removeItem: (k) => saved.delete(k) };
  t.after(() => { if (had === undefined) delete globalThis.localStorage; else globalThis.localStorage = had; });
};
const last = (page, name) => page.all('button').filter((b) => b.textContent.trim() === name).at(-1);

test('판정이 끝난 카드의 [숨기기]: 확인한 뒤에만 대화에서 빠지고, 이 기기에만 기억해요', async (t) => {
  kept(t);
  const page = await phone(t);
  await page.open(Message, props(card({ decision: decided }), 71));
  assert.ok(page.text().includes('배포해도 될까요?'));
  await page.press('숨기기');
  assert.ok(page.text().includes('이 판정 카드를 숨길까요?'), '확인 창');
  assert.equal(globalThis.localStorage.getItem('decisionView:71'), null, '확인 전에는 그대로');
  await page.on(last(page, '숨기기'), 'onClick');
  assert.deepEqual(JSON.parse(globalThis.localStorage.getItem('decisionView:71')), { 12: 'hidden' });
  assert.ok(!page.text().includes('배포해도 될까요?'), '카드가 빠짐');
});

test('아직 판정하지 않은 카드에는 [숨기기]가 없어요', async (t) => {
  kept(t);
  const page = await phone(t);
  await page.open(Message, props(card(), 72));
  assert.equal(page.button('숨기기'), null);
});

test('채널 정보의 판정 기록: 숨긴 카드 수와 [다시 보이기], 줄을 누르면 그 카드를 다시 보이게 하고 그리로 가요', async (t) => {
  kept(t);
  view.setDecisionView(73, 12, 'hidden');
  view.setDecisionView(73, 14, 'hidden');
  view.setDecisionView(73, 16, 'folded');
  const opened = [];
  const snapshot = { decisions: [{ id: 30, requestId: 12, questionId: 10, outcome: 'approve', title: '오늘 배포해도 돼요', decidedByName: '한지수', createdAt: '2026-12-19T09:20:00Z' }, { id: 31, requestId: 20, outcome: 'superseded', title: '옛 답' }], openRequests: [] };
  const page = await phone(t);
  await page.open(RoomDecisions, { info: { kind: 'discussion', title: '개발' }, roomId: 73, snapshot, messages: [question, card({ decision: decided })], members: [{ userId: 2, name: '한지수' }], meId: 2, onOpen: (id) => opened.push(id) });
  assert.ok(page.text().includes('채널에서 숨긴 판정 카드 2개'), page.text());
  assert.ok(page.text().includes('배포해도 될까요?'), '물은 것으로 보여요');
  assert.ok(!page.text().includes('옛 답'), '다시 조사해서 닫힌 요청은 빼요');
  await page.on(page.all('button').find((b) => b.textContent.includes('배포해도 될까요?')), 'onClick');
  assert.deepEqual(opened, [12]);
  assert.deepEqual(view.hiddenIds(JSON.parse(globalThis.localStorage.getItem('decisionView:73'))), [14]);
  await page.press(/다시 보이기/);
  assert.deepEqual(JSON.parse(globalThis.localStorage.getItem('decisionView:73')), { 16: 'folded' }, '접어 둔 것은 그대로');
  assert.ok(!page.text().includes('숨긴 판정 카드'));
});

test('[다시 조사]: 메모를 적어야 보낼 수 있고, 보낸 메모로 내 봇에 다시 조사를 부탁해요', async (t) => {
  kept(t);
  const asked = [];
  const page = await phone(t);
  await page.open(Message, props(card(), 74, { onRedraft: async (m, note) => { asked.push([m.id, note]); } }));
  await page.press('다시 조사');
  assert.ok(page.text().includes('다시 조사 요청') && page.text().includes('이 메모는 내 봇만 봐요.'));
  assert.ok(page.propsOf(page.button('요청')).disabled, '빈 메모는 못 보내요');
  await page.type('textarea[aria-label="다시 조사 요청"]', '  로그도 같이 봐 주세요 ');
  await page.press('요청');
  assert.deepEqual(asked, [[12, '로그도 같이 봐 주세요']]);
});

test('질문이 바뀐 카드: [수정된 질문으로 다시 조사]가 그 말을 채운 창을 열어요. 판정할 차례가 아니면 없어요', async (t) => {
  kept(t);
  const asked = [];
  const page = await phone(t);
  const m = card({ meta: { ...card().meta, outdatedQuestion: true } });
  await page.open(Message, props(m, 75, { onRedraft: async (x, note) => { asked.push(note); } }));
  await page.press('수정된 질문으로 다시 조사');
  await page.press('요청');
  assert.deepEqual(asked, ['수정된 질문의 현재 조건으로 다시 확인해 주세요.']);
  await page.open(Message, props({ ...m, targetUserId: 1 }, 75, { onRedraft: async () => {} }));
  assert.equal(page.button('수정된 질문으로 다시 조사'), null);
});

test('[다시 조사 요청]은 그것을 아는 Mac(info.redraft)에서만 보여요. 옛 Mac 은 메모를 적은 뒤에야 실패해서요', async (t) => {
  const { useMacFlag } = await load('ui/macRead.js');
  const { default: React } = await import('react');
  const Flag = ({ remote }) => React.createElement('p', null, useMacFlag(remote, 'redraft') ? 'on' : 'off');
  const mac = { sid: 'm1', online: true };
  const page = await phone(t);
  await page.open(Flag, { remote: { mac, macGen: 1, info: async () => ({ redraft: true }) } });
  assert.equal(page.text(), 'on');
  await page.open(Flag, { remote: { mac: { sid: 'm2' }, macGen: 1, info: async () => ({}) } });
  assert.equal(page.text(), 'off', '옛 Mac');
  await page.open(Flag, { remote: { mac: null, info: async () => ({ redraft: true }) } });
  assert.equal(page.text(), 'off', 'Mac 이 없으면');
  const { readFileSync } = await import('node:fs');
  assert.match(readFileSync(new URL('../src/ui/RoomScreen.jsx', import.meta.url), 'utf8'), /onRedraft=\{onAskAi && !dm && canWrite && canRedraft \? redraft : null\}/);
});
