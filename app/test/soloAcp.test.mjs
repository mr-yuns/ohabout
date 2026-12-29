// 홈 세션의 ACP 에이전트(Cursor 등): 실제 ACP 연결부(electron/ai/acp.mjs)와 가짜 ACP 에이전트(test/fixtures/fake-acp-agent.mjs)로
// 새 대화 → 보내기 → 목록·지난 대화·내용 찾기 → 이어 보내기 → 보관·삭제까지 조정부를 그대로 타고 도는지 봅니다. 대화 자료는 모두 지어낸 것입니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FakeServer, fakeDisk, until } from './support/flowHarness.mjs';
import { SoloStore } from '../electron/soloStore.mjs';
import { AgentChats } from '../electron/agentChats.mjs';
import { AiFiles } from '../electron/aiFiles.mjs';
import { entryFlags } from '../src/lib/aiParts.js';
import { AcpPool } from '../electron/ai/acp.mjs';
import { chatKey, draftName, replyDigest } from '../electron/soloRunner.mjs';
import { parseSolo } from '../electron/soloScope.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const me = { id: 1, name: '윤시험', email: 'me@test.local' };
const FAKE = fileURLToPath(new URL('./fixtures/fake-acp-agent.mjs', import.meta.url));

function start({ approval = async () => 'once' } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'ohabout-acp-home-'));
  const work = join(home, 'work', 'shop');
  mkdirSync(join(work, 'src'), { recursive: true });
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'claude' }], flow: false, title: '시험' });
  const disk = fakeDisk({ room: {} });
  const store = new SoloStore(join(home, 'solo-meta'));
  store.setScope('http://test.local', me.id);
  const chats = new AgentChats(join(home, 'agent-chats'));
  const pool = new AcpPool({ spawnAgent: (_agent, cwd) => spawn(process.execPath, [FAKE], { cwd, stdio: ['pipe', 'pipe', 'pipe'] }) });
  const calls = [];
  const api = { listClaude: async () => [], claudeInfo: async () => null, claudeMessages: async () => [], listCodex: async () => [], codexThread: async () => null, codexTurns: async () => ({ turns: [], cursor: null }), claudeElsewhere: async () => [] };
  const orch = new Orchestrator({
    connection: server.connect(me), askApproval: approval, deviceId: 'd1', liveDelay: 5, stuckGraceMs: 80, undoDir: join(home, 'undo'),
    deps: {
      store: disk.store, logs: disk.logs,
      runners: { acp: (o) => { calls.push(o); return pool.run(o); }, acpClose: (k) => pool.close(k), acpList: (o) => pool.listSessions({ ...o, cwd: work }), acpRead: (o) => pool.readSession(o) },
      solo: { store, api, chats, home, confirm: async () => ({ ok: true }), roomTitle: () => '' },
    },
  });
  const logs = [];
  orch.on('log', (key, e) => logs.push([key, e]));
  orch.setUser(me);
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true }, cursor: { available: true, login: 'local', connected: true } });
  return { orch, solo: orch.solo, store, chats, pool, calls, logs, work, home };
}

test('ACP 대화: 보내면 ACP 실행부로 가고, 답·고친 파일이 줄로 남으며, ohabout 기록과 목록에 남습니다', async (t) => {
  const s = start();
  t.after(() => s.pool.closeAll());
  const key = await s.solo.create('cursor', s.work);
  assert.equal(parseSolo(key).ai, 'cursor');
  await s.solo.chat(await s.solo.prepare(key), '로그인 버그 고쳐 줘');
  assert.equal(s.calls.length, 1);
  assert.deepEqual([s.calls[0].agent, s.calls[0].cwd, s.calls[0].sessionId, s.calls[0].scope], ['cursor', s.work, '', key]);
  const reply = s.logs.find(([k, e]) => k === key && e.type === 'ai')?.[1];
  assert.match(reply.text, /src\/new\.js/);
  assert.ok(reply.parts.some((p) => p.kind === 'diff' && p.file === 'src/new.js'));
  const sid = s.store.get(key).sessionId;
  assert.match(sid, /^fake-acp-/);
  // ohabout 기록(이 Mac)과 목록
  assert.deepEqual(s.chats.read(chatKey('cursor', sid)).map((e) => e.type), ['me', 'ai']);
  const rows = (await s.solo.list()).rows;
  const row = rows.find((r) => r.key === key);
  assert.ok(row && row.ai === 'cursor' && !row.fresh, '보낸 ACP 대화는 목록에 남음');
  assert.ok(!rows.some((r) => r.key !== key && r.ai === 'cursor'), '같은 대화가 두 줄로 나오지 않음');
  // 같은 대화로 다시 보내면 같은 세션 번호로 이어 감
  await s.solo.chat(await s.solo.prepare(key), '테스트도 돌려 줘');
  assert.equal(s.calls[1].sessionId, sid);
  assert.equal(s.chats.read(chatKey('cursor', sid)).length, 4);
});

test('ACP 대화: 앱을 다시 켠 것처럼 이번 실행 기록이 없으면 지난 대화를 ohabout 기록에서 읽고, 내용 찾기에도 나옵니다', async (t) => {
  const s = start();
  t.after(() => s.pool.closeAll());
  const key = await s.solo.create('cursor', s.work);
  await s.solo.chat(await s.solo.prepare(key), '결제 모듈을 정리해 줘');
  // 다시 켠 것처럼: 메모리 줄과 처음 돌린 때를 버림
  s.solo.logs.clear();
  s.solo.cuts.clear();
  const page = await s.solo.history(key);
  assert.deepEqual(page.entries.map((e) => e.type), ['me', 'ai']);
  assert.equal(page.entries[0].text, '결제 모듈을 정리해 줘');
  assert.ok(page.entries.every((e) => e.history));
  let found = null;
  await until(async () => { found = await s.solo.contentSearch('결제 모듈'); return found.hits.length > 0; }, { timeout: 3000 });
  assert.equal(found.hits[0].key, key);
});

test('ACP 대화: 갈래는 지원하지 않고, 보관은 ohabout 표시로, 삭제는 기록 파일까지 지웁니다', async (t) => {
  const s = start();
  t.after(() => s.pool.closeAll());
  const key = await s.solo.create('cursor', s.work);
  await s.solo.chat(await s.solo.prepare(key), '안녕');
  const sid = s.store.get(key).sessionId;
  // 말씨 기준(docs/glossary.md): '갈래' → '분기'
  await assert.rejects(s.solo.fork(key), /복사해서 이어 하기를 지원하지 않아요/);
  await s.solo.manage('archive', [key]);
  assert.equal(s.store.isArchived('cursor', sid), true);
  assert.equal((await s.solo.list()).rows.find((r) => r.key === key)?.archived, true);
  await s.solo.manage('unarchive', [key]);
  assert.equal(s.store.isArchived('cursor', sid), false);
  const file = s.chats.path(chatKey('cursor', sid));
  assert.ok(existsSync(file));
  await s.solo.manage('delete', [key]);
  assert.ok(!existsSync(file), '삭제하면 이 Mac 의 기록 파일도 지움');
  assert.ok(!(await s.solo.list()).rows.some((r) => r.key === key));
});

test('ACP 대화: 실패하면 보낸 말과 실패 줄도 ohabout 기록에 남깁니다', async (t) => {
  const s = start();
  t.after(() => s.pool.closeAll());
  const key = await s.solo.create('cursor', s.work);
  await s.solo.chat(await s.solo.prepare(key), '첫 말');
  const sid = s.store.get(key).sessionId;
  s.orch.runners.acp = async () => { throw Object.assign(new Error('Cursor에 로그인이 필요해요.'), { friendly: true, login: true }); };
  await s.solo.chat(await s.solo.prepare(key), '둘째 말').catch(() => {});
  await until(() => s.chats.read(chatKey('cursor', sid)).length === 4, { timeout: 3000 });
  const rows = s.chats.read(chatKey('cursor', sid));
  assert.deepEqual(rows.slice(2).map((e) => [e.type, e.text]), [['me', '둘째 말'], ['error', 'Cursor에 로그인이 필요해요.']]);
  assert.equal(rows[3].login, 'cursor', '앱을 다시 켜도 로그인이 풀린 줄로');
});

test('다른 곳에서 시작한 ACP 대화 가져오기: 목록에서 고르면 지난 대화를 ohabout 기록으로 옮겨 홈 목록에 둡니다', async (t) => {
  const s = start();
  t.after(() => s.pool.closeAll());
  const list = await s.solo.acpImportable('cursor');
  assert.equal(list.supported, true);
  assert.equal(list.sessions.length, 2);
  await assert.rejects(s.solo.acpImport('cursor', 'nope'), /찾지 못했어요/);
  const key = await s.solo.acpImport('cursor', 'outside-1');
  const meta = s.store.get(key);
  assert.deepEqual([meta.ai, meta.sessionId, meta.name], ['cursor', 'outside-1', '결제 모듈 정리']);
  const page = await s.solo.history(key);
  assert.deepEqual(page.entries.map((e) => [e.type, e.text]), [['me', '지난 질문이에요'], ['ai', '지난 대화 다시 보냄']]);
  assert.ok((await s.solo.list()).rows.some((r) => r.key === key && r.name === '결제 모듈 정리'));
  assert.equal(await s.solo.acpImport('cursor', 'outside-1'), key, '이미 가져온 대화는 같은 키');
  assert.equal((await s.solo.acpImportable('cursor')).sessions.find((x) => x.id === 'outside-1').key, key);
  // 가져온 대화에 이어 보내면 같은 세션으로 이어 감(session/load)
  await s.solo.chat(await s.solo.prepare(key), '이어서 해 줘');
  assert.equal(s.calls.at(-1).sessionId, 'outside-1');
  await assert.rejects(s.solo.acpImportable('claude'), /가져올 수 없는/);
});

// 실제 시험에서 새 대화 이름이 '새 대화 → 이름 없는 대화 → 보낸 말' 순으로 세 번 바뀌었음: 보내는 순간 첫 줄을 임시 이름으로.
test('새 대화는 보내는 순간 보낸 말의 첫 줄이 목록 이름이 됩니다(빗금 명령은 빼고)', async (t) => {
  assert.equal(draftName('\n  로그인 버그 고쳐 줘  \n자세히는…'), '로그인 버그 고쳐 줘');
  assert.equal(draftName('/compact'), '');
  assert.equal(draftName('가'.repeat(80)).length, 60);
  const s = start();
  t.after(() => s.pool.closeAll());
  const key = await s.solo.create('cursor', s.work);
  const sent = s.solo.chat(await s.solo.prepare(key), '결제 화면 정리해 줘');
  assert.equal(s.store.get(key).name, '결제 화면 정리해 줘');
  await sent;
});

// 실제 Kiro 대화로 확인(2026-11-29): 앱을 다시 켜면 기록 파일의 줄 id(h-…)가 처음 받은 답의 id 와 달라
// "저장된 대화에서 이 답변을 찾지 못했어요"가 뜨고 탭 줄의 '새 답변 N'이 지워지지 않았음. 답 글의 요약으로 그 줄을 다시 찾습니다.
test('ACP 대화: 다시 켠 뒤 지난 대화에서도 새 답변 줄을 찾아 표시합니다', async (t) => {
  const s = start();
  t.after(() => s.pool.closeAll());
  const key = await s.solo.create('cursor', s.work);
  await s.solo.chat(await s.solo.prepare(key), '읽지 않은 답 시험');
  const reply = s.solo.log(key).findLast((e) => e.type === 'ai');
  s.store.put(key, { unreadReply: reply.id, unreadDigest: replyDigest(reply.text) });
  s.solo.logs.clear();
  s.solo.cuts.clear();
  const page = await s.solo.history(key);
  const marked = page.entries.filter((e) => e.unreadReply === reply.id);
  assert.equal(marked.length, 1);
  assert.equal(marked[0].type, 'ai');
});

// 앱을 다시 켜면 solo-files(이번 실행의 첨부 폴더)는 비워짐: 기록 옆 사본으로 다시 붙이고, 그것도 없으면 [다시 하기]를 두지 않음
test('ACP 대화: 파일을 붙인 요청이 실패한 뒤 다시 켜도 같은 파일로 [다시 하기], 사본이 없으면 두지 않습니다', async (t) => {
  const s = start();
  t.after(() => s.pool.closeAll());
  const key = await s.solo.create('cursor', s.work);
  await s.solo.chat(await s.solo.prepare(key), '첫 말');
  const at = chatKey('cursor', s.store.get(key).sessionId);
  s.orch.runners.acp = async () => { throw Object.assign(new Error('로그인이 필요해요.'), { friendly: true, login: true }); };
  const files = new AiFiles(join(s.home, 'solo-files'));
  files.setScope('http://test.local', me.id);
  const send = async (text) => {
    const attach = files.commit(1, [files.stage(1, { name: '시안.png', bytes: Buffer.from('그림') }).id]);
    await s.solo.chat(await s.solo.prepare(key), text, attach).catch(() => {});
    return attach;
  };
  const attach = await send('이 그림대로 고쳐 줘');
  rmSync(join(s.home, 'solo-files'), { recursive: true }); // 다시 켬
  s.solo.logs.clear();
  s.solo.cuts.clear();
  let { entries } = await s.solo.history(key);
  let flags = entryFlags(entries);
  const mine = entries[flags.lastMe];
  assert.deepEqual([mine.text, mine.batch, mine.files.map((f) => f.name)], ['이 그림대로 고쳐 줘', attach.batch, ['시안.png']]);
  assert.equal(entries[flags.lastAi]?.type, 'error', '[다시 하기]를 둠');
  const ref = { batch: mine.batch, file: mine.files[0].file };
  assert.equal(readFileSync(s.solo.savedFile(key, ref), 'utf8'), '그림');
  assert.equal(s.solo.sentRow(key, mine.batch).files.length, 1);
  const [again] = await files.again(1, mine.batch, mine.files, undefined, (r) => ({ path: s.solo.savedFile(key, r) }));
  assert.equal(again.name, '시안.png');
  assert.equal(readFileSync(files.resolve(1, { id: again.id }).path, 'utf8'), '그림');

  const signedIn = s.orch.me;
  s.orch.me = null;
  assert.equal(s.solo.savedFile(key, ref), '', '로그아웃한 뒤에는 읽지 않음');
  s.orch.me = signedIn;

  rmSync(s.chats.filesDir(at), { recursive: true });
  ({ entries } = await s.solo.history(key));
  flags = entryFlags(entries);
  assert.equal(entries[flags.lastMe].files[0].name, '시안.png', '붙였던 것은 이름으로 보임');
  assert.equal(flags.lastAi, -1, '글만 보내는 [다시 하기]는 두지 않음');

  await send('');
  assert.equal(s.chats.read(at).at(-2).text, '', '파일만 보낸 말에 에이전트에게 준 안내 글을 적지 않음');
});

test('수를 넘어도 목록에서 빼지 않을 대화: 새로 만들었거나 연 것과 도는 것. 로그아웃하면 잊음', async (t) => {
  const s = start();
  t.after(() => s.pool.closeAll());
  const made = await s.solo.create('cursor', s.work);
  s.store.put('solo:cursor:seen', { ai: 'cursor', sessionId: 'seen', cwd: s.work, at: 1 });
  s.store.put('solo:cursor:idle', { ai: 'cursor', sessionId: 'idle', cwd: s.work, at: 1 });
  await s.solo.history('solo:cursor:seen');
  s.orch.running.set('solo:cursor:busy', {});
  assert.deepEqual([...s.solo.keptKeys()].sort(), [made, 'solo:cursor:seen', 'solo:cursor:busy'].sort());
  s.orch.running.delete('solo:cursor:busy');
  s.solo.stop();
  assert.deepEqual([...s.solo.keptKeys()], []);
  assert.match(readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8'), /new SoloStore\([^\n]*\{\n\s*keep: \(\) => orchestrator\.solo\.keptKeys\(\),/);
});

test('보내기 동의를 거두면 도는 ACP 작업이 멈추고, 받은 답과 까닭이 기록에 남으며, 다른 에이전트의 것은 그대로 돎', async (t) => {
  const s = start();
  t.after(() => s.pool.closeAll());
  const off = (provider) => ({ grants: [], off: [{ provider, scope: 'private', roomId: null, version: 1 }] });
  const key = await s.solo.create('cursor', s.work);
  await s.solo.chat(await s.solo.prepare(key), '안녕');
  const at = chatKey('cursor', s.store.get(key).sessionId);
  const work = s.solo.chat(await s.solo.prepare(key), '느리게 답해 줘');
  await until(() => s.calls.length === 2, { timeout: 3000 });
  await new Promise((r) => setTimeout(r, 200));
  s.orch.withdraw(off('kiro'));
  assert.equal(s.calls[1].signal.aborted, false);
  s.orch.withdraw(off('cursor'));
  await work;
  assert.equal(String(s.calls[1].signal.reason), 'user');
  const last = s.chats.read(at).at(-1);
  assert.deepEqual([last.type, last.stopped, last.text], ['error', true, '에이전트에 보내는 자료 허용을 철회해서 멈췄어요.']);
  assert.ok(s.logs.some(([k, e]) => k === key && e.stopped && e.text === last.text));
});

test('ACP 대화: 에이전트가 알린 명령은 안내 줄 없이 "/이름 인자"로 시작해 가요', async (t) => {
  const s = start();
  t.after(() => s.pool.closeAll());
  const key = await s.solo.create('cursor', s.work);
  await s.solo.chat(await s.solo.prepare(key), '/compact 짧게', null, { ai: 'cursor', item: { kind: 'command', name: 'compact' } });
  await s.solo.chat(await s.solo.prepare(key), '/compact 짧게');
  assert.equal(s.calls[0].prompt, '/compact 짧게');
  assert.match(s.calls[1].prompt, /^\(.+\)\n\/compact 짧게$/, '명령이 아닌 글은 그대로 읽을 글로');
});
