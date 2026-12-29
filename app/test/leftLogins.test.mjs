// 끊긴 채 로그아웃한 로그인을 이어졌을 때 서버에서도 끝내기(PA7-08): 서버의 "로그인한 기기"에 이 Mac 이 남지 않게
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LeftLogins } from '../electron/leftLogins.mjs';

const login = (n) => ({ serverUrl: 'https://room.example.com', token: `t${n}` });
function make(answers) {
  const kept = { list: [] }; const asked = []; let runs = 0;
  const left = new LeftLogins({
    read: () => kept.list, write: (list) => { kept.list = list; },
    post: async (s) => { asked.push(s.token); const a = answers.shift(); if (a instanceof Error) throw a; return a; },
    later: () => ({ failed: () => { runs += 1; }, done() {}, stop() {} }),
  });
  return { left, kept, asked, runs: () => runs };
}

test('서버에 닿으면 바로 끝나고 아무것도 남기지 않아요', async () => {
  const m = make([200]);
  await m.left.end(login(1));
  assert.deepEqual([m.kept.list, m.asked, m.runs()], [[], ['t1'], 0]);
});

test('끊겨 있거나 서버가 잘못되면 적어 두었다가 이어지면 끝내요', async () => {
  const m = make([new Error('offline'), 503, 200]);
  await m.left.end(login(1));
  assert.deepEqual(m.kept.list, [login(1)]);
  assert.equal(m.runs(), 1, '스스로 다시 해요');
  await m.left.flush();
  assert.deepEqual(m.kept.list, [login(1)], '아직 안 되면 그대로');
  await m.left.flush();
  assert.deepEqual(m.kept.list, [], '되면 지워요');
});

test('서버에 보내기 전에 먼저 적어요: 답을 기다리는 사이 앱이 꺼져도 다음에 켤 때 끝내요', async () => {
  const kept = { list: Array.from({ length: 10 }, (_, i) => login(i)) };
  let go;
  let seen;
  const left = new LeftLogins({ read: () => kept.list, write: (list) => { kept.list = list; }, post: () => { seen = kept.list.map((s) => s.token); return new Promise((ok) => { go = ok; }); }, later: () => ({ failed() {}, done() {}, stop() {} }) });
  const ending = left.end(login('new'));
  assert.deepEqual(seen, [...Array.from({ length: 10 }, (_, i) => `t${i}`), 'tnew'], '보내는 순간 이미 적혀 있고, 앞에 적어 둔 것도 밀려나지 않아요');
  go(200);
  await ending;
  assert.equal(kept.list.length, 10, '바로 끝났으면 이것만 지워요');
  left.note({ serverUrl: 'https://room.example.com', token: '' });
  left.note(login(3));
  assert.equal(kept.list.length, 10, '빈 로그인과 이미 적은 것은 적지 않아요');
  const main = fs.readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const remove = main.slice(main.indexOf("handle('account:remove'"), main.indexOf("handle('auth:logout'"));
  assert.ok(remove.indexOf('leftLogins.note(target)') > 0 && remove.indexOf('leftLogins.note(target)') < remove.indexOf('forgetLoginOf(target)'), '목록에서 빼기 전에 적어요');
});

test('모두 끝나면 다시 하는 간격이 처음으로 돌아가요', async () => {
  let done = 0;
  const kept = { list: [login(1), login(2)] };
  const answers = [200, new Error('offline'), 200];
  const left = new LeftLogins({ read: () => kept.list, write: (list) => { kept.list = list; }, post: async () => { const a = answers.shift(); if (a instanceof Error) throw a; return a; }, later: () => ({ failed() {}, done() { done += 1; }, stop() {} }) });
  await left.flush();
  assert.deepEqual([kept.list, done], [[login(2)], 0]);
  await left.flush();
  assert.deepEqual([kept.list, done], [[], 1]);
});

test('이미 끝난 로그인(401)이라는 답이면 더 묻지 않아요', async () => {
  const m = make([new Error('offline'), 401]);
  await m.left.end(login(1));
  await m.left.flush();
  assert.deepEqual([m.kept.list, m.asked], [[], ['t1', 't1']]);
});

test('여럿이 남으면 하나가 안 돼도 나머지는 끝내고, 겹쳐 돌지 않아요', async () => {
  const m = make([new Error('x'), new Error('x'), new Error('x'), 200]);
  await m.left.end(login(1));
  await m.left.end(login(2));
  await Promise.all([m.left.flush(), m.left.flush()]);
  assert.deepEqual(m.kept.list, [login(1)]);
  assert.deepEqual(m.asked, ['t1', 't2', 't1', 't2']);
});

test('로그아웃과 다른 계정 로그아웃이 모두 이 길을 써요', () => {
  const main = fs.readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(main, /\/api\/logout'\)\.catch\(\(\) => \{\}\)/, '실패를 삼키지 않아요');
  assert.match(main, /if \(!park\) await leftLogins\.end\(/);
  assert.match(main, /async function logoutParked\(a, ms = 5000\) \{\n  await leftLogins\.end\(/);
  assert.match(main, /leftLogins\.flush\(\)/);
  assert.match(main, /read: \(\) => store\.raw\('leftLogins'\)/, '잠긴 줄도 그대로 읽어 지우지 않아요');
  // 켤 때는 잠금을 푼 뒤에 끝내요
  assert.ok(main.indexOf('  await openKeysAtStart();') > 0 && main.indexOf('  await openKeysAtStart();') < main.indexOf("await placeAsk('launch')"));
  assert.ok(main.slice(main.indexOf('function startMain()')).includes('void leftLogins.flush();'));
});
