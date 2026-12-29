// 다른 사람의 질문·판정 요청에 내 AI를 바로 쓸지(자동 사용): 기본은 막기, 방별 값이 먼저, 내가 누른 조사와 내가 시킨 일은 늘 돎
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeServer, fakeDisk, startApp, until, sleep } from './support/flowHarness.mjs';
import { later } from './support/heldTimers.mjs';
import { readFileSync } from 'node:fs';
import { autoAnswerFrom, autoAnswerOn, baselinePatch, baselinePending, roomAutoAnswer, shouldRunAi, switchedOn } from '../electron/autoAnswer.mjs';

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

test('막기(기본): 남이 보낸 질문·판정 요청을 맡지 않고 서버에 맡는다고 알리지도 않음. 질문 카드에서 누르면 그 질문 하나만 조사', async () => {
  const server = room();
  const app = startApp(server, ME, { disk: fakeDisk({ prefs: {} }), ai: () => ANSWER });
  const seen = watch(app);
  await app.orch.sync();
  const q1 = ask(server, '취소 범위가 어디까지인가요?');
  const q2 = ask(server, '이 안으로 가도 될까요?', { needsDecision: true });
  await sleep(60);
  assert.equal(app.calls.length, 0, 'AI를 돌리지 않음');
  assert.ok(!seen.paths.some((p) => /\/claim$/.test(p)), '서버에 맡는다고 알리지 않음');
  assert.deepEqual(app.notices, [], '질문 카드가 알려 주므로 따로 알리지 않음');
  // 다시 훑어도(다시 연결) 스스로 맡지 않고, 안내도 다시 뜨지 않음
  await app.orch.sync();
  await sleep(40);
  assert.equal(app.calls.length, 0);
  assert.deepEqual(app.notices, []);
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
  app.orch.limiter.take = () => ({ok: false, scope: 'asker', limit: 1, notify: true});
  const acts = [];
  app.orch.on('notice', (roomId, text, act) => acts.push([roomId, act]));
  const first = ask(server, '대기 상태로 둘 질문');
  const second = ask(server, '직접 조사할 질문');
  await until(() => app.orch.handled.has('f' + second.id), '자동 조사 제한');
  assert.equal(app.calls.length, 0);
  assert.deepEqual(acts, [[1, 'limits'], [1, 'limits']], '한도 알림에는 [설정 열기]가 붙음');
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

test('조사 자리가 꽉 차 줄에 선 질문은 화면에 알리고, 시작하면 거둠. 바로 시작한 것은 알리지 않음', async (t) => {
  const server = room();
  const go = [];
  const app = startApp(server, ME, { disk: fakeDisk({ prefs: {} }), ai: () => new Promise((ok) => go.push(() => ok(ANSWER))) });
  t.after(() => app.orch.stop());
  await app.orch.sync();
  const told = [];
  app.orch.on('local', (id) => told.push([id, app.orch.queuedQuestions(id)]));
  const [a, b] = [ask(server, '첫째'), ask(server, '둘째')];
  await sleep(20);
  app.orch.slots.getMax = () => 1;
  assert.equal(app.orch.retry(1, a.id), true);
  await until(() => go.length === 1, '첫 조사 시작');
  assert.deepEqual(told, []);
  assert.equal(app.orch.retry(1, b.id), true);
  await until(() => told.length === 1, '줄에 섬');
  assert.equal(app.orch.retry(1, b.id), false);
  go[0]();
  await until(() => go.length === 2, '둘째 조사 시작');
  await sleep(10);
  assert.deepEqual(told, [[1, [b.id]], [1, []]]);
  go[1]();
  await sleep(20);
});

test('차례를 기다리는 조사를 취소하면 자리가 나도 시작하지 않고 멈춘 조사처럼 남음. 다시 누르면 그때 한 번만 조사(검토 3의 낮음 5)', async (t) => {
  for (const slots of [1, 5]) { // 1: 조사 자리를 기다림, 5: 자리는 받았지만 이 방의 앞 일을 기다림
    const server = room();
    const go = [];
    const app = startApp(server, ME, { disk: fakeDisk({ prefs: {} }), ai: () => new Promise((ok) => go.push(() => ok(ANSWER))) });
    t.after(() => app.orch.stop());
    await app.orch.sync();
    app.orch.slots.getMax = () => slots;
    const claims = [];
    const api = app.conn.api;
    app.conn.api = (method, path, body) => { if (path.endsWith('/claim')) claims.push([Number(path.split('/')[5]), body]); return api(method, path, body); };
    const [a, b, c] = [ask(server, '첫째'), ask(server, '둘째'), ask(server, '셋째')];
    await sleep(20);
    app.orch.retry(1, a.id);
    await until(() => go.length === 1, '첫 조사 시작');
    app.orch.retry(1, b.id);
    app.orch.retry(1, c.id);
    await sleep(10);
    assert.deepEqual(app.orch.queuedQuestions(1), [b.id, c.id]);
    assert.equal(app.orch.cancelQueuedQuestion(1, a.id), false, '시작한 조사는 여기서 멈추지 않음');
    assert.equal(app.orch.cancelQueuedQuestion(2, b.id), false, '다른 방의 번호로는 취소하지 못함');
    assert.equal(app.orch.cancelQueuedQuestion(1, b.id), true);
    assert.equal(app.orch.cancelQueuedQuestion(1, b.id), false);
    assert.deepEqual(app.orch.queuedQuestions(1), [c.id]);
    assert.ok(!(app.orch.waiting.get(1) || []).some((it) => it.questionId === b.id), '내 에이전트 창의 줄에서도 빠짐');
    assert.deepEqual(claims.filter(([id]) => id === b.id).map(([, body]) => [body.release, body.failed]), [[true, true]], '물어본 사람에게 "곧 조사해요"로 남지 않음');
    assert.deepEqual(app.orch.logs.readLog(1).filter((e) => e.questionId === b.id).map((e) => [e.type, e.stopped, e.retry]), [['error', true, true]]);
    assert.ok(app.orch.handled.has(`f${b.id}`), '다시 연결돼도 스스로 맡지 않음');
    // 줄에 남은 옛 자리가 새로 누른 조사를 집지 않음: 셋째 뒤에 한 번만
    assert.equal(app.orch.retry(1, b.id), true);
    go[0]();
    await until(() => go.length === 2, '셋째 조사');
    assert.equal(app.orch.running.get(1).questionId, c.id);
    go[1]();
    await until(() => go.length === 3, '다시 누른 둘째');
    assert.equal(app.orch.running.get(1).questionId, b.id);
    go[2]();
    await until(() => server.messages.some((m) => m.kind === 'ai_draft' && m.parentId === b.id), '둘째 답');
    await sleep(20);
    assert.equal(go.length, 3);
    assert.deepEqual(app.orch.queuedQuestions(1), []);
    assert.ok(!server.messages.some((m) => m.kind === 'ai_note'), '맡지 않은 조사라 방에 안내 글은 없음');
  }
});

test('취소한 조사는 다시 누르지 않으면 끝까지 시작하지 않음', async (t) => {
  for (const slots of [1, 5]) {
    const server = room();
    const go = [];
    const app = startApp(server, ME, { disk: fakeDisk({ prefs: {} }), ai: () => new Promise((ok) => go.push(() => ok(ANSWER))) });
    t.after(() => app.orch.stop());
    await app.orch.sync();
    app.orch.slots.getMax = () => slots;
    const [a, b] = [ask(server, '첫째'), ask(server, '둘째')];
    await sleep(20);
    app.orch.retry(1, a.id);
    await until(() => go.length === 1, '첫 조사 시작');
    app.orch.retry(1, b.id);
    await sleep(10);
    assert.equal(app.orch.cancelQueuedQuestion(1, b.id), true);
    go[0]();
    await until(() => server.messages.some((m) => m.kind === 'ai_draft' && m.parentId === a.id), '첫 답');
    await app.orch.sync();
    await sleep(40);
    assert.equal(go.length, 1);
    assert.ok(!app.orch.questionRuns.size && !app.orch.waiting.size);
  }
});

// 서버의 맡기 규칙(server.js requireUnanswered): onlyIfUnanswered 면 사람의 답글도, 아니면 봇 답만 "이미 답함"
function claimRules(app, server) {
  const claims = [];
  const api = app.conn.api;
  app.conn.api = async (method, path, body) => {
    const id = Number(/messages\/(\d+)\/claim$/.exec(path)?.[1]);
    if (!id) return api(method, path, body);
    claims.push([id, body]);
    if (body.release) return { ok: true };
    const mine = server.messages.filter((m) => m.authorId === ME.id && !m.deleted);
    const draft = mine.some((m) => m.kind === 'ai_draft' && m.parentId === id);
    if (!body.redraft && (draft || (body.onlyIfUnanswered && mine.some((m) => m.kind === 'chat' && (m.threadId === id || m.meta?.replyTo === id))))) throw Object.assign(new Error('이미 답변이 있어요.'), { status: 409, code: 'answered' });
    return { ok: true };
  };
  return claims;
}

// 같은 계정의 두 Mac 과, 맡기·풀기를 server.js claim 처럼 적는 서버. releaseDelay: 풀기가 서버에 늦게 닿는 시간(ms) 또는 시험이 여는 문(later)
function twoMacs(t, releaseDelay = 0) {
  const server = room();
  const log = [];
  const connect = server.connect.bind(server);
  server.connect = (user) => {
    const conn = connect(user);
    const api = conn.api.bind(conn);
    conn.api = async (method, path, body) => {
      const id = Number(/messages\/(\d+)\/claim$/.exec(path)?.[1]);
      if (!id) return api(method, path, body);
      if (body.release && releaseDelay) await (releaseDelay.then ? releaseDelay : sleep(releaseDelay));
      const q = server.messages.find((m) => m.id === id);
      const meta = q.meta;
      const mine = meta.claims?.[user.id];
      const no = (code) => { log.push([id, body.device, code]); throw Object.assign(new Error(code), { status: 409, code }); };
      if (body.release) {
        const other = mine && mine.device !== body.device;
        if (mine?.device === body.device) delete meta.claims[user.id];
        log.push([id, body.device, 'release']);
        if (body.failed && !other && !meta.failedBy?.includes(user.id)) { meta.failedBy = [...(meta.failedBy || []), user.id]; server.broadcast('message.updated', server.messageOut(q)); }
        if (body.limited && !other && !meta.failedBy?.includes(user.id)) { meta.limitedBy = [user.id]; server.broadcast('message.updated', server.messageOut(q)); }
        return { ok: true };
      }
      if (!body.redraft && server.messages.some((m) => m.kind === 'ai_draft' && m.parentId === id)) no('answered');
      if (!body.redraft && body.onlyIfUnanswered && !body.manual && meta.failedBy?.includes(user.id)) no('closed');
      if (mine && mine.device !== body.device) no('claimed');
      meta.failedBy = (meta.failedBy || []).filter((x) => x !== user.id);
      delete meta.limitedBy;
      meta.claims = { ...meta.claims, [user.id]: { device: body.device } };
      log.push([id, body.device, 'claim']);
      return { ok: true };
    };
    return conn;
  };
  const mac = async (name, { auto = true } = {}) => {
    const go = [];
    const app = startApp(server, ME, { disk: fakeDisk({ prefs: auto ? { aiAutoAnswer: true } : {} }), ai: ({ signal }) => new Promise((ok, no) => { go.push(() => ok(ANSWER)); signal?.addEventListener('abort', () => no(signal.reason instanceof Error ? signal.reason : Object.assign(new Error('stopped'), { code: 'stopped' })), { once: true }); }) });
    t.after(() => app.orch.stop());
    app.orch.deviceId = name;
    app.orch.slots.getMax = () => 1;
    server.apps.delete(ME.id);
    server.apps.set(name, app.orch);
    await app.orch.sync();
    return { app, orch: app.orch, go };
  };
  const drafts = (q) => server.messages.filter((m) => m.kind === 'ai_draft' && m.parentId === q.id).length;
  return { server, log, mac, drafts, meta: (q) => server.messages.find((m) => m.id === q.id).meta };
}

test('한 Mac 에서 취소하거나 멈춘 질문은 같은 계정의 다른 Mac 도 스스로 조사하지 않고, 사람이 누른 [다시 조사]는 어느 Mac 에서나 조사함', async (t) => {
  const { server, log, mac, drafts, meta } = twoMacs(t);
  const [A, B] = [await mac('mac-A'), await mac('mac-B')];
  // 두 Mac 이 하나씩 조사하는 중이고 셋째는 둘 다의 줄에 섬
  const first = [];
  for (const body of ['첫째', '둘째']) { first.push(ask(server, body)); await sleep(60); }
  const q = ask(server, '셋째');
  await until(() => A.orch.queuedQuestions(1).includes(q.id) && B.orch.queuedQuestions(1).includes(q.id), '두 Mac 의 줄');
  assert.equal(A.orch.cancelQueuedQuestion(1, q.id), true);
  await until(() => !B.orch.queuedQuestions(1).includes(q.id), '다른 Mac 의 줄에서도 빠짐');
  // 멈추기도 같음: A 가 조사하던 것을 멈추면 B 가 이어 맡지 않음
  const running = first.find((m) => A.orch.running.get(1)?.questionId === m.id);
  assert.ok(running);
  A.orch.abortJob(1);
  await until(() => meta(running).failedBy?.length, '멈춘 표시');
  for (let i = 0; i < 10; i++) { B.go.splice(0).forEach((f) => f()); await sleep(10); }
  assert.deepEqual([drafts(q), drafts(running)], [0, 0]);
  // 나중에 켠 Mac 도 맡지 않음
  const C = await mac('mac-C');
  await sleep(60);
  assert.ok(!log.some(([, device]) => device === 'mac-C'), '맡아 보지도 않음(이 규칙이 없는 서버에서도)');
  assert.equal(C.go.length, 0);
  assert.ok(!log.some(([id, device, what]) => what === 'claim' && (id === q.id || (id === running.id && device !== 'mac-A'))));
  // 소식을 놓쳐 줄에 남았어도 서버가 거절하고 실패나 알림을 남기지 않음
  C.app.notices.length = 0;
  await C.orch.enqueueAnswer(1, q.id, { label: '조사', onlyIfUnanswered: true, automatic: true });
  assert.deepEqual([log.at(-1), C.go.length, C.app.notices], [[q.id, 'mac-C', 'closed'], 0, []]);
  assert.deepEqual(meta(q).failedBy, [ME.id]);
  // 다른 Mac 에서 누른 [다시 조사]
  assert.equal(C.orch.retry(1, q.id), true);
  await until(() => C.go.length === 1, '다시 조사');
  C.go[0]();
  await until(() => drafts(q) === 1, '답');
});

test('취소하거나 멈춘 뒤 바로 다시 조사해도, 늦게 닿은 풀기가 새로 맡은 것을 풀지 않음', async (t) => {
  const { server, log, mac, meta, drafts } = twoMacs(t, 40);
  const A = await mac('mac-A', { auto: false });
  const [a, b] = [ask(server, '첫째'), ask(server, '둘째')];
  await sleep(10);
  A.orch.retry(1, a.id);
  await until(() => A.go.length === 1, '첫 조사');
  A.orch.retry(1, b.id);
  await sleep(5);
  assert.equal(A.orch.cancelQueuedQuestion(1, b.id), true);
  assert.equal(A.orch.retry(1, b.id), true);
  A.go[0]();
  await until(() => A.go.length === 2, '다시 조사');
  await sleep(60);
  assert.deepEqual(log.filter(([id]) => id === b.id).map((x) => x[2]), ['release', 'claim']);
  assert.deepEqual([meta(b).failedBy, meta(b).claims[ME.id].device], [[], 'mac-A']);
  // 멈춘 뒤에도
  A.orch.abortJob(1);
  await until(() => !A.orch.questionRuns.has(b.id), '멈춤');
  assert.equal(A.orch.retry(1, b.id), true);
  await until(() => A.go.length === 3, '또 조사');
  await sleep(60);
  assert.deepEqual(log.filter(([id]) => id === b.id).map((x) => x[2]), ['release', 'claim', 'release', 'claim']);
  A.go[2]();
  await until(() => drafts(b) === 1, '답');
});

test('한 Mac 만 질문 한도에 닿으면 실패로 적지 않아 다른 Mac 이 맡음', async (t) => {
  const { server, log, mac, drafts, meta } = twoMacs(t);
  const [A, B] = [await mac('mac-A'), await mac('mac-B')];
  A.orch.limiter.take = () => ({ ok: false, scope: 'asker', limit: 1, notify: false });
  B.orch.slots.getMax = () => 1;
  const busy = ask(server, 'B 의 앞 일');
  await until(() => B.go.length === 1, 'B 가 맡음');
  const q = ask(server, '한도 질문'); // B 는 줄에 세움
  await until(() => log.some(([id, device, what]) => id === q.id && device === 'mac-A' && what === 'release'), 'A 가 풂');
  await sleep(30);
  assert.deepEqual([meta(q).failedBy, meta(q).limitedBy], [undefined, [ME.id]]);
  B.go[0]();
  await until(() => B.go.length === 2, 'B 가 이어 맡음');
  B.go[1]();
  await until(() => drafts(busy) === 1 && drafts(q) === 1, '답');
  assert.ok(!log.some(([, device, what]) => device === 'mac-A' && what === 'claim'));
  assert.equal(meta(q).limitedBy, undefined, '맡으면 지워짐');
});

test('봇을 끈 방에서 한도에 닿음: 안내 글을 올릴 수 없어도 물은 사람 화면은 "질문이 많아"로 바뀌고, 올리지 못할 글은 보내지 않음', async (t) => {
  const { questionStates } = await import('../src/lib/questionStates.js');
  for (const ai of ['none', 'claude']) {
    const { server, mac, meta } = twoMacs(t);
    const posts = [];
    const connect = server.connect.bind(server);
    server.connect = (user) => {
      const conn = connect(user);
      const api = conn.api.bind(conn);
      conn.api = async (method, path, body) => {
        if (method === 'POST' && body?.asAi && user.id === ME.id) { posts.push(body.kind); if (ai === 'none') throw Object.assign(new Error('봇을 쉬게 했어요.'), { status: 400, code: 'no_ai' }); }
        const got = await api(method, path, body);
        return method === 'GET' && path === '/api/rooms/1' && got.me && ai === 'none' ? { ...got, me: { ...got.me, ai } } : got;
      };
      return conn;
    };
    const A = await mac('mac-A');
    A.orch.limiter.take = () => ({ ok: false, scope: 'asker', limit: 1, notify: false });
    const qs = [ask(server, '한도 하나'), ask(server, '한도 둘')];
    await until(() => qs.every((x) => meta(x).limitedBy), '한도를 적음');
    await sleep(30);
    assert.deepEqual(posts, ai === 'none' ? [] : ['ai_note']);
    const seen = server.messages.filter((m) => m.kind === 'question').map((m) => ({ ...m, authorId: ASKER.id, targetUserId: ME.id }));
    const rows = questionStates(seen, [{ userId: ME.id, name: ME.name, ai, agent: 'on', aiStatus: 'online' }], {}, true, { userId: ASKER.id });
    assert.deepEqual(qs.map((x) => rows.get(x.id)[0].state), ['limited', 'limited'], ai);
  }
});

test('한도로 푸는 요청이 가는 중에 [다시 조사] → [멈추기]: 멈춘 것으로 적혀 나중에 켠 Mac 이 되살리지 않음', async (t) => {
  const landed = later();
  const { server, log, mac, meta } = twoMacs(t, landed);
  const A = await mac('mac-A');
  A.orch.limiter.take = () => ({ ok: false, scope: 'asker', limit: 1, notify: false });
  const q = ask(server, '한도 뒤 바로 멈춤');
  await until(() => A.orch.releases?.has(q.id), '푸는 중');
  A.orch.retry(1, q.id);
  await until(() => A.orch.running.get(1)?.questionId === q.id, '차례가 옴');
  A.orch.cancel(1);
  landed.go();
  await until(() => meta(q).failedBy?.includes(ME.id), '멈춘 것으로 적힘');
  assert.equal(log.filter(([id, , what]) => id === q.id && what === 'claim').length, 0);
  const C = await mac('mac-C');
  await sleep(60);
  assert.equal(C.go.length, 0);
});

test('맡은 질문 풀기: 앞의 풀기가 아직 가는 중이면 둘 다 끝나야 다시 맡고, 조사하던 중에 이미 답했거나 다른 Mac 이 맡은 것으로 드러난 질문은 실패로 적지 않음', async (t) => {
  const { server, mac } = twoMacs(t);
  const A = await mac('mac-A', { auto: false });
  const api = A.orch.conn.api;
  const sent = [];
  A.orch.conn.api = async (method, path, body) => {
    if (!/\/claim$/.test(path)) return api(method, path, body);
    if (body.release) { const wait = new Promise((ok) => sent.push({ body, ok })); return wait; }
    return { ok: true };
  };
  const q = ask(server, '질문');
  await sleep(10);
  A.orch.releaseQuestion(1, q.id, 'limited');
  A.orch.releaseQuestion(1, q.id);
  sent[1].ok();
  await sleep(10);
  assert.ok(A.orch.releases.has(q.id), '뒤의 것만 끝남');
  sent[0].ok();
  await until(() => !A.orch.releases.has(q.id), '둘 다 끝남');
  for (const code of ['claimed', 'answered', 'broken']) {
    A.orch.answerQuestion = async () => { throw Object.assign(new Error(code), { status: 409, code }); };
    const had = sent.length;
    A.orch.retry(1, q.id);
    await until(() => sent.length > had, code);
    assert.deepEqual(sent[had].body, { device: 'mac-A', release: true, ...(code === 'broken' ? { failed: true } : {}) }, code);
    sent[had].ok();
    await until(() => !A.orch.running.get(1) && !A.orch.releases.has(q.id), '끝남');
  }
});

test('풀기를 기다리는 동안 [멈추기]: 맡지 않고 바로 끝나며 멈춘 기록이 남음', async (t) => {
  const landed = later();
  const { server, log, mac } = twoMacs(t, landed);
  const A = await mac('mac-A', { auto: false });
  A.orch.stuckGraceMs = 600e3; // 멈추지 않는 일을 그만 기다리는 길로 끝나지 않게
  const [a, b] = [ask(server, '첫째'), ask(server, '둘째')];
  await sleep(10);
  A.orch.retry(1, a.id);
  await until(() => A.go.length === 1, '첫 조사');
  A.orch.retry(1, b.id);
  await sleep(5);
  A.orch.cancelQueuedQuestion(1, b.id);
  A.orch.retry(1, b.id);
  A.go[0]();
  await until(() => A.orch.running.get(1)?.questionId === b.id, '차례가 옴');
  assert.equal(A.orch.cancel(1), true);
  await until(() => !A.orch.running.get(1), '풀기가 닿기 전에 끝남');
  const last = A.orch.logs.readLog(1).at(-1);
  assert.deepEqual([last.type, last.stopped, last.questionId, last.retry], ['error', true, b.id, true]);
  landed.go();
  await until(() => log.some(([id, , what]) => id === b.id && what === 'release'), '풀기가 닿음');
  await sleep(30);
  assert.ok(!log.some(([id, , what]) => id === b.id && what === 'claim'));
  assert.ok(A.orch.handled.has(`f${b.id}`), '스스로 다시 맡지 않음');
});

test('올린 답을 다시 쓰는 [다시 조사]는 차례를 기다리는 동안 스레드에 한마디 해도 빠지지 않음', async (t) => {
  const { server, mac } = twoMacs(t);
  const A = await mac('mac-A', { auto: false });
  const [a, b] = [ask(server, '첫째'), ask(server, '둘째')];
  await sleep(10);
  A.orch.logs.appendLog(1, { type: 'error', questionId: b.id, redraft: true, text: 'x', retry: true });
  A.orch.retry(1, a.id);
  await until(() => A.go.length === 1, '첫 조사');
  A.orch.retry(1, b.id);
  await sleep(10);
  server.post(ME.id, { kind: 'chat', body: '참고로 하나 더요', threadId: b.id });
  await sleep(30);
  assert.deepEqual(A.orch.queuedQuestions(1), [b.id]);
  A.go[0]();
  await until(() => A.go.length === 2, '다시 씀');
});

test('에이전트 창의 [다시 조사]: 차례를 기다리는 동안 직접 답하면 조사하지 않음. 답한 소식을 놓쳤어도, 답한 뒤에 눌러도 같음', async (t) => {
  for (const slots of [1, 5]) for (const how of ['thread', 'replyTo', 'missed']) {
    const server = room();
    const go = [];
    const app = startApp(server, ME, { disk: fakeDisk({ prefs: {} }), ai: () => new Promise((ok) => go.push(() => ok(ANSWER))) });
    t.after(() => app.orch.stop());
    await app.orch.sync();
    app.orch.slots.getMax = () => slots;
    const claims = claimRules(app, server);
    const [a, b] = [ask(server, '첫째'), ask(server, '둘째')];
    await sleep(20);
    app.orch.retry(1, a.id);
    await until(() => go.length === 1, '첫 조사 시작');
    app.orch.retry(1, b.id);
    await sleep(10);
    assert.deepEqual(app.orch.queuedQuestions(1), [b.id]);
    const onEvent = app.orch.onEvent;
    if (how === 'missed') app.orch.onEvent = async () => {};
    server.post(ME.id, how === 'thread' ? { kind: 'chat', body: '직접 답할게요', threadId: b.id } : { kind: 'chat', body: '직접 답할게요', meta: { replyTo: b.id } });
    await sleep(10);
    app.orch.onEvent = onEvent;
    if (how !== 'missed') assert.deepEqual(app.orch.queuedQuestions(1), [], '바로 줄에서 빠짐');
    go[0]();
    await until(() => server.messages.some((m) => m.kind === 'ai_draft' && m.parentId === a.id), '첫 답');
    await sleep(40);
    assert.equal(go.length, 1, `${slots} ${how}: 이미 답한 질문은 조사하지 않음`);
    assert.ok(!claims.some(([id, body]) => id === b.id && body.failed), '실패로 적지 않음');
    assert.ok(!app.orch.logs.readLog(1).some((e) => e.questionId === b.id));
    assert.ok(!app.orch.questionRuns.size && !app.orch.waiting.size);
    // 답한 뒤에 다시 누르면 까닭만 알림
    app.notices.length = 0;
    app.orch.retry(1, b.id);
    await sleep(40);
    assert.equal(go.length, 1);
    assert.deepEqual(app.notices, ['이미 답변이 있어요.']);
  }
});

test('남의 답글과 내 봇의 글로는 줄에서 빠지지 않고, 올린 답을 다시 쓰다 실패한 질문은 [다시 조사]로 다시 씀', async (t) => {
  const server = room();
  const go = [];
  const app = startApp(server, ME, { disk: fakeDisk({ prefs: {} }), ai: () => new Promise((ok, no) => go.push({ ok: () => ok(ANSWER), no: () => no(new Error('합성 AI 오류')) })) });
  t.after(() => app.orch.stop());
  await app.orch.sync();
  app.orch.slots.getMax = () => 1;
  claimRules(app, server);
  const [a, b] = [ask(server, '첫째'), ask(server, '둘째')];
  await sleep(20);
  app.orch.retry(1, a.id);
  await until(() => go.length === 1, '첫 조사');
  app.orch.retry(1, b.id);
  await sleep(10);
  server.post(ASKER.id, { kind: 'chat', body: '급해요', threadId: b.id });
  server.post(ME.id, { kind: 'chat', asAi: true, body: '봇의 글', threadId: b.id });
  server.post(ME.id, { kind: 'chat', body: '다른 질문의 답', threadId: a.id });
  await sleep(10);
  assert.deepEqual(app.orch.queuedQuestions(1), [b.id]);
  go[0].no();
  server.messages.splice(server.messages.findIndex((m) => m.body === '봇의 글'), 1);
  await until(() => go.length === 2, '둘째 조사');
  go[1].ok();
  const drafts = () => server.messages.filter((m) => m.kind === 'ai_draft' && m.parentId === b.id).length;
  await until(() => drafts() === 1, '둘째 답');
  await sleep(20);
  app.orch.enqueueAnswer(1, b.id, { label: { text: '다시 조사' }, redraft: true });
  await until(() => go.length === 3, '다시 쓰기');
  go[2].no();
  await until(() => app.orch.logs.readLog(1).at(-1)?.type === 'error', '다시 쓰기 실패');
  await sleep(20);
  app.orch.retry(1, b.id);
  await until(() => go.length === 4, '실패한 다시 쓰기를 다시');
  // 줄에 선 다시 쓰기는 내가 스레드에 글을 써도 그대로(질문 b), 다른 Mac 이 올린 답을 다시 쓰다 실패한 것도 다시 됨(질문 c: 이 Mac 의 기록에는 답이 없음)
  const c = ask(server, '셋째');
  await sleep(20);
  server.post(ME.id, { kind: 'ai_draft', parentId: c.id, body: '다른 Mac 의 답' });
  app.orch.enqueueAnswer(1, c.id, { label: { text: '다시 조사' }, redraft: true });
  await sleep(10);
  server.post(ME.id, { kind: 'chat', body: '조금 고쳐 볼게요', threadId: c.id });
  await sleep(10);
  assert.deepEqual(app.orch.queuedQuestions(1), [c.id], '다시 쓰기는 줄에 남음');
  go[3].ok();
  await until(() => drafts() === 2, '다시 쓴 답');
  await until(() => go.length === 5, '셋째 다시 쓰기');
  go[4].no();
  await until(() => app.orch.logs.readLog(1).at(-1)?.type === 'error', '셋째 실패');
  await sleep(20);
  app.orch.retry(1, c.id);
  await until(() => go.length === 6, '셋째를 다시');
  go[5].ok();
  await until(() => !app.orch.questionRuns.size, '끝');
});

test('조사가 실패하거나 멈추면 질문에 실패를 적고, 봇이 꺼진 방에는 봇 이름의 안내 글을 올리지 않음', async (t) => {
  for (const { botOff, stop } of [{ botOff: false, stop: false }, { botOff: true, stop: false }, { botOff: true, stop: true }]) {
    const server = room();
    if (botOff) Object.assign(server.members[0], { ai: 'none', agent: 'on' }); // 봇을 끄고 작업 공간 에이전트만 쓰는 방
    const app = startApp(server, { ...ME, features: { agentFlag: true } }, {
      disk: fakeDisk({ prefs: { defaultAi: 'claude' } }),
      ai: stop ? ({ signal }) => new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('멈춤')))) : async () => { throw new Error('합성 AI 오류'); },
    });
    t.after(() => app.orch.stop());
    await app.orch.sync();
    const bodies = [];
    const api = app.conn.api;
    app.conn.api = (method, path, body) => { if (path.endsWith('/claim')) bodies.push(body); return api(method, path, body); };
    const question = ask(server, '조사하지 못할 질문');
    await sleep(20);
    app.orch.retry(1, question.id);
    if (stop) { await until(() => app.calls.length === 1, '조사 시작'); app.orch.abortJob(1); }
    await until(() => bodies.some((b) => b.release), '맡기를 품');
    assert.equal(app.calls.length, 1);
    assert.deepEqual(bodies.filter((b) => b.release).map((b) => b.failed), [true]);
    await sleep(30);
    assert.equal(server.messages.some((m) => m.kind === 'ai_note' && m.meta?.replyTo === question.id), !botOff);
  }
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
  assert.deepEqual(app.notices, []);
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
