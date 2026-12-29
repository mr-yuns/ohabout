// 계정마다 남는 쓰던 글·보내지 못한 글: App.jsx 의 정리 함수를 그대로 떼어 가짜 저장소와 돌려 봄
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as D from '../src/lib/draftKey.js';
import { draftRooms } from '../src/lib/aiRooms.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const src = read('../src/App.jsx');
const cut = (a, b) => { const i = src.indexOf(a); assert.ok(i > 0, a); const j = src.indexOf(b, i); assert.ok(j > i, b); return src.slice(i, j); };
const code = cut('const clearSessionKeys = (', '// ', ) + cut('const dropStrayDrafts = (', 'const settleHeldDrafts = (').replace(/\/\/[^\n]*$/, '') + cut('const settleHeldDrafts = (', '\n};') + '\n};';
const S = 'https://s';
const A = { serverUrl: S, userId: 1 };
const B = { serverUrl: S, userId: 2 };
// accounts: 메인이 아는 주인들(로그인해 둔 계정과 만료돼 남긴 계정, main.mjs account:owners)
const mac = (seed, accounts = []) => {
  const localStorage = { ...seed };
  for (const [k, f] of Object.entries({ getItem: (x) => localStorage[x] ?? null, setItem: (x, v) => { localStorage[x] = String(v); }, removeItem: (x) => { delete localStorage[x]; } })) Object.defineProperty(localStorage, k, { value: f, enumerable: false });
  const env = { ...D, localStorage, window: { room: { accountOwners: async () => { if (accounts instanceof Error) throw accounts; return accounts; } } } };
  const fns = new Function(...Object.keys(env), `${code}\nreturn { clearSessionKeys, dropStrayDrafts, settleHeldDrafts };`)(...Object.values(env));
  return { ...fns, localStorage, keys: () => Object.keys(localStorage).sort() };
};
// 못 올린 설정(lib/sharedPrefs.js)도 쓰던 글과 같은 규칙으로 남기고 지워요
const unsent = (id) => ({ [`sharedDirty:${S}:${id}:theme`]: '{}', [`sharedEdit:${S}:${id}:favoritePeople:1.a`]: '{}', [`sharedRefused:${S}:${id}:chatGroups`]: '1' });
const both = () => ({ ...unsent(1), ...unsent(2), ...unsent(12), [`draft:${S}:1:7`]: 'A 의 글', [`draft:${S}:1:7:unsent`]: '[]', [`draft:${S}:1:guide:7`]: '지침', [`draft:${S}:2:7`]: 'B 의 글', [`draft:${S}:12:7`]: '번호 앞이 같은 계정', lastRoom: '7', panelWidth: '300' });
const of = (id) => Object.keys(both()).filter((k) => new RegExp(`^(draft|shared[A-Z][a-z]+):${S}:${id}:`).test(k));

test('계정을 바꾸면 쓰던 글은 계정마다 그대로 남고 화면 상태만 비움', () => {
  const m = mac(both());
  m.clearSessionKeys();
  m.settleHeldDrafts(S, { id: 2 });
  assert.deepEqual(m.keys(), [...of(1), ...of(2), ...of(12), 'panelWidth'].sort());
  // 다른 계정의 화면은 자기 것만 봄
  assert.deepEqual([...draftRooms(m.keys(), S, 2, (k) => m.localStorage[k])], [7]);
  assert.deepEqual([...draftRooms(m.keys(), S, 3, (k) => m.localStorage[k])], []);
});

test('로그아웃하면 그 계정의 쓰던 글만 모두 지움', () => {
  const m = mac({ ...both(), 'draft:guide:7': '계정 없이 적힌 옛 지침' });
  m.clearSessionKeys({ gone: A });
  assert.deepEqual(m.keys(), [...of(2), ...of(12), 'panelWidth'].sort());
});

test('로그인이 만료된 계정의 글은 메인이 주인으로 알려 주는 동안 남고, 다른 사람이 로그인해 주인에서 빠지면 지움', async () => {
  const owners = [A, B];
  const m = mac(both(), owners);
  m.clearSessionKeys(); await m.dropStrayDrafts();
  assert.deepEqual(m.keys(), [...of(1), ...of(2), 'panelWidth'].sort());
  owners.shift();
  m.settleHeldDrafts(S, { id: 2 }); await m.dropStrayDrafts();
  assert.deepEqual(m.keys(), [...of(2), 'panelWidth'].sort());
});

test('번호만 같은 다른 사람이 로그인하면 앞사람의 글을 화면에 올리기 전에 지우고, 같은 사람이면 그대로', async () => {
  const m = mac(both(), [{ ...A, email: 'a@x' }, B]);
  await m.dropStrayDrafts();
  assert.equal(m.localStorage[`draft:${S}:1:owner`], 'a@x');
  m.settleHeldDrafts(S, { id: 1, email: 'a@x' });
  assert.ok(of(1).every((k) => m.keys().includes(k)));
  m.settleHeldDrafts(S, { id: 1, email: 'z@x' });
  assert.deepEqual(m.keys(), [`draft:${S}:1:owner`, ...of(2), 'lastRoom', 'panelWidth'].sort());
  assert.equal(draftRooms(m.keys(), S, 1, (k) => m.localStorage[k]).size, 0, '주인 표시는 쓰던 글로 세지 않음');
});

test('예전 앱이 만료로 남겨 둔 주인 표시: 로그인할 때까지 글을 지키고, 계정 없이 적힌 옛 지침은 그 주인의 것으로 옮김', async () => {
  const old = () => ({ ...both(), 'draft:guide:7': '옛 지침', 'draft:guide:9': '옛 지침', heldDrafts: JSON.stringify(A) });
  const m = mac(old(), []);
  m.clearSessionKeys(); await m.dropStrayDrafts();
  assert.deepEqual(m.keys(), [...of(1), 'draft:guide:7', 'draft:guide:9', 'heldDrafts', 'panelWidth'].sort());
  m.settleHeldDrafts(S, { id: 1 });
  assert.deepEqual(m.keys(), [...of(1), `draft:${S}:1:guide:9`, 'panelWidth'].sort());
  const other = mac(old(), [B]);
  other.settleHeldDrafts(S, { id: 2 }); await other.dropStrayDrafts();
  assert.deepEqual(other.keys(), [...of(2), 'lastRoom', 'panelWidth'].sort());
});

test('이 Mac 에 로그인해 두지 않은 계정의 글은 켤 때와 로그인할 때 지우고, 목록을 읽지 못하면 그대로 둠', async () => {
  const m = mac(both(), [B]);
  await m.dropStrayDrafts();
  assert.deepEqual(m.keys(), [...of(2), 'lastRoom', 'panelWidth'].sort());
  const off = mac(both(), new Error('끊김'));
  await off.dropStrayDrafts();
  assert.deepEqual(off.keys(), Object.keys(both()).sort());
});

test('계정 없이 적혀 있던 다시 올릴 지침·링크는 잃지 않고 지금 계정의 것으로 옮김', () => {
  const m = mac({ 'draft:guide:7': '옛 지침', 'draft:link:7': 'https://x', 'draft:guide:8': '옛 지침', [D.guideDraftKey(S, 1, 'guide', 8)]: '새 지침' });
  m.settleHeldDrafts(S, { id: 1 });
  assert.deepEqual({ ...m.localStorage }, { [`draft:${S}:1:guide:7`]: '옛 지침', [`draft:${S}:1:link:7`]: 'https://x', [`draft:${S}:1:guide:8`]: '새 지침' });
  assert.doesNotMatch(src, /`draft:(guide|link):/);
});

test('이 Mac 에서 내 자료를 삭제하면 보내지 못한 줄과 기다리는 줄도 비워 다시 적히지 않음', () => {
  const wiped = cut('onWiped={() => {', '}} />');
  assert.match(wiped, /for \(const x of outboxRef\.current\) stopRetry\(x\.cid\);\n\s+updateOutbox\(\(list\) => list\.filter\(\(x\) => x\.state === 'sending' \|\| \(x\.state === 'sent' && !x\.back\)\)\);/);
  assert.match(wiped, /dropWritten\(config\.serverUrl, user\.id, recentKey\);/);
  // 지우다 꺼져 켤 때 메인이 마저 지웠으면(restore 의 wiped) 화면이 적어 둔 것도, 그 사용자를 화면에 들이기 전에 지움
  assert.match(src, /if \(r\.wiped\) dropWritten\(r\.wiped, r\.user\.id, recentStorageKey\(r\.wiped, r\.user\.id\)\);[^]*?setUser\(r\.user\);/);
  const m = mac({ ...both(), 'desk:1:a': 'x', 'desk:2:a': 'x', recent1: 'x', recent2: 'x' });
  new Function('localStorage', 'deskAccountPrefix', `${/function dropWritten\([\s\S]*?\n\}\n/.exec(src)[0]}; return dropWritten;`)(m.localStorage, (_s, id) => `desk:${id}:`)(A.serverUrl, A.userId, 'recent1');
  assert.deepEqual(m.keys().filter((k) => !/^shared/.test(k)), [...of(2), ...of(12), 'desk:2:a', 'recent2', 'lastRoom', 'panelWidth'].filter((k) => !/^shared/.test(k)).sort());
});

test('목록에서 계정을 빼면 그 계정의 글만 지우고, 빼지 못했으면 남김', () => {
  const m = mac(both());
  D.dropDraftsOf(m.localStorage, A);
  assert.deepEqual(m.keys(), [...of(2), ...of(12), 'lastRoom', 'panelWidth'].sort());
  const auth = read('../src/components/Auth.jsx');
  assert.match(auth, /if \(await window\.room\.removeAccount\(a\.id, \{ drafts: hasDraftsOf\(localStorage, a\) \}\)\.catch\(\(\) => false\) && ownsDrafts\(localStorage, a\)\) dropDraftsOf\(localStorage, a\);/);
  assert.equal(auth.split('window.room.removeAccount(').length, 2, '계정을 빼는 두 단추가 같은 길을 씀');
});

test('남은 글이 있는지: 쓰던 글·보내지 못한 줄·올리지 못한 지침만 셈. 자리가 같은 다른 사람의 글은 내 것이 아님', () => {
  const at = (own) => ({ [`draft:${A.serverUrl}:${A.userId}:${own[0]}`]: own[1] });
  const has = (seed, who = A) => D.hasDraftsOf(mac(seed).localStorage, who);
  for (const own of [['7', '쓰던 글'], ['7:t3', '스레드'], ['7:unsent', '[{"text":"못 보냄"}]'], ['7:unsent:files', '["f1"]'], ['guide:7', '지침']]) assert.equal(has(at(own)), true, own[0]);
  for (const own of [['owner', 'a@x.test'], ['7', ' '], ['7:unsent', '[]'], ['7:unsent:maybe', '1'], ['7:unsent:reply', '12']]) assert.equal(has(at(own)), false, own[0]);
  assert.equal(has({ [`draft:${A.serverUrl}:${A.userId}9:7`]: '번호가 비슷한 사람' }), false);
  const other = { ...at(['7', '남의 글']), ...at(['owner', 'c@x.test']) };
  assert.deepEqual([has(other, { ...A, email: 'a@x.test' }), has(other, { ...A, email: 'c@x.test' })], [false, true]);
});

test('포트가 없는 주소의 1번과, 포트가 1번인 주소의 계정을 헷갈리지 않아요', () => {
  const bare = { serverUrl: 'http://localhost', userId: 1 }; const port = { serverUrl: 'http://localhost:1', userId: 5 };
  const own = (a, tails) => tails.map((x) => `draft:${a.serverUrl}:${a.userId}:${x}`);
  const set = (a) => ['Dirty', 'Refused'].map((k) => `shared${k}:${a.serverUrl}:${a.userId}:theme`).concat(`sharedEdit:${a.serverUrl}:${a.userId}:theme:12.ab`);
  const tails = ['owner', 'guide:7', 'link:7', 'solo:new:ai', 'memo:3', 'askSeen', 'fit7:unsent:names', '7', '7:ai', '7:popout:t3', '7:t3:unsent', '7:unsent:reply', '7:personal-share:ab', '5', '5:ai', '5:unsent'];
  const [one, two] = [[...own(bare, tails), ...set(bare)], [...own(port, tails), ...set(port)]];
  for (const [gone, left] of [[bare, two], [port, one]]) {
    const m = mac(Object.fromEntries([...one, ...two].map((k) => [k, 'x'])));
    D.dropDraftsOf(m.localStorage, gone);
    assert.deepEqual(m.keys(), [...left].sort());
    assert.deepEqual(D.strayDrafts([...one, ...two], [gone]), [...one, ...two].filter((k) => left.includes(k)));
  }
  assert.equal(D.isDraftOf('draft:http://localhost:1:5:7', 'http://localhost', 1), false);
});
