// 계정 범위 지우기(electron/accountScope.mjs): 두 계정 A·B 의 자료를 만들고 A 를 지우면 A 범위만 사라지고 B 는 그대로여야 합니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { accountScopeFiles, dropAccountStore, googleKeyOf, wipeAccountFiles } from '../electron/accountScope.mjs';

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
