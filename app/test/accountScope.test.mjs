// 계정 범위 지우기(electron/accountScope.mjs): 두 계정 A·B 의 자료를 만들고 A 를 지우면 A 범위만 사라지고 B 는 그대로여야 합니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, lutimesSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { accountScopeFiles, dropAccountStore, googleKeyOf, keepChatKeys, leftWaits, limitWaitsFile, myFiles, onlyMyChats, scopeKeyOf, soloChatKeys, sweepLeftChats, unsureChatKeys, wipeAccountFiles } from '../electron/accountScope.mjs';
import { ChatStore } from '../electron/chatStore.mjs';
import { TrustStore } from '../electron/trustStore.mjs';
import { Scheduled } from '../electron/scheduled.mjs';
import { SearchIndex } from '../electron/searchIndex.mjs';
import { AiFiles } from '../electron/aiFiles.mjs';
import { SoloStore } from '../electron/soloStore.mjs';
import { SvcHome } from '../electron/serviceBots/home.mjs';
import { chatKey } from '../electron/soloRunner.mjs';
import { AgentChats } from '../electron/agentChats.mjs';
import * as privateLog from '../electron/privateLog.mjs';
import { MyStyle } from '../electron/myStyle.mjs';
import { createI18n } from '../core/i18n/index.mjs';
import { LimitWaits } from '../electron/limitWait.mjs';
import { readKept } from '../electron/readKept.mjs';
import { removeAll, wipeNotes } from '../electron/wipeNotes.mjs';

const BASE_A = 'ohabout-server:aaaa';
const BASE_B = 'ohabout-server:bbbb';

function seed(userData, base, userId) {
  for (const path of accountScopeFiles(userData, base, userId)) {
    if (path.endsWith('.json')) { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, '{}'); } else { mkdirSync(path, { recursive: true }); writeFileSync(join(path, 'data'), 'x'); }
  }
}
const present = (userData, base, userId) => accountScopeFiles(userData, base, userId).map(existsSync);

function fakeStore(initial) {
  const data = structuredClone(initial);
  return { data, get: (key) => data[key], set: (key, value) => { data[key] = value; } };
}
const scopeKey = (base) => createHash('sha1').update(base).digest('hex').slice(0, 10);

test('같은 서버의 두 계정, 다른 서버의 같은 번호 계정: 하나를 지워도 나머지 자료는 그대로다', () => {
  const userData = mkdtempSync(join(tmpdir(), 'ohabout-scope-'));
  seed(userData, BASE_A, 1);
  seed(userData, BASE_A, 2);
  seed(userData, BASE_B, 1);
  assert.deepEqual(wipeAccountFiles(userData, BASE_A, 1), []);
  assert.ok(present(userData, BASE_A, 1).every((x) => !x), '지운 계정의 자료는 모두 사라집니다');
  assert.ok(present(userData, BASE_A, 2).every(Boolean), '같은 서버의 다른 계정');
  assert.ok(present(userData, BASE_B, 1).every(Boolean), '다른 서버의 같은 번호 계정');
});

test('범위 목록은 보관소가 쓰는 이름 규칙과 같고 공용 폴더(agent-chats·resume 등)는 포함하지 않는다', () => {
  const userData = '/data';
  const files = accountScopeFiles(userData, BASE_A, 5);
  for (const dir of ['chats', 'search', 'trust', 'scheduled', 'botmem', 'private', 'ai-files', 'solo-files', 'svcbots', 'ai-store', 'solo']) assert.ok(files.some((f) => f.startsWith(`/data/${dir}/`)), dir);
  for (const shared of ['agent-chats', 'resume', 'attachments', 'preview-tmp', 'workspaces']) assert.ok(!files.some((f) => f.includes(`/${shared}/`)), shared);
  assert.ok(files.every((f) => f.startsWith('/data/') && !f.includes('..')));
});

test('설정 파일의 계정 칸(처리한 질문·계정별 설정·방별 상태·북마크·다시 알림·스레드)도 그 계정 것만 지운다', () => {
  const a = scopeKey(BASE_A);
  const refsA = JSON.stringify([BASE_A, 1]);
  const refsB = JSON.stringify([BASE_A, 2]);
  const store = fakeStore({
    handled: { [`${a}:1`]: ['x'], [`${a}:2`]: ['y'] },
    prefsByScope: { [`${a}:1`]: { defaultFolder: '/a' }, [`${a}:2`]: { defaultFolder: '/b' } },
    rooms: { [`${a}:1`]: { 3: {} }, [`${a}:2`]: { 4: {} } },
    guideSessions: { [`${a}:1`]: ['s1'], [`${a}:2`]: ['s2'] },
    bookmarkRefs: { [refsA]: [1], [refsB]: [2] }, reminderRefs: { [refsA]: [1], [refsB]: [2] }, threadRefs: { [refsA]: [1], [refsB]: [2] },
    svcGitSeen: { [`${BASE_A}|1|/r`]: 'x', [`${BASE_A}|11|/r`]: 'y' },
    svcBotBranches: { [`${BASE_A}|1|3`]: [{ branch: 'x' }], [`${BASE_A}|11|3`]: [{ branch: 'y' }] },
    svcOwnerSeen: { [`${BASE_A}|1|svcbot:3`]: { ok: 'x' }, [`${BASE_A}|11|svcbot:3`]: { ok: 'y' }, [`${BASE_B}|1|svcbot:3`]: { ok: 'z' } },
    lastEmail: 'keep@example.invalid', prefs: { askAi: true, askAiNoticed: 'codex@2' },
  });
  dropAccountStore(store, BASE_A, 1);
  for (const key of ['handled', 'prefsByScope', 'rooms', 'guideSessions']) assert.deepEqual(Object.keys(store.data[key]), [`${a}:2`], key);
  for (const key of ['bookmarkRefs', 'reminderRefs', 'threadRefs']) assert.deepEqual(Object.keys(store.data[key]), [refsB], key);
  assert.deepEqual(Object.keys(store.data.svcGitSeen), [`${BASE_A}|11|/r`]);
  assert.deepEqual(Object.keys(store.data.svcBotBranches), [`${BASE_A}|11|3`]);
  assert.deepEqual(Object.keys(store.data.svcOwnerSeen), [`${BASE_A}|11|svcbot:3`, `${BASE_B}|1|svcbot:3`]);
  assert.equal(store.data.lastEmail, 'keep@example.invalid');
  assert.deepEqual(store.data.prefs, { askAi: true, askAiNoticed: '' }, '지운 계정이 동의했을 수 있는 옛 묻기 기록은 남은 계정이 물려받지 않음');
  dropAccountStore(fakeStore({}), BASE_A, 9); // 칸이 없어도 던지지 않음
  assert.equal(googleKeyOf(BASE_A, 1), `${BASE_A}|1`);
});

const fakeSafe = () => ({ isEncryptionAvailable: () => true, encryptString: (t) => Buffer.from(`X:${t}`), decryptString: (b) => Buffer.from(b).toString().slice(2) });

test('지우는 위치가 각 보관소가 실제로 쓰는 위치와 같다(이름 규칙을 보관소 코드와 직접 비교)', async () => {
  const ud = mkdtempSync(join(tmpdir(), 'ohabout-scope-real-'));
  const files = accountScopeFiles(ud, BASE_A, 7);
  assert.ok(files.includes(ChatStore.scopeDir(join(ud, 'chats'), BASE_A, 7)));
  assert.ok(files.includes(TrustStore.scopeDir(join(ud, 'trust'), BASE_A, 7)));
  assert.ok(files.includes(Scheduled.scopeDir(join(ud, 'scheduled'), BASE_A, 7)));
  const search = new SearchIndex({ dir: join(ud, 'search'), safeStorage: fakeSafe() });
  search.open(BASE_A, 7);
  assert.ok(files.includes(search.scope.dir));
  search.close();
  const ai = new AiFiles(join(ud, 'ai-files'));
  ai.setScope(BASE_A, 7);
  assert.ok(files.includes(join(ai.roomDir(3), '..')));
  const solo = new AiFiles(join(ud, 'solo-files'));
  solo.setScope(BASE_A, 7);
  assert.ok(files.includes(join(solo.roomDir(3), '..')));
  const soloStore = new SoloStore(join(ud, 'solo'));
  soloStore.setScope(BASE_A, 7);
  assert.ok(files.includes(soloStore.file));
  assert.ok(files.includes(new SvcHome({ root: () => ud, server: () => BASE_A, userId: () => 7 }).base()));
  // 내 AI 기록은 실제로 쓰고 나서 만들어진 폴더를 비교합니다.
  privateLog.configure({ dir: join(ud, 'private'), safeStorage: fakeSafe() });
  await privateLog.setScope(BASE_A, 7);
  privateLog.appendLog(3, { id: 'a', type: 'ai', text: 'x', at: new Date().toISOString() });
  privateLog.flushLogs();
  assert.ok(files.some((f) => f.startsWith(join(ud, 'private')) && existsSync(f)), '내 AI 기록 폴더');
  await privateLog.setScope(null, null);
});

test('홈 세션 정보 파일을 지우기 전에 적힌 세션의 ACP 대화 기록 이름을 읽어 대화 기록 파일을 지운다', () => {
  const ud = mkdtempSync(join(tmpdir(), 'ohabout-scope-chat-'));
  const store = new SoloStore(join(ud, 'solo'));
  store.setScope(BASE_A, 7);
  store.put('solo:cursor:1', { ai: 'cursor', sessionId: 'acp-session-a' });
  const other = new SoloStore(join(ud, 'solo'));
  other.setScope(BASE_A, 8);
  other.put('solo:cursor:1', { ai: 'cursor', sessionId: 'acp-session-b' });
  const chats = new AgentChats(join(ud, 'agent-chats'));
  chats.append(chatKey('cursor', 'acp-session-a'), { type: 'me', text: '내 이야기' });
  chats.append(chatKey('cursor', 'acp-session-b'), { type: 'me', text: '다른 계정 이야기' });
  const keys = soloChatKeys(ud, BASE_A, 7, chatKey);
  assert.deepEqual(keys, [chatKey('cursor', 'acp-session-a')]);
  wipeAccountFiles(ud, BASE_A, 7);
  for (const key of keys) chats.remove(key);
  assert.equal(chats.read(chatKey('cursor', 'acp-session-a')).length, 0);
  assert.equal(chats.read(chatKey('cursor', 'acp-session-b')).length, 1, '다른 계정의 대화 기록은 그대로');
  assert.deepEqual(soloChatKeys(ud, BASE_A, 7, chatKey), [], '정보 파일을 지운 뒤에는 읽을 수 없어요(그래서 먼저 읽어 둡니다)');
});

test('읽지 못해 옆에 남겨 둔 세션 목록도 그 계정 것이면 읽고 지우며, 번호가 앞부분만 같은 계정(7과 77)의 것은 그대로', () => {
  const ud = mkdtempSync(join(tmpdir(), 'ohabout-scope-'));
  const list = (id, sid) => {
    const file = accountScopeFiles(ud, BASE_A, id).find((f) => f.endsWith('.json'));
    const kept = file.replace(/\.json$/, '.kept-1.json');
    mkdirSync(join(ud, 'solo'), { recursive: true });
    writeFileSync(file, '{"sess');
    writeFileSync(kept, JSON.stringify({ sessions: { [`solo:gemini:${sid}`]: { ai: 'gemini', sessionId: sid } } }));
    return [file, kept];
  };
  const mine = list(7, 'mine-1');
  const theirs = list(77, 'theirs-1');
  assert.deepEqual(soloChatKeys(ud, BASE_A, 7, chatKey), [chatKey('gemini', 'mine-1')], '목록이 깨져 있어도 남겨 둔 것은 읽음');
  assert.deepEqual(wipeAccountFiles(ud, BASE_A, 7), []);
  assert.deepEqual(mine.map(existsSync), [false, false]);
  assert.deepEqual(theirs.map(existsSync), [true, true]);
});

/** 한 계정의 목록 파일을 씀. text 를 주면 그대로 */
const listOf = (ud, base, id) => accountScopeFiles(ud, base, id).find((f) => f.startsWith(join(ud, 'solo/')));
function writeList(ud, base, id, sids, { archived = [], text = null, kept = 0 } = {}) {
  mkdirSync(join(ud, 'solo'), { recursive: true });
  const file = kept ? listOf(ud, base, id).replace(/\.json$/, `.kept-${kept}.json`) : listOf(ud, base, id);
  writeFileSync(file, text ?? JSON.stringify({ sessions: Object.fromEntries(sids.map((sid) => [`solo:cursor:new-${sid}`, { ai: 'cursor', cwd: '/w', name: '이름 "sessionId":"가짜"', sessionId: sid }])), folders: ['/w'], archived: Object.fromEntries(archived.map((sid) => [`cursor:${sid}`, 1])) }));
  return file;
}

test('계정을 지울 때 이 Mac 의 다른 계정 목록이나 보관에도 있는 대화의 기록은 남김: 같은 서버의 다른 사람, 다른 서버, 옆에 남겨 둔 목록', () => {
  const UUID = 'AAAAAAAA-1111-4222-8333-444444444444';
  const others = [
    (ud) => writeList(ud, BASE_A, 8, ['both', UUID.toLowerCase()]),
    (ud) => writeList(ud, BASE_B, 7, ['both', UUID.toLowerCase()]),
    (ud) => writeList(ud, BASE_A, 8, [], { archived: ['both', UUID.toLowerCase()] }),
    (ud) => { writeList(ud, BASE_A, 8, []); writeList(ud, BASE_A, 8, ['both', UUID.toLowerCase()], { kept: 5 }); },
    (ud) => { const file = writeList(ud, BASE_A, 8, ['both', UUID.toLowerCase()]); writeFileSync(file, readFileSync(file, 'utf8').slice(0, -30)); }, // 끝이 잘림
    (ud) => { chmodSync(writeList(ud, BASE_A, 8, ['both', UUID.toLowerCase()]), 0); },
  ];
  for (const [n, other] of others.entries()) {
    const ud = mkdtempSync(join(tmpdir(), 'ohabout-scope-both-'));
    writeList(ud, BASE_A, 7, ['own', 'both', UUID], { archived: ['shelf', 'both'] });
    other(ud);
    writeFileSync(join(ud, 'solo', 'left-1-9a724d4730-9.json'), readFileSync(listOf(ud, BASE_A, 7), 'utf8')); // 계정의 목록이 아닌 파일
    const chats = new AgentChats(join(ud, 'agent-chats'));
    for (const sid of ['own', 'both', UUID, 'shelf']) chats.append(chatKey('cursor', sid), { type: 'me', text: 'x' });
    const keys = soloChatKeys(ud, BASE_A, 7, chatKey);
    assert.deepEqual([...keys].sort(), [chatKey('cursor', 'own'), chatKey('cursor', 'shelf')], `${n}`);
    for (const key of keys) chats.remove(key);
    wipeAccountFiles(ud, BASE_A, 7);
    assert.deepEqual(['own', 'both', UUID, 'shelf'].map((sid) => chats.read(chatKey('cursor', sid)).length), [0, 1, 1, 0], `${n}`);
  }
  // 남은 계정도 지우면 그때 지워짐. 읽을 길이 없는 목록(끝이 없는 링크 등)이 있으면 모두 남김
  const ud = mkdtempSync(join(tmpdir(), 'ohabout-scope-last-'));
  writeList(ud, BASE_A, 7, ['both']);
  writeList(ud, BASE_A, 8, ['both']);
  wipeAccountFiles(ud, BASE_A, 7);
  assert.deepEqual(soloChatKeys(ud, BASE_A, 8, chatKey), [chatKey('cursor', 'both')]);
  symlinkSync(listOf(ud, BASE_B, 9), listOf(ud, BASE_B, 9));
  assert.deepEqual(soloChatKeys(ud, BASE_A, 8, chatKey), []);
});

test('읽지 못한 목록이 있던 계정을 지우면 깨진 글에서 찾은 대화의 기록도 지움: 끝이나 앞이 잘림, 배열, 권한 없음, 옆에 남겨 둔 것', () => {
  const whole = (ud) => readFileSync(writeList(ud, BASE_A, 7, ['a', 'b'], { archived: ['c'] }), 'utf8');
  const cases = {
    '끝이 잘림': [(t) => t.slice(0, -3), ['a', 'b', 'c']], '가운데서 잘림': [(t) => t.slice(0, t.indexOf('"solo:cursor:new-b"') + 30), ['a']], '앞이 잘림': [(t) => t.slice(14), ['a', 'b', 'c']],
    배열: [(t) => `[${t}]`, ['a', 'b', 'c']], '가운데가 상함': [(t) => t.replace('"folders":[', '"folders":\0['), ['a', 'b', 'c']], '빈 파일': [() => '', []],
  };
  for (const [name, [spoil, want]] of Object.entries(cases)) for (const kept of [0, 3]) {
    const ud = mkdtempSync(join(tmpdir(), 'ohabout-scope-bad-'));
    const text = spoil(whole(ud));
    if (kept) writeList(ud, BASE_A, 7, []);
    writeList(ud, BASE_A, 7, [], { text, kept });
    const got = soloChatKeys(ud, BASE_A, 7, chatKey);
    assert.deepEqual(want.filter((sid) => !got.includes(chatKey('cursor', sid))), [], `${name} ${kept}`);
    assert.ok(!got.some((key) => key.includes('가짜')), '이름에 적힌 글은 번호가 아님');
    wipeAccountFiles(ud, BASE_A, 7);
    assert.deepEqual(readdirSync(join(ud, 'solo')), []);
  }
  const ud = mkdtempSync(join(tmpdir(), 'ohabout-scope-perm-'));
  chmodSync(writeList(ud, BASE_A, 7, ['a']), 0);
  assert.deepEqual(soloChatKeys(ud, BASE_A, 7, chatKey), [chatKey('cursor', 'a')]);
});

test('작업 공간은 잠근 일지 파일만 지우고 사용자의 작업 폴더·파일은 남긴다', () => {
  const ud = mkdtempSync(join(tmpdir(), 'ohabout-scope-ws-'));
  const sha1 = createHash('sha1').update(BASE_A).digest('hex').slice(0, 10);
  const room = join(ud, 'workspaces', sha1, '7', 'room-3');
  mkdirSync(join(room, 'repo'), { recursive: true });
  writeFileSync(join(room, 'repo', 'mine.txt'), '내 작업');
  writeFileSync(join(room, 'journal.bin'), 'sealed');
  writeFileSync(join(room, 'workspace.json'), '{}');
  wipeAccountFiles(ud, BASE_A, 7);
  assert.equal(existsSync(join(room, 'journal.bin')), false);
  assert.equal(existsSync(join(room, 'repo', 'mine.txt')), true);
  assert.equal(existsSync(join(room, 'workspace.json')), true);
});

test('내 방식: style-mine.json 과 style-candidates.bin 은 계정 삭제 범위 안에 있고 지워진다', async () => {
  const ud = mkdtempSync(join(tmpdir(), 'ohabout-scope-style-'));
  const files = accountScopeFiles(ud, BASE_A, 7);
  const inside = (p) => files.some((f) => p === f || p.startsWith(`${f}/`));
  const mine = new MyStyle({ api: async () => ({ rev: 0, body: null }), me: () => ({ userId: 7 }), root: () => join(ud, 'botmem'), server: () => BASE_A, candidatesDir: () => privateLog.scopeDir(), seal: privateLog.sealLocal, open: privateLog.openLocal });
  assert.ok(inside(join(mine.dir(), 'style-mine.json')), '사본 파일');
  assert.equal(privateLog.scopeDir(), '', '열쇠가 없으면 디스크에 쓰지 않음');
  privateLog.configure({ dir: join(ud, 'private'), safeStorage: fakeSafe() });
  await privateLog.setScope(BASE_A, 7);
  assert.ok(inside(join(privateLog.scopeDir(), 'style-candidates.bin')), '반복 횟수 파일');
  mine.candidates.note(1, ['aaaaaaaaaaaaaaaa']);
  const bin = join(privateLog.scopeDir(), 'style-candidates.bin');
  assert.ok(existsSync(bin));
  await privateLog.setScope(null, null);
  wipeAccountFiles(ud, BASE_A, 7);
  assert.equal(existsSync(bin), false);
});

test('이 Mac 에서 내 자료 지우기: 다른 계정의 목록이 있으면 내 대화의 기록만, 없으면 폴더째', () => {
  const ud = mkdtempSync(join(tmpdir(), 'ohabout-scope-only-'));
  assert.equal(onlyMyChats(ud, BASE_A, 7), true);
  writeList(ud, BASE_A, 7, ['a']);
  writeList(ud, BASE_A, 7, ['b'], { kept: 3 });
  assert.equal(onlyMyChats(ud, BASE_A, 7), true, '옆에 남겨 둔 내 목록은 내 것');
  writeList(ud, BASE_A, 8, []);
  assert.deepEqual([onlyMyChats(ud, BASE_A, 7), onlyMyChats(ud, BASE_B, 7)], [false, false]);
  const src = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const live = src.slice(src.indexOf('async function wipeLiveAccount'), src.indexOf('// 내 방식에서 이 Mac 에만'));
  assert.ok(live.indexOf('soloChatKeys(...mine, chatKey)') > live.indexOf('await orchestrator.dropMyWork()'), '도는 일이 멈추며 적은 것까지');
  assert.ok(live.indexOf('soloChatKeys(...mine, chatKey)') < live.indexOf('orchestrator.solo.wipe()'), '목록을 지우기 전에');
  assert.match(live, /if \(orchestrator\.me\) orchestrator\.dropGuideSessions\(\);/, '남의 지침이 든 세션 번호도');
  const wipe = src.slice(src.indexOf('async function wipeLocalData'), src.indexOf("handle('api'"));
  assert.match(wipe, /removeAll\(\[\.\.\.\(w\.all \? \[join\(ud, 'agent-chats'\)\] : \[\]\)/);
  assert.match(wipe, /wipeChats\(\.\.\.seat, w\.keys, w\.unsure\)/);
});

test('읽을 길이 없는 다른 계정의 목록이 있으면: 그 목록을 마지막으로 적은 뒤에 시작한 내 기록만 지우고, 나머지는 알 수 없는 것으로', () => {
  const ud = mkdtempSync(join(tmpdir(), 'ohabout-scope-unread-'));
  const chats = new AgentChats(join(ud, 'agent-chats'));
  const say = (sid, at) => chats.append(chatKey('cursor', sid), { type: 'me', text: 'x', at: new Date(at).toISOString() });
  const now = Date.now();
  writeList(ud, BASE_A, 7, ['old', 'new', 'both', 'moved', 'none']);
  writeList(ud, BASE_A, 9, ['both']);
  say('old', now - 60e3); utimesSync(chats.path(chatKey('cursor', 'old')), new Date(now - 60e3), new Date(now - 60e3)); // 만든 때도 함께 앞으로 가요
  say('both', now); say('new', now);
  say('moved', now - 60e3); // 옮겨 온 Mac: 파일은 새것이지만 첫 줄은 앞의 것
  const bad = listOf(ud, BASE_B, 8);
  symlinkSync(bad, bad);
  lutimesSync(bad, new Date(now - 30e3), new Date(now - 30e3));
  const read = () => [soloChatKeys(ud, BASE_A, 7, chatKey), unsureChatKeys(ud, BASE_A, 7, chatKey)].map((l) => l.map((k) => k.replace('cursor:', '')));
  assert.deepEqual(read(), [['new'], ['old', 'moved']]);
  lutimesSync(bad, new Date(now + 60e3), new Date(now + 60e3));
  assert.deepEqual(read(), [[], ['old', 'new', 'moved']]);
  rmSync(bad);
  assert.deepEqual(read(), [['old', 'new', 'moved', 'none'], []]);
});

test('목록 자리에 있는 폴더는 목록으로 세지 않아 내 기록을 모두 지우고, 보통 파일을 가리키는 링크는 셈', () => {
  const ud = mkdtempSync(join(tmpdir(), 'ohabout-scope-dir-'));
  const chats = new AgentChats(join(ud, 'agent-chats'));
  writeList(ud, BASE_A, 7, ['a', 'b']);
  for (const sid of ['a', 'b']) chats.append(chatKey('cursor', sid), { type: 'me', text: 'x', at: new Date(Date.now() - 60e3).toISOString() });
  const read = () => [soloChatKeys(ud, BASE_A, 7, chatKey), unsureChatKeys(ud, BASE_A, 7, chatKey), onlyMyChats(ud, BASE_A, 7)];
  const spot = listOf(ud, BASE_B, 8);
  mkdirSync(spot);
  symlinkSync(spot, listOf(ud, BASE_B, 9)); // 폴더를 가리키는 링크도
  assert.deepEqual(read(), [['cursor:a', 'cursor:b'].map((k) => chatKey(...k.split(':'))), [], true]);
  rmSync(spot, { recursive: true });
  assert.deepEqual(read()[2], false, '가리키는 것이 없는 링크는 알 수 없어 셈');
  const away = join(ud, 'away.json');
  writeFileSync(away, readFileSync(listOf(ud, BASE_A, 7), 'utf8').replaceAll('"b"', '"c"'));
  symlinkSync(away, spot);
  rmSync(listOf(ud, BASE_B, 9));
  assert.deepEqual(read(), [[chatKey('cursor', 'b')], [], false]);
});

test('지우지 못한 기록의 이름은 옆에 적어 두어, 정보 파일을 지운 뒤에도 다시 지울 때 찾고 다 지우면 함께 사라짐', () => {
  const ud = mkdtempSync(join(tmpdir(), 'ohabout-scope-again-'));
  const store = new SoloStore(join(ud, 'solo'));
  store.setScope(BASE_A, 7);
  store.put('solo:cursor:1', { ai: 'cursor', sessionId: 'a.b' });
  const keys = soloChatKeys(ud, BASE_A, 7, chatKey), leftFiles = () => myFiles(ud, BASE_A, 7).files.filter((path) => existsSync(path));
  store.wipe();
  assert.deepEqual([leftFiles(), soloChatKeys(ud, BASE_A, 7, chatKey)], [[], []]);
  keepChatKeys(ud, BASE_A, 7, keys);
  assert.equal(leftFiles().length, 1);
  assert.deepEqual([soloChatKeys(ud, BASE_A, 7, chatKey), soloChatKeys(ud, BASE_A, 8, chatKey)], [keys, []]);
  store.load();
  assert.deepEqual([store.get('solo:cursor:a.b'), store.sessionRules.get('cursor', 'a.b')], [null, null], '목록에는 돌아오지 않음');
  store.wipe();
  assert.deepEqual(leftFiles(), []);
});

test('이 Mac 에서 내 자료 지우기: 지우지 못한 것이 있으면 성공으로 답하지 않고, 다시 누르면 이어서 지움', async () => {
  const ud = mkdtempSync(join(tmpdir(), 'ohabout-scope-fail-'));
  const src = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const fn = [/const TEMP_COPIES = [^\n]*\n/, /function wipeChats\([\s\S]*?\n\}\n/, /async function wipeLocalData\(\) \{[\s\S]*?\n\}\n/].map((re) => re.exec(src)[0]).join('');
  const solo = new SoloStore(join(ud, 'solo'));
  solo.setScope(BASE_A, 7);
  solo.put('solo:cursor:1', { ai: 'cursor', sessionId: 'one' });
  writeList(ud, BASE_A, 8, ['two']);
  const agentChats = new AgentChats(join(ud, 'agent-chats'));
  for (const sid of ['one', 'two']) agentChats.append(chatKey('cursor', sid), { type: 'me', text: 'x' });
  let live = true, full = false;
  const deps = {
    app: { getPath: () => ud }, join, removeAll, wipes: wipeNotes({ get: () => [], set() {} }, ud), quitDecided: false, setAiStoreScope: async () => {}, botMemory: {}, myStyle: {}, appLog: { warn() {} }, agentChats, keepChatKeys, t: (k) => k,
    wipeLiveAccount: async () => { const mine = [ud, BASE_A, 7]; const out = { all: onlyMyChats(...mine), keys: soloChatKeys(...mine, chatKey), unsure: unsureChatKeys(...mine, chatKey) }; solo.wipe(); return { ...out, left: [], gone: live }; },
    orchestrator: { me: { id: 7 }, sync: async () => {} }, search: { open() {} }, chats: { open: async () => {} }, conn: {}, searchFill: {}, store: { scopeBase: () => BASE_A, set() {}, flush: () => !full },
    send() {}, scheduleReminders() {}, onScheduled() {}, prefsNow: () => ({}), videoFits: { stopAll() {} },
  };
  const wipe = new Function(...Object.keys(deps), `${fn}; return wipeLocalData;`)(...Object.values(deps));
  chmodSync(agentChats.dir, 0o500);
  assert.deepEqual(await wipe(), { wiped: false, left: 'mobile.bridge.deleteCleanup' });
  assert.equal(agentChats.read(chatKey('cursor', 'one')).length, 1);
  chmodSync(agentChats.dir, 0o700);
  assert.deepEqual(await wipe(), { wiped: true });
  assert.deepEqual(['one', 'two'].map((sid) => agentChats.read(chatKey('cursor', sid)).length), [0, 1]);
  full = true; assert.equal((await wipe()).wiped, false, '설정에서 지운 것을 디스크에 적지 못함'); full = false;
  live = false;
  assert.equal((await wipe()).wiped, false, '앞 단계에서 지우지 못한 것');
  const live2 = src.slice(src.indexOf('async function wipeLiveAccount'), src.indexOf('// 내 방식에서 이 Mac 에만'));
  assert.match(live2, /const logsGone = await wipeLogs\(\);/);
  assert.match(live2, /return \{ \.\.\.chatsLeft, left, gone: logsGone && !left\.length && !kept\.length \};\n\}/);
  assert.equal(createI18n('ko').t('mobile.bridge.deleteCleanup'), '이 기기에 남은 자료를 다 삭제하지 못했어요.');
});

/** main.mjs 의 함수를 그대로 돌려요. 주지 않은 이름은 무엇을 불러도 아무 일도 하지 않는 것으로 */
const nothing = () => new Proxy(function () {}, { get: (_t, k) => (k === 'then' ? undefined : k === Symbol.iterator ? [][Symbol.iterator].bind([]) : k === Symbol.toPrimitive ? () => '' : nothing()), apply: () => nothing() });
const soft = (own) => new Proxy(own, { has: () => true, get: (t, k) => (k === Symbol.unscopables ? undefined : Object.hasOwn(t, k) ? t[k] : k in globalThis ? globalThis[k] : nothing()) });

test('이 Mac 에서 내 자료 지우기: 한도가 풀리기를 기다리던 대화의 제목도 남지 않고 다시 이어 가지 않음. 다른 계정의 것은 그대로, 지우지 못했으면 다 지웠다고 하지 않음', async () => {
  const src = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const cut = (re) => { const m = re.exec(src); assert.ok(m, String(re)); return m[0]; };
  const code = [/const limitStore = \{[\s\S]*?\n\};\n/, /function noteWipe\([\s\S]*?\n\}\n/, /async function wipeLiveAccount\([^\n]*\) \{[\s\S]*?\n\}\n/].map(cut).join('\n');
  assert.match(src, /^const LIMIT_WAITS_FILE = limitWaitsFile\(app\.getPath\('userData'\)\);$/m);
  for (const broken of [false, true]) {
    const ud = mkdtempSync(join(tmpdir(), 'ohabout-scope-waits-')), file = limitWaitsFile(ud), mine = scopeKeyOf(BASE_A, 7), fired = [];
    const title = (account) => ({ scope: `solo:codex:${account}`, platform: 'codex', account, kind: 'five_hour', resetAt: Date.now() + 3600e3, state: 'scheduled', n: 0, hitAt: 1, usedAt: 1, title: `제목 ${account}` });
    writeFileSync(file, JSON.stringify([title(mine), title(scopeKeyOf(BASE_A, 8)), title(scopeKeyOf(BASE_B, 7))]));
    const box = { LIMIT_WAITS_FILE: file, readFileSync, readKept, writeFileSync, renameSync, process, app: { getPath: () => ud }, leftWaits, myFiles, removeAll, onlyMyChats, soloChatKeys, unsureChatKeys, chatKey, wipeLogs: async () => true, store: soft({ scopeBase: () => BASE_A }) };
    const { wipe, limitStore } = new Function('box', `with (box) { ${code}; return { wipe: wipeLiveAccount, limitStore }; }`)(soft(box));
    const waits = new LimitWaits({ ...limitStore, account: () => mine, fire: async (scope) => { fired.push(scope); } });
    waits.start();
    assert.equal(waits.list().length, 1);
    box.orchestrator = soft({ epoch: 1, me: { id: 7 }, limitWait: waits, handledKey: () => mine, dropMyWork: async () => {} });
    if (broken) chmodSync(ud, 0o500);
    const { gone } = await wipe();
    chmodSync(ud, 0o700);
    assert.equal(gone, !broken);
    assert.deepEqual([waits.list(), waits.timer], [[], null], '메모리의 기다림과 타이머도');
    if (broken) { assert.match(readFileSync(file, 'utf8'), new RegExp(`제목 ${mine}`)); assert.equal((await wipe()).gone, true, '다시 누르면 이어서 지움'); }
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).map((w) => w.title), [`제목 ${scopeKeyOf(BASE_A, 8)}`, `제목 ${scopeKeyOf(BASE_B, 7)}`]);
    assert.deepEqual(readdirSync(ud), ['limit-waits.json']);
  }
});

test('삭제한 계정의 모르는 기록: 켤 때 다른 계정의 목록을 온전히 읽게 되면 이어서 지우고, 그 계정에도 있으면 남겼다가 그 계정을 지울 때 함께 지움', () => {
  const make = () => {
    const ud = mkdtempSync(join(tmpdir(), 'ohabout-scope-left-'));
    const chats = new AgentChats(join(ud, 'agent-chats'));
    for (const sid of ['mine', 'both', 'theirs']) chats.append(chatKey('cursor', sid), { type: 'me', text: 'x', at: '2026-01-01T00:00:00.000Z' });
    const wipe = (id) => {
      const keys = soloChatKeys(ud, BASE_A, id, chatKey), unsure = unsureChatKeys(ud, BASE_A, id, chatKey);
      for (const key of keys) chats.remove(key);
      wipeAccountFiles(ud, BASE_A, id);
      if (unsure.length) keepChatKeys(ud, BASE_A, id, unsure);
    };
    const eight = listOf(ud, BASE_A, 8);
    writeList(ud, BASE_A, 7, ['mine', 'both']);
    symlinkSync(eight, eight); // 읽을 길이 없는 다른 계정의 목록
    wipe(7);
    const here = () => ['mine', 'both', 'theirs'].filter((sid) => chats.read(chatKey('cursor', sid)).length);
    const lefts = () => readdirSync(join(ud, 'solo')).filter((f) => f.includes('.kept-')).length;
    return { ud, wipe, eight, here, lefts, sweep: () => sweepLeftChats(ud, chatKey) };
  };
  const a = make();
  a.sweep();
  assert.deepEqual([a.here(), a.lefts()], [['mine', 'both', 'theirs'], 1], '읽지 못하는 동안에는 그대로');
  rmSync(a.eight);
  const file = writeList(a.ud, BASE_A, 8, ['both', 'theirs']);
  const text = readFileSync(file, 'utf8');
  writeFileSync(file, text.slice(0, text.indexOf('"solo:cursor:new-both"'))); // 깨져서 무엇이 더 있었는지 모름
  a.sweep();
  assert.deepEqual([a.here(), a.lefts()], [['mine', 'both', 'theirs'], 1], '깨진 목록이 있으면 그대로');
  writeFileSync(file, text);
  a.sweep();
  assert.deepEqual([a.here(), a.lefts()], [['both', 'theirs'], 0], '다른 계정의 것은 남김');
  a.sweep();
  a.wipe(8);
  assert.deepEqual([a.here(), a.lefts()], [[], 0]);
  // 켜기 전에 그 계정까지 지워도 적어 둔 이름이 다른 계정의 것으로 읽히지 않음
  const b = make();
  rmSync(b.eight);
  writeList(b.ud, BASE_A, 8, ['both', 'theirs']);
  assert.deepEqual([onlyMyChats(b.ud, BASE_A, 8), onlyMyChats(b.ud, BASE_A, 9)], [true, false]);
  b.wipe(8);
  assert.deepEqual(b.here(), ['mine']);
  b.sweep();
  assert.deepEqual([b.here(), b.lefts()], [[], 0]);
  // 이름이 적힌 계정의 진짜 목록(읽지 못해 옆에 둔 것)은 건드리지 않음
  const kept = writeList(b.ud, BASE_A, 9, ['x'], { kept: 4 });
  b.sweep();
  assert.ok(existsSync(kept));
  const src = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const ready = src.slice(src.indexOf('app.whenReady().then(async'));
  assert.ok(ready.indexOf('sweepLeftChats(') > 0 && ready.indexOf('sweepLeftChats(') < ready.indexOf('await openKeysAtStart();'), '아무도 로그인하기 전에');
});

test('남긴 기록 이어서 지우기의 반례: 로그인하지 않은 다른 계정의 목록이 어떤 모양이든, 그 계정의 것일 수 있는 기록과 목록에 없는 기록은 지우지 않음', (t) => {
  const make = () => {
    const ud = mkdtempSync(join(tmpdir(), 'ohabout-scope-counter-'));
    const chats = new AgentChats(join(ud, 'agent-chats'));
    for (const sid of ['mine', 'both', 'nobody']) chats.append(chatKey('cursor', sid), { type: 'me', text: 'x' });
    mkdirSync(join(ud, 'solo'));
    keepChatKeys(ud, BASE_A, 7, ['mine', 'both'].map((sid) => chatKey('cursor', sid))); // 지우기로 했지만 남긴 것
    return { ud, sweep: () => { sweepLeftChats(ud, chatKey); return ['mine', 'both', 'nobody'].filter((sid) => chats.read(chatKey('cursor', sid)).length); } };
  };
  const list = JSON.stringify({ sessions: { 'solo:cursor:both': { ai: 'cursor', sessionId: 'both' } } });
  const all = ['mine', 'both', 'nobody'], theirs = ['both', 'nobody'];
  for (const [name, base, id, text, left] of [
    ['다른 계정', BASE_A, 8, list, theirs], ['다른 서버의 같은 번호', BASE_B, 7, list, theirs],
    ['잘림', BASE_A, 8, list.slice(0, 20), all], ['가운데가 상함', BASE_A, 8, `\0${list}`, all],
    ['비었음', BASE_A, 8, '', all], ['0 으로 참', BASE_A, 8, '\0'.repeat(64), all], ['목록이 아님', BASE_A, 8, 'null', all],
  ]) {
    const x = make();
    writeFileSync(listOf(x.ud, base, id), text);
    assert.deepEqual(x.sweep(), left, name);
    writeFileSync(listOf(x.ud, base, id), list); // 그 계정이 다시 로그인해 목록이 온전해짐
    assert.deepEqual(x.sweep(), theirs, `${name} → 온전해짐`);
  }
  // 권한이 없으면 나만 읽게 풀어 읽고, 풀 수 없으면(지울 수도 바꿀 수도 없는 파일) 기다려요
  const locked = make(), file = listOf(locked.ud, BASE_A, 8);
  writeFileSync(file, list, { mode: 0 });
  execFileSync('/usr/bin/chflags', ['uchg', file]);
  t.after(() => execFileSync('/usr/bin/chflags', ['nouchg', file]));
  assert.deepEqual(locked.sweep(), all, '잠김을 풀 수 없음');
  execFileSync('/usr/bin/chflags', ['nouchg', file]);
  assert.deepEqual(locked.sweep(), theirs, '잠김을 풀어 읽음');
  // 옛 판이 옆에 둔 목록(left 표시 없음)은 계정의 것으로 봐요: 온전하면 거기 있는 것만, 깨졌으면 모두 두고 그 파일도 지우지 않아요
  for (const [text, left] of [[list, theirs], [list.slice(0, 20), all]]) {
    const x = make(), kept = listOf(x.ud, BASE_A, 9).replace('.json', '.kept-5.json');
    writeFileSync(kept, text);
    assert.deepEqual([x.sweep(), readFileSync(kept, 'utf8')], [left, text]);
  }
  // 이름을 적어 둔 파일도 표시가 없으면 옛 판의 목록과 가릴 수 없어 지우는 데 쓰지 않아요
  const old = make();
  const [note] = readdirSync(join(old.ud, 'solo')).map((f) => join(old.ud, 'solo', f));
  writeFileSync(note, JSON.stringify({ ...JSON.parse(readFileSync(note, 'utf8')), left: undefined }));
  assert.deepEqual(old.sweep(), all);
});
