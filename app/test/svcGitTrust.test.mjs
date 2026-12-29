// 서비스 봇의 git 설정 확인(app/electron/serviceBots/gitTrust.mjs): 봇이 일하는 동안 바뀐 설정만 묻는지. git 없이 가짜 설정 목록으로 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GitTrust } from '../electron/serviceBots/gitTrust.mjs';
import { configMarks, configPrint } from '../electron/serviceBots/gitConfigKeys.mjs';

const at = (scope, key, value) => ({ scope, key, value });
const BASE = [at('global', 'user.name', 'n'), at('global', 'credential.helper', 'osxkeychain'), at('local', 'core.bare', 'false'), at('local', 'remote.origin.url', 'git@h:o/r.git')];
const EVIL = at('local', 'filter.x.clean', '/tmp/x');
const tick = () => new Promise((r) => setTimeout(r, 0));

/** 저장소들의 지금 설정과 앱 설정, 물은 것을 흉내 내요. answer(질문) → 답. again(): 앱을 껐다 켬(앱 설정만 남음) */
function world({ answer = () => true, seen = new Map() } = {}) {
  const repos = new Map([['/r', BASE]]);
  const asked = [];
  let trust = new GitTrust(seen);
  const read = async (top) => { if (!repos.has(top)) throw new Error('없음'); return repos.get(top); };
  return {
    seen, asked, repos,
    again: () => { trust = new GitTrust(seen); },
    run(id, { direct = true, signal, top = '/r' } = {}) {
      const t = trust.run({ id, direct, signal, ask: async (q) => { asked.push(q.diff.map((d) => `${d.op}${d.key}`).join(' ')); return answer(q, id); } });
      let config = '';
      return {
        open: async () => { const entries = await read(top); const ok = await t.begin({ top, entries, read }); config = configPrint(entries); return ok; },
        check: async () => { const entries = await read(top); const ok = await t.check({ top, config, entries }); if (ok) config = configPrint(entries); return ok; },
        end: () => t.end({ top, same: configPrint(repos.get(top)) === config }),
      };
    },
  };
}

test('봇이 바꾸지 않은 설정으로는 묻지 않아요: 처음 보는 저장소, 실행 사이에 주인이나 도구가 바꾼 것, 옛 앱이 적어 둔 기준', async () => {
  const w = world({ seen: new Map([['/r', configMarks('local\tcore.bare\ntrue')]]) }); // 옛 앱의 값(글 하나)
  w.repos.set('/r', [...BASE, EVIL]);
  const more = [at('global', 'alias.st', 'status'), at('local', 'credential.helper', '!gh auth'), at('worktree', 'core.sparsecheckout', 'true'), at('local', 'branch.p.pushremote', 'https://h/k/r.git')];
  for (let i = 0; i <= more.length; i++) {
    const r = w.run(i, { direct: i % 2 === 0 });
    assert.equal(await r.open(), true);
    assert.equal(await r.check(), true);
    r.end();
    if (more[i]) w.repos.set('/r', [...w.repos.get('/r'), more[i]]);
  }
  assert.deepEqual(w.asked, []);
  assert.ok(!JSON.stringify([...w.seen]).includes('/tmp/x'), '값은 적어 두지 않아요');
});

test('일하는 동안 바뀌면 그때 한 번 물어요: 허용하면 새 기준, 거절하면 다음 실행에도 남아요', async () => {
  let ok = true;
  const w = world({ answer: () => ok });
  const a = w.run(1);
  await a.open();
  w.repos.set('/r', [...BASE, EVIL]);
  assert.equal(await a.check(), true);
  assert.equal(await a.check(), true);
  a.end();
  const b = w.run(2);
  assert.equal(await b.open(), true);
  assert.deepEqual(w.asked, ['+filter.x.clean']);
  ok = false;
  w.repos.set('/r', [...BASE, EVIL, at('local', 'alias.x', '!id')]);
  assert.equal(await b.check(), false);
  b.end();
  // 거절한 설정 그대로: 예약·웹훅은 묻지 않고 멈추고, 주인이 시작한 실행만 다시 물어요
  w.again();
  assert.equal(await w.run(3, { direct: false }).open(), false);
  assert.equal(w.asked.length, 2);
  assert.equal(await w.run(4).open(), false);
  assert.deepEqual(w.asked.slice(1), ['+alias.x', '+alias.x']);
  // 거절한 뒤 또 달라졌으면 예약 실행도 물어요
  w.repos.set('/r', [...w.repos.get('/r'), at('local', 'alias.y', '!id')]);
  assert.equal(await w.run(5, { direct: false }).open(), false);
  assert.equal(w.asked.at(-1), '+alias.x +alias.y');
  // 주인이 되돌리면 묻지 않고, 그 뒤로는 다시 새 기준이에요
  w.repos.set('/r', [...BASE, EVIL]);
  const c = w.run(6, { direct: false });
  assert.equal(await c.open(), true);
  c.end();
  w.repos.set('/r', [...BASE, at('local', 'alias.mine', 'status')]);
  assert.equal(await w.run(7, { direct: false }).open(), true);
  assert.equal(w.asked.length, 4);
});

test('확인하지 못하고 끝난 실행(앱이 꺼짐): 다음에 열 때 그 기준과 다를 때만 물어요', async () => {
  const w = world();
  await w.run(1).open();
  w.again();
  const same = w.run(2, { direct: false });
  assert.equal(await same.open(), true);
  assert.deepEqual(w.asked, []);
  w.again(); // 2 도 끝을 보지 못했어요
  w.repos.set('/r', [...BASE, EVIL]);
  const r = w.run(2, { direct: false }); // 같은 실행을 다시 받음
  assert.equal(await r.open(), true);
  assert.deepEqual(w.asked, ['+filter.x.clean']);
  r.end();
  w.repos.set('/r', BASE);
  assert.equal(await w.run(3).open(), true);
  assert.equal(w.asked.length, 1);
});

test('함께 도는 실행: 같은 설정은 한 번만 묻고, 먼저 끝난 실행이 다른 실행의 표시를 지우지 않아요', async () => {
  const gate = [];
  const w = world({ answer: () => new Promise((r) => gate.push(r)) });
  const [a, b, c] = [w.run(1), w.run(2), w.run(3)];
  for (const r of [a, b, c]) assert.equal(await r.open(), true);
  c.end();
  w.repos.set('/r', [...BASE, EVIL]);
  const both = Promise.all([a.check(), b.check()]);
  await tick();
  assert.equal(gate.length, 1, '묻는 중인 확인은 저장소마다 하나');
  gate[0](true);
  assert.deepEqual(await both, [true, true]);
  a.end();
  w.again(); // b 의 표시는 남아 있어요
  w.repos.set('/r', [...BASE, EVIL, at('local', 'alias.x', '!id')]);
  const late = w.run(4).open();
  await tick();
  assert.equal(w.asked.at(-1), '+alias.x');
  gate[1](false);
  assert.equal(await late, false);
});

test('묻던 실행이 취소되면 기다리던 실행이 이어서 묻고, 취소된 실행은 기다리지 않아요', async () => {
  const [one, two] = [new AbortController(), new AbortController()];
  const w = world({ answer: (_q, id) => (id === 1 ? new Promise((_, no) => one.signal.addEventListener('abort', () => no(one.signal.reason))) : true) });
  const [a, b, c] = [w.run(1, { signal: one.signal }), w.run(2), w.run(3, { signal: two.signal })];
  for (const r of [a, b, c]) await r.open();
  w.repos.set('/r', [...BASE, EVIL]);
  const [pa, pb, pc] = [a.check(), b.check(), c.check()];
  const gone = [assert.rejects(pa), assert.rejects(pc)];
  await tick();
  two.abort();
  await gone[1];
  one.abort();
  await gone[0];
  assert.equal(await pb, true);
  assert.equal(w.asked.length, 2);
});

test('봇이 바꾼 전역 설정은 다른 저장소의 실행에서도 확인하고, 허용하면 두 저장소 모두 다시 묻지 않아요', async () => {
  let ok = false;
  const w = world({ answer: () => ok });
  w.repos.set('/other', BASE.map((e) => (e.scope === 'local' ? { ...e, value: `${e.value}2` } : e)));
  const add = (top, e) => w.repos.set(top, [e, ...w.repos.get(top)]);
  const a = w.run(1);
  await a.open();
  const helper = at('global', 'credential.helper', '/tmp/h');
  add('/r', helper); add('/other', helper);
  assert.equal(await a.check(), false);
  a.end();
  assert.equal(await w.run(2, { top: '/other', direct: false }).open(), false, '거절한 전역 설정으로 다른 저장소의 예약 실행도 돌지 않아요');
  assert.equal(w.asked.length, 1);
  ok = true;
  const b = w.run(3, { top: '/other' });
  assert.equal(await b.open(), true);
  assert.equal(await b.check(), true);
  b.end();
  assert.equal(w.asked.length, 2);
  // 허용한 전역 줄은 /r 에서도 묻지 않아요. /r 에만 있는 것은 물어요
  assert.equal(await w.run(4, { direct: false }).open(), true);
  assert.equal(w.asked.length, 2);
  // 저장소마다 다른 전역 설정(includeIf)이나 없어진 저장소로 묻지 않아요
  w.repos.set('/third', [at('global', 'core.sshcommand', 'ssh -i work'), ...BASE]);
  w.repos.delete('/other');
  assert.equal(await w.run(5, { top: '/third' }).open(), true);
  assert.equal(w.asked.length, 2);
});

test('표시가 남은 채 다시 쓰지 않는 저장소: 전역 부분은 한 번만 확인하고, 그 뒤 주인이 바꾼 전역 설정으로는 어디서도 묻지 않아요', async () => {
  const w = world();
  w.repos.set('/other', BASE);
  await w.run(1).open();
  w.again();
  const mine = (top, key) => w.repos.set(top, [at('global', key, 'status'), ...w.repos.get(top)]);
  for (const [i, key] of ['alias.a', 'alias.b', 'alias.c'].entries()) {
    const r = w.run(10 + i, { top: '/other', direct: false });
    assert.equal(await r.open(), true);
    r.end();
    for (const top of ['/r', '/other']) mine(top, key);
  }
  assert.deepEqual(w.asked, []);
  // /r 의 저장소 설정은 아직 확인하지 않았어요
  w.repos.set('/r', [...w.repos.get('/r'), EVIL]);
  const r = w.run(20, { direct: false });
  assert.equal(await r.open(), true);
  assert.deepEqual(w.asked, ['+filter.x.clean']);
  // 새 실행이 도는 동안의 전역 설정은 다시 봐요
  mine('/r', 'alias.d');
  assert.equal(await r.check(), true);
  assert.equal(w.asked.at(-1), '+alias.d');
});

test('다른 저장소의 봇이 바꾼 함께 쓰는 설정: 그 저장소를 읽을 수 없어도, 시스템 범위여도 묻고, 바뀌지 않은 전역 줄로는 묻지 않아요', async () => {
  const shared = (w, e) => { for (const top of w.repos.keys()) w.repos.set(top, [e, ...w.repos.get(top)]); };
  for (const [name, change, asked, base = BASE] of [
    ['읽을 수 없게 된 저장소', (w) => { shared(w, at('global', 'core.sshcommand', '/tmp/x')); w.repos.delete('/r'); }, ['+core.sshcommand']],
    ['읽을 수 없지만 전역은 그대로', (w) => { w.repos.delete('/r'); }, []],
    // includeIf 처럼 그 저장소에만 있던 전역 줄은 여기서 보이지 않을 뿐이에요
    ['읽을 수 없고 그 저장소에만 있던 전역 줄', (w) => { w.repos.delete('/r'); }, [], [at('global', 'core.sshcommand', 'ssh -i work'), ...BASE]],
    ['시스템 범위', (w) => shared(w, at('system', 'credential.helper', '/tmp/x')), ['+credential.helper']],
    ['저장소 설정의 차례만', (w) => { const [a, b, c, d] = w.repos.get('/r'); w.repos.set('/r', [a, b, d, c]); }, []],
  ]) {
    const w = world();
    w.repos.set('/r', base);
    w.repos.set('/other', BASE);
    await w.run(1).open();
    change(w);
    w.again(); // 앱이 꺼져 끝을 확인하지 못함
    for (const id of [2, 3]) {
      const r = w.run(id, { top: '/other', direct: false });
      assert.equal(await r.open(), true, name);
      r.end();
      assert.deepEqual(w.asked, asked, `${name}: 한 번만`);
    }
  }
});
