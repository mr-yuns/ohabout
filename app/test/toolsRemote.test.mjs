// 폰의 도구 화면이 부탁하는 일(electron/remoteTools.mjs): 쪽 나누기, 입력 확인, 경로·비밀값·명령 인자를 싣지 않기
import test from 'node:test';
import assert from 'node:assert/strict';
import { REMOTE_TOOL_OPS, createRemoteTools, slimMine, slimTools } from '../electron/remoteTools.mjs';
import { REMOTE_OPS } from '../electron/remoteAi.mjs';
import { REMOTE_PAGE_BYTES } from '../core/remote.mjs';

const item = (i) => ({ key: `tool-${i}`, name: `tool-${i}`, title: `Tool ${i}`, desc: '설명 '.repeat(40), kind: 'plugin', category: 'dev', markets: ['claude'], hasLogo: true, addedId: '' });
const mine = (o = {}) => ({ id: 'a', key: 'a', kind: 'mcp', title: 'A', desc: '', hasLogo: false, on: true, state: 'ready', error: '', update: '', version: '', skills: 0, commands: 0, mcps: 1, tools: 2, origin: '', account: false, needs: [], ...o });
const bad = () => Object.assign(new Error('bad'), { code: 'bad_request' });
function make(over = {}, more = {}) {
  const calls = [];
  const rec = (name, v) => async (...a) => { calls.push([name, ...a]); return typeof v === 'function' ? v(...a) : v; };
  const tools = {
    catalog: rec('catalog', { at: 5, markets: [{ id: 'company', kind: 'company', url: '', name: 'C' }, { id: 'git-1', kind: 'git', name: 'Team', url: 'ssh://git@secret.example/x', count: 1, error: '' }], items: Array.from({ length: 2000 }, (_, i) => item(i)) }),
    mine: rec('mine', { tools: [mine()], share: [{ app: 'claude', on: true, able: true }] }), setOn: rec('setOn', { tools: [mine({ on: false })] }), add: rec('add', { tool: mine(), next: 'login' }),
    setFields: rec('setFields', { tools: [mine()] }), login: rec('login', () => new Promise(() => {})), loginFailed: (...a) => calls.push(['loginFailed', ...a]), logos: rec('logos', (keys) => Object.fromEntries(keys.map((k) => [k, `data:image/png;base64,${'A'.repeat(k === 'big' ? 300e3 : 20e3)}`]))),
    detail: rec('detail', { ...item(1), long: 'See /Users/me/x', parts: [{ kind: 'mcp', name: 'db', desc: '', host: '', command: '/opt/bin/run-db --token abc' }], needs: [{ key: 'K', label: 'K', secret: true, hint: '', value: 'oops', required: true, filled: true }], website: 'http://x', version: '1', license: '', author: '' }), ...over,
  };
  return { calls, r: createRemoteTools({ tools, bad, ...more }) };
}

test('목록은 한 번에 실을 만큼만, cursor 로 끝까지 이어 받아요', async () => {
  const { r } = make();
  const got = [];
  let cursor = '', pages = 0;
  do { const p = await r.run('catalog', { cursor }); assert.ok(Buffer.byteLength(JSON.stringify(p)) <= REMOTE_PAGE_BYTES); got.push(...p.items); cursor = p.cursor; pages += 1; } while (cursor);
  assert.ok(pages > 1);
  assert.deepEqual(got.map((i) => i.key), Array.from({ length: 2000 }, (_, i) => `tool-${i}`));
  const p = await r.run('catalog', {});
  assert.deepEqual(p.markets.map((m) => [m.id, m.url]), [['git-1', '']], '저장소 주소와 빈 회사 자리는 싣지 않음');
  await assert.rejects(r.run('catalog', { cursor: '-1' }), /bad/);
});

test('경로·비밀값·명령의 인자는 싣지 않아요', async () => {
  const { r } = make();
  const d = await r.run('detail', { key: 'tool-1' });
  const text = JSON.stringify(d);
  for (const no of ['/Users/', '/opt/bin', '--token', 'abc', 'oops', 'http://x']) assert.ok(!text.includes(no), no);
  assert.equal(d.parts[0].command, 'run-db');
  const m = slimMine(mine({ error: 'no file at /Users/me/tools/x', needs: [{ key: 'T', secret: true, value: 'v', filled: true }, { key: 'P', secret: false, value: '/Users/me/data' }, { key: 'R', secret: false, value: 'kr' }] }));
  assert.deepEqual(m.needs.map((n) => [n.value, n.filled]), [['', true], ['', false], ['kr', false]]);
  assert.ok(!JSON.stringify(m).includes('/Users/'));
  assert.deepEqual((await r.run('mine', {})).share, [], '다른 앱에서도 사용은 폰에 없음');
  const many = slimTools(Array.from({ length: 600 }, (_, i) => mine({ id: `t${i}`, desc: '가'.repeat(300) })));
  assert.ok(Buffer.byteLength(JSON.stringify(many)) < REMOTE_PAGE_BYTES);
});

test('로고는 줄이고, 자리가 모자라면 남은 것은 다음에', async () => {
  const { r } = make({}, { smallLogo: () => 'data:small' });
  const keys = Array.from({ length: 40 }, (_, i) => `k${i}`);
  const first = await r.run('logos', { keys: ['big', ...keys.slice(1)] });
  assert.equal(first.big, 'data:small');
  assert.ok(Buffer.byteLength(JSON.stringify(first)) <= REMOTE_PAGE_BYTES);
});

test('입력이 다르면 하지 않고, 할 수 있는 일은 정해 둔 것뿐이에요', async () => {
  const { r, calls } = make();
  for (const [op, a] of [['setOn', { id: 'a', on: 'yes' }], ['setOn', { on: true }], ['add', {}], ['setFields', { id: 'a', values: { K: 1 } }], ['login', { id: 'other' }], ['remove', { id: 'x'.repeat(200) }]]) await assert.rejects(r.run(op, a), /bad/, op);
  assert.deepEqual(calls.filter(([n]) => n !== 'mine'), []);
  for (const no of ['share', 'marketAdd', 'marketRemove', 'addDirect', 'companyMarket', 'constructor', 'toString']) assert.equal(r.has(no), false, no);
  assert.deepEqual(REMOTE_TOOL_OPS.filter((x) => !r.has(x.slice(6))), []);
  const known = REMOTE_OPS instanceof Set ? [...REMOTE_OPS] : Array.isArray(REMOTE_OPS) ? REMOTE_OPS : Object.keys(REMOTE_OPS);
  assert.deepEqual(REMOTE_TOOL_OPS.filter((x) => !known.includes(x)), []);
});

test('로그인은 기다리지 않고 답하고, 실패하면 그 도구에 까닭을 남겨요', async () => {
  const slow = make();
  assert.equal((await slow.r.run('login', { id: 'a' })).tools.length, 1);
  const lost = Object.assign(new Error('no'), { key: 'main.tools.loginDenied' });
  const { r, calls } = make({ login: async () => { throw lost; } });
  await r.run('login', { id: 'a' });
  await new Promise((ok) => { setImmediate(ok); });
  assert.deepEqual(calls.at(-1), ['loginFailed', 'a', lost]);
});

test('오래 걸리는 추가·가져오기·업데이트는 번호로 먼저 답하고, 그 번호로 끝날 때까지 이어서 물어요', async () => {
  const ends = [];
  const wait = (v) => () => new Promise((ok, no) => { ends.push([() => ok(v), no]); });
  const { r } = make({ add: wait({ tool: mine(), next: 'login' }), importFound: wait({ tools: [mine()], notice: '하나는 못 함' }), update: wait({ tools: [mine()] }) }, { longMs: 20 });
  const a = await r.run('add', { key: 'tool-1' });
  assert.deepEqual(Object.keys(a), ['job']);
  assert.deepEqual(await r.run('add', { job: a.job }), a, '아직이면 같은 번호');
  ends[0][0]();
  assert.equal((await r.run('add', { job: a.job })).next, 'login');
  assert.equal((await r.run('add', { job: a.job })).next, 'login', '답을 받지 못한 폰이 다시 물어도 같은 답');
  assert.equal(ends.length, 1, '일은 한 번만');
  const i = await r.run('import', { ids: ['a'.repeat(16)] });
  ends[1][0]();
  assert.equal((await r.run('import', { job: i.job })).notice, '하나는 못 함', '일부 실패 알림은 끝난 뒤에');
  const u = await r.run('update', { id: 'a' });
  ends[2][1](Object.assign(new Error('받지 못함'), { code: 'failed' }));
  await assert.rejects(r.run('update', { job: u.job }), /받지 못함/);
  await assert.rejects(r.run('add', { job: u.job }), /bad/, '다른 일의 번호');
  await assert.rejects(r.run('add', { job: 'nope' }), /bad/);
});
