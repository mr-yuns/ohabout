// 긴 Codex 스레드의 지난 대화: thread/turns/list·thread/read(차례 전체)는 조회(infoMs, 20초)보다 오래 기다립니다(historyMs).
// 예전에는 조회와 같은 20초만 기다려, 답이 큰 스레드나 app-server 가 바쁠 때 "Codex가 답하지 않아요(thread/turns/list)"로 끝났습니다.
// 가짜 app-server 가 지난 차례 읽기에 늦게 답해도(조회 제한보다 길게) 읽히고, 그 제한을 넘기면 시간 초과로 끝나는지 봅니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setLocation } from '../electron/ai/locate.mjs';
import { codexThreadAllTurns, codexThreadTurns, CODEX_TIMEOUTS, setCodexTimeouts, stopCodex } from '../electron/ai/codex.mjs';

const SERVER = `
const rl = require('node:readline').createInterface({ input: process.stdin });
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
const turn = (id) => ({ id, status: 'completed', startedAt: 1, items: [{ type: 'userMessage', id: id + 'u', content: [{ type: 'text', text: id }] }] });
rl.on('line', (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  if (m.method === 'initialize') return out({ id: m.id, result: { userAgent: 'codex/0.172.0' } });
  if (m.method === 'thread/turns/list') return setTimeout(() => out({ id: m.id, result: { data: [turn('T2'), turn('T1')], nextCursor: 'c1' } }), 700);
  if (m.method === 'thread/read') return setTimeout(() => out({ id: m.id, result: { thread: { id: m.params.threadId, turns: [turn('T1'), turn('T2')] } } }), 700);
  out({ id: m.id, result: {} });
});
`;

test('지난 차례 읽기는 조회보다 오래 기다리고, 그 제한을 넘기면 시간 초과로 끝납니다', async () => {
  assert.ok(CODEX_TIMEOUTS.historyMs >= 60e3 && CODEX_TIMEOUTS.historyMs > CODEX_TIMEOUTS.infoMs);
  const home = mkdtempSync(join(tmpdir(), 'codex-history-'));
  const saved = { ...CODEX_TIMEOUTS };
  try {
    const server = join(home, 'server.cjs');
    writeFileSync(server, SERVER);
    const fake = join(home, 'codex');
    writeFileSync(fake, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(server)}\n`);
    chmodSync(fake, 0o755);
    setLocation('codex', fake);
    setCodexTimeouts({ initMs: 10000, infoMs: 200, historyMs: 5000 });
    const page = await codexThreadTurns('thread-1', { limit: 15 });
    assert.deepEqual(page.turns.map((t) => t.id), ['T1', 'T2']); // 최근 것부터 받은 쪽을 오래된 것부터로
    assert.equal(page.cursor, 'c1');
    assert.deepEqual((await codexThreadAllTurns('thread-1')).map((t) => t.id), ['T1', 'T2']);
    setCodexTimeouts({ historyMs: 200 });
    await assert.rejects(codexThreadTurns('thread-1', { limit: 15 }), (e) => e.code === 'codex_timeout' && /thread\/turns\/list/.test(e.message));
  } finally {
    setCodexTimeouts(saved);
    stopCodex();
    rmSync(home, { recursive: true, force: true });
  }
});
