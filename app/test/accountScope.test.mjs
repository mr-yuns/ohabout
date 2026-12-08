// 계정 범위 지우기(electron/accountScope.mjs): 두 계정 A·B 의 자료를 만들고 A 를 지우면 A 범위만 사라지고 B 는 그대로여야 합니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { accountScopeFiles, dropAccountStore, googleKeyOf, soloChatKeys, wipeAccountFiles } from '../electron/accountScope.mjs';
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
  for (const dir of ['chats', 'search', 'trust', 'scheduled', 'botmem', 'private', 'ai-files', 'solo-files', 'svcbots', 'solo']) assert.ok(files.some((f) => f.startsWith(`/data/${dir}/`)), dir);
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
    bookmarkRefs: { [refsA]: [1], [refsB]: [2] }, reminderRefs: { [refsA]: [1], [refsB]: [2] }, threadRefs: { [refsA]: [1], [refsB]: [2] },
    lastEmail: 'keep@example.invalid',
  });
  dropAccountStore(store, BASE_A, 1);
  for (const key of ['handled', 'prefsByScope', 'rooms']) assert.deepEqual(Object.keys(store.data[key]), [`${a}:2`], key);
  for (const key of ['bookmarkRefs', 'reminderRefs', 'threadRefs']) assert.deepEqual(Object.keys(store.data[key]), [refsB], key);
  assert.equal(store.data.lastEmail, 'keep@example.invalid');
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
