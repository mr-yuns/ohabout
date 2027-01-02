// 나에게 온 질문 카드(Mac Message.jsx QuestionState 와 같음): [다시 조사]·줄 선 조사 [취소]·초안 [확인하기]·[판정하러 가기],
// 협의 요청의 물은 사람 [다른 사람에게 다시 묻기]와 받은 사람이 보는 에이전트 참고 의견, 작업 공간 기록의 질문 조사 실패 줄 [다시 조사](WP8).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load, phone } from './support/screen.mjs';
import { ko } from './support/dict.mjs';

const noop = () => {};
const at = '2027-01-02T09:00:00Z';
const me = { id: 1, name: '나주인' };
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

async function drawMessage(s, m, { people = [], ...props } = {}) {
  const { default: Message } = await load('ui/Message.jsx');
  await s.open(Message, {
    m: { roomId: 7, createdAt: at, reactions: [], ...m }, room: { blockedUserIds: null }, roomId: 7, place: 'room', me, names: [], byId: new Map(), people: new Map(people.map((x) => [x.userId, x])),
    onMenu: noop, onReply: noop, onReact: noop, onFile: noop, onThread: noop, onJump: noop, ...props,
  });
  await s.settle();
  return s;
}
const Q = { id: 40, kind: 'question', authorId: 2, authorName: '박서준', targetUserId: 1, targetName: '나주인', body: 'API 어떻게 할까요?', meta: {} };

test('나에게 온 질문: 조사 실패면 [다시 조사], 줄 서 있으면 [취소], 초안이 준비되면 [확인하기], 판정이 남았으면 [판정하러 가기]', async (t) => {
  const calls = [];
  const acts = { retry: async (id) => { calls.push(['retry', id]); }, cancel: async (id) => { calls.push(['cancel', id]); }, draft: () => calls.push(['draft']), reask: noop };
  let s = await phone(t);
  s = await drawMessage(s, Q, { asks: [{ userId: 1, name: '나주인', state: 'failed', why: 'error' }], askActs: acts });
  await s.press(ko('ai.chat.reresearch'));
  assert.deepEqual(calls.at(-1), ['retry', 40]);
  s = await drawMessage(s, Q, { asks: [{ userId: 1, name: '나주인', state: 'queued' }], askActs: acts });
  await s.press(ko('common.cancel'));
  assert.deepEqual(calls.at(-1), ['cancel', 40]);
  s = await drawMessage(s, Q, { asks: [{ userId: 1, name: '나주인', state: 'review' }], askActs: acts });
  assert.match(s.text(), new RegExp(ko('chat.msg.qs.reviewMe')));
  await s.press(ko('chat.msg.qs.openDraft'));
  assert.deepEqual(calls.at(-1), ['draft']);
  const jumps = [];
  s = await drawMessage(s, Q, { asks: [{ userId: 1, name: '나주인', state: 'decision', requestId: 77 }], askActs: acts, onJump: (id) => jumps.push(id) });
  assert.match(s.text(), new RegExp(ko('chat.msg.qs.decisionMe')));
  await s.press(ko('chat.msg.qs.goDecide'));
  assert.deepEqual(jumps, [77]);
  // 옛 Mac(표시 없음): 단추 없이 상태 글만
  s = await drawMessage(s, Q, { asks: [{ userId: 1, name: '나주인', state: 'failed', why: 'error' }] });
  assert.equal(s.button(ko('ai.chat.reresearch')), null);
});

test('협의 요청: 기한이 지나면 물은 사람에게 [다른 사람에게 다시 묻기] → 사람 고르기 → Mac 과 같은 확인 → 다시 묻기', async (t) => {
  const sent = [];
  const people = [{ userId: 1, name: '나주인' }, { userId: 2, name: '박서준' }, { userId: 3, name: '이도윤' }];
  const consult = { id: 41, kind: 'question', authorId: 1, authorName: '나주인', targetUserId: 2, targetName: '박서준', body: 'A안 B안?', meta: { consult: true, dueAt: '2020-01-01T00:00:00Z' } };
  const acts = { reask: async (id, to) => { sent.push([id, to]); return {}; } };
  let s = await phone(t);
  s = await drawMessage(s, consult, { people, asks: [{ userId: 2, name: '박서준', state: 'awaitingReply' }], askActs: acts });
  assert.match(s.text(), new RegExp(ko('flow.consult.overdue', { name: '박서준' })));
  await s.press(ko('flow.consult.reask'));
  await s.press('이도윤');
  await s.press(ko('flow.consult.reaskGo'));
  assert.deepEqual(sent, [[41, 3]]);
  // 아직 기한 전이면 기다리는 글만
  s = await drawMessage(s, { ...consult, meta: { consult: true, dueAt: '2999-01-01T00:00:00Z' } }, { people, asks: [{ userId: 2, name: '박서준', state: 'awaitingReply' }], askActs: acts });
  assert.equal(s.button(ko('flow.consult.reask')), null);
});

test('협의 요청을 받은 사람은 내 에이전트의 참고 의견을 카드 안에서 봐요(Mac 과 같은 제목)', async (t) => {
  const s = await phone(t);
  const consult = { id: 42, kind: 'question', authorId: 2, authorName: '박서준', targetUserId: 1, targetName: '나주인', body: 'A안 B안?', meta: { consult: { options: [{ label: 'A', text: 'v2' }, { label: 'B', text: 'v3' }] } } };
  await drawMessage(s, consult, { mine: { question: true }, onConsult: noop, consultOpinion: { share: 'A안이 나아요', memo: '문서 근거' } });
  assert.match(s.text(), new RegExp(ko('flow.consult.aiOpinion')));
  assert.match(s.text(), /A안이 나아요/);
});

test('폰 연결: 채널 화면은 Mac 표(questionMarks)로 나에게 온 질문도 상태를 보이고, 작업 공간 기록의 질문 조사 실패 줄은 [다시 조사](ai:retry)', () => {
  const room = read('../src/ui/RoomScreen.jsx');
  assert.match(room, /useMacFlag\(room\.remote, 'qMarks'\)/);
  assert.match(room, /room\.remote\.room\.questionMarks/);
  assert.match(room, /retryQuestion\(/);
  assert.match(room, /consultReask\(/);
  const parts = read('../src/ui/AiParts.jsx');
  assert.match(parts, /e\.reresearch/);
  assert.match(parts, /remote\.room\.retryQuestion\(scope\.roomId, qid\)/);
});

test('판정을 묻는 질문: 머리 칩에 Mac 과 같은 판정 상태·종류("판정 필요 · 기술")와 열린 기한', async (t) => {
  const s = await phone(t);
  const due = new Date(Date.now() + 3 * 3600e3).toISOString();
  const q = { ...Q, meta: { needsDecision: true, decisionKind: 'tech', dueAt: due } };
  await drawMessage(s, q, { asks: [{ userId: 1, name: '나주인', state: 'awaitingReply' }] });
  assert.match(s.text(), new RegExp(`${ko('chat.msg.dsNeeded')} · ${ko('chat.fmt.kindTech')}`));
  assert.equal(s.all('time').filter((x) => /kind-due/.test(x.className)).length, 1, '기한');
  await drawMessage(s, q, { asks: [{ userId: 1, name: '나주인', state: 'decided', outcome: 'approve' }] });
  assert.match(s.text(), new RegExp(`${ko('chat.msg.dsDone')} · ${ko('chat.fmt.kindTech')}`));
  assert.equal(s.all('time').filter((x) => /kind-due/.test(x.className)).length, 0, '끝난 판정은 기한을 빼요');
});
