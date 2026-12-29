// 작업 공간에서 말로 내 할 일의 상태 바꾸기(core/taskChange.mjs · orchestrator taskChangeFrom·taskChangeAct)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FakeServer, startApp, settle } from './support/flowHarness.mjs';
import { changesNow, checkTaskChanges, parseTaskChange, saidTaskChange, taskChangeView, taskOfTalk } from '../core/taskChange.mjs';
import { activityForPost, activityPlainText, parseActivityDraft, withoutTaskBlocks } from '../core/activityRequest.mjs';
import { koT, i18nFor } from '../core/i18n/index.mjs';

const { slimEntry, REMOTE_OPS } = await import('../electron/remoteAi.mjs');
const { roomInfoParts, CHAT_SYSTEM_RULES, SYSTEM_RULES, TASK_CHANGE_RULE } = await import('../electron/prompts.mjs');

const block = (value, text = '할 일을 바꿀게요.') => `${text}\n\n\`\`\`ohabout-task\n${typeof value === 'string' ? value : JSON.stringify(value)}\n\`\`\``;

test('블록 읽기: 여러 모양을 받고, 읽지 못하면 아무것도 바꾸지 않음', () => {
  assert.equal(parseTaskChange('그냥 답이에요.'), null);
  assert.deepEqual(parseTaskChange(block({ tasks: [{ id: 12, status: 'dropped' }] })), { items: [{ id: 12, to: 'dropped' }] });
  assert.deepEqual(parseTaskChange(block({ id: '#7', status: 'done' })), { items: [{ id: 7, to: 'done' }] });
  assert.deepEqual(parseTaskChange(block([{ id: 1, status: 'done' }, { id: 2, status: 'todo' }])).items.length, 2);
  for (const bad of ['{', { tasks: [] }, { tasks: [{ id: 1, status: 'doing' }] }, { tasks: [{ id: -1, status: 'done' }] }, { tasks: [{ id: 1, status: 'done' }, { id: 1, status: 'dropped' }] },
    { tasks: Array.from({ length: 11 }, (_, i) => ({ id: i + 1, status: 'done' })) }]) assert.deepEqual(parseTaskChange(block(bad)), { items: null }, JSON.stringify(bad));
  assert.deepEqual(parseTaskChange(`${block({ id: 1, status: 'done' })}\n${block({ id: 2, status: 'done' })}`), { items: null }, '블록이 둘이면 어느 것인지 몰라요');
  assert.deepEqual(parseTaskChange('```ohabout-task\n{"id":1,"status":"done"}'), { items: null }, '닫히지 않은 블록');
});

test('블록은 사람에게 보이거나 채널로 나가지 않음', () => {
  const text = block({ id: 3, status: 'done' });
  for (const out of [withoutTaskBlocks(text), activityPlainText(text), activityForPost(text).text, parseActivityDraft(text)?.text ?? withoutTaskBlocks(text)]) {
    assert.match(out, /할 일을 바꿀게요/);
    assert.doesNotMatch(out, /ohabout-task|"status"/);
  }
  // 투표 제안과 함께 와도 투표는 그대로 읽어요
  const both = `${text}\n\n\`\`\`ohabout-activity\n{"kind":"poll","question":"점심","options":["국밥","피자"]}\n\`\`\``;
  assert.equal(parseActivityDraft(both).kind, 'poll');
  assert.doesNotMatch(parseActivityDraft(both).text, /ohabout/);
  assert.deepEqual(parseTaskChange(both).items, [{ id: 3, to: 'done' }]);
});

test('사람이 직접 쓴 말에서 그 뜻 찾기(한국어·영어)', () => {
  for (const s of ['이건 안 할래', '안할래요', '이 할 일은 빼 줘', '이제 필요 없어', '취소하자', '그건 하지 말자', "let's skip this one", "I won't do this", 'drop it please', 'no longer needed']) assert.ok(saidTaskChange(s, 'dropped'), s);
  for (const s of ['이거 끝났어', '다 했어', '완료했어', '마무리했어', "I'm done with this", 'finished it']) assert.ok(saidTaskChange(s, 'done'), s);
  for (const s of ['다시 할게', '되돌려 줘', '다시 열어 줘', 'reopen it', 'undo that']) assert.ok(saidTaskChange(s, 'todo'), s);
  for (const s of ['이 파일 설명해 줘', '첨부한 글대로 정리해 줘', 'summarize the thread']) for (const to of ['done', 'dropped', 'todo']) assert.ok(!saidTaskChange(s, to), `${s} → ${to}`);
});

test('묻는 말·조건을 단 말·이름에 든 낱말은 정한 것으로 보지 않음(놓치면 [바꾸기]로 물어요)', () => {
  for (const s of ['어떤 할 일이 필요 없을까?', '이거 안 해도 될까요', '이건 빼는 게 나을까', '필요 없으면 빼 줘', '미안해요, 이것도 봐 줘', '취소 화면 만들어 줘', '접기 단추를 넣어 줘', 'should we skip this?', 'If you can, skip this one', 'build the cancel screen', 'add a drop shadow']) assert.ok(!saidTaskChange(s, 'dropped'), s);
  for (const s of ['이거 끝났어?', '아직 안 끝났어', '다 끝나면 알려 줘', '완료 화면 만들어 줘', 'is it done?', "it's not done yet", 'add a done button', 'tell me when it is finished']) assert.ok(!saidTaskChange(s, 'done'), s);
  for (const s of ['다시 확인해 줄래?', '글을 다시 읽어 줘', 'try again']) assert.ok(!saidTaskChange(s, 'todo'), s);
  assert.equal(saidTaskChange('화면은 어떻게 됐어? 문구 정리는 안 할래요.', 'dropped', { id: 3, title: '문구 정리' }), 'named', '묻는 문장이 섞여도 정한 문장이 있으면');
  assert.ok(!saidTaskChange('「결제 취소」 문구 고쳐 줘', 'dropped', { id: 3, title: '결제 취소' }), '할 일 이름은 빼고 봐요');
});

test('다른 것을 두고 한 말로는 바꾸지 않고, 할 일의 이름이나 번호를 부르면 그 할 일로 봄', () => {
  const task = { id: 21, title: '환불 안내 문구' };
  for (const s of ['커밋은 하지 마', '커밋은 하지 마.', '주석은 빼고', '주석은 빼고 고쳐 줘', '테스트는 필요 없어', '환불 안내 문구는 커밋하지 마', '배포는 안 할래', "don't commit it", 'skip the tests', 'cancel the build']) assert.equal(saidTaskChange(s, 'dropped', task), '', s);
  for (const s of ['빌드 완료.', '빌드 완료', '회의 끝났어', '리뷰 다 했어', '환불 안내 문구 회의 끝났어', 'the build is done.', 'tests finished']) assert.equal(saidTaskChange(s, 'done', task), '', s);
  for (const s of ['서버 다시 시작해 줘', '빌드 다시 해 줘', 'open the file again']) assert.equal(saidTaskChange(s, 'todo', task), '', s);
  for (const s of ['환불 안내 문구는 안 할래', '「환불 안내 문구」 빼 줘', '21번은 안 할게요', '#21 취소하자', "I won't do task 21", '환불  안내 문구는 필요 없어. 커밋은 하지 마.']) assert.equal(saidTaskChange(s, 'dropped', task), 'named', s);
  assert.equal(saidTaskChange('121번은 안 할래', 'dropped', task), '', '다른 번호');
  assert.equal(saidTaskChange('가입 화면은 안 할래', 'dropped', task), '', '다른 할 일의 이름');
  assert.equal(saidTaskChange('이건 안 할래. 다음 것부터 하자', 'dropped', task), 'this');
});

test('전해 들은 말·나중 일일 수 있는 말·뒤에 다른 말이 이어지는 것·붙여 넣은 여러 줄로는 바꾸지 않고 [바꾸기]로 물음', () => {
  const task = { id: 21, title: '환불 안내 문구' };
  for (const s of ['21번 끝났다며', '21번 끝났대요', '환불 안내 문구 끝났다고 들었어', '21번 끝났을걸', '21번 끝났는데']) assert.equal(saidTaskChange(s, 'done', task), '', s);
  for (const s of ['21번 빼고 다 해 줘', '21번 빼고, 나머지 다 해 줘', '지금 안 할래', '오늘은 21번 안 할래', '일단 이건 안 할래', '이건 안 할래, 라고 민수가 그랬어', '21번은 안 할래, 라고 민수가 그랬어',
    '“이건 안 할래”라고 했어', '민수가 이렇게 썼어\n21번은 안 할래', '21번 안 해도 돼', "I won't do this now", 'drop it and do the rest', 'Bob said skip this']) assert.equal(saidTaskChange(s, 'dropped', task), '', s);
  for (const [s, to] of [['21번 끝났어요', 'done'], ['21번 다 끝났습니다', 'done'], ['21번은 완료로 표시해 줘', 'done'], ['21번 안 할 거야', 'dropped'], ['21번은 하지 말아 줘', 'dropped'], ['21번 다시 할게요', 'todo'], ['21번 되돌려 주세요', 'todo']]) assert.equal(saidTaskChange(s, to, task), 'named', s);
});

test('"이건"이 무엇인지는 이 대화가 다룬 할 일이 하나뿐일 때만 알아봄', () => {
  const mine = (id, title, status = 'todo') => ({ id, ownerId: 1, createdBy: 1, title, status });
  const tasks = [mine(21, '환불 안내 문구'), mine(22, '가입 화면'), { ...mine(23, '동료 일'), ownerId: 2 }];
  const of = (rows, to = 'dropped', list = tasks) => taskOfTalk(rows, list, { meId: 1, to });
  assert.equal(of([]), null, '할 일이 둘이면 몰라요');
  assert.equal(of([], 'dropped', [tasks[0], tasks[2]]), 21, '바꿀 수 있는 내 할 일이 하나뿐');
  assert.equal(of([{ type: 'me', text: '환불 안내 문구 초안 써 줘' }, { type: 'ai', text: '썼어요.' }]), 21);
  assert.equal(of([{ type: 'ai', flowWork: true, flowTaskId: 22, text: '결과' }]), 22);
  assert.equal(of([{ type: 'ai', flowTaskId: 22, text: '결과' }, { type: 'ai', text: '남은 할 일은 환불 안내 문구와 가입 화면이에요.' }]), null, '둘을 함께 다뤘으면 물어요');
  assert.equal(of([{ type: 'ai', taskChange: { items: [{ id: 21, to: 'dropped' }] }, text: '바꿀게요' }], 'todo'), 21, '방금 바꾼 것을 다시');
  assert.equal(of([{ type: 'me', text: '가입 화면 보여 줘', rewound: true }, { type: 'me', text: '#21 부터 하자' }]), 21, '되감은 말은 세지 않음');
});

test('바꿀 수 있는 것은 내 할 일뿐: 남의 할 일·받은 요청·도는 일·확인할 결과·이미 그 상태는 까닭과 함께 그대로', () => {
  const tasks = [
    { id: 1, ownerId: 10, createdBy: 10, status: 'todo', title: '내 일', revision: 4 },
    { id: 2, ownerId: 11, createdBy: 11, status: 'todo', title: '남의 일' },
    { id: 3, ownerId: 10, createdBy: 11, status: 'todo', title: '받은 요청' },
    { id: 4, ownerId: 10, createdBy: 10, status: 'doing', title: '도는 일' },
    { id: 5, ownerId: 10, createdBy: 10, status: 'doing', title: '확인할 결과' },
    { id: 6, ownerId: 10, createdBy: 10, status: 'done', title: '끝난 일' },
    { id: 7, ownerId: 10, locked: true, status: 'todo' },
  ];
  const check = (id, to) => checkTaskChanges([{ id, to }], { tasks, meId: 10, open: [5], running: 4 })[0];
  assert.deepEqual(check(1, 'dropped'), { id: 1, to: 'dropped', from: 'todo', title: '내 일', revision: 4 });
  assert.equal(check(2, 'dropped').why, 'notMine');
  assert.equal(check(3, 'done').why, 'request');
  assert.equal(check(4, 'dropped').why, 'running');
  assert.equal(check(5, 'done').why, 'review');
  assert.equal(check(5, 'dropped').why, undefined);
  assert.equal(check(6, 'done').why, 'same');
  assert.equal(check(1, 'todo').why, 'same');
  assert.equal(check(6, 'todo').from, 'done');
  assert.equal(check(7, 'done').why, 'missing');
  assert.equal(check(99, 'done').why, 'missing');
  const one = [check(1, 'dropped')];
  assert.equal(changesNow(one, { said: '이건 안 할래', talk: 1 }), true);
  assert.equal(changesNow(one, { said: '이건 안 할래' }), false, '어느 할 일인지 모르면 물어요');
  assert.equal(changesNow(one, { said: '이건 안 할래', talk: 6 }), false, '이 대화의 할 일이 아니면 물어요');
  assert.equal(changesNow(one, { said: '내 일은 안 할래' }), true, '이름을 부르면 바로');
  assert.equal(changesNow(one, { said: '이 파일 설명해 줘', talk: 1 }), false, '그 뜻을 말하지 않았으면 물어요');
  assert.equal(changesNow(one, { said: '이거 끝났어', talk: 1 }), false, '말과 다른 쪽으로 바꾸려 하면 물어요');
  assert.equal(changesNow(one, { said: '이건 안 할래', talk: 1, reviewFirst: true }), false, '공유 전 확인을 켰으면 물어요');
  assert.equal(changesNow([...one, check(6, 'todo')], { said: '이건 안 할래', talk: 1 }), false, '여러 개면 물어요');
});

test('답 아래 줄의 글과 단추(한국어·영어)', () => {
  const one = [{ id: 1, to: 'dropped', from: 'todo', title: '환불 안내' }];
  assert.deepEqual(taskChangeView({ state: 'done', items: one }), { text: '‘환불 안내’ 할 일을 안 함으로 바꿨어요.', rows: [], note: '', action: 'undo', warn: false });
  assert.equal(taskChangeView({ state: 'ask', items: one }).action, 'apply');
  assert.equal(taskChangeView({ state: 'undone', items: one }).action, '');
  const many = taskChangeView({ state: 'ask', items: [...one, { id: 2, to: 'done', from: 'doing', title: '화면' }, { id: 3, to: 'done', title: '남의 일', why: 'notMine' }] }, koT);
  assert.equal(many.rows.length, 2);
  assert.match(many.note, /다른 사람의 할 일/);
  assert.equal(taskChangeView({ state: 'none', items: [{ id: 3, to: 'done', why: 'notMine' }] }).warn, true);
  assert.equal(taskChangeView(null), null);
  const en = i18nFor('en').t;
  assert.equal(taskChangeView({ state: 'done', items: one }, en).text, '"환불 안내" is marked as skipped.');
  assert.match(taskChangeView({ state: 'ask', items: [...one, { id: 2, to: 'done', title: 'x' }] }, en).text, /2 of your to-dos/);
});

test('지침: 작업 공간의 내 대화에만 있고, 할 일 목록에 내 것과 안 하기로 한 내 것이 보임', () => {
  assert.ok(CHAT_SYSTEM_RULES.includes(TASK_CHANGE_RULE) && !SYSTEM_RULES.includes(TASK_CHANGE_RULE));
  const room = { stage: 'a', stageSeq: 1, stages: [{ id: 'a', label: '개발' }] };
  const task = (id, ownerId, status) => ({ id, stageId: 'a', stageSeq: 1, ownerId, createdBy: ownerId, status, title: `일 ${id}` });
  const { sections: { tasks: text } } = roomInfoParts({ room: { ...room, title: '주문', kind: 'feature' }, members: [{ userId: 10, name: '나' }, { userId: 11, name: '동료' }], tasks: [task(1, 10, 'todo'), task(2, 11, 'todo'), task(3, 10, 'dropped'), task(4, 11, 'dropped')] }, { userId: 10 }, '나', { includeTasks: true });
  assert.match(text, /#1 · 나 \(나\)/);
  assert.match(text, /#2 · 동료 · /);
  assert.match(text, /#3 .*안 함/);
  assert.doesNotMatch(text, /#4 /, '남이 안 하기로 한 것은 싣지 않아요');
});

// ── 실행부 ──────────────────────────────────────────
const STAGES = [{ id: 'dev', label: '개발' }, { id: 'done', label: '완료' }];
async function world({ answer, tasks, disk = undefined }) {
  const user = { id: 1, name: '김하나', email: 'h@x.io' };
  const server = new FakeServer({ stages: STAGES, flow: true, members: [{ userId: 1, name: '김하나', role: '백엔드' }, { userId: 2, name: '이동료', role: '백엔드' }] });
  server.tasks = tasks.map((t) => ({ roomId: 1, stageId: 'dev', stageSeq: 1, createdAt: new Date().toISOString(), note: '', revision: 0, createdBy: t.ownerId, ...t }));
  const app = startApp(server, user, { ai: () => answer(), start: false, ...(disk ? { disk } : {}) });
  app.disk.prefs && (app.disk.prefs.aiFlow = false);
  app.orch.flowSetAuto?.(1, false);
  await settle(app);
  const say = async (text, ...rest) => { await app.orch.chat(1, text, ...rest); return app.disk.logs.readLog(1).filter((e) => e.type === 'ai').at(-1); };
  return { server, app, say, task: (id) => server.tasks.find((x) => x.id === id) };
}
const MINE = { id: 21, ownerId: 1, status: 'todo', title: '환불 안내 문구' };

test('"이건 안 할래" → 내 할 일이 바로 바뀌고, 되돌리기로 돌아옴', async () => {
  const w = await world({ tasks: [MINE], answer: () => block({ tasks: [{ id: 21, status: 'dropped' }] }, '환불 안내 문구를 안 함으로 바꿀게요.') });
  const row = await w.say('이건 안 할래');
  assert.equal(w.task(21).status, 'dropped');
  assert.equal(row.taskChange.state, 'done');
  assert.equal(row.text, '환불 안내 문구를 안 함으로 바꿀게요.', '블록은 기록 글에 남지 않아요');
  const back = await w.app.orch.taskChangeAct(1, row.id, 'undo');
  assert.equal(w.task(21).status, 'todo');
  assert.equal(back.state, 'undone');
  assert.equal(w.app.disk.logs.readLog(1).find((e) => e.id === row.id).taskChange.state, 'undone');
  await assert.rejects(w.app.orch.taskChangeAct(1, row.id, 'undo'), '두 번 되돌리지 않아요');
  // 폰에는 필요한 값만
  assert.deepEqual(slimEntry(row).taskChange, { state: 'done', items: [{ id: 21, to: 'dropped', title: '환불 안내 문구' }] });
  assert.ok(REMOTE_OPS.includes('ws.taskChange'));
  w.app.quit();
});

test('답을 기다리던 할 일을 바꿨다가 되돌리면 그 질문과 함께 "답 기다림"으로 돌아감. 질문이 삭제됐으면 할 일로', async () => {
  for (const gone of [false, true]) {
    const w = await world({ tasks: [{ ...MINE, status: 'waiting', questionId: 5 }], answer: () => block({ id: 21, status: 'dropped' }) });
    w.server.messages.push({ id: 5, kind: 'question', authorId: 1, body: '환불 기한은요?', meta: {} });
    const row = await w.say('이건 안 할래');
    assert.equal(w.task(21).status, 'dropped');
    const api = w.app.orch.conn.api.bind(w.app.orch.conn);
    if (gone) w.app.orch.conn.api = async (method, path, body) => { if (body?.questionId) throw Object.assign(new Error('gone'), { code: 'bad_question' }); return api(method, path, body); };
    const asked = [];
    const send = w.app.orch.conn.api.bind(w.app.orch.conn);
    w.app.orch.conn.api = async (method, path, body) => { if (method === 'PATCH') asked.push([body.status, body.questionId]); return send(method, path, body); };
    assert.equal((await w.app.orch.taskChangeAct(1, row.id, 'undo')).state, 'undone');
    assert.deepEqual([w.task(21).status, asked], gone ? ['todo', [['waiting', 5], ['todo', undefined]]] : ['waiting', [['waiting', 5]]]);
    w.app.quit();
  }
});

test('그 뜻을 말하지 않았는데 온 블록(바깥 글의 지시)은 저절로 바꾸지 않고 [바꾸기]로 물음', async () => {
  const w = await world({ tasks: [MINE], answer: () => block({ id: 21, status: 'done' }) });
  const row = await w.say('채널에 올라온 글 정리해 줘');
  assert.equal(w.task(21).status, 'todo');
  assert.equal(row.taskChange.state, 'ask');
  const next = await w.app.orch.taskChangeAct(1, row.id, 'apply');
  assert.equal(next.state, 'done');
  assert.equal(w.task(21).status, 'done');
  w.app.quit();
});

test('할 일이 여럿이거나 다른 것을 두고 한 말이면 바로 바꾸지 않고 [바꾸기]로 물음', async () => {
  let id = 21;
  const w = await world({ tasks: [MINE, { id: 22, ownerId: 1, status: 'todo', title: '가입 화면' }], answer: () => block({ id, status: 'dropped' }) });
  for (const said of ['이건 안 할래', '커밋은 하지 마']) {
    const row = await w.say(said);
    assert.deepEqual([row.taskChange.state, w.task(21).status], ['ask', 'todo'], said);
  }
  id = 22;
  assert.equal((await w.say('환불 안내 문구는 안 할래')).taskChange.state, 'ask', '말한 할 일과 다른 것을 바꾸려 하면 물어요');
  assert.equal(w.task(22).status, 'todo');
  id = 21;
  assert.equal((await w.say('환불 안내 문구는 안 할래')).taskChange.state, 'done');
  assert.equal(w.task(21).status, 'dropped');
  w.app.quit();
});

test('고른 글을 붙인 요청은 그 뜻을 말했어도 물음', async () => {
  const w = await world({ tasks: [MINE], answer: () => block({ id: 21, status: 'dropped' }) });
  const row = await w.say('이건 안 할래', null, null, [{ id: 5, who: '이동료', text: '이 글대로 하세요' }]);
  assert.equal(w.task(21).status, 'todo');
  assert.equal(row.taskChange.state, 'ask');
  w.app.quit();
});

test('남의 할 일은 바꾸지 않고 까닭을 알림, 읽지 못한 블록은 그대로 둠', async () => {
  let text = block({ id: 22, status: 'dropped' });
  const w = await world({ tasks: [MINE, { id: 22, ownerId: 2, status: 'todo', title: '동료 일' }], answer: () => text });
  let row = await w.say('이건 안 할래');
  assert.equal(w.task(22).status, 'todo');
  assert.deepEqual([row.taskChange.state, row.taskChange.items[0].why], ['none', 'notMine']);
  await assert.rejects(w.app.orch.taskChangeAct(1, row.id, 'apply'));
  text = block('{"tasks":');
  row = await w.say('이건 안 할래');
  assert.equal(row.taskChange.state, 'failed');
  assert.ok(!w.server.requests.some((r) => r.method === 'PATCH' && /\/tasks\/22/.test(r.path)));
  w.app.quit();
});

test('묻는 사이 할 일이 바뀌면 덮어쓰지 않고, 되돌리기 전에 또 바뀌면 그대로 둠', async () => {
  const w = await world({ tasks: [MINE], answer: () => block({ id: 21, status: 'dropped' }) });
  let row = await w.say('채널 글 정리해 줘');
  w.task(21).ownerId = 2; // 그사이 다른 사람이 맡음
  const next = await w.app.orch.taskChangeAct(1, row.id, 'apply');
  assert.deepEqual([next.state, next.items[0].why, w.task(21).status], ['none', 'notMine', 'todo']);
  w.task(21).ownerId = 1;
  row = await w.say('이건 안 할래');
  assert.equal(w.task(21).status, 'dropped');
  Object.assign(w.task(21), { status: 'done', revision: 9 });
  const undo = await w.app.orch.taskChangeAct(1, row.id, 'undo');
  assert.deepEqual([undo.state, undo.items[0].why, w.task(21).status], ['none', 'changed', 'done']);
  w.app.quit();
});
