// 디스크가 가득 차 이 Mac 의 파일에 적지 못할 때(electron/keptSave.mjs): 하던 일은 이어 가고 스스로 다시 적으며, 사람이 한 일을 적지 못한 것만 한 번 알리는지.
// 못 적으면 하지 말아야 하는 일(로그인 저장 등)은 던지고, 지운 것이 다시 적혀 되살아나지 않는지도 봐요. 진짜 파일을 쓰되 적을 자리를 막아 흉내 내요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentChats } from '../electron/agentChats.mjs';
import { accountScopeFiles, myFiles, onlyMyChats, soloChatKeys, wipeAccountFiles } from '../electron/accountScope.mjs';
import { Bookmarks } from '../electron/bookmarks.mjs';
import { IsolationStatus } from '../electron/isolationStatus.mjs';
import { KeptSave, kept } from '../electron/keptSave.mjs';
import { Orchestrator } from '../electron/orchestrator.mjs';
import { plainStorage } from '../electron/plainStorage.mjs';
import * as privateLog from '../electron/privateLog.mjs';
import { savedAccounts } from '../electron/savedAccounts.mjs';
import { Scheduled, cleanPayload } from '../electron/scheduled.mjs';
import { seatOwners } from '../electron/seatOwners.mjs';
import { cleanRoutine, dueSlot, routineTell, runResult } from '../electron/soloRoutine.mjs';
import { chatKey } from '../electron/soloRunner.mjs';
import { GitTrust } from '../electron/serviceBots/gitTrust.mjs';
import { SoloStore } from '../electron/soloStore.mjs';
import { removeAll } from '../electron/wipeNotes.mjs';
import { Workspaces } from '../electron/workspace.mjs';

const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
const full = () => Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC', syscall: 'write' });
const turn = (ms = 5) => new Promise((r) => { setTimeout(r, ms); });
const temp = (name) => mkdtempSync(join(tmpdir(), `ohabout-kept-${name}-`));
/** 옆에 다 쓰고 이름을 바꾸는 파일이 적히지 않게: 옆 자리를 폴더로 막아요. 돌려주는 함수를 부르면 풀려요 */
const block = (file) => { mkdirSync(`${file}.tmp`); return () => rmdirSync(`${file}.tmp`); };
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));

const home = temp('config'), config = join(home, 'config.json');
globalThis.__keptHome = home;
registerHooks({
  resolve: (name, context, next) => (name === 'electron' ? { url: 'ohabout-test:electron-kept', shortCircuit: true } : next(name, context)),
  load: (url, context, next) => (url === 'ohabout-test:electron-kept'
    ? { format: 'module', source: `export const app = { getPath: () => globalThis.__keptHome, isPackaged: false, whenReady: async () => {} }; export const safeStorage = null;`, shortCircuit: true }
    : next(url, context)),
});
const { store } = await import('../electron/store.mjs?kept');

test('못 적으면 들고 이어 가며 간격을 늘려 스스로 다시 적고, 적히면 멈춤. 사람이 한 일만 그것마다 한 번 알리고, 다 적힌 뒤에 또 못 적으면 다시 알림', async () => {
  const lost = [], wrote = [];
  let disk = false, tries = 0;
  const k = new KeptSave({ onLost: () => lost.push(1), waits: [10, 20] });
  const save = (v, press) => k.keep('a', () => { tries += 1; if (!disk) throw full(); wrote.push(v); }, { value: v, press });
  assert.deepEqual([save(1), k.missed, k.saved(), k.value('a')], [false, 1, false, 1]);
  await turn(); assert.equal(lost.length, 0, '앱이 스스로 적는 것은 조용히');
  save(2, 'x'); save(3, 'x'); assert.equal(lost.length, 0, '누른 화면의 말 다음에');
  await turn(); assert.equal(lost.length, 1);
  save(4, 'y'); await turn(); assert.equal(lost.length, 2);
  const before = tries; await turn(80);
  assert.ok(tries >= before + 2 && tries <= before + 8, `스스로 다시 ${tries - before}`);
  assert.equal(k.missed, 4, '스스로 다시 적은 것은 사람이 한 일로 세지 않음');
  disk = true; await turn(60);
  assert.deepEqual([wrote, k.saved(), k.value('a'), lost.length], [[4], true, undefined, 2], '마지막 것만 한 번 적음');
  const done = tries; await turn(60); assert.equal(tries, done, '적힌 뒤에는 더 하지 않음');
  k.press('z'); await turn(); assert.equal(lost.length, 2, '적혀 있으면 알릴 것이 없음');
  disk = false; save(5, 'x'); await turn(); assert.equal(lost.length, 3);
  k.drop('a'); assert.equal(k.saved(), true); disk = true; await turn(60);
  assert.deepEqual(wrote, [4], '지운 자리는 다시 적지 않음');
  const near = new KeptSave({ waits: [10, 1e6] });
  for (const v of [6, 7]) { let once = false; near.keep('a', () => { if (!once) { once = true; throw full(); } wrote.push(v); }); await turn(60); }
  assert.deepEqual(wrote, [4, 6, 7], '다 적힌 뒤에는 간격도 처음부터');
});

test('엄격한 저장은 못 적으면 던지고, 앞서 들고 있던 것은 그대로 들고 있음. 한 자리가 적혀도 다른 자리는 남음', () => {
  const k = new KeptSave({ waits: [1e6] }), wrote = [];
  k.keep('/d/a', () => { throw full(); }); k.keep('/d/b/c', () => { throw full(); });
  assert.throws(() => k.now('/d/a', () => { throw full(); }), { code: 'ENOSPC' });
  assert.equal(k.saved('/d/a'), false);
  k.now('/d/a', () => wrote.push('a'));
  assert.deepEqual([wrote, k.saved('/d/a'), k.saved('/d/b/c'), k.saved(), k.flush()], [['a'], true, false, false, false]);
  k.keep('/d/bb', () => { throw full(); }); k.drop('/d/b'); assert.deepEqual([k.saved('/d/b/c'), k.saved('/d/bb')], [true, false], '폴더를 지우면 그 안의 것만');
});

test('다시 적는 사이 지운 자리는 적지 않음: 목록에서 빠져 지운 대화의 기록이 되살아나지 않음', () => {
  const k = new KeptSave({ waits: [1e6] }), wrote = []; let disk = false;
  k.keep('/d/list', () => { if (!disk) throw full(); wrote.push('list'); k.drop('/d/chat'); });
  k.keep('/d/chat', () => { if (!disk) throw full(); wrote.push('chat'); });
  assert.deepEqual([k.names('/d').sort(), k.names('/')], [['chat', 'list'], []]);
  disk = true; assert.deepEqual([k.flush(), wrote], [true, ['list']]);
});

test('설정: 적지 못해도 바꾼 값으로 이어 가고 던지지 않음. 자리가 나면 모두 적힘. 엄격한 저장은 값을 되돌리고 던짐', async () => {
  const lost = []; kept.onLost = () => lost.push(1);
  store.set('serverUrl', 'https://one.test'); store.setScope('one:1');
  assert.equal(store.set('a', 1), true);
  const open = block(config);
  assert.deepEqual([store.set('a', 2), store.get('a'), json(config).a], [false, 2, 1]);
  assert.equal(store.setRoom(3, { session: 's1' }).session, 's1');
  store.setScopedPrefs({ aiOff: ['codex'] }); store.dropRoom(9); store.clearScope(); store.setRoom(4, { folder: '/x' }, 'folder:4');
  await turn(); assert.equal(lost.length, 1);
  assert.throws(() => store.setNow('acpRiskyOk', { grok: ['m=yolo'] }));
  assert.throws(() => store.setNow('a', 3));
  assert.deepEqual([store.get('acpRiskyOk'), store.get('a'), store.saved(), store.flush()], [undefined, 2, false, false], '적지 못한 확인을 받은 것으로 치지 않음');
  open();
  assert.deepEqual([store.flush(), store.saved(), json(config).a, Object.hasOwn(json(config), 'acpRiskyOk'), store.room(4).folder], [true, true, 2, false, '/x']);
  assert.ok(JSON.stringify(json(config).rooms).includes('/x'));
  store.setNow('acpRiskyOk', { grok: ['m=yolo'] }); assert.deepEqual(json(config).acpRiskyOk, { grok: ['m=yolo'] });
});

test('로그인 기록: 새 로그인은 적지 못하면 던지고 남기지 않음. 이미 적힌 로그인을 이어 가는 것과 빼는 것은 이어 감', () => {
  const list = savedAccounts(store), row = (id, token) => ({ id, base: 'b', serverUrl: 'https://one.test', userId: 1, token });
  list.put(row('one', 't1'));
  const open = block(config);
  assert.throws(() => list.put(row('two', 't2')));
  assert.deepEqual(list.kept().map((a) => a.id), ['one']);
  list.put({ ...row('one', 't1'), name: '새 이름' }, false); assert.equal(list.kept()[0].name, '새 이름');
  list.drop('one'); assert.deepEqual(list.kept(), []);
  open(); store.flush(); assert.deepEqual(json(config).accounts, []);
});

test('홈의 답: 목록에 적지 못해도 대화는 이어지고, 계정을 바꿨다 돌아와도 그대로이며, 자리가 나면 그 계정의 파일에 적힘. 지운 목록은 되살아나지 않음', () => {
  const dir = temp('solo'), root = join(dir, 'solo'), s = new SoloStore(root), K = 'solo:cursor:a';
  s.setScope('http://one.test', 1); s.put(K, { ai: 'cursor', cwd: '/w', at: 1 });
  const file = s.file, open = block(file);
  assert.equal(s.put(K, { sessionId: 'sess-1' }).sessionId, 'sess-1');
  s.setArchived('cursor', 'sess-2', true);
  s.setScope('http://one.test', 2); assert.equal(s.get(K), null); s.put('solo:cursor:b', { ai: 'cursor', at: 2 });
  assert.deepEqual(soloChatKeys(dir, 'http://one.test', 1, chatKey).sort(), [chatKey('cursor', 'sess-1'), chatKey('cursor', 'sess-2')].sort(), '아직 적지 못한 대화도 지울 것으로 앎');
  s.setScope('http://one.test', 1); assert.equal(s.get(K).sessionId, 'sess-1'); s.setScope('http://one.test', 2);
  open(); assert.equal(kept.flush(), true);
  assert.equal(json(file).sessions[K].sessionId, 'sess-1');
  assert.deepEqual(Object.keys(json(file.replace(/-1\.json$/, '-2.json')).sessions), ['solo:cursor:b']);
  s.setScope('http://one.test', 1); const again = block(file); s.put(K, { name: '이름' }); again(); s.wipe(); kept.flush();
  assert.equal(existsSync(file), false);
});

test('다른 계정의 목록이 아직 한 번도 적히지 못했어도, 이 Mac 의 대화 기록이 모두 내 것이라고 보지 않음', () => {
  const dir = temp('elsewhere'), s = new SoloStore(join(dir, 'solo')); s.setScope('http://one.test', 1); s.put('solo:cursor:a', { ai: 'cursor', sessionId: 'a', at: 1 });
  assert.equal(onlyMyChats(dir, 'http://one.test', 1), true);
  s.setScope('http://one.test', 2); const open = block(s.file); s.put('solo:cursor:b', { ai: 'cursor', sessionId: 'b', at: 1 }); open();
  assert.deepEqual([existsSync(s.file), onlyMyChats(dir, 'http://one.test', 1)], [false, false]); s.wipe();
});

test('예약 메시지: 보내는 중으로 적지 못해도 한 번만 꺼내 보내고, 꺼졌다 켜져도 같은 식별자라 두 번 만들어지지 않음. 취소는 앱이 켜져 있는 동안 지켜짐', async () => {
  const dir = temp('scheduled'), at = Date.now(), text = (body) => cleanPayload({ kind: 'chat', body, mentions: [], files: [], meta: {} }, 2000);
  const s = new Scheduled({ dir, safeStorage: plainStorage() }); await s.open('https://one.test', 1);
  const one = s.add(2, text('하나'), new Date(at + 1000).toISOString()), two = s.add(2, text('둘'), new Date(at + 5000).toISOString());
  const file = join(Scheduled.scopeDir(dir, 'https://one.test', 1), 'scheduled.bin'), open = block(file);
  assert.equal(s.claimNext(at + 2000).id, one.id); assert.equal(s.claimNext(at + 2000), null);
  const off = new Scheduled({ dir, safeStorage: plainStorage() }); // 여기서 꺼졌다면: 디스크에 남은 것으로 다시 켬(들고 있던 것은 사라짐)
  const held = kept.value(file); kept.drop(file); await off.open('https://one.test', 1);
  assert.deepEqual(off.items().map((x) => [x.id, x.state]), [[one.id, 'waiting'], [two.id, 'waiting']], '같은 식별자로 다시 보내 서버가 한 번만 만듦');
  assert.ok(held);
  assert.equal(s.update(one.id, () => null), true); assert.equal(s.update(two.id, () => null), true);
  assert.deepEqual([s.items(), s.claimNext(at + 9000)], [[], null], '취소한 것은 보내지 않음');
  await s.open('https://one.test', 2); await s.open('https://one.test', 1); assert.deepEqual(s.items(), [], '계정을 바꿨다 돌아와도');
  open(); kept.flush(); await off.open('https://one.test', 1); assert.deepEqual(off.items(), []);
  const again = block(file); s.add(2, text('셋'), new Date(at + 1000).toISOString()); again(); s.wipe(); kept.flush(); assert.equal(existsSync(file), false);
});

test('작업 공간: 세션 번호와 일지를 적지 못해도 던지지 않고 읽으면 새 것이 보이며, 닫은 뒤 되살아나지 않음', async () => {
  const base = temp('ws'), folder = join(base, 'plain'); mkdirSync(folder);
  const seal = { seal: (_room, _kind, buf) => buf, open: (_room, _kind, buf) => buf };
  const ws = new Workspaces({ root: () => join(base, 'app'), server: () => 'https://one.test', userId: () => 7, ...seal });
  const rec = await ws.open(1, { folder, platform: 'claude' }), file = join(rec.home, 'workspace.json');
  chmodSync(rec.home, 0o500);
  try {
    assert.equal(ws.setSession(1, 'claude', { id: 'sess-1' }).sessions.claude.id, 'sess-1');
    assert.equal(ws.get(1).sessions.claude.id, 'sess-1'); assert.equal(json(file).sessions?.claude?.id, undefined);
    const one = ws.journal(1, { kind: 'turn', request: '하나' }), two = ws.journal(1, { kind: 'turn', request: '둘' }); assert.equal(two.seq, one.seq + 1);
    assert.deepEqual(ws.readJournal(1).slice(-2).map((e) => e.request), ['하나', '둘']);
  } finally { chmodSync(rec.home, 0o700); }
  assert.equal(kept.flush(), true); assert.equal(json(file).sessions.claude.id, 'sess-1');
  assert.equal(readdirSync(rec.home).filter((n) => n.endsWith('.tmp')).length, 0);
  const late = () => { chmodSync(rec.home, 0o500); try { ws.save(1, { platform: 'codex' }); ws.journal(1, { kind: 'turn', request: '셋' }); } finally { chmodSync(rec.home, 0o700); } };
  late(); await ws.close(1, { confirm: async () => true }); assert.equal(kept.saved(), true); kept.flush();
  assert.deepEqual([existsSync(rec.home), ws.get(1)], [false, null]);
  await ws.open(1, { folder, platform: 'claude' }); assert.deepEqual(ws.readJournal(1).filter((e) => e.request), [], '다시 열면 닫은 것의 일지가 없음');
  late(); rmSync(rec.home, { recursive: true }); assert.deepEqual([kept.flush(), existsSync(rec.home)], [true, false], '폴더가 다른 길로 없어졌으면 그만둠');
});

test('ACP 대화의 기록: 적지 못한 줄도 읽히고, 자리가 나면 한 번씩만 차례대로 적히며, 지운 기록은 되살아나지 않음', () => {
  const dir = temp('chats'), c = new AgentChats(dir), texts = (key) => c.read(key).map((e) => e.text);
  c.append('k', { type: 'me', text: '하나' });
  chmodSync(c.path('k'), 0o400);
  try {
    c.append('k', { type: 'ai', text: '답' });
    const n = c.append('k', { type: 'error', text: '멈춤' }); c.retext('k', n, '고침');
    assert.deepEqual([texts('k'), c.has('k')], [['하나', '답', '고침'], true]);
    chmodSync(dir, 0o500); try { c.copy('k', 'k2'); } finally { chmodSync(dir, 0o700); }
    assert.deepEqual(texts('k2'), ['하나', '답', '고침']);
    assert.equal(readFileSync(c.path('k'), 'utf8').trim().split('\n').length, 1);
  } finally { chmodSync(c.path('k'), 0o600); }
  assert.equal(kept.flush(), true);
  assert.deepEqual([texts('k'), texts('k2'), readFileSync(c.path('k'), 'utf8').trim().split('\n').length], [['하나', '답', '고침'], ['하나', '답', '고침'], 3]);
  chmodSync(c.path('k'), 0o400); c.append('k', { type: 'me', text: '넷' }); c.remove('k'); kept.flush();
  assert.deepEqual([c.has('k'), texts('k')], [false, []]);
});

test('채널의 내 AI 기록: 적지 못해도 답이 이어지고, 메모리에서 밀려나거나 계정을 바꿨다 돌아와도 그대로이며, 지운 기록은 되살아나지 않음', async () => {
  const dir = temp('log'), texts = (n) => privateLog.readLog(n).map((e) => e.text);
  privateLog.configure({ dir, safeStorage: plainStorage() }); await privateLog.setScope('https://one.test', 1);
  privateLog.appendLog(1, { type: 'me', text: '물음' });
  const file = join(privateLog.scopeDir(), 'room-1.bin'), open = block(file);
  const row = privateLog.appendLog(1, { type: 'ai', text: '답' }); privateLog.updateLog(1, row.id, { text: '고친 답' });
  assert.equal(kept.saved(), false); for (let n = 2; n < 14; n += 1) privateLog.appendLog(n, { type: 'me', text: `방 ${n}` });
  assert.deepEqual(texts(1), ['물음', '고친 답'], '다른 방을 여럿 연 뒤에도');
  await privateLog.setScope('https://one.test', 2); assert.deepEqual(texts(1), []); await privateLog.setScope('https://one.test', 1);
  assert.deepEqual(texts(1), ['물음', '고친 답']);
  open(); assert.equal(kept.flush(), true); await privateLog.setScope('', 0); await privateLog.setScope('https://one.test', 1);
  assert.deepEqual(texts(1), ['물음', '고친 답'], '자리가 나면 파일에 적힘');
  for (const gone of [() => privateLog.dropLog(1), () => privateLog.wipeLogs()]) {
    const free = block(file); privateLog.appendLog(1, { type: 'me', text: '또' }); free(); await gone(); kept.flush();
    assert.deepEqual([existsSync(file), texts(1)], [false, []]);
  }
  await privateLog.setScope('', 0);
});

test('막은 AI 도구 기록: 적지 못하면 던지지 않고 막은 채로 두며, 다시 켜면 풀릴 수 있어 사람에게 알림', async () => {
  const lost = []; kept.onLost = () => lost.push(1);
  const file = join(temp('iso'), 'isolation.json'); writeFileSync(file, JSON.stringify({ kiro: { ok: true, fingerprint: 'f', version: '1', at: 1, checks: { tools: true } } }));
  const s = new IsolationStatus({ file }), open = block(file);
  s.markTools('kiro', false); await turn();
  assert.deepEqual([s.records.kiro.liveBlocked, lost.length], [true, 1]);
  open(); kept.flush(); assert.equal(json(file).kiro.liveBlocked, true);
});

test('번호가 같은 새 사람이 들어오면, 적지 못하고 들고 있던 앞사람의 것도 버림', () => {
  const dir = temp('seat'), s = new SoloStore(join(dir, 'solo')); s.setScope('http://one.test', 1); mkdirSync(join(dir, 'solo'), { recursive: true });
  const open = block(s.file); s.put('solo:cursor:a', { ai: 'cursor', sessionId: 'x', at: 1 }); open(); // 파일은 아직 없음
  assert.ok(accountScopeFiles(dir, 'http://one.test', 1).includes(s.file)); assert.equal(existsSync(s.file), false);
  const data = {}, set = (k, v) => { data[k] = v; }; seatOwners({ get: (k) => data[k], set, setNow: set }, dir).setAside('http://one.test', 1);
  s.setScope(null, null); s.setScope('http://one.test', 1); assert.equal(s.get('solo:cursor:a'), null); kept.flush(); assert.equal(existsSync(s.file), false);
});

test('질문 조사를 멈춘 기록: 사람이 멈춘 것을 적지 못하면 다시 켰을 때 또 맡을 수 있어 알림', () => {
  const pressed = [], o = Object.assign(Object.create(Orchestrator.prototype), { me: { id: 1 }, handled: new Set(), store: { get: () => ({}), set: (_k, _v, press) => pressed.push(press) }, dropQueued: () => true, emit() {}, appendTurn() {}, releaseQuestion() {} });
  assert.equal(o.cancelQueuedQuestion(3, 11), true); o.markHandled('r5');
  assert.deepEqual(pressed, ['stop:11', '']);
});

test('서비스 봇의 git 설정 표시: 적지 못하면 실행을 시작하지 않음. 끝낼 때 적지 못한 것은 이어 감', async () => {
  const rows = new Map(); let disk = false;
  const trust = new GitTrust({ get: (k) => rows.get(k), entries: () => rows.entries(), set: (k, v, now) => { if (now && !disk) throw full(); rows.set(k, v); } });
  const run = trust.run({ id: 'r1', ask: async () => true }), start = () => run.begin({ top: '/r', entries: [], read: async () => [] });
  await assert.rejects(start(), { code: 'ENOSPC' }); assert.deepEqual([rows.size, trust.live.size], [0, 0]);
  disk = true; assert.equal(await start(), true); assert.deepEqual(rows.get('/r').open, ['r1']);
  disk = false; run.end({ top: '/r', same: true }); assert.deepEqual(rows.get('/r').open, []);
  assert.match(main, /set: \(top, v, now = false\) => \{[^\n]*store\[now \? 'setNow' : 'set'\]\('svcGitSeen'/);
});

test('봇의 답을 거절한 기록: 적지 못하면 다시 켰을 때 답할 수 있어 알리고, 거절을 닫은 것은 조용히', () => {
  const rooms = {}, pressed = [];
  const o = Object.assign(Object.create(Orchestrator.prototype), { store: { room: (id) => rooms[id] || {}, setRoom: (id, patch, press) => { rooms[id] = { ...rooms[id], ...patch }; pressed.push(press); } } });
  o.noteRefusal(3, 11, 4); o.noteRefusal(3, 11, 4); o.noteRefusal(3, 11, null);
  assert.deepEqual([pressed, rooms[3].botRefused], [['refuse:3:11', ''], {}]);
});

const cut = (from, to) => { const i = main.indexOf(from), j = main.indexOf(to, i); assert.ok(i > 0 && j > i, from); return main.slice(i, j); };
test('요청: 사람이 한 일을 적지 못했을 때만 한 번 알리고 요청은 됨. 바꾼 것이 없거나(취소) 적혔거나 앱이 스스로 하는 것은 조용히', async () => {
  const lost = [], calls = {}, k = new KeptSave({ onLost: () => lost.push(1), waits: [1e6] });
  let disk = false;
  const handle = new Function('ipcMain', 'kept', 'SIGN_IN_CALLS', 'trustedSender', 'mustBeSender', 'askConsent', `${cut('const HAND_SAVES = ', '// 각 ohabout 창은')} return handle;`)(
    { handle: (name, f) => { calls[name] = (...args) => f({}, ...args); } }, k, new Set(), () => true, () => {}, async () => {});
  const write = () => { k.keep('config', () => { if (!disk) throw full(); }); return 'ok'; };
  handle('prefs:set', write); handle('room:setFolder', (room, change) => (change ? write() : false)); handle('invite:dismiss', write);
  const ask = async (name, ...args) => { const r = await calls[name](...args); await turn(); return [r.ok, lost.length]; };
  assert.deepEqual(await ask('invite:dismiss'), [true, 0]);
  assert.deepEqual(await ask('room:setFolder', 3, false), [true, 0], '취소');
  assert.deepEqual(await ask('room:setFolder', 3, true), [true, 1]); assert.deepEqual(await ask('room:setFolder', 3, true), [true, 1]);
  assert.deepEqual(await ask('room:setFolder', 4, true), [true, 2]);
  assert.deepEqual([await ask('prefs:set', { dnd: true }), await ask('prefs:set', { dnd: false }), await ask('prefs:set', { linkPreview: false })], [[true, 3], [true, 3], [true, 4]]);
  disk = true; assert.deepEqual(await ask('room:setFolder', 3, true), [true, 4]);
  for (const name of cut('const HAND_SAVES = ', ']);').match(/'[^']+'/g)) assert.ok(main.includes(`handle(${name}`) || name === "'svcBots:setMaxRuns'", name);
});

const nothing = new Proxy(function () {}, { get: (_t, k) => (k === 'then' || typeof k === 'symbol' ? undefined : nothing), apply: () => nothing });
/** main.mjs 의 글을 그대로 돌려요. 주지 않은 이름은 아무 일도 하지 않는 것으로 */
const runMain = (env, code) => new Function('env', `with (env) { ${code} }`)(new Proxy(env, { has: (o, k) => typeof k === 'string' && (k in o || !(k in globalThis)), get: (o, k) => (k === Symbol.unscopables ? undefined : k in o ? o[k] : nothing) }));

test('예약 작업: 이번 회차를 적지 못하면 AI 에 보내지 않고 못 했다고 알리며, 꺼졌다 켜지면 그 회차를 한 번만 돌림. 적을 수 있으면 전과 같음', async () => {
  const dir = temp('routine'), K = 'solo:claude:new-3f2a9c10-7b1d-4e55-9a01-0c2d4e6f8a10', open = () => { const s = new SoloStore(dir); s.setScope('http://one.test', 1); return s; };
  const now = new Date(); now.setHours(9, 0, 30, 0); const at = now.getTime();
  const first = open(); first.put(K, { ai: 'claude', sessionId: 'S', at: 1, routine: cleanRoutine({ repeat: 'daily', time: '09:00', text: '정리해 줘', on: true }, null, at - 3600e3) });
  const slot = dueSlot(first.get(K).routine, at); assert.ok(slot);
  const sent = [], told = [];
  const run = (s) => runMain({ soloStore: s, routineRuns: new Set(), routineTell, runResult, saidError: () => '', t: (k) => k, notifyRoutine: (_k, result, why) => told.push([result, why]), soloTyped: async () => ({ command: null, op: '' }),
    orchestrator: { me: { id: 1 }, emit() {}, solo: { busyKeys: () => new Set(), info: async () => ({}), prepare: async () => ({}), log: () => sent.map((id) => ({ id, type: 'me' })), chat: async () => { sent.push(`m${sent.length}`); } } } },
  `${cut('async function runRoutine(', '// 내 AI 기록은 이 Mac 에만')} return runRoutine;`)(K, slot);
  const free = block(first.file);
  await run(first);
  assert.deepEqual([sent, told, first.get(K).routine.last.result], [[], [['failed', 'core.sealed.stale']], 'failed']);
  assert.equal(dueSlot(first.get(K).routine, at + 60e3), null, '켜져 있는 동안 같은 회차를 또 하지 않음');
  kept.drop(first.file); free(); // 적지 못한 채 꺼짐
  const next = open(); assert.equal(dueSlot(next.get(K).routine, at + 60e3), slot);
  await run(next); assert.deepEqual([sent, told.length], [['m0'], 1]);
  const last = open(); assert.deepEqual([dueSlot(last.get(K).routine, at + 60e3), last.get(K).routine.last.result], [null, 'ok']);
});

test('읽지 못하던 홈 목록이 다시 읽히면 목록을 다시 그리고 예약 작업의 시계도 검', () => {
  const calls = [], made = runMain({ SoloStore: class { constructor(_d, o) { Object.assign(this, o); } }, join, app: { getPath: () => '/x' }, planRoutines: () => calls.push('시계'), orchestrator: { emit: (n) => calls.push(n) } }, `${cut('const soloStore = new SoloStore(', '\n});')}\n}); return soloStore;`);
  made.onBack(); assert.deepEqual(calls, ['soloList', '시계']);
});

test('예약 작업: 모아 적는 동안(일괄 보관·삭제)에도 회차는 보내기 전에 적음', () => {
  const s = new SoloStore(temp('settle')); s.setScope('http://one.test', 1); s.put('solo:codex:a', { ai: 'codex', sessionId: 'a', at: 1 });
  s.hold(); s.put('solo:codex:a', { name: '회차' }); assert.equal(json(s.file).sessions['solo:codex:a'].name, undefined);
  s.settle(); assert.equal(json(s.file).sessions['solo:codex:a'].name, '회차');
  const free = block(s.file); s.put('solo:codex:a', { name: '둘' }); assert.throws(() => s.settle()); free(); s.settle(); s.release();
  assert.deepEqual([json(s.file).sessions['solo:codex:a'].name, kept.saved(s.file)], ['둘', true]);
});

test('기록 지우기: 적지 못하면 한 번 알리고, 자리가 나면 스스로 적어 껐다 켜도 되돌아오지 않음', async () => {
  const dir = temp('clear'), lost = [], calls = {}; kept.onLost = () => lost.push(1);
  privateLog.configure({ dir, safeStorage: plainStorage() }); await privateLog.setScope('https://one.test', 1);
  const again = async () => { kept.drop(dir); await privateLog.setScope('', 0); await privateLog.setScope('https://one.test', 1); return privateLog.readLog(1).map((e) => e.text); };
  privateLog.appendLog(1, { type: 'me', text: '비밀' });
  const handle = new Function('ipcMain', 'kept', 'SIGN_IN_CALLS', 'trustedSender', 'mustBeSender', 'askConsent', `${cut('const HAND_SAVES = ', '// 각 ohabout 창은')} return handle;`)({ handle: (n, f) => { calls[n] = (...a) => f({}, ...a); } }, kept, new Set(), () => true, () => {}, async () => {});
  runMain({ handle, readLog: privateLog.readLog, clearLog: privateLog.clearLog, unreadLog: privateLog.unreadLog, keptOnClear: privateLog.keptOnClear, roomNo: Number, withTouched: (_r, l) => l,
    orchestrator: { jobs: new Map(), busyRooms: () => [], clearShellAttachments() {}, pruneTaskPlaces() {}, shellAttachmentLog: privateLog.readLog } }, cut("handle('ai:clearLog'", '// 공유 글에 붙일 첨부 번호'));
  const free = block(join(privateLog.scopeDir(), 'room-1.bin')), clear = async () => { const r = await calls['ai:clearLog'](1); await turn(); return [r.ok, r.data, lost.length]; };
  assert.deepEqual([await clear(), await clear()], [[true, [], 1], [true, [], 1]]);
  free(); assert.equal(kept.flush(), true); assert.deepEqual(await again(), []);
  privateLog.appendLog(1, { type: 'me', text: '또' }); assert.deepEqual([await clear(), await again()], [[true, [], 1], []], '적혔으면 조용히');
  await privateLog.setScope('', 0);
});

test('내 자료 지우기·계정 삭제: 적지 못하고 들고 있던 작업 공간 일지도 버려, 읽히지도 다시 적히지도 않음. 다른 계정의 것은 그대로 적힘', async () => {
  for (const wipe of [async (ud) => { await privateLog.wipeLogs(); return removeAll(myFiles(ud, 'https://one.test', 7).files); }, async (ud) => wipeAccountFiles(ud, 'https://one.test', 7)]) {
    const ud = temp('wipe'), folder = join(ud, 'w'); mkdirSync(folder);
    privateLog.configure({ dir: join(ud, 'private'), safeStorage: plainStorage() }); await privateLog.setScope('https://one.test', 7);
    const make = (userId) => new Workspaces({ root: () => join(ud, 'workspaces'), server: () => 'https://one.test', userId: () => userId, seal: (_r, _k, b) => b, open: (_r, _k, b) => b }); // main.mjs 와 같은 자리
    const mine = make(7), other = make(8), asks = (ws, room) => ws.readJournal(room).map((e) => e.request).filter(Boolean);
    for (const [ws, room] of [[mine, 1], [mine, 2], [other, 1]]) {
      const rec = await ws.open(room, { folder, platform: 'claude' }); if (room === 2) rmSync(join(rec.home, 'journal.bin'), { force: true }); // 첫 일지부터 적지 못한 방
      chmodSync(rec.home, 0o500); ws.journal(room, { kind: 'turn', request: '비밀' }); chmodSync(rec.home, 0o700);
    }
    assert.deepEqual([asks(mine, 1), asks(mine, 2), kept.saved()], [['비밀'], ['비밀'], false]);
    assert.deepEqual(await wipe(ud), []);
    assert.deepEqual([asks(mine, 1), asks(mine, 2)], [[], []]);
    mine.journal(1, { kind: 'turn', request: '지운 뒤' }); assert.equal(kept.flush(), true);
    assert.deepEqual([asks(mine, 1), existsSync(join(mine.dirOf(2), 'journal.bin')), asks(make(8), 1)], [['지운 뒤'], false, ['비밀']]);
    await privateLog.setScope('', 0);
  }
});

// 저장하는 자리마다: 못 적은 채 꺼지면 마지막으로 적힌 것으로 온전히 켜지고, 자리가 나 다시 적힌 뒤에 꺼지면 새 것으로 켜짐. shut: 적을 자리를 막음
let opened = 0;
const freshStore = async (dir) => { globalThis.__keptHome = dir; const { store: s } = await import(`../electron/store.mjs?place${opened += 1}`); s.setScope('one:1'); return s; };
const locked = (path, mode, back) => { chmodSync(path, mode); return () => chmodSync(path, back); };
const inConfig = (dir) => block(join(dir, 'config.json'));
const PLACES = {
  설정: { open: freshStore, write: (s, v) => { s.set('x', v); s.setRoom(3, { folder: v }); s.setScopedPrefs({ defaultAi: v }); }, read: (s) => [s.get('x'), s.room(3).folder, s.scopedPrefs().defaultAi].filter(Boolean).filter((v, i, all) => all.indexOf(v) === i).join(), shut: inConfig },
  로그인: { open: async (dir) => { const s = await freshStore(dir); return { s, list: savedAccounts(s) }; }, write: ({ s, list }, v) => { list.put({ id: 'a', base: 'b', serverUrl: 'https://one.test', userId: 1, token: v }, false); s.set('token', v); }, read: ({ s, list }) => (s.get('token') === list.list()[0]?.token ? s.get('token') : '어긋남'), shut: inConfig },
  북마크: { open: async (dir) => new Bookmarks({ store: await freshStore(dir), session: () => ({ serverUrl: 'one', userId: 1 }), online: () => false, onLost() {}, localMessage: (ref) => ({ ...ref, body: 'x' }), request: async () => { throw Object.assign(new Error('끊김'), { code: 'offline' }); } }),
    write: (b, v) => b.set(2, v === '하나' ? 1 : 2, true), read: (b) => ({ 1: '하나', 2: '둘' })[Math.max(...b.refs().map((r) => r.messageId))], shut: inConfig },
  '홈 대화 목록': { open: (dir) => { const s = new SoloStore(dir); s.setScope('one', 1); return s; }, write: (s, v) => s.put('solo:codex:a', { ai: 'codex', sessionId: 'a', at: 1, name: v }), read: (s) => s.get('solo:codex:a')?.name, shut: (_d, s) => block(s.file) },
  '에이전트 작업의 기록': { open: (dir) => new AgentChats(dir), write: (c, v) => c.append('k', { type: 'me', text: v }), read: (c) => c.read('k').at(-1).text, shut: (_d, c) => locked(c.path('k'), 0o400, 0o600) },
  '작업 공간': { open: async (dir) => { mkdirSync(join(dir, 'w'), { recursive: true }); const ws = new Workspaces({ root: () => join(dir, 'app'), server: () => 's', userId: () => 1, seal: (_r, _k, b) => b, open: (_r, _k, b) => b }); if (!ws.has(1)) await ws.open(1, { folder: join(dir, 'w'), platform: 'claude' }); return ws; },
    write: (ws, v) => { ws.setSession(1, 'claude', { id: v }); ws.journal(1, { kind: 'turn', request: v }); }, read: (ws) => (ws.session(1, 'claude').id === ws.readJournal(1).at(-1).request ? ws.session(1, 'claude').id : '어긋남'), shut: (_d, ws) => locked(ws.dirOf(1), 0o500, 0o700) },
  '예약 메시지': { open: async (dir) => { const s = new Scheduled({ dir, safeStorage: plainStorage() }); await s.open('one', 1); return s; }, write: (s, v) => s.add(2, cleanPayload({ kind: 'chat', body: v, mentions: [], files: [], meta: {} }, 2000), new Date(Date.now() + (v === '하나' ? 1e6 : 2e6)).toISOString()),
    read: (s) => s.items().map((x) => x.payload?.body ?? x.body).at(-1), shut: (dir) => block(join(Scheduled.scopeDir(dir, 'one', 1), 'scheduled.bin')) },
  '채널의 내 AI 기록': { open: async (dir) => { await privateLog.setScope('', 0); privateLog.configure({ dir, safeStorage: plainStorage() }); await privateLog.setScope('one', 1); }, write: (_s, v) => privateLog.appendLog(1, { type: 'me', text: v }), read: () => privateLog.readLog(1).at(-1).text, shut: () => block(join(privateLog.scopeDir(), 'room-1.bin')) },
};
for (const [name, p] of Object.entries(PLACES)) test(`껐다 켜기 — ${name}: 못 적은 채 꺼지면 앞의 것으로, 자리가 나 다시 적힌 뒤면 새 것으로 켜짐`, async () => {
  const dir = temp('place');
  let s = await p.open(dir); await p.write(s, '하나'); assert.equal(kept.saved(), true, '디스크가 정상이면 들고 있는 것이 없음');
  for (const fixed of [false, true]) {
    s = await p.open(dir); assert.equal(p.read(s), '하나');
    const free = p.shut(dir, s);
    try { await p.write(s, '둘'); assert.deepEqual([p.read(s), kept.saved()], ['둘', false], '이어 감'); assert.equal(kept.flush(), false); } finally { free(); }
    if (fixed) assert.equal(kept.flush(), true); else kept.drop(dir); // 꺼지면 메모리의 것은 사라짐
    assert.equal(p.read(await p.open(dir)), fixed ? '둘' : '하나');
  }
  assert.deepEqual(readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.tmp')), [], '쓰다 만 파일이 쌓이지 않음');
  globalThis.__keptHome = home;
});

test('main: 새 로그인·계정 바꾸기·위험한 값의 확인은 엄격하게 적고, 끌 때 한 번 더 적으며, 지웠다는 답은 디스크에 적힌 뒤에만', () => {
  assert.match(main, /keep: sessionKeep \}, remember\);\n  held\.signedIn/);
  assert.match(main, /store\[remember \? 'setNow' : 'set'\]\('token', token\)/);
  assert.match(main, /store\.setNow\('token', target\.token\)/);
  assert.match(main, /store\.setNow\('acpRiskyOk'/);
  assert.match(cut('function finishQuit() {', '// 정리를 마친 뒤'), /killAll\(\);[^\n]*\n  kept\.flush\(\);/);
  assert.match(cut('async function wipeLocalData()', '\n}\n'), /if \(!store\.flush\(\)\) gone = false;[^\n]*\n  return gone \?/);
  assert.match(cut('async function wipeAccountDisk(', '\n}\n'), /const rest = \[\.\.\.dropSeat\(base, userId\)[^\n]*\n  left\.push\(\.\.\.rest\); failed\.push\(\.\.\.rest\);\n  if \(!store\.flush\(\)\) failed\.push\('config'\);/);
});
