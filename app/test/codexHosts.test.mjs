import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CodexHosts } from '../electron/ai/codexHosts.mjs';

function personal(hosts, id) {
  const entry = hosts.forRun({ scope: 'solo:codex:' + id, foreign: true, threadId: id });
  entry.server = { proc: {}, lastUsed: 1, pending: new Map(), exitWaiters: new Set(), stop() { this.proc = null; } };
  return entry;
}

test('작업 중인 스레드와 곁 질문, 백그라운드 터미널의 app-server는 유휴 정리를 거친 뒤에도 유지됩니다', async () => {
  const hosts = new CodexHosts();
  const turn = personal(hosts, 'turn'), side = personal(hosts, 'side'), bg = personal(hosts, 'bg'), idle = personal(hosts, 'idle');
  turn.jobs++;
  side.server.exitWaiters.add(() => {});
  await hosts.prune(0, async server => server === bg.server);
  assert.ok(idle.retired);
  for (const entry of [turn, side, bg]) assert.equal(hosts.forThread(entry.threadId), entry);
  assert.equal(hosts.forThread('idle'), hosts.shared);
  assert.equal(hosts.forRun({ scope: '다른 이름', foreign: true, threadId: 'bg' }), bg);
});

test('백그라운드 작업을 조회하는 동안 다시 시작한 세션은 정리하지 않습니다', async () => {
  const hosts = new CodexHosts(), active = personal(hosts, 'reload');
  await hosts.prune(0, async () => { active.use++; return false; });
  assert.equal(hosts.forThread('reload'), active);
  await hosts.prune(0, async () => false);
  assert.ok(active.retired);
});

test('차례가 끝나면 다시 쓸 최근 세션만 남기고 오래된 유휴 프로세스를 정리합니다', async () => {
  const hosts = new CodexHosts();
  const entries = Array.from({ length: 6 }, (_, i) => personal(hosts, String(i)));
  entries.forEach((e, i) => { e.server.lastUsed = Date.now() - (10 - i) * 1000; });
  await hosts.prune(600000, async () => false);
  assert.deepEqual([...hosts.personal.values()], entries.slice(2));
});
