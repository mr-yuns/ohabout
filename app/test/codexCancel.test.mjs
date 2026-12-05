import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('Codex: 시작 응답 전 취소와 후속 입력을 각각 원래 턴으로 보낸다', () => {
  const home = mkdtempSync(join(tmpdir(), 'codex-cancel-'));
  try {
    const bin = join(home, 'bin'); const work = join(home, 'work');
    mkdirSync(bin, { recursive: true }); mkdirSync(work);
    const fake = join(bin, 'codex');
    writeFileSync(fake, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(fileURLToPath(new URL('./support/fake-codex.cjs', import.meta.url)))} "$@"\n`);
    chmodSync(fake, 0o755);
    const modeFile = join(home, 'mode');
    const logFile = join(home, 'log');
    const wireFile = join(home, 'wire');
    const startReleaseFile = join(home, 'release-start');
    writeFileSync(modeFile, 'late-start');
    writeFileSync(logFile, '');
    writeFileSync(wireFile, '');
    const app = fileURLToPath(new URL('../electron/', import.meta.url));
    const script = `
      import { readFileSync, writeFileSync } from 'node:fs';
      import { setTimeout as sleep } from 'node:timers/promises';
      const { setLocation } = await import(${JSON.stringify(`${app}ai/locate.mjs`)});
      setLocation('codex', ${JSON.stringify(fake)});
      const { runCodex, setCodexTimeouts, stopCodex, codexAvailable } = await import(${JSON.stringify(`${app}ai/codex.mjs`)});
      setCodexTimeouts({ initMs: 5000, requestMs: 5000, infoMs: 3000, stuckMs: 5000 });
      const args = (signal) => ({ mode: 'chat', cwd: ${JSON.stringify(work)}, prompt: 'x', system: '', askApproval: async () => 'deny', signal });
      await codexAvailable();
      const first = new AbortController();
      const readLog = () => readFileSync(${JSON.stringify(logFile)}, 'utf8').trim().split('\\n').filter(Boolean);
      const cancelled = runCodex(args(first.signal)).catch((e) => ({ code: e.code || e.message }));
      // 실행기가 첫 turn/start를 받은 뒤까지 기다립니다. 시작 응답은 별도의 표식이 생길 때까지 실행기가 보류합니다.
      const receivedStart = () => readFileSync(${JSON.stringify(wireFile)}, 'utf8').includes('"method":"turn/start"');
      const deadline = Date.now() + 6000;
      while (!receivedStart() && Date.now() < deadline) await sleep(10);
      if (!receivedStart()) throw new Error('첫 시작 요청을 기다리는 시간이 지났어요.');
      const beforeCancel = readLog();
      first.abort('user');
      let earlySend;
      const next = runCodex({...args(), onSteer: handle => {
        if (handle) earlySend = handle.send('바로 이어서');
      }}).then((r) => r.text);
      writeFileSync(${JSON.stringify(startReleaseFile)}, '');
      const cancelledResult = await cancelled;
      const nextResult = await next;
      const accepted = await earlySend;
      stopCodex();
      console.log(JSON.stringify({ beforeCancel, cancelled: cancelledResult, next: nextResult, accepted, log: readLog() }));`;
    const run = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], {
      env: {
        ...process.env, HOME: home, FAKE_CWD: work, FAKE_CODEX_MODE_FILE: modeFile, FAKE_CODEX_LOG: logFile,
        FAKE_CODEX_WIRE: wireFile, FAKE_CODEX_START_RELEASE: startReleaseFile,
      },
      encoding: 'utf8', timeout: 15000,
    });
    assert.equal(run.status, 0, `status=${run.status} signal=${run.signal} stdout=${run.stdout} stderr=${run.stderr}`);
    const out = JSON.parse(run.stdout.trim().split('\n').at(-1));
    assert.deepEqual(out.beforeCancel, []);
    assert.deepEqual(out.cancelled, { code: 'aborted' });
    assert.equal(out.next, '진짜 답');
    assert.equal(out.accepted, true);
    assert.deepEqual(out.log.filter(line => line.startsWith('steer:')), ['steer:u2']);
    assert.deepEqual(out.log.slice(0, 4), ['start', 'interrupt:u1', 'completed-interrupt:u1', 'start'], JSON.stringify(out));
  } finally { try { rmSync(home, { recursive: true, force: true }); } catch {} }
});
