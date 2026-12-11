// 다른 사람의 질문·판정 요청에 내 AI를 바로 쓸지(자동 사용): 기본은 막기, 방별 값이 먼저, 내가 누른 조사와 내가 시킨 일은 늘 돎
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeServer, fakeDisk, startApp, until, sleep } from './support/flowHarness.mjs';
import { readFileSync } from 'node:fs';
import { autoAnswerFrom, autoAnswerOn, baselinePatch, baselinePending, roomAutoAnswer, shouldRunAi, switchedOn, autoAnswerNotice } from '../electron/autoAnswer.mjs';

test('판정: 기본은 막기, 전역 기본값을 켜면 돌고, 방별 값이 있으면 그 값이 먼저', () => {
  // 전역 기본값 × 방별 값
  assert.equal(autoAnswerOn({}, {}), false);
  assert.equal(autoAnswerOn(undefined, undefined), false);
  assert.equal(autoAnswerOn({ aiAutoAnswer: true }, {}), true);
  assert.equal(autoAnswerOn({ aiAutoAnswer: true }, { autoAnswer: false }), false);
  assert.equal(autoAnswerOn({ aiAutoAnswer: false }, { autoAnswer: true }), true);
  assert.equal(autoAnswerOn({}, { autoAnswer: true }), true);
  // 방별 값은 true/false 만 값이고 그 밖은 "기본값 따름"
  assert.deepEqual([roomAutoAnswer({ autoAnswer: true }), roomAutoAnswer({ autoAnswer: false }), roomAutoAnswer({}), roomAutoAnswer({ autoAnswer: 'yes' }), roomAutoAnswer(null)], [true, false, null, null, null]);
  assert.equal(autoAnswerOn({ aiAutoAnswer: 'true' }, {}), false); // 글자 값은 켜짐으로 보지 않음
});

test('판정: 남이 보낸 질문·판정 요청은 스위치를 따르고, 내가 누른 조사와 내가 시킨 일은 늘 돎', () => {
  const off = { prefs: {}, local: {} };
  const on = { prefs: { aiAutoAnswer: true }, local: {} };
  assert.deepEqual(['question', 'decision'].map((trigger) => shouldRunAi({ trigger, ...off })), [false, false]);
  assert.deepEqual(['question', 'decision'].map((trigger) => shouldRunAi({ trigger, ...on })), [true, true]);
  assert.deepEqual(['question', 'decision'].map((trigger) => shouldRunAi({ trigger, prefs: { aiAutoAnswer: true }, local: { autoAnswer: false } })), [false, false]);
  assert.deepEqual(['question', 'decision'].map((trigger) => shouldRunAi({ trigger, prefs: {}, local: { autoAnswer: true } })), [true, true]);
  // 내가 질문 카드에서 누른 조사(manual)와 내가 내 AI에게 직접 시킨 일(mine)은 스위치와 상관없음
  assert.deepEqual(['manual', 'mine'].map((trigger) => shouldRunAi({ trigger, ...off })), [true, true]);
  assert.deepEqual(['manual', 'mine'].map((trigger) => shouldRunAi({ trigger, prefs: { aiAutoAnswer: true }, local: { autoAnswer: false } })), [true, true]);
  assert.equal(shouldRunAi({ trigger: 'other', ...on }), false); // 모르는 계기는 돌리지 않음
  assert.equal(shouldRunAi(), false);
});

test('판정: 켠 뒤에 온 질문만 스스로 맡음(기준 번호). 기준을 정하는 중에는 실시간으로 도착한 질문만', () => {
  const prefs = { aiAutoAnswer: true };
  // 기준이 없으면(이 규칙이 생기기 전부터 켜 둔 방) 모두 맡음
  assert.equal(shouldRunAi({ trigger: 'question', prefs, local: {}, questionId: 5 }), true);
  // 기준 번호까지의 질문은 맡지 않고, 그 뒤의 질문만
  const local = { autoAnswerFrom: 40 };
  assert.deepEqual([39, 40, 41].map((questionId) => shouldRunAi({ trigger: 'question', prefs, local, questionId })), [false, false, true]);
  assert.equal(shouldRunAi({ trigger: 'decision', prefs, local, questionId: 40, live: true }), false); // 실시간이어도 번호가 먼저
  // 꺼 둔 방은 번호와 상관없이 맡지 않고, 내가 누른 조사는 번호와 상관없이 돎
  assert.equal(shouldRunAi({ trigger: 'question', prefs: {}, local, questionId: 99 }), false);
  assert.equal(shouldRunAi({ trigger: 'manual', prefs, local, questionId: 1 }), true);
  // 기준을 정하는 중(방에서 켬): 실시간으로 도착한 질문만. 다시 훑다가 본 밀린 질문은 맡지 않음
  const pending = { autoAnswer: true, autoAnswerPending: true };
  assert.equal(shouldRunAi({ trigger: 'question', prefs: {}, local: pending, questionId: 7, live: true }), true);
  assert.equal(shouldRunAi({ trigger: 'question', prefs: {}, local: pending, questionId: 7 }), false);
  // 설정의 기본값을 켠 직후(전역 표시): 기본값을 따르는 방만 정하는 중이고, 방에서 따로 켜 둔 방은 원래 기준 그대로
  assert.equal(shouldRunAi({ trigger: 'question', prefs, local: {}, questionId: 7, globalPending: true }), false);
  assert.equal(shouldRunAi({ trigger: 'question', prefs, local: {}, questionId: 7, globalPending: true, live: true }), true);
  assert.equal(shouldRunAi({ trigger: 'question', prefs, local: { autoAnswer: true, autoAnswerFrom: 3 }, questionId: 7, globalPending: true }), true);
  assert.deepEqual([baselinePending({}, false), baselinePending({}, true), baselinePending({ autoAnswer: true }, true), baselinePending({ autoAnswerPending: true }, false)], [false, true, false, true]);
  // 기준 번호: 잘못된 값은 0, 정할 때는 그 방에서 지금까지 온 글·열린 질문의 가장 큰 번호
  assert.deepEqual([autoAnswerFrom({ autoAnswerFrom: 12 }), autoAnswerFrom({ autoAnswerFrom: '12' }), autoAnswerFrom({ autoAnswerFrom: -1 }), autoAnswerFrom({ autoAnswerFrom: 'x' }), autoAnswerFrom(null)], [12, 12, 0, 0, 0]);
  assert.deepEqual(baselinePatch(30, [12, 41]), { autoAnswerFrom: 41, autoAnswerPending: undefined });
  assert.deepEqual(baselinePatch(undefined, []), { autoAnswerFrom: 0, autoAnswerPending: undefined });
  assert.deepEqual(baselinePatch(30), { autoAnswerFrom: 30, autoAnswerPending: undefined });
  // 꺼짐에서 켜짐으로 바뀔 때만 기준을 다시 잡음
  assert.deepEqual([switchedOn(false, true), switchedOn(true, true), switchedOn(true, false), switchedOn(false, false)], [true, false, false, false]);
});

const ME = { id: 1, name: '윤시험' };
const ASKER = { id: 2, name: '김질문' };
const ANSWER = '[제목] 취소 범위\n[공유] 전체 취소만 다뤄요.\n- 부분 취소는 다음 분기\n[조사한 곳] docs/plan.md:3\n[메모] 기획 1절';
const room = () => new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: 1, name: '윤시험' }, { userId: 2, name: '김질문' }], flow: false });
const ask = (server, body, meta) => server.post(2, { kind: 'question', targetUserId: 1, body, ...(meta ? { meta } : {}) }).messages[0];
// 서버로 간 요청을 적습니다(맡기 요청을 보냈는지 보려고).
function watch(app) {
  const paths = [];
  const api = app.conn.api;
  app.conn.api = (method, path, body) => { paths.push(`${method} ${path}`); return api(method, path, body); };
  const sent = [];
  const send = app.conn.send;
  app.conn.send = (payload) => { sent.push(payload); return send(payload); };
  return { paths, sent };
}

test('workspace decision delivery and reconnect leave review to the recipient even with auto-answer enabled', async t => {
  const server = room();
  const q = ask(server, 'Which policy should we publish?', { needsDecision: true });
  // The fake room server stores only the legacy question fields. Supply the same
  // decrypted marker the real HTTP/WS transport supplies on the recipient Mac.
  const stored = server.messages.find(m => m.id === q.id);
  stored.meta.workspaceReview = true;
  const app = startApp(server, ME, { disk: fakeDisk({ prefs: { aiAutoAnswer: true } }), ai: () => ANSWER });
  t.after(() => app.orch.stop());
  const seen = watch(app);
  app.orch.takeQuestion(1, stored, { live: true });
  await app.orch.sync();
  await sleep(60);
  assert.ok(!seen.paths.some(p => p.endsWith('/claim')));
  assert.equal(app.calls.length, 0);
  assert.ok(!server.messages.some(m => m.kind === 'ai_draft'));
  // Older unmarked review questions keep the recipient's existing automatic policy.
  const ordinary = ask(server, 'Check a second policy.', { needsDecision: true, decisionKind: 'review' });
  await until(() => server.messages.some(m => m.kind === 'ai_draft' && m.parentId === ordinary.id), 'ordinary automatic reply');
});

test('막기(기본): 남이 보낸 질문·판정 요청을 맡지 않고 서버에 맡는다고 알리지도 않음. 안내는 한 번만, 질문 카드에서 누르면 그 질문 하나만 조사', async () => {
  const server = room();
  const app = startApp(server, ME, { disk: fakeDisk({ prefs: {} }), ai: () => ANSWER });
  const seen = watch(app);
  await app.orch.sync();
  const q1 = ask(server, '취소 범위가 어디까지인가요?');
  const q2 = ask(server, '이 안으로 가도 될까요?', { needsDecision: true });
  await sleep(60);
  assert.equal(app.calls.length, 0, 'AI를 돌리지 않음');
  assert.ok(!seen.paths.some((p) => /\/claim$/.test(p)), '서버에 맡는다고 알리지 않음');
  assert.deepEqual(app.notices, [autoAnswerNotice()], '안내는 한 번만');
  // 다시 훑어도(다시 연결) 스스로 맡지 않고, 안내도 다시 뜨지 않음
  await app.orch.sync();
  await sleep(40);
  assert.equal(app.calls.length, 0);
  assert.equal(app.notices.length, 1);
  // 상대에게는 "준비됐지만 바로 쓰지 않음"으로 알림
  assert.ok(seen.sent.some((p) => p.type === 'ai_status' && p.status === 'online' && p.why === 'manual'));
  // [내 AI로 조사]: 그 질문 하나만 조사해 답을 올림(처음 조사하는 것으로 알림)
  app.orch.retry(1, q1.id);
  await until(() => server.messages.some((m) => m.kind === 'ai_draft' && m.parentId === q1.id), '누른 질문의 답');
  assert.equal(app.calls.length, 1);
  assert.ok(seen.paths.includes(`POST /api/rooms/1/messages/${q1.id}/claim`));
  assert.ok(!server.messages.some((m) => m.kind === 'ai_draft' && m.parentId === q2.id), '누르지 않은 판정 요청은 그대로');
});

test('자동 횟수 제한 뒤 수신자가 고른 질문만 재조사할 수 있다', async () => {
  const server = room();
  const app = startApp(server, ME, { disk: fakeDisk({ prefs: { aiAutoAnswer: true } }), ai: () => ANSWER });
  await app.orch.sync();
  app.orch.limiter.take = () => ({ok: false, scope: 'asker', limit: 1, notify: false});
  const first = ask(server, '대기 상태로 둘 질문');
  const second = ask(server, '직접 조사할 질문');
  await until(() => app.orch.handled.has('f' + second.id), '자동 조사 제한');
  assert.equal(app.calls.length, 0);
  assert.equal(app.orch.retry(1, second.id), true);
  assert.equal(app.orch.retry(1, second.id), false);
  await until(() => server.messages.some(m => m.kind === 'ai_draft' && m.parentId === second.id), '선택한 질문의 답');
  assert.equal(app.calls.length, 1);
  assert.ok(!server.messages.some(m => m.kind === 'ai_draft' && m.parentId === first.id));
});

test('실패한 질문 재조사는 한 번만 실행되고, 발신자는 수신자의 질문을 재조사할 수 없음', async () => {
  const server = room();
  let attempts = 0;
  const app = startApp(server, ME, {
    disk: fakeDisk({ prefs: {} }),
    ai: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('합성 AI 오류');
      return ANSWER;
    },
  });
  await app.orch.sync();
  const question = ask(server, '실패 뒤 다시 조사해 주세요');
  await sleep(30);
  app.orch.retry(1, question.id);
  await until(() => server.messages.some((m) => m.kind === 'ai_note' && m.meta?.replyTo === question.id), '실패 안내');
  app.orch.retry(1, question.id);
  app.orch.retry(1, question.id);
  await until(() => server.messages.some((m) => m.kind === 'ai_draft' && m.parentId === question.id), '재조사 답');
  await sleep(35);
  assert.equal(attempts, 2, '연속 클릭이 AI 실행을 중복시키지 않음');
  assert.equal(server.messages.filter((m) => m.kind === 'ai_draft' && m.parentId === question.id).length, 1);

});

test('허용: 전역 기본값을 켜거나 이 방만 켜면 지금처럼 바로 조사하고, 이 방만 끄면 막음', async () => {
  // 전역 켬
  let server = room();
  let app = startApp(server, ME, { disk: fakeDisk({ prefs: { aiAutoAnswer: true } }), ai: () => ANSWER });
  await app.orch.sync();
  let q = ask(server, '범위가 어디까지인가요?');
  await until(() => server.messages.some((m) => m.kind === 'ai_draft' && m.parentId === q.id), '전역 켬');
  assert.deepEqual(app.notices, []);
  // 전역은 막기, 이 방만 켬
  server = room();
  app = startApp(server, ME, { disk: fakeDisk({ prefs: {}, room: { autoAnswer: true } }), ai: () => ANSWER });
  const seen = watch(app);
  await app.orch.sync();
  q = ask(server, '범위가 어디까지인가요?', { needsDecision: true });
  await until(() => server.messages.some((m) => m.kind === 'ai_draft' && m.parentId === q.id), '이 방만 켬');
  assert.ok(!seen.sent.some((p) => p.type === 'ai_status' && p.why === 'manual'));
  // 전역은 켬, 이 방만 끔
  server = room();
  app = startApp(server, ME, { disk: fakeDisk({ prefs: { aiAutoAnswer: true }, room: { autoAnswer: false } }), ai: () => ANSWER });
  await app.orch.sync();
  ask(server, '범위가 어디까지인가요?');
  await sleep(60);
  assert.equal(app.calls.length, 0);
});

test('막아 둔 방에서도 내가 내 AI에게 직접 시킨 일은 그대로 돎. 막았다가 켜면 밀려 있던 질문은 스스로 맡지 않고, 켠 뒤에 온 질문부터 맡음', async () => {
  const server = room();
  const disk = fakeDisk({ prefs: {} });
  const app = startApp(server, ME, { disk, ai: (c) => (c.mode === 'chat' ? '내 요청의 답' : ANSWER) });
  const locals = [];
  app.orch.on('local', (roomId) => locals.push(roomId));
  await app.orch.sync();
  const old1 = ask(server, '범위가 어디까지인가요?');
  const old2 = ask(server, '이 안으로 가도 될까요?', { needsDecision: true });
  await sleep(40);
  await app.orch.chat(1, '이 폴더 구조를 알려 줘');
  assert.deepEqual(app.calls.map((c) => c.mode), ['chat']);
  // 설정에서 켬(메인 프로세스가 하는 일: 값을 바꾸고 "기준을 정하는 중" 표시를 남긴 뒤 다시 훑음)
  disk.store.set('prefs', { aiAutoAnswer: true });
  disk.store.set('autoAnswerPending', true);
  await app.orch.sync();
  await sleep(60);
  assert.equal(app.calls.length, 1, '밀려 있던 질문을 한꺼번에 조사하지 않음');
  assert.equal(disk.store.room(1).autoAnswerFrom, old2.id); // 기준: 켠 때까지 온 글의 마지막 번호
  assert.equal(disk.store.get('autoAnswerPending'), false);
  assert.deepEqual(locals, [1]); // 화면이 그 방의 상태를 다시 받게 알림
  assert.deepEqual(app.notices, [autoAnswerNotice()]); // 켜 둔 방의 켜기 전 질문에는 "바로 쓰지 않아요" 안내를 다시 띄우지 않음
  // 다시 훑어도(다시 연결·앱을 다시 켬) 그대로
  await app.orch.sync();
  await sleep(40);
  assert.equal(app.calls.length, 1);
  // 켠 뒤에 온 질문은 바로 조사
  const fresh = ask(server, '새로 온 질문이에요');
  await until(() => server.messages.some((m) => m.kind === 'ai_draft' && m.parentId === fresh.id), '켠 뒤에 온 질문');
  assert.ok(!server.messages.some((m) => m.kind === 'ai_draft' && [old1.id, old2.id].includes(m.parentId)));
  // 그전 질문은 카드의 [내 AI로 조사]로 하나씩
  app.orch.retry(1, old1.id);
  await until(() => server.messages.some((m) => m.kind === 'ai_draft' && m.parentId === old1.id), '누른 옛 질문');
  assert.ok(!server.messages.some((m) => m.kind === 'ai_draft' && m.parentId === old2.id));
});

test('이 방만 켰을 때도 같음: 기준을 정하는 사이 실시간으로 도착한 질문은 맡고, 밀려 있던 질문은 맡지 않음', async () => {
  const server = room();
  const disk = fakeDisk({ prefs: {} });
  const app = startApp(server, ME, { disk, ai: () => ANSWER });
  await app.orch.sync();
  const old = ask(server, '밀려 있던 질문');
  await sleep(30);
  // 방에서 켬: 메인 프로세스가 방 값과 "정하는 중" 표시를 남김. 다시 훑기 전에 질문이 실시간으로 도착
  disk.store.setRoom(1, { autoAnswer: true, autoAnswerPending: true });
  const live = ask(server, '켠 직후 도착한 질문');
  await until(() => server.messages.some((m) => m.kind === 'ai_draft' && m.parentId === live.id), '실시간 질문');
  await app.orch.sync();
  await sleep(40);
  assert.equal(disk.store.room(1).autoAnswerPending, undefined);
  assert.ok(disk.store.room(1).autoAnswerFrom >= old.id);
  assert.ok(!server.messages.some((m) => m.kind === 'ai_draft' && m.parentId === old.id));
  // 누른 질문 하나만 조사하는 중에도 상대에게는 "바로 쓰지 않음"을 그대로 알리고, 진행 알림에 조사하는 질문 번호를 실음
  const server2 = room();
  let release;
  const app2 = startApp(server2, ME, { disk: fakeDisk({ prefs: {} }), ai: () => new Promise((r) => { release = () => r(ANSWER); }) });
  const seen = watch(app2);
  await app2.orch.sync();
  const q1 = ask(server2, '누를 질문');
  ask(server2, '누르지 않을 질문');
  await sleep(30);
  app2.orch.retry(1, q1.id);
  await until(() => seen.sent.some((p) => p.type === 'ai_status' && p.status === 'busy'), '조사 중 상태');
  assert.equal(seen.sent.find((p) => p.type === 'ai_status' && p.status === 'busy').why, 'manual');
  assert.ok(seen.sent.some((p) => p.type === 'ai_progress' && p.active && p.questionId === q1.id));
  release();
  await until(() => server2.messages.some((m) => m.kind === 'ai_draft' && m.parentId === q1.id), '누른 질문의 답');
});

test('메인 프로세스: 꺼짐에서 켜짐으로 바뀔 때만 기준을 다시 잡고, 화면에 기준 번호를 내어 줌', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  // 연결한 모델의 자동 조사 동의(llmAutoConsent)는 없앴습니다. 방별 값은 autoAnswer 하나만 씁니다.
  assert.doesNotMatch(main, /llmAutoConsent/);
  assert.match(main, /store\.setRoom\(roomId, \{ autoAnswer: typeof value === 'boolean' \? value : undefined \}\);/);
  assert.match(main, /if \(switchedOn\(before, after\)\) store\.setRoom\(roomId, \{ autoAnswerPending: true \}\);/);
  assert.match(main, /if \(switchedOn\(autoBefore, clean\.aiAutoAnswer\)\) store\.set\('autoAnswerPending', true\);/);
  assert.match(main, /autoAnswerFrom: autoAnswerFrom\(local\),/);
  assert.match(main, /orchestrator\.on\('local', \(roomId\) => send\('room:localChanged', roomLocal\(roomId\)\)\);/);
});
