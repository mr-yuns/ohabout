// 안정화: Codex app-server 가 답하지 않거나 곧바로 끝나도 내 AI 가 멈춘 채로 남지 않는지 봅니다(가짜 서버 test/support/fake-codex.cjs).
//   · 멈춤 신호를 받으면 thread/start 를 기다리지 않고 끝나고, 기다리던 요청은 pending 에서 빠짐(5분 쉬면 내리기가 다시 동작)
//   · 답이 없으면 시간 초과로 끝나고 그 app-server 를 내림 → 다음 작업은 새로 띄운 app-server 로 됨(한 줄이 막히지 않음)
//   · 띄우자마자 끝나도(EPIPE) 메인 프로세스의 처리하지 못한 예외가 되지 않음
//   · 실패하면 stderr 의 끝을 오류 상세(detail)에 싣되, 비밀값은 가림
// 이 Mac 에 진짜 codex 가 있어도 띄우지 않게 실행 파일 위치를 가짜로 정합니다(setLocation).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('Codex 멈춤·시간 초과·곧바로 끝남: 작업이 끝나고, pending 이 비고, 다음 작업은 새 app-server 로 됨', () => {
  const home = mkdtempSync(join(tmpdir(), 'codex-stall-'));
  try {
    const bin = join(home, 'bin');
    const work = join(home, 'work');
    mkdirSync(bin, { recursive: true });
    mkdirSync(work);
    const fake = join(bin, 'codex');
    writeFileSync(fake, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(fileURLToPath(new URL('./support/fake-codex.cjs', import.meta.url)))} "$@"\n`);
    chmodSync(fake, 0o755);
    const modeFile = join(home, 'mode');
    const app = fileURLToPath(new URL('../electron/', import.meta.url));
    const script = `
      import { writeFileSync } from 'node:fs';
      const uncaught = [];
      process.on('uncaughtException', (e) => uncaught.push(String(e?.code || e?.message)));
      process.on('unhandledRejection', (e) => uncaught.push(String(e?.code || e?.message)));
      const { setLocation } = await import(${JSON.stringify(`${app}ai/locate.mjs`)});
      setLocation('codex', ${JSON.stringify(fake)});
      const { runCodex, setCodexTimeouts, codexState, stopCodex, codexInfo, codexAvailable } = await import(${JSON.stringify(`${app}ai/codex.mjs`)});
      // 첫 응답(initialize) 시간 제한은 넉넉히 둡니다: 부하 걸린 러너에서 가짜 app-server 가 400ms 안에 못 뜨면 미리 띄우기가 실패하고,
      // [멈춤]이 다시 띄우는 중(initialize 대기)에 와서 1) 이 시험하려는 상황이 아니게 됩니다(CI 에서 pending 1 로 실패). 4) 직전에만 줄입니다.
      setCodexTimeouts({ initMs: 10000, requestMs: 400, infoMs: 300, stuckMs: 300 });
      const mode = (m) => writeFileSync(${JSON.stringify(modeFile)}, m);
      const args = (signal) => ({ mode: 'chat', cwd: ${JSON.stringify(work)}, prompt: 'x', system: '', askApproval: async () => 'deny', signal });
      const outcome = async (p) => { const t = Date.now(); try { const r = await p; return { ok: r.text, ms: Date.now() - t }; } catch (e) { return { code: e.code || e.message, detail: e.detail || '', ms: Date.now() - t }; } };
      const out = {};
      // 1) thread/start 에 답이 없는데 [멈춤]: 기다리지 않고 끝남, 기다리던 요청은 거둠
      mode('silent-start');
      // app-server 를 먼저 띄워 둠: 부하로 늦게 뜨면 [멈춤]이 thread/start 가 아니라 initialize 를 기다리는 중에 와서 시험하려는 상황이 아님
      await codexAvailable();
      const ac = new AbortController();
      setTimeout(() => ac.abort('user'), 100);
      out.aborted = await outcome(runCodex(args(ac.signal)));
      out.afterAbort = codexState();
      // 2) 같은 app-server 가 계속 답하지 않음: 시간 초과로 끝나고 그 app-server 를 내림
      out.timedOut = await outcome(runCodex(args()));
      out.afterTimeout = codexState();
      // 3) 다음 작업은 새로 띄운 app-server 로 정상 진행(줄이 막히지 않음)
      mode('');
      out.next = await outcome(runCodex(args()));
      stopCodex();
      // 3-1) 다른 방의 작업이 도는 동안 줄 서 있던 작업을 멈춤: 줄 선 작업만 바로 끝나고, 도는 작업은 그대로 끝까지 감
      mode('slow-turn');
      let over = false;
      const running = outcome(runCodex(args())).finally(() => { over = true; });
      const ac2 = new AbortController();
      const queued = outcome(runCodex(args(ac2.signal)));
      setTimeout(() => { out.early = !over; ac2.abort('user'); }, 100);
      out.queued = await queued;
      out.first = !over;
      out.running = await running;
      stopCodex();
      mode('');
      // 4) initialize 에 답이 없음: 조회는 짧게 기다리고 빈 결과로 끝남
      setCodexTimeouts({ initMs: 400 });
      mode('silent-init');
      const t = Date.now();
      out.info = { models: (await codexInfo()).models.length, ms: Date.now() - t };
      stopCodex();
      // 5) 띄우자마자 끝남: 처리하지 못한 예외 없이 오류로 끝남
      // 조회 전용으로 낮춘 initialize 제한이 다음 실행의 종료·stderr 검증에 남지 않게 복원합니다.
      setCodexTimeouts({ initMs: 10000, requestMs: 400, stuckMs: 300 });
      mode('exit');
      out.exited = await outcome(runCodex(args()));
      stopCodex();
      // 6) 실패하며 stderr 에 까닭을 씀: 오류 상세에 싣고 토큰은 가림
      mode('fail-start');
      out.failed = await outcome(runCodex(args()));
      stopCodex();
      out.final = codexState();
      await new Promise((r) => setTimeout(r, 100));
      out.uncaught = uncaught;
      console.log(JSON.stringify(out));
      process.exit(0);`;
    const run = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], { env: { ...process.env, HOME: home, FAKE_CWD: work, FAKE_CODEX_MODE_FILE: modeFile }, encoding: 'utf8', timeout: 30000 });
    assert.equal(run.status, 0, run.stderr);
    const out = JSON.parse(run.stdout.trim().split('\n').at(-1));
    assert.equal(out.aborted.code, 'aborted', '시간 제한(codex_timeout)을 기다리지 않고 멈춤으로 끝남');
    assert.equal(out.afterAbort.pending, 0); // 거둔 요청이 남아 있지 않음
    assert.equal(out.timedOut.code, 'codex_timeout');
    assert.deepEqual(out.afterTimeout, { alive: false, pending: 0, runs: 0, late: 0 }); // 멈춘 app-server 를 내림
    assert.equal(out.next.ok, '진짜 답');
    assert.equal(out.queued.code, 'aborted');
    assert.equal(out.first, out.early, `줄 서 있던 작업은 앞 작업을 기다리지 않고 멈춤: ${out.queued.ms}ms`); // early: 멈출 때 앞 작업이 아직 돌고 있었음
    assert.equal(out.running.ok, '진짜 답', `줄 선 작업을 멈춰도 도는 작업의 app-server 를 내리지 않음: ${JSON.stringify(out.running)}`);
    assert.equal(out.info.models, 0);
    assert.ok(out.info.ms < 4000, `조회는 짧게 기다림: ${out.info.ms}ms`);
    assert.ok(['codex_exit', 'codex_timeout'].includes(out.exited.code), out.exited.code);
    assert.equal(out.failed.code, 'codex_exit');
    assert.match(out.failed.detail, /config\.toml 을 읽지 못함/);
    assert.ok(!out.failed.detail.includes('ghp_abcdefghijklmnopqrstuvwxyz0123456789'));
    assert.deepEqual(out.final, { alive: false, pending: 0, runs: 0, late: 0 });
    assert.deepEqual(out.uncaught, []);
  } finally {
    try { rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
  }
});
