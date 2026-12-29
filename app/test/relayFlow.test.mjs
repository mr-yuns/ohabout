// Agent -> bot -> channel (agent/bot split, Task 5): an agent result for the channel goes through the bot, which rewrites it for the people in the channel.
// The app checks mechanically that every delivery item (⟦n⟧) is in the rewrite, attaches the original folded, retries once, and otherwise falls back
// to the person reviewing the original and posting it under their own name. The real orchestrator and flow runner with a fake server and fake AI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FakeServer, fakeDisk, settle, startApp, until } from './support/flowHarness.mjs';

const ME = { id: 1, name: '김기획', email: 'kim@example.com' };
const PARK = { id: 2, name: '박디자인', email: 'park@example.com' };
const STAGES = () => [{ id: 's1', label: '기획', roles: ['기획'] }, { id: 's2', label: '디자인', roles: ['디자인'] }];
const SHARE = '시안 두 장을 만들었어요. 박디자인님이 금요일까지 한 장을 골라 주세요.';
const DELIVER = '```deliver\n{"items":[{"n":1,"to":"박디자인","text":"금요일까지 시안 한 장 고르기","must":true}]}\n```';
const DONE = (deliver = true) => `[상태] 완료\n[결과] ${SHARE}\n[질문] 없음\n[메모] -${deliver ? `\n${DELIVER}` : ''}`;
const BLOCKED = (deliver = true) => `[상태] 막힘\n[결과] 색을 정하지 못했어요.\n[질문]\n- @박디자인: 버튼 색은 무엇으로 할까요?\n[메모] -${deliver ? `\n${DELIVER.replace('금요일까지 시안 한 장 고르기', '버튼 색 정하기')}` : ''}`;
const REWRITE = '박디자인님, 금요일까지 시안 한 장만 골라 주세요 ⟦1⟧';
const isRelay = (call) => call.mode === 'summary' && String(call.prompt || '').includes('[전달 항목 목록]');

function setup(t, { bot = 'claude', prefs = {}, room = {}, work = DONE(), rewrite = () => REWRITE, approve = true, answer = null, me = ME } = {}) {
  const server = new FakeServer({ stages: STAGES(), flow: false, members: [{ userId: ME.id, name: ME.name, role: '기획', ai: bot }, { userId: PARK.id, name: PARK.name, role: '디자인', ai: 'none' }] });
  const disk = fakeDisk({ prefs: { aiAutoAnswer: true, ...prefs }, room });
  const app = startApp(server, me, {
    disk, approve, askQuestions: approve, relay: 'real',
    ai: async (call) => (call.mode === 'chat' ? work : isRelay(call) ? rewrite(call) : call.mode === 'question' && answer ? answer : '없음'),
  });
  t.after(() => app.orch.stop());
  const runs = [];
  for (const kind of Object.keys(app.orch.runners)) {
    const run = app.orch.runners[kind];
    if (typeof run !== 'function') continue;
    app.orch.runners[kind] = (args) => { runs.push({ platform: kind === 'acp' ? args.agent : kind, args }); return run(args); };
  }
  return { server, app, disk, runs };
}
const doing = (server, title = '시안 만들기') => {
  const task = { id: ++server.seq, roomId: 1, stageId: 's1', ownerId: ME.id, ownerName: ME.name, createdBy: ME.id, createdAt: new Date().toISOString(), title, note: '', authors: { title: ME.id }, status: 'doing', byAi: true, questionId: null, order: 1, doneAt: null, updatedAt: new Date().toISOString(), stageSeq: 1, revision: 1 };
  server.tasks.push(task);
  return task;
};
const relays = (runs) => runs.filter((r) => isRelay(r.args));
const results = (app) => app.orch.logs.readLog(1).filter((e) => e.type === 'result');

test('done result: bot rewrites, coverage ok, posted as bot with the original attached', async (t) => {
  const { server, app, runs } = setup(t);
  const task = doing(server);
  await app.orch.flow.runWork(1, task.id, { from: 'doing' });
  await settle(app);
  assert.equal(relays(runs).length, 1, 'one rewrite run');
  const prompt = relays(runs)[0].args.prompt;
  assert.match(prompt, /⟦1⟧ \(받는 사람: 박디자인, 꼭 포함\) 금요일까지 시안 한 장 고르기/);
  assert.ok(prompt.includes(SHARE), 'the agent result goes to the bot');
  assert.ok(!prompt.includes('```deliver'), 'the delivery block itself is taken off');
  const posted = server.messages.find((m) => m.meta?.completedTaskId === task.id);
  assert.ok(posted, 'posted after my approval (done results are always reviewed)');
  assert.deepEqual([posted.kind, posted.authorIsAi], ['ai_note', true], 'posted as the bot');
  assert.ok(posted.body.includes('박디자인님, 금요일까지 시안 한 장만 골라 주세요'));
  assert.ok(!/⟦\d+⟧/.test(posted.body), 'marks are taken off');
  assert.equal(posted.meta.relay?.original, SHARE, 'the agent original is attached folded');
  const entry = results(app).find((e) => e.taskId === task.id);
  assert.deepEqual([entry.status, entry.relayBy, entry.original], ['shared', 'bot', SHARE]);
  assert.equal(server.tasks.find((x) => x.id === task.id).note, SHARE, 'the task note keeps the agent original, not the chat rewrite');
});

test('done result: when I edit the bot rewrite before posting, the task note keeps my edit', async (t) => {
  const { server, app } = setup(t, { approve: false });
  const task = doing(server);
  await app.orch.flow.runWork(1, task.id, { from: 'doing' });
  await settle(app);
  const entry = results(app).find((e) => e.taskId === task.id);
  assert.deepEqual([entry.status, entry.relayBy, entry.original], ['pending', 'bot', SHARE]);
  const EDITED = '박디자인님, 시안 두 장 중 하나를 목요일까지 골라 주세요.';
  await app.orch.resolveResult(1, entry.id, 'share', { share: EDITED });
  const posted = server.messages.find((m) => m.meta?.completedTaskId === task.id);
  assert.ok(posted.body.includes(EDITED));
  assert.equal(server.tasks.find((x) => x.id === task.id).note, EDITED, 'the person fixed the result, so the task note is the fixed text');
});

test('coverage fails twice: falls back to the original for my review, nothing posted yet', async (t) => {
  const { server, app, runs } = setup(t, { rewrite: () => '박디자인님, 시안을 골라 주세요', approve: false });
  const task = doing(server);
  await app.orch.flow.runWork(1, task.id, { from: 'doing' });
  await settle(app);
  assert.equal(relays(runs).length, 2, 'one retry, no more');
  assert.equal(server.messages.length, 0, 'nothing posted yet');
  const entry = results(app).find((e) => e.taskId === task.id);
  assert.deepEqual([entry.status, entry.relayBy, entry.share], ['pending', 'me', SHARE], 'the original waits for my review');
  assert.ok(app.reviews.some((r) => r.kind === 'result' && r.entry.id === entry.id));
  // I approve: posted under my name (no bot, no folded original)
  await app.orch.resolveResult(1, entry.id, 'share');
  const posted = server.messages.find((m) => m.meta?.completedTaskId === task.id);
  assert.deepEqual([posted.kind, posted.authorIsAi, posted.meta.relay], ['chat', false, undefined]);
  assert.ok(posted.body.includes(SHARE));
});

test('bot off: no rewrite, my review, posted as me', async (t) => {
  const { server, app, runs } = setup(t, { bot: 'none', prefs: { defaultAi: 'codex' }, approve: false, work: BLOCKED() });
  app.orch.flowForeignKind = () => ''; // no other people's text in this turn: only the missing rewrite holds the question
  const task = doing(server);
  await app.orch.flow.runWork(1, task.id, { from: 'doing' });
  await settle(app);
  assert.equal(relays(runs).length, 0, 'no rewrite');
  assert.deepEqual([...new Set(runs.map((r) => r.platform))], ['codex'], 'the work ran on the agent');
  assert.equal(server.messages.length, 0, 'the blocked question waits for my review even with review-before-share off');
  const entry = results(app).find((e) => e.taskId === task.id);
  assert.deepEqual([entry.status, entry.outcome, entry.relayBy, entry.reason], ['pending', 'blocked', 'me', '']);
  await app.orch.resolveResult(1, entry.id, 'share');
  const q = server.messages.find((m) => m.kind === 'question');
  assert.deepEqual([q.authorIsAi, q.targetUserId, q.body], [false, PARK.id, '버튼 색은 무엇으로 할까요?'], 'asked under my name');
  assert.equal(server.tasks.find((x) => x.id === task.id).status, 'waiting');
});

test('bot off: a question research answer waits for my review and is posted as me', async (t) => {
  const answer = '[제목] 환불 안내\n[공유]\n환불 안내는 주문 상세 화면에 보여요.\n[조사한 곳]\n- 지침\n[메모] -';
  const { server, app, runs } = setup(t, { bot: 'none', prefs: { defaultAi: 'codex' }, answer });
  await app.orch.sync();
  const q = server.post(PARK.id, { kind: 'question', targetUserId: ME.id, body: '환불 안내는 어디에 보여요?' }).messages[0];
  await until(() => app.orch.logs.readLog(1).some((e) => e.type === 'answer' && e.status === 'pending'), 'the answer waits for my review');
  await settle(app);
  assert.equal(relays(runs).length, 0);
  assert.equal(server.messages.filter((m) => m.parentId === q.id || m.meta?.replyTo === q.id).length, 0, 'nothing posted yet');
  const entry = app.orch.logs.readLog(1).find((e) => e.type === 'answer' && e.status === 'pending');
  assert.equal(entry.relayBy, 'me');
  await app.orch.resolveReview(1, entry.id, 'share', entry.share);
  const reply = server.messages.find((m) => m.meta?.replyTo === q.id);
  assert.ok(reply, 'answered as a reply to the question');
  assert.deepEqual([reply.kind, reply.authorIsAi], ['chat', false], 'posted as me (the server refuses a bot post without a bot)');
  assert.ok(reply.body.includes('환불 안내는 주문 상세 화면에 보여요.'));
  assert.equal(app.orch.logs.readLog(1).find((e) => e.id === entry.id).status, 'shared');
});

test('no deliver block: no rewrite, my review', async (t) => {
  const { server, app, runs } = setup(t, { work: BLOCKED(false), approve: false });
  app.orch.flowForeignKind = () => ''; // no other people's text in this turn: only the missing list holds the question
  const task = doing(server);
  await app.orch.flow.runWork(1, task.id, { from: 'doing' });
  await settle(app);
  assert.equal(relays(runs).length, 0, 'no list, no rewrite');
  assert.equal(server.messages.length, 0, 'not posted on its own');
  const entry = results(app).find((e) => e.taskId === task.id);
  assert.deepEqual([entry.status, entry.relayBy, entry.questions[0].text, entry.reason], ['pending', 'me', '버튼 색은 무엇으로 할까요?', '']);
});

test('rewrite run is the bot kind: empty folder, tools refused', async (t) => {
  const { server, app, runs, disk } = setup(t, { bot: 'claude', prefs: { defaultAi: 'codex' }, room: { botOptions: { claude: { model: 'bot-model' } }, aiOptions: { codex: { model: 'agent-model' } } } });
  const task = doing(server);
  await app.orch.flow.runWork(1, task.id, { from: 'doing' });
  await settle(app);
  const [relay] = relays(runs);
  assert.ok(relay);
  assert.equal(relay.platform, 'claude', 'the bot platform, not the agent');
  assert.equal(relay.args.mode, 'summary', 'the same run kind as a bot call');
  assert.deepEqual(relay.args.isolation, {}, 'the safe run');
  assert.equal(relay.args.cwd, app.orch.emptyDir, 'an empty folder');
  assert.notEqual(relay.args.cwd, disk.store.room(1).folder, 'not the work folder');
  assert.deepEqual(relay.args.readDirs, [], 'no folder to read');
  assert.equal(relay.args.sessionId, undefined, 'one-off');
  assert.equal(relay.args.model, 'bot-model', 'the bot model');
  assert.ok(!relay.args.prompt.includes('채널 정보'), 'no channel info block');
  const work = runs.find((r) => r.args.mode === 'chat');
  assert.deepEqual([work.platform, work.args.model], ['codex', 'agent-model']);
});

test('share without a delivery list: bot on → the bot note as before; bot off → posted as me', async (t) => {
  const on = setup(t);
  await on.app.orch.share(1, SHARE);
  await on.app.orch.share(1, SHARE, { questionTo: PARK.id });
  assert.equal(relays(on.runs).length, 0, 'no list: nothing to rewrite');
  const [note, ask] = on.server.messages;
  assert.deepEqual([note.kind, note.authorIsAi, note.meta?.shared, note.body], ['ai_note', true, true, SHARE], 'the bot note, as before this change');
  assert.deepEqual([ask.kind, ask.authorIsAi, ask.targetUserId], ['question', true, PARK.id]);
  const off = setup(t, { bot: 'none', prefs: { defaultAi: 'codex' } });
  await off.app.orch.share(1, SHARE);
  await off.app.orch.share(1, SHARE, { questionTo: PARK.id });
  const [mine, asked] = off.server.messages;
  assert.deepEqual([mine.kind, mine.authorIsAi, mine.body], ['chat', false, SHARE], 'bot off: my own message');
  assert.deepEqual([asked.kind, asked.authorIsAi], ['question', false]);
});

test('share as the bot without a rewrite tells the server the workspace platform that made the answer (meta.botPlatform); a rewrite or my own post does not', async (t) => {
  const watch = (app) => {
    const sent = [];
    const api = app.orch.conn.api.bind(app.orch.conn);
    app.orch.conn.api = (method, path, body) => { if (method === 'POST' && path === '/api/rooms/1/messages') sent.push(body); return api(method, path, body); };
    return sent;
  };
  // bot on Claude, workspace agent on Codex
  const on = setup(t, { bot: 'claude', prefs: { defaultAi: 'codex' } });
  const sent = watch(on.app);
  await on.app.orch.share(1, SHARE);
  await on.app.orch.share(1, SHARE, { questionTo: PARK.id });
  await on.app.orch.share(1, `${SHARE}\n${DELIVER}`);
  assert.deepEqual(sent.map((b) => [b.kind, b.meta?.botPlatform]), [['ai_note', 'codex'], ['question', 'codex'], ['ai_note', undefined]], 'the bot rewrite keeps the bot platform');
  // 답을 만든 뒤 작업 공간 플랫폼을 바꿨으면: 공유 상자가 넘긴 그 답의 플랫폼(답 줄의 rewind.ai)으로. 모르는 값이면 지금 작업 공간 플랫폼, 봇이 다시 쓴 글은 봇 플랫폼
  sent.length = 0;
  await on.app.orch.share(1, SHARE, { platform: 'claude' });
  await on.app.orch.share(1, SHARE, { platform: 'kiro', questionTo: PARK.id });
  await on.app.orch.share(1, SHARE, { platform: 'not-a-platform' });
  await on.app.orch.share(1, `${SHARE}\n${DELIVER}`, { platform: 'kiro' });
  assert.deepEqual(sent.map((b) => [b.kind, b.meta?.botPlatform]), [['ai_note', 'claude'], ['question', 'kiro'], ['ai_note', 'codex'], ['ai_note', undefined]]);
  const off = setup(t, { bot: 'none', prefs: { defaultAi: 'codex' } });
  const mine = watch(off.app);
  await off.app.orch.share(1, SHARE);
  assert.deepEqual(mine.map((b) => [b.kind, b.meta?.botPlatform]), [['chat', undefined]], 'my own post has no platform');
});

test('share with a delivery list: the bot rewrites and posts the bot note with the original', async (t) => {
  const { server, app, runs } = setup(t);
  await app.orch.share(1, `${SHARE}\n${DELIVER}`);
  assert.equal(relays(runs).length, 1);
  const [note] = server.messages;
  assert.deepEqual([note.kind, note.authorIsAi, note.meta?.shared, note.meta?.relay?.original], ['ai_note', true, true, SHARE]);
  assert.ok(!/⟦\d+⟧/.test(note.body));
});

test('share of an answer whose list was taken off the screen: the list handed along lets the bot rewrite it as before; a broken list goes up as before', async (t) => {
  const { server, app, runs } = setup(t);
  const deliver = DELIVER.split('\n')[1];
  await app.orch.share(1, SHARE, { deliver });
  await app.orch.share(1, SHARE, { deliver, questionTo: PARK.id });
  assert.equal(relays(runs).length, 2);
  for (const m of server.messages) assert.deepEqual([m.authorIsAi, m.meta?.relay?.original], [true, SHARE], 'only what I confirmed is the original');
  await app.orch.share(1, SHARE, { deliver: '{"items":[' });
  assert.deepEqual([relays(runs).length, server.messages.at(-1).body], [2, SHARE]);
  assert.match(readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8'), /typeof opts\?\.deliver === 'string' && opts\.deliver\.length <= 20000 \? \{ deliver: opts\.deliver \}/, 'the main process hands it on');
});

test('a server without the agent rule: no rewrite, the agent result goes up the old way (bot note, no asAi:false)', async (t) => {
  const { server, app, runs } = setup(t, { me: { ...ME, features: { flowStart: true } } });
  const task = doing(server);
  await app.orch.flow.runWork(1, task.id, { from: 'doing' });
  await settle(app);
  assert.equal(relays(runs).length, 0, 'the old server does not know the relay: no rewrite');
  const posted = server.messages.find((m) => m.meta?.completedTaskId === task.id);
  assert.ok(posted);
  assert.deepEqual([posted.kind, posted.authorIsAi, posted.meta.relay], ['ai_note', true, undefined]);
  assert.ok(posted.body.includes(SHARE));
});

test('a server without the agent rule: a failed room read still takes the bot path (no bad_bot_handoff)', async (t) => {
  const { app } = setup(t, { me: { ...ME, features: { flowStart: true } } });
  const api = app.orch.conn.api.bind(app.orch.conn);
  app.orch.conn.api = (method, path, ...rest) => (method === 'GET' && path === '/api/rooms/1' ? Promise.reject(Object.assign(new Error('offline'), { code: 'network' })) : api(method, path, ...rest));
  const out = await app.orch.relayToChannel(1, { body: SHARE, kind: 'handoff' });
  assert.deepEqual([out.by, out.text, out.original], ['bot', SHARE, SHARE], 'the old server only knows bot notes');
  // 새 서버(agentRule)는 그대로 내 확인 길
  app.orch.me = { ...app.orch.me, features: { flowStart: true, agentFlag: true } };
  const mine = await app.orch.relayToChannel(1, { body: SHARE, kind: 'handoff', items: [{ n: 1, to: '박디자인', text: 'x', must: true }] });
  assert.equal(mine.by, 'me');
});

test('a decision draft stays private when the account or membership changes while preparing to share it', async t => {
  for (const path of ['room-read', 'relay', 'reply']) {
    const { app, server } = setup(t, { approve: false });
    const orch = app.orch;
    const post = orch.conn.api.bind(orch.conn);
    let writes = 0;
    orch.conn.api = async (method, route, data) => {
      if (method === 'POST') { writes++; return { messages: [] }; }
      if (path === 'reply') {
        orch.epoch++;
        return { message: { id: 21, roomId: 1, kind: 'question', body: 'Which return policy?', bodyRev: 0,
          targetUserId: ME.id, meta: { needsDecision: true } } };
      }
      if (path === 'room-read') { orch.memberships.set(1, { revoked: true }); return { me: { ai: 'none' } }; }
      return post(method, route, data);
    };
    if (path === 'relay') {
      orch.relayToChannel = async () => { orch.epoch++; return { by: 'me', text: SHARE }; };
    }
    const text = path === 'relay' ? `${SHARE}\n${DELIVER}` : SHARE;
    const options = path === 'reply' ? { replyQuestion: { questionId: 21, questionRev: 0 }, confirmDecision: true }
      : { questionTo: PARK.id, needsDecision: true, decisionKind: 'review' };
    await assert.rejects(orch.share(1, text, options));
    assert.equal(writes, 0, path);
    assert.equal(server.messages.length, 0, path);
  }
});
