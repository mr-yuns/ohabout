// AI에게 묻기의 처음 안내 기록과 계정의 보내기 동의 철회: 폰에서 거두면 Mac 도 멈추고 다시 안내하되, 모르거나 원래 없던 것을 철회로 보지 않아요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAskNotice } from '../electron/askNotice.mjs';
import { askNoticeKey } from '../core/appActions.mjs';

const WIDE = askNoticeKey('codex'), PLAIN = askNoticeKey('codex', false);
const T1 = '2026-12-24T01:00:00.000Z', T2 = '2026-12-24T02:00:00.000Z';
const gone = (at, provider = 'codex') => ({ grants: [], revoked: [{ provider, scope: 'ask', at }] });

// 이 Mac: 계정마다 설정 칸(scoped)과 서버의 동의(servers)가 따로 있고, 예전 판이 모든 계정과 함께 쓰던 기록 하나(prefs)가 남아 있을 수 있어요.
function mac(noticed, server = { grants: [] }, { old = '', accounts = [1] } = {}) {
  const data = { prefs: { askAi: true, askAiNoticed: old }, scoped: Object.fromEntries(accounts.map((id) => [id, { localAgents: ['codex'] }])) };
  if (noticed !== undefined) data.scoped[1].askAiNoticed = noticed;
  const m = { data, server, servers: {}, user: 1, told: 0 };
  m.notice = createAskNotice({
    store: { get: (k) => data[k], set: (k, v) => { data[k] = v; }, scopedPrefs: () => data.scoped[m.user] || {}, setScopedPrefs: (p) => { data.scoped[m.user] = { ...data.scoped[m.user], ...p }; },
      onlyAccount: () => Object.keys(data.scoped).length === 1 && Object.hasOwn(data.scoped, m.user) },
    consents: async () => { const s = m.servers[m.user] ?? m.server; return typeof s === 'function' ? s() : s; }, who: () => m.user, changed: () => { m.told += 1; }, waitMs: 30,
  });
  m.sync = async () => { await m.notice.sync(); return m.notice.seen('codex', false); };
  m.login = (user) => { m.user = user; m.notice.adopt(); return m.sync(); };
  m.saved = (user = m.user) => data.scoped[user]?.askAiNoticed;
  return m;
}
const allowed = { grants: [{ provider: 'codex', scope: 'ask', roomId: null, version: 1 }], revoked: [] };
const offline = () => { throw new Error('offline'); };
const in97 = (m) => m.data.prefs.askAiNoticed === 'codex@2'; // 1.0.97 의 판정: 공용 기록 하나를 넓은 안내의 값과 견줌

test('폰에서 철회하면 다음 확인에서 멈추고, 다시 동의하면 같은 철회로 또 묻지 않음. 그 뒤의 새 철회는 다시 반영', async () => {
  const m = mac(WIDE, { grants: [{ provider: 'codex', scope: 'ask', roomId: null, version: 1 }] });
  assert.equal(await m.sync(), true);
  m.server = gone(T1);
  assert.equal(await m.sync(), false);
  assert.deepEqual([m.data.scoped[1].localAgents, m.saved(), m.told], [['codex'], '', 1], '다른 설정은 그대로, 화면에 알림');
  assert.equal(m.notice.accept(PLAIN, 'codex', false), true);
  assert.equal(await m.sync(), true, 'Mac 에서만 다시 동의해 계정 기록이 없어도');
  m.server = gone(T2);
  assert.equal(await m.sync(), false);
});

test('Mac 에서만 동의해 계정 기록이 없는 사람, 철회를 알려 주지 않는 옛 서버는 그대로 물음', async () => {
  for (const server of [{ grants: [] }, { grants: [], revoked: null }, null]) assert.equal(await mac(WIDE, server).sync(), true);
  assert.equal(await mac(WIDE, gone(T1, 'claude')).sync(), true, '다른 에이전트의 철회');
  assert.equal(await mac(WIDE, { grants: [], revoked: [{ provider: 'codex', scope: 'private', at: T1 }] }).sync(), true, '다른 용도의 철회');
});

test('꺼져 있던 다른 Mac: 켜서 처음 확인할 때 지난 철회를 반영', async () => {
  assert.equal(await mac(PLAIN, gone(T1)).sync(), false);
  // 그사이 철회했다가 폰에서 다시 허용했으면 철회가 남지 않아 그대로 물어요
  assert.equal(await mac(PLAIN, { grants: [{ provider: 'codex', scope: 'ask', roomId: null, version: 1 }] }).sync(), true);
});

test('연결이 안 되거나 늦으면 마지막으로 안 상태를 따르고 막지 않음. 늦게 온 답은 그때 반영', async () => {
  const m = mac(WIDE, () => { throw new Error('offline'); });
  assert.equal(await m.sync(), true);
  let answer;
  m.server = () => new Promise((r) => { answer = r; });
  assert.equal(await m.sync(), true, '답을 끝까지 기다리지 않음');
  answer(gone(T1));
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(m.notice.seen('codex', false), false);
  m.server = () => { throw new Error('offline'); };
  assert.equal(await m.sync(), false, '철회를 안 뒤에 끊기면 계속 멈춤');
});

test('확인하는 사이: 새로 한 동의는 지우지 않고, 계정이 바뀌면 반영하지 않음', async () => {
  for (const [during, want] of [[(m) => m.notice.accept(WIDE, 'codex', true), WIDE], [(m) => { m.user = 2; }, 'codex@1']]) {
    const m = mac('codex@1', gone(T1));
    m.server = async () => { during(m); return gone(T1); };
    await m.notice.sync();
    assert.equal(m.saved(1), want);
    if (m.user === 2) assert.equal(m.saved(2), undefined);
  }
});

test('폰이 읽은 안내의 값은 지금 안내와 같을 때만 적음', () => {
  const m = mac('');
  for (const [key, assist] of [[WIDE, false], [PLAIN, true], [askNoticeKey('claude'), true], ['', true]]) assert.equal(m.notice.accept(key, 'codex', assist), false);
  assert.equal(m.saved(), '');
  assert.equal(m.notice.accept(PLAIN, 'codex', false), true);
  assert.deepEqual([m.notice.seen('codex', false), m.notice.seen('codex', true)], [true, false], '좁게 알린 뒤 도구를 쓰게 되면 다시');
});

test('계정을 오가도 기록이 섞이지 않음: A 가 철회한 뒤 B 가 동의해도, A 로 돌아오면 다시 안내', async () => {
  const m = mac(PLAIN, undefined, { accounts: [1, 2] });
  m.servers = { 1: gone(T1), 2: { grants: [], revoked: [] } };
  assert.equal(await m.login(1), false);
  assert.equal(await m.login(2), false, 'B 는 아직 안내를 보지 않음');
  assert.equal(m.notice.accept(PLAIN, 'codex', false), true);
  assert.equal(await m.sync(), true);
  assert.equal(await m.login(1), false, 'A 는 여전히 철회한 상태');
  m.servers[1] = offline;
  assert.equal(await m.sync(), false, '끊겨 있어도');
  m.notice.accept(PLAIN, 'codex', false);
  m.servers[2] = gone(T2);
  assert.deepEqual([await m.login(2), await m.login(1)], [false, true], 'B 의 철회가 A 의 동의를 지우지 않음');
});

test('업데이트 직후, 이 Mac 을 한 계정만 써 왔으면: 연결이 없어도 옛 기록을 그대로 옮겨 다시 묻지 않음', async () => {
  const m = mac(undefined, offline, { old: WIDE });
  assert.equal(await m.login(1), true);
  assert.equal(m.saved(), WIDE);
  assert.equal(await mac(undefined, gone(T1), { old: WIDE }).login(1), false, '그사이 철회했으면 옮긴 뒤 곧바로 반영');
  assert.equal(await mac(undefined, offline, { old: '' }).login(1), false, '옛 기록이 없으면 처음 안내');
});

test('업데이트 직후, 계정이 여럿이면: 서버에 동의가 있는 계정만 옮기고, 확인하지 못하면 다시 물음', async () => {
  const m = mac(undefined, undefined, { old: WIDE, accounts: [1, 2, 3] });
  m.servers = { 1: allowed, 2: { grants: [{ provider: 'claude', scope: 'ask' }, { provider: 'codex', scope: 'private' }] }, 3: offline };
  assert.deepEqual([await m.login(1), m.saved()], [true, WIDE]);
  assert.deepEqual([await m.login(2), m.saved()], [false, ''], '다른 에이전트·다른 용도의 동의는 아님');
  assert.deepEqual([await m.login(3), m.saved(), m.notice.pending()], [false, undefined, true]);
  m.servers[3] = allowed;
  assert.deepEqual([await m.sync(), m.notice.pending()], [true, false], '이어진 뒤 확인되면 옮김');
  // 확인하지 못한 채 새로 동의했으면 그 기록이 남고, 뒤늦은 확인이 지우지 않음
  const n = mac(undefined, offline, { old: WIDE, accounts: [1, 2] });
  await n.login(1);
  n.notice.accept(PLAIN, 'codex', false);
  n.server = { grants: [], revoked: [] };
  assert.deepEqual([await n.sync(), n.saved()], [true, PLAIN]);
});

test('이 Mac 에 처음 로그인한 계정은 남의 옛 기록을 물려받지 않음', async () => {
  const m = mac(undefined, { grants: [], revoked: [] }, { old: WIDE, accounts: [1] });
  assert.equal(await m.login(9), false);
  const alone = mac(undefined, offline, { old: WIDE });
  alone.data.scoped = {}; // 옛 기록을 남긴 계정의 칸이 지워짐
  assert.equal(await alone.login(9), false);
});

test('1.0.97 로 되돌려도 막히거나 철회를 어기지 않고, 다시 올려도 이 계정의 기록이 이김', async () => {
  const kept = mac(undefined, { grants: [], revoked: [] }, { old: WIDE });
  await kept.login(1);
  assert.equal(in97(kept), true, '옮긴 뒤에도 옛 기록은 남아 있어 다시 묻지 않음');
  const m = mac(undefined, gone(T1), { old: WIDE });
  await m.login(1);
  assert.equal(in97(m), false, '철회했으면 옛 기록도 지워 1.0.97 도 다시 안내');
  m.data.prefs.askAiNoticed = 'codex@2'; // 되돌린 1.0.97 에서 누군가 동의
  assert.equal(await m.login(1), false, '누구의 동의인지 몰라 새 판에서는 다시 안내');
  const fresh = mac('', { grants: [], revoked: [] });
  fresh.notice.accept(PLAIN, 'codex', false);
  assert.equal(in97(fresh), false, '새 판에서만 동의한 사람은 1.0.97 에서 안내를 한 번 더 봄');
});
