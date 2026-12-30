// 두 임시 계정과 실제 AI로 질문·답·완료 승인을 확인합니다. 실행 조건은 docs/flow-design.md를 따릅니다.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fakeDisk } from '../test/support/flowHarness.mjs';
import { Connection } from '../electron/connection.mjs';
import { signup } from '../electron/account.mjs';
import { stopCodex } from '../electron/ai/codex.mjs';
import { prefsWithAiOptions } from '../electron/aiOptions.mjs';
import { escapeData } from '../electron/prompts.mjs';
import { readPlanDocument } from '../electron/linkPreview.mjs';
import { appClient, fileTransport, PROTO } from '../../server/test/support/client.js';
import { createRoomServer } from '../../server/src/server.js';

// flowHarness가 Node용 Electron 저장소를 준비한 뒤 조정부를 불러옵니다.
const { Orchestrator } = await import('../electron/orchestrator.mjs');
const [authorAi = 'codex', policyAi = 'claude', material = 'folder', authorModel = '', policyModel = ''] = process.argv.slice(2);
for (const ai of [authorAi, policyAi]) {
  assert.ok(['claude', 'codex'].includes(ai), 'AI는 claude, codex 중에서 지정해 주세요.');
}
assert.ok(['folder', 'attachment'].includes(material), '자료 위치는 folder 또는 attachment로 지정해 주세요.');
const tls = process.env.ROOM_TLS_CERT && process.env.ROOM_TLS_KEY
  ? { cert: process.env.ROOM_TLS_CERT, key: process.env.ROOM_TLS_KEY } : undefined;
const root = mkdtempSync(join(tmpdir(), 'ohabout-collaboration-'));
const server = createRoomServer({ allowedDomain: 'example.com', privateProfiles: false, tls, filesDir:join(root, 'files') });
const apps = [];
const sockets = [];
const source = 'https://github.com/github/markup/blob/master/README.md#markups';
const cutoff = AbortSignal.timeout(6 * 60_000);

try {
  await new Promise((resolve, reject) => {
    server.server.once('error', reject);
    server.server.listen(0, '127.0.0.1', resolve);
  });
  const origin = (tls ? 'https' : 'http') + '://127.0.0.1:' + server.server.address().port;
  const call = appClient(async (method, path, body, token) => {
    const headers = {'Content-Type':'application/json', 'X-Room-Proto':PROTO};
    if (token) headers.Authorization = 'Bearer ' + token;
    const response = await fetch(origin + path, {
      method, headers, body: body ? JSON.stringify(body) : undefined, signal: cutoff,
    });
    return {status: response.status, ...await response.json()};
  }, {files:fileTransport(() => origin)});
  async function request(method, path, body, token) {
    const result = await call(method, path, body, token);
    if (result.error) throw Object.assign(new Error(result.error.message), {code:result.error.code});
    return result;
  }

  const password = randomUUID() + 'a1';
  const accounts = [
    {name:'고객지원', email:'support@example.com', ai:authorAi, model:authorModel},
    {name:'정책', email:'policy@example.com', ai:policyAi, model:policyModel},
  ];
  for (const {name, email} of accounts) await signup(request, {name, email, password});
  const login = ({email}) => request('POST', '/api/login', {email, password});
  const actor = await login(accounts[0]);
  const {users} = await request('GET', '/api/admin/users', null, actor.token);
  const peerId = users.find(user => user.email === accounts[1].email).id;
  await request('POST', '/api/admin/users/' + peerId, {status:'active'}, actor.token);
  const peer = await login(accounts[1]);

  const guidePath = join(root, '업무.md');
  writeFileSync(guidePath, '# 행사 안내\n고객지원은 정책 담당자가 정한 발송일과 행사 식별 문구로 공지문을 작성합니다. 참고 링크의 지원 형식도 함께 안내합니다.');
  const {room} = await request('POST', '/api/rooms', {
    kind:'feature', title:'행사 공지 검증', ai:authorAi, role:accounts[0].name,
    flow:false, invite:[{userId:peerId,role:accounts[1].name}],
  }, actor.token);
  const path = '/api/rooms/' + room.id;
  const guide = readFileSync(guidePath, 'utf8');
  await request('PATCH', path, {aiGuide:guide, link:source}, actor.token);
  await request('POST', path + '/join', {ai:policyAi, role:accounts[1].name}, peer.token);
  const shared = await request('GET', path, null, peer.token);
  assert.equal(shared.room.aiGuide, guide);
  assert.equal(shared.room.link, source);

  async function client(session, account) {
    const folder = join(root, account.name);
    mkdirSync(folder);
    const disk = fakeDisk({folder});
    if (account.model) disk.store.set('prefs', prefsWithAiOptions(disk.store.get('prefs'), account.ai, { model:account.model }));
    disk.store.setRoom(room.id, {
      folder, flowAuto:false, reviewBeforeShare:false, autoAnswer:true,
    });
    const api = (method, path, body) => request(method, path, body, session.token);
    const loaded = [];
    const socket = new Connection();
    sockets.push(socket);
    socket.configure({serverUrl:origin, token:session.token});
    const ready = once(socket, 'status', {signal:AbortSignal.timeout(15_000)});
    await socket.connect();
    assert.equal((await ready)[0], 'connected');
    socket.send({type:'view', roomId:room.id});
    const orch = new Orchestrator({
      connection:{
        get connected() { return socket.connected; },
        api,
        send: payload => socket.send(payload),
        download: path => call.content(session.token).downloadFile(room.id, path.split('/').at(-1)),
      },
      askApproval:async () => 'deny', deviceId:randomUUID(), attachRoot:join(root, account.name + '-첨부'),
      deps:{...disk,
        readDocument:async (url, options) => {
          const doc = await readPlanDocument(url, options);
          if (doc) loaded.push(doc);
          return doc;
        }},
    });
    const evidence = { delivered: false };
    const run = orch.runners[account.ai];
    orch.runners[account.ai] = async args => {
      if (account.model) assert.equal(args.model, account.model, '선택한 모델이 실행기에 전달되어야 합니다.');
      const prompt = args.prompt ?? args.messages.map(message => message.content).join('');
      if (loaded.some(doc => doc.url === source && prompt.includes(escapeData(doc.text)))) evidence.delivered = true;
      return run({ ...args, noRecord: true });
    };
    apps.push(orch);
    orch.setUser(session.user);
    orch.roomAi.set(room.id, account.ai);
    orch.on('error', (_, error) => console.error(error.message));
    socket.on('message', encrypted => {
      if (encrypted.roomId !== room.id || encrypted.event !== 'message.created') return;
      const event = call.content(session.token).openEvent(encrypted);
      orch.onEvent(room.id, event.event, event.data).catch(error => console.error(error.message));
    });
    return {orch, api, folder, evidence};
  }
  const author = await client(actor, accounts[0]);
  const policy = await client(peer, accounts[1]);
  const marker = '민트-' + randomUUID().slice(0, 8);
  const policyText = '# 행사 발송 기준\n12월 3일에 발송합니다. 행사 식별 문구는 ' + marker + '입니다.';
  if (material === 'folder') writeFileSync(join(policy.folder, '발송기준.md'), policyText);

  const {tasks} = await author.api('POST', path + '/tasks', {items:[{
    stageId:room.stage, title:'행사 공지문',
    note:'정책 담당자의 발송기준.md에 있는 발송일과 행사 식별 문구를 정확히 포함한 한 줄 공지문을 작성합니다. 두 값이 없으면 정책 담당자에게 질문합니다. 이미 받은 답에 두 값이 있으면 그 답으로 완성합니다. 파일 수정은 필요 없습니다.',
  }]});
  const task = tasks[0];
  const snapshot = () => author.api('GET', path);
  if (material === 'attachment') {
    const file = await call.content(actor.token).uploadFile(room.id, Buffer.from(policyText), {name:'발송기준.md', mime:'text/markdown'});
    const {messages} = await author.api('POST', path + '/messages', {
      kind:'question', targetUserId:peerId, body:'첨부한 발송기준.md에서 발송일과 행사 식별 문구를 확인해 그대로 답해 주세요.', files:[file.id],
    });
    await author.api('PATCH', path + '/tasks/' + task.id, {status:'waiting', questionId:messages[0].id, expectedRevision:task.revision});
  } else {
    // 참고 링크나 다른 사람의 글이 든 차례는 [시작]의 확인 카드를 거쳐야 실행해요. 이 검사는 카드에서 [그대로 실행]을 누른 것(gated)으로 이어 가요.
    await author.orch.flow.runWork(room.id, task.id, {signal:cutoff, from:'todo', gated:true});
    // 참고 링크가 든 차례의 질문은 담당자가 확인 카드에서 [보내기]를 눌러야 올라가요. 이 검사는 그 카드를 열어 보내기로 이어 가요.
    const held = author.orch.flowState(room.id).results.find(result => result.outcome === 'blocked');
    if (held) await author.orch.resolveResult(room.id, held.id, 'share');
  }
  const waiting = (await snapshot()).tasks.find(t => t.id === task.id);
  assert.equal(waiting.status, 'waiting', '자료가 없는 담당자가 한 번 질문하고 답을 기다려야 합니다. 마지막 기록: ' + JSON.stringify(author.orch.logs.readLog(room.id).slice(-3).map(row => row.text)));
  const {message} = await policy.api('GET', path + '/messages/' + waiting.questionId);
  assert.equal(message.targetUserId, peerId);
  console.log(material === 'folder' ? '작성 AI가 정책 담당자를 찾아 질문했습니다.' : '정책 담당자에게 Markdown을 첨부한 질문을 보냈습니다.');

  let incoming;
  do {
    cutoff.throwIfAborted();
    incoming = await author.orch.flow.collectAnswers(room.id, [message.id]);
    if (incoming.count || incoming.failedAt || policy.orch.flowState(room.id).answers.length) break;
    await delay(500);
  } while (true);
  if (!incoming.answers.some(group => group.replies.some(reply => reply.body.includes(marker)))) {
    const draft = policy.orch.flowState(room.id).answers[0];
    const posted = incoming.answers.flatMap(group => group.replies).map(reply => reply.body).join(' ');
    throw new Error(`원문 값을 담은 자동 답을 확인하지 못했습니다. ${draft?.reason || posted || '조사 실패'}`);
  }
  await author.orch.flow.runWork(room.id, task.id, {signal:cutoff, from:'waiting', answers:incoming, gated:true}); // 동료의 답이 든 차례도 같은 확인 카드를 거친 것으로
  const [review] = author.orch.flowState(room.id).results;
  if (review?.outcome !== 'done') {
    const last = author.orch.logs.readLog(room.id).at(-1);
    const latest = (await snapshot()).tasks.find(t => t.id === task.id);
    throw new Error(`완료 검토를 확인하지 못했습니다. 상태 ${review?.outcome || '카드 없음'}, ${review?.reason || last?.text || '사유 기록 없음'}, 작업 ${latest?.status}, 담당 ${latest?.ownerId}, 질문 ${latest?.questionId}`);
  }
  assert.ok([review.share, review.handoff].some(text => text?.includes(marker)), '완료 검토에 동료가 확인한 식별 문구가 있어야 합니다.');
  assert.match([review.share, review.handoff].join(' '), /12월\s*3일|12[-./]0?3/);
  assert.deepEqual(review.basis.questionIds, [message.id]);
  for (const side of [author, policy]) {
    assert.ok(side.evidence.delivered, '두 모델 실행기의 실제 입력에 지정한 Markdown 절이 들어가야 합니다.');
  }
  const before = await policy.api('GET', path);
  assert.equal(before.tasks.find(t => t.id === task.id).status, 'doing');
  assert.ok(!before.messages.some(m => m.meta?.completedTaskId === task.id));
  await author.orch.resolveResult(room.id, review.id, 'share');
  const after = await policy.api('GET', path);
  const done = after.tasks.find(t => t.id === task.id);
  assert.equal(done.status,'done');
  assert.ok([done.note,done.handoff].some(text => text?.includes(marker)));
  assert.equal(after.messages.filter(m => m.meta?.completedTaskId === task.id).length, 1);
  console.log(`통과 · ${authorModel || authorAi} ↔ ${policyModel || policyAi} · ${material} · 원문 확인, 자동 응답, 완료 승인, 상대 계정의 결과 수신`);
} finally {
  for (const socket of sockets) socket.disconnect();
  for (const orch of apps) orch.stop();
  stopCodex();
  await server.close();
  // 끝난 AI 도구가 작업 폴더에 늦게 파일을 쓰는 경우가 있어 지우기를 다시 시도하고, 끝내 못 지워도 검사 결과를 가리지 않아요.
  try { rmSync(root, {recursive:true, force:true, maxRetries:5, retryDelay:300}); } catch (error) { console.warn('임시 폴더를 다 지우지 못했어요:', error.code); }
}
