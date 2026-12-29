// 작업을 갈라 내거나(복사해서 이어 하기) 되감아도 원래와 같은 모습으로 이어지는지. Claude 는 진짜 SDK 가 임시 설정 폴더의 지어낸 기록 파일을 복사해요(AI 는 부르지 않음).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { FakeServer, fakeDisk, sleep, until } from './support/flowHarness.mjs';
import { SoloStore } from '../electron/soloStore.mjs';
import { claudeSessionMessages } from '../electron/ai/claude.mjs';
import { chatMarkdown, exportEntries } from '../electron/exportChat.mjs';
import { localTranscript } from '../electron/exportScope.mjs';
import { forkedMessages, madeRepeats } from '../electron/rewind.mjs';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-branch-')));
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
after(() => rmSync(root, { recursive: true, force: true }));
const { Orchestrator } = await import('../electron/orchestrator.mjs');
const me = { id: 1, name: '윤시험', email: 'me@test.local' };

const fileOf = (cwd, sid) => join(process.env.CLAUDE_CONFIG_DIR, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${sid}.jsonl`);
const lines = (cwd, sid) => (existsSync(fileOf(cwd, sid)) ? readFileSync(fileOf(cwd, sid), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
/** Claude Code 가 적는 것과 같은 줄을 기록 파일 끝에 */
function write(cwd, sid, type, content, extra = {}) {
  mkdirSync(dirname(fileOf(cwd, sid)), { recursive: true });
  const message = type === 'user' ? { role: 'user', content } : { id: `m-${randomUUID()}`, type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content };
  const row = { parentUuid: lines(cwd, sid).findLast((x) => ['user', 'assistant'].includes(x.type))?.uuid || null, isSidechain: false, userType: 'external', cwd, sessionId: sid, version: '2.1.352', type, message, uuid: randomUUID(), timestamp: new Date().toISOString(), ...extra };
  appendFileSync(fileOf(cwd, sid), `${JSON.stringify(row)}\n`);
  return row;
}
const text = (s) => [{ type: 'text', text: s }];

/** 앱 한 번 켜기. dir 를 다시 주면 껐다 켠 것. threads: Codex 대화들(플랫폼의 것이라 다시 켜도 남음) */
function open(t, dir, { threads = new Map(), disk = fakeDisk({ room: {} }) } = {}) {
  const work = join(dir, 'work');
  mkdirSync(work, { recursive: true });
  const store = new SoloStore(join(dir, 'solo-meta'));
  store.setScope('http://test.local', me.id);
  const seen = [], state = { hold: false };
  const stopped = (signal) => new Promise((_, no) => { const end = () => no(Object.assign(new Error('stopped'), { code: 'stopped' })); if (signal.aborted) end(); else signal.addEventListener('abort', end, { once: true }); });
  const claude = async (o) => {
    seen.push(o);
    const sid = o.sessionId || randomUUID();
    o.onSession?.(sid);
    write(o.cwd, sid, 'user', o.prompt, { uuid: o.promptUuid });
    o.onPart?.({ id: 'p1', kind: 'text', text: `쓰다 만 답 ${seen.length}` });
    if (state.hold) await stopped(o.signal).catch((e) => { write(o.cwd, sid, 'user', text('[Request interrupted by user]')); throw e; });
    await sleep(3);
    write(o.cwd, sid, 'assistant', text(`답: ${o.prompt}`));
    return { text: `답: ${o.prompt}`, sessionId: sid, parts: [], blocked: [] };
  };
  const codex = async (o) => {
    seen.push(o);
    const id = o.threadId || randomUUID(), turnId = randomUUID(), now = Date.now() / 1000;
    if (!threads.has(id)) threads.set(id, { cwd: o.cwd, turns: [] });
    const turn = { id: turnId, startedAt: Math.floor(now), status: 'inProgress', items: [{ type: 'userMessage', id: `u-${turnId}`, content: [{ type: 'text', text: o.prompt }] }] };
    threads.get(id).turns.push(turn);
    o.onSession?.(id);
    o.onTurnStarted?.({ threadId: id, turnId });
    o.onTurn?.(turnId);
    o.onPart?.({ id: 'p1', kind: 'text', text: `쓰다 만 답 ${seen.length}` });
    if (state.hold) await stopped(o.signal).catch((e) => { turn.status = 'interrupted'; throw e; });
    turn.status = 'completed';
    turn.items.push({ type: 'agentMessage', id: `a-${turnId}`, text: `답: ${o.prompt}` });
    return { text: `답: ${o.prompt}`, threadId: id, turnId, newThread: !o.threadId, access: { approval: o.aiOptions?.approval || '', sandbox: '', approvalPolicy: '' }, parts: [], blocked: [] };
  };
  const api = {
    listClaude: async () => [], claudeInfo: async () => null, claudeMessages: (id, cwd) => claudeSessionMessages(id, cwd), claudeElsewhere: async () => [],
    listCodex: async () => [], codexThread: async (id) => (threads.has(id) ? { id, cwd: threads.get(id).cwd } : null), codexTurns: async (id) => ({ turns: structuredClone(threads.get(id)?.turns || []), cursor: null }),
  };
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'claude' }], flow: false, title: '주문' });
  const orch = new Orchestrator({
    connection: server.connect(me), deviceId: 'd1', liveDelay: 5, stuckGraceMs: 2000, undoDir: join(dir, 'undo'), askApproval: async () => 'deny',
    deps: {
      store: disk.store, logs: disk.logs, runners: { claude, codex }, ownAccess: { codex: async () => ({}) }, codexOwn: async () => 'auto',
      sessionApi: {
        claudeTitle: async () => '', claudeRename: async () => {}, codexName: async () => {}, codexTurns: api.codexTurns, codexThread: api.codexThread,
        codexFork: async (id) => { const next = randomUUID(); threads.set(next, structuredClone(threads.get(id))); return next; },
        codexRevert: async (id, turn) => { const th = threads.get(id); th.turns = th.turns.slice(0, th.turns.findIndex((x) => x.id === turn)); },
      },
      solo: { store, api, home: dir, confirm: async () => ({ ok: true }) },
    },
  });
  orch.on('error', () => {});
  orch.prefs = () => ({});
  orch.checkConsent = async () => {};
  orch.setUser(me);
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true } });
  t.after(() => orch.stop());
  const x = { orch, solo: orch.solo, store, disk, seen, state, threads, work, dir };
  x.say = async (key, s) => x.solo.chat(await x.solo.prepare(key), s);
  /** 시키고, 글이 보인 뒤 멈춤 */
  x.stop = async (key, s) => {
    state.hold = true;
    const said = x.say(key, s).catch(() => {}), n = seen.length;
    await until(() => seen.length > n && orch.live.parts(key)?.length);
    orch.cancel(key);
    await said;
    state.hold = false;
    await until(() => store.get(key).cuts?.some((c) => c.stopped));
  };
  x.history = async (key) => (await x.solo.history(key)).entries;
  x.again = () => { orch.stop(); return open(t, dir, { threads, disk }); };
  x.mine = (key) => x.solo.log(key).filter((e) => e.type === 'me' && !e.rewound);
  return x;
}
let n = 0;
const place = () => { const dir = join(root, `w${++n}`); mkdirSync(dir); return dir; };
/** 화면에 보이는 것(줄의 번호는 뺌) */
const look = (rows) => rows.map((e) => [e.type, e.text, e.at, !!e.stopped, e.took || 0, (e.parts || []).map((p) => p.text || p.planText || p.title)]);

for (const ai of ['claude', 'codex']) {
  test(`갈라 낸 작업은 원래와 똑같이 보임: 멈춘 차례의 쓰다 만 글, 앱을 끄며 멈춘 백그라운드 작업, 마지막 답의 때(${ai})`, async (t) => {
    for (const last of ['멈춘 차례', '끝난 차례']) {
      let x = open(t, place());
      const key = await x.solo.create(ai, x.work);
      await x.say(key, '하나');
      await x.stop(key, '둘');
      if (last === '끝난 차례') await x.say(key, '셋');
      await sleep(5);
      x.orch.tellStopped(key, [{ title: 'Sleep 300', kind: 'shell' }]);
      x = x.again();
      const before = look(await x.history(key));
      assert.ok(before.some((r) => r[5].includes('쓰다 만 답 2')) && /Sleep 300/.test(before.at(-1)[1]), JSON.stringify(before));
      await sleep(30);
      const next = await x.solo.fork(key);
      assert.deepEqual(look(await x.history(next)), before, last);
      assert.deepEqual(look(await x.history(key)), before, '원래도 그대로');
      // 갈래의 갈래도
      assert.deepEqual(look(await x.history(await x.solo.fork(next))), before, `${last}: 갈래의 갈래`);
      if (ai === 'codex') await sleep(1000 - (Date.now() % 1000)); // Codex 는 차례의 때를 초로 내려 적어요
      // 갈래에서 이어 말하고 다시 켜도 앞은 그대로, 원래에는 없음
      await x.say(next, '갈래에서');
      x = x.again();
      assert.deepEqual(look(await x.history(next)).slice(0, before.length), before);
      assert.deepEqual(look(await x.history(next)).slice(before.length).map((r) => r[1]), ['갈래에서', '답: 갈래에서']);
      assert.deepEqual(look(await x.history(key)), before);
      // 내보내기와 내용 찾기
      const meta = x.store.get(next), rows = await x.history(next);
      const md = chatMarkdown(exportEntries(rows, localTranscript(x.solo.log(next), { ai, sessionId: meta.sessionId, channel: false }), {}), { ai });
      assert.match(md, /쓰다 만 답 2[\s\S]*갈래에서/);
      const found = async (word) => {
        x.solo.content.sync([key, next].map((k) => ({ key: k, ai, id: x.store.get(k).sessionId, cwd: x.work, at: 1 })));
        await until(() => x.solo.content.find('하나').length === 2);
        return x.solo.content.find(word).map((h) => h.key);
      };
      assert.deepEqual([(await found('갈래에서')), (await found('하나')).sort()], [[next], [key, next].sort()], '내용 찾기');
    }
  });

  test(`갈래와 원래는 서로 건드리지 않음: 한쪽을 되감거나 지워도 다른 쪽은 그대로, 갈래에서도 이어서 되감을 수 있음(${ai})`, async (t) => {
    let x = open(t, place());
    const key = await x.solo.create(ai, x.work);
    await x.say(key, '하나');
    await x.stop(key, '둘');
    x.orch.markGuideSession(x.store.get(key).sessionId);
    const next = await x.solo.fork(key);
    assert.equal(x.orch.guideSession(x.store.get(next).sessionId), true, '남의 지침이 있던 세션이라는 표시도 갈래에 이어짐(정함 177)');
    const first = look(await x.history(next));
    for (const s of ['셋', '넷', '다섯']) await x.say(next, s);
    await x.say(key, '원래에서');
    const [three, four, five] = x.mine(next);
    await x.orch.rewind(next, five.id);
    await x.orch.rewind(next, four.id); // 되감은 뒤에 더 앞으로
    assert.deepEqual(x.mine(next).map((e) => e.text), ['셋']);
    await x.orch.rewind(key, x.mine(key).at(-1).id);
    x = x.again();
    assert.deepEqual(look(await x.history(next)).slice(0, first.length), first);
    assert.deepEqual(look(await x.history(next)).slice(first.length).map((r) => r[1]), ['셋', '답: 셋'], three.text);
    assert.deepEqual(look(await x.history(key)), first, '원래: 되감은 말만 빠짐');
    x.store.forget(ai, x.store.get(key).sessionId);
    assert.deepEqual(look(await x.history(next)).slice(0, first.length), first, '원래를 지운 뒤');
  });
}

test('되감은 Claude 작업: 다시 켠 뒤에도 앞 차례의 쓰다 만 글과 때가 그대로이고, 이번 실행 앞의 대화가 빠지지 않음', async (t) => {
  let x = open(t, place());
  const key = await x.solo.create('claude', x.work);
  await x.stop(key, '하나');
  await x.say(key, '둘');
  x = x.again();
  const before = look(await x.history(key));
  await sleep(5);
  await x.say(key, '셋');
  await sleep(5);
  await x.orch.rewind(key, x.mine(key)[0].id);
  assert.deepEqual(look(await x.history(key)), before, '이번 실행에서 처음 한 말을 되감은 뒤');
  await x.say(key, '넷');
  x = x.again();
  assert.deepEqual(look(await x.history(key)).slice(0, before.length), before, '다시 켠 뒤');
  assert.deepEqual(look(await x.history(key)).slice(before.length).map((r) => r[1]), ['넷', '답: 넷']);
});

test('되감은 Claude 작업을 채널로 가져오거나 내보내도 되감기 앞에 나눈 말이 빠지지 않음', async (t) => {
  const x = open(t, place());
  const key = await x.solo.create('claude', x.work);
  for (const s of ['하나', '둘', '셋']) await x.say(key, s);
  await x.orch.rewind(key, x.mine(key)[2].id);
  const said = (rows) => rows.filter((e) => ['me', 'ai'].includes(e.type)).map((e) => e.text);
  assert.deepEqual(said(await x.solo.adoptHistory(key)), ['하나', '답: 하나', '둘', '답: 둘']);
  assert.deepEqual(said(localTranscript(x.solo.log(key), { ai: 'claude', sessionId: x.store.get(key).sessionId, channel: false })), ['하나', '답: 하나', '둘', '답: 둘']);
});

test('채널로 가져온 작업에도 멈춘 백그라운드 작업의 줄이 그 자리에 있고, 그 줄에는 다시 하기가 없음', async (t) => {
  let x = open(t, place());
  const key = await x.solo.create('claude', x.work);
  await x.say(key, '하나');
  x.orch.tellStopped(key, [{ title: 'Sleep 1', kind: 'shell' }]);
  x = x.again();
  await sleep(5);
  await x.say(key, '둘');
  await sleep(5);
  x.orch.tellStopped(key, [{ title: 'Sleep 2', kind: 'shell' }]); // 이번 실행에서
  const entries = await x.solo.adoptHistory(key), names = (rows) => rows.map((e) => e.text.replace(/^.*(Sleep \d).*$/, '$1'));
  assert.deepEqual(names(entries), ['하나', '답: 하나', 'Sleep 1', '둘', '답: 둘', 'Sleep 2']);
  x.disk.store.setRoom(1, { folder: x.work });
  x.orch.adoptSession(1, { ai: 'claude', sessionId: x.store.get(key).sessionId, folder: x.work, entries });
  const rows = x.disk.logs.readLog(1).filter((e) => e.adopted);
  assert.deepEqual(names(rows), names(entries));
  assert.deepEqual(rows.filter((e) => e.type === 'error').map((e) => [e.stopped, e.userEntryId]), [[true, undefined], [true, undefined]]);
});

for (const ai of ['claude', 'codex']) {
  test(`채널로 가져갔다가 떠난 작업: 채널에서 나눈 말, 쓰다 만 글, 멈춘 백그라운드 작업이 에이전트 화면에도 있음(${ai})`, async (t) => {
    let x = open(t, place());
    const key = await x.solo.create(ai, x.work);
    await x.say(key, '하나');
    const sid = x.store.get(key).sessionId;
    x.disk.store.setRoom(1, { folder: x.work, workspaceAi: ai });
    x.orch.workspaceAi = () => ai;
    x.orch.adoptSession(1, { ai, sessionId: sid, folder: x.work, entries: await x.solo.adoptHistory(key) });
    await sleep(ai === 'codex' ? 1000 - (Date.now() % 1000) : 5);
    x.state.hold = true;
    const said = x.orch.chat(1, '채널에서').catch(() => {});
    await until(() => x.orch.live.parts(1)?.length);
    x.orch.cancel(1);
    await said;
    x.state.hold = false;
    await until(() => x.disk.logs.readLog(1).some((e) => e.type === 'error' && e.parts?.length));
    await sleep(5);
    x.orch.tellStopped(1, [{ title: 'Sleep 9', kind: 'shell' }]);
    x.orch.newSession(1, ai);
    const seen = async () => [...await x.history(key), ...x.solo.log(key)].map((e) => [e.type, e.text, ...(e.parts || []).map((p) => p.text)]);
    await until(() => x.store.get(key).stops?.length);
    const all = [['me', '하나'], ['ai', '답: 하나'], ['me', '채널에서'], ['error', '작업을 멈췄어요.', '쓰다 만 답 2'], ['error', '‘Sleep 9’ 멈춤']];
    assert.deepEqual((await seen()).map((r) => r.map((s) => (/채널에서$/.test(s) ? '채널에서' : s))), all);
    x = x.again();
    assert.deepEqual((await seen()).map((r) => r.map((s) => (/채널에서$/.test(s) ? '채널에서' : s))), all, '다시 켠 뒤');
  });
}

test('채널의 Claude 작업도 되감은 뒤에 더 앞의 말로 되감을 수 있음', async (t) => {
  const x = open(t, place()), logs = x.disk.logs;
  const cwd = x.work, sid = randomUUID();
  x.disk.store.setRoom(1, { folder: cwd, claudeSessionId: sid });
  const mine = [];
  for (const s of ['하나', '둘', '셋']) {
    const asked = write(cwd, sid, 'user', s), m = logs.appendLog(1, { type: 'me', text: s, transcript: { ai: 'claude', sid, ref: asked.uuid } });
    write(cwd, sid, 'assistant', text(`답: ${s}`));
    logs.appendLog(1, { type: 'ai', text: `답: ${s}`, rewind: { ai: 'claude', sid, ref: asked.uuid, me: m.id } });
    mine.push(m);
  }
  x.orch.markGuideSession(sid);
  await x.orch.rewind(1, mine[2].id);
  const next = x.disk.store.room(1).claudeSessionId;
  assert.notEqual(next, sid);
  assert.equal(x.orch.guideSession(next), true, '남의 지침이 있던 세션이라는 표시도 새 번호로 이어짐(정함 177)');
  assert.deepEqual([...new Set(logs.readLog(1).filter((e) => !e.rewound && (e.rewind || e.transcript)).map((e) => (e.rewind || e.transcript).sid))], [next]);
  assert.deepEqual([...new Set(logs.readLog(1).filter((e) => e.rewound && e.rewind).map((e) => e.rewind.sid))], [sid], '없앤 말은 옛 대화의 것');
  await x.orch.rewind(1, mine[1].id);
  assert.deepEqual((await claudeSessionMessages(x.disk.store.room(1).claudeSessionId, cwd)).map((m) => m.message.content[0]?.text || m.message.content), ['하나', '답: 하나']);
});

/** 되풀이를 만든 차례(Claude Code 가 적는 모양) */
function repeat(cwd, sid, id, prompt, { once = false } = {}) {
  const tool = `toolu_${id}`;
  write(cwd, sid, 'assistant', [{ type: 'tool_use', id: tool, name: 'CronCreate', input: { cron: '*/5 * * * *', prompt, recurring: !once } }]);
  write(cwd, sid, 'user', [{ type: 'tool_result', tool_use_id: tool, content: once ? `Scheduled one-shot task ${id} (Today at 5pm). It will fire once then auto-delete.` : `Scheduled recurring job ${id} (Every 5 minutes). Auto-expires after 7 days. Use CronDelete to cancel sooner.` }]);
}

test('되풀이는 원래 작업에서만: 갈래에서는 남은 것도 멈춘 것도 돌지 않고, 되감은 작업에서는 멈춘 것만 돌지 않음', async (t) => {
  const x = open(t, place());
  const key = await x.solo.create('claude', x.work);
  await x.say(key, '하나');
  const sid = x.store.get(key).sessionId;
  repeat(x.work, sid, 'aa11bb22', '배포를 확인해');
  repeat(x.work, sid, 'cc33dd44', '로그를 봐 줘', { once: true });
  x.store.setStoppedRepeats(sid, [{ id: 'ee55ff66', prompt: '멈춘 일' }]);
  const ids = (s) => x.store.stoppedRepeats(s).map((c) => c.id).sort();
  const next = await x.solo.fork(key);
  assert.deepEqual(ids(x.store.get(next).sessionId), ['aa11bb22', 'cc33dd44', 'ee55ff66']);
  assert.equal(x.store.stoppedRepeats(x.store.get(next).sessionId).find((c) => c.id === 'aa11bb22').prompt, '배포를 확인해');
  assert.deepEqual(ids(sid), ['ee55ff66'], '원래는 그대로 돎');
  await x.say(key, '둘');
  await x.orch.rewind(key, x.mine(key).at(-1).id);
  assert.notEqual(x.store.get(key).sessionId, sid);
  assert.deepEqual(ids(x.store.get(key).sessionId), ['ee55ff66']);
});

test('되풀이 알아보기: 구조로 온 결과의 번호가 먼저이고, 없으면 글에서. Claude Code 의 문구가 달라져도 번호로 알아보며, 만들지 못한 것과 지운 것은 뺌', async (t) => {
  const x = open(t, place()), key = await x.solo.create('claude', x.work);
  await x.say(key, '하나');
  const sid = x.store.get(key).sessionId;
  const made = (n, prompt, content, more, result = {}) => {
    write(x.work, sid, 'assistant', [{ type: 'tool_use', id: `toolu_${n}`, name: 'CronCreate', input: { cron: '0 9 * * *', prompt } }]);
    write(x.work, sid, 'user', [{ type: 'tool_result', tool_use_id: `toolu_${n}`, content, ...result }], more);
  };
  made(1, '구조', '만들었어요', { toolUseResult: { id: 'night1', humanSchedule: 'Every day', recurring: true } });
  made(2, '새 문구', [{ type: 'text', text: 'Created a recurring task with id aa11bb22, every day.' }]);
  made(3, '못 만듦', 'Too many jobs: aa11bb33', {}, { is_error: true });
  made(4, '지움', 'Scheduled recurring job aa11bb44 (Every day).');
  write(x.work, sid, 'assistant', [{ type: 'tool_use', id: 'toolu_5', name: 'CronDelete', input: { id: 'aa11bb44' } }]);
  assert.deepEqual(madeRepeats(lines(x.work, sid)), [{ id: 'night1', prompt: '구조' }, { id: 'aa11bb22', prompt: '새 문구' }]);
  // 앱이 읽는 길(진짜 SDK)로는 구조로 온 결과가 빠질 수 있어 글로도 알아봐요
  const next = await x.solo.fork(key);
  assert.ok(x.store.stoppedRepeats(x.store.get(next).sessionId).some((c) => c.id === 'aa11bb22' && c.prompt === '새 문구'));
});

test('보조 에이전트의 상세는 갈래와 되감은 작업에서도 열리고, 원래를 지우면 맡긴 글과 결과는 남음', async (t) => {
  let x = open(t, place());
  const key = await x.solo.create('claude', x.work);
  await x.say(key, '하나');
  const sid = x.store.get(key).sessionId, tool = 'toolu_agent1';
  write(x.work, sid, 'assistant', [{ type: 'tool_use', id: tool, name: 'Agent', input: { description: '조사', prompt: '느린 까닭을 찾아' } }]);
  write(x.work, sid, 'user', [{ type: 'tool_result', tool_use_id: tool, content: text('인덱스가 없어요') }]);
  const sub = join(dirname(fileOf(x.work, sid)), sid, 'subagents');
  mkdirSync(sub, { recursive: true });
  writeFileSync(join(sub, 'agent-ab12.meta.json'), JSON.stringify({ toolUseId: tool, agentType: 'Explore' }));
  writeFileSync(join(sub, 'agent-ab12.jsonl'), [['user', '느린 까닭을 찾아'], ['assistant', text('표를 훑는 중')]].map(([type, content]) => JSON.stringify({ type, uuid: randomUUID(), isSidechain: true, agentId: 'ab12', sessionId: sid, timestamp: new Date().toISOString(), message: { role: type, content } })).join('\n') + '\n');
  const next = await x.solo.fork(key);
  await x.say(key, '둘');
  await x.orch.rewind(key, x.mine(key).at(-1).id);
  x = x.again();
  for (const k of [next, key]) {
    const log = await x.orch.agentLog(k, { toolUseId: tool });
    assert.deepEqual([log.source, JSON.stringify(log).includes('표를 훑는 중')], ['claude', true], k);
  }
  rmSync(join(dirname(fileOf(x.work, sid)), sid), { recursive: true });
  x = x.again();
  await x.history(next);
  const left = await x.orch.agentLog(next, { toolUseId: tool });
  assert.deepEqual([left.source, left.prompt, left.result], ['none', '느린 까닭을 찾아', '인덱스가 없어요']);
});

test('갈라 낸 Codex 작업은 마지막으로 넘긴 승인 방식도 이어받아, 다른 앱의 작업으로 보지 않음', async (t) => {
  const x = open(t, place());
  const key = await x.solo.create('codex', x.work);
  await x.solo.keepOptions(key, { approval: 'read-only' });
  await x.say(key, '하나');
  const next = await x.solo.fork(key);
  await x.say(next, '갈래');
  assert.deepEqual([x.seen.at(-1).threadAccess, x.seen.at(-1).aiOptions.approval], [{ approval: 'read-only', sandbox: '', approvalPolicy: '' }, 'read-only']);
});

test('복사한 말 짝짓기: 순서·종류·때가 맞을 때만, 때가 달라진 마지막 말만 원래 때를 적음', () => {
  const m = (uuid, type, timestamp) => ({ uuid, type, timestamp });
  const a = [m('1', 'user', 'a'), m('2', 'assistant', 'b'), m('3', 'user', 'c'), m('4', 'assistant', 'd')];
  const b = [m('x', 'user', 'a'), m('y', 'assistant', 'b'), m('z', 'user', 'now')];
  assert.deepEqual(forkedMessages(a, b), { ids: new Map([['1', 'x'], ['2', 'y'], ['3', 'z']]), times: { z: 'c' } });
  assert.deepEqual(forkedMessages(a, b, { 2: 'B' }).times, { y: 'B', z: 'c' }, '앞서 복사하며 달라진 때도 이어받음');
  assert.deepEqual(forkedMessages(a, [b[0], b[2]]).ids.size, 0, '종류가 다르면 모름');
  assert.deepEqual(forkedMessages(a, [m('x', 'user', 'zz'), b[1], b[2]]).ids.size, 0, '가운데 때가 다르면 모름');
  assert.deepEqual(forkedMessages(a, [...b, m('w', 'assistant', 'd'), m('v', 'user', 'e')]).ids.size, 0, '원래보다 길면 모름');
});

for (const ai of ['claude', 'codex']) {
  test(`채널에서 한 말은 홈에서도 사람이 쓴 글만 보임: 떠난 바로 뒤, 앱을 다시 켠 뒤, 갈라 낸 작업(${ai})`, async (t) => {
    let x = open(t, place());
    x.disk.store.setRoom(1, { folder: x.work });
    x.orch.workspaceAi = () => ai;
    const key = await x.solo.create(ai, x.work);
    await x.say(key, '홈 하나');
    await sleep(1100); // Codex 는 차례의 때를 초로 적어요
    const { cwd, name, sessionId } = await x.solo.adoptCheck(key, ai, false);
    x.orch.adoptSession(1, { ai, sessionId, name, entries: [], folder: cwd, own: '' });
    await x.orch.chat(1, '채널 하나\n둘째 줄');
    assert.match(x.seen.at(-1).prompt, /<room_info_[a-f\d]{12}>/);
    x.orch.newSession(1, ai);
    const said = async (k = key) => [...await x.history(k), ...x.solo.log(k)].filter((e) => e.type === 'me').map((e) => e.text);
    await until(async () => (await said()).length === 2);
    assert.deepEqual(await said(), ['홈 하나', '채널 하나\n둘째 줄']);
    x = x.again();
    assert.deepEqual(await said(), ['홈 하나', '채널 하나\n둘째 줄']);
    assert.deepEqual(await said(await x.solo.fork(key)), ['홈 하나', '채널 하나\n둘째 줄']);
  });
}
