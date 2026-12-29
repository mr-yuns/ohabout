// 두 개인 Codex 세션은 서로 기다리지 않고 각자의 app-server에서 실행돼야 합니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

function prepareFixture(prefix) {
  const home = mkdtempSync(join(tmpdir(), prefix));
  const bin = join(home, 'bin');
  const work = join(home, 'work');
  const log = join(home, 'parallel.jsonl');
  mkdirSync(bin, { recursive: true });
  mkdirSync(work);
  const fixture = fileURLToPath(new URL('./support/fake-codex-parallel.cjs', import.meta.url));
  const fake = join(bin, 'codex');
  writeFileSync(fake, `#!${process.execPath}\nrequire(${JSON.stringify(fixture)});\n`);
  chmodSync(fake, 0o755);
  return { home, work, log, fake, app: fileURLToPath(new URL('../electron/', import.meta.url)) };
}

test('두 개인 Codex 세션은 서로 다른 app-server에서 동시에 실행된다', () => {
  const { home, work, log, fake, app } = prepareFixture('codex-parallel-home-');
  try {
    const script = `
      const { setLocation } = await import(${JSON.stringify(`${app}ai/locate.mjs`)});
      setLocation('codex', ${JSON.stringify(fake)});
      const { runCodex, stopCodex, setCodexTimeouts, codexTerminals, codexGoal } = await import(${JSON.stringify(`${app}ai/codex.mjs`)});
      setCodexTimeouts({ initMs: 3000, requestMs: 3000, infoMs: 1000, stuckMs: 120 });
      const run = (scope, prompt, extra = {}) => runCodex({ mode: 'chat', foreign: true, scope, cwd: ${JSON.stringify(work)}, prompt, system: undefined, askApproval: async () => 'deny', ...extra });
      try {
        const [left, right] = await Promise.all([run('solo:codex:left', 'PARALLEL-LEFT'), run('solo:codex:right', 'PARALLEL-RIGHT')]);
        const terminal = async r => (await codexTerminals(r.threadId))[0].id.split('.').at(-1);
        const goal = await codexGoal(right.threadId);
        if (goal?.objective !== '세션 ' + right.threadId) throw Error('다른 프로세스에서 목표 조회');
        console.log(JSON.stringify({ left: left.text, right: right.text, leftPid: await terminal(left), rightPid: await terminal(right) }));
      } finally { stopCodex(); }
    `;
    const result = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], {
      env: { ...process.env, FAKE_CODEX_PARALLEL_LOG: log },
      encoding: 'utf8',
      timeout: 20_000,
    });
    assert.equal(result.status, 0, result.stderr);
    const rows = readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    const starts = rows.filter((row) => row.event === 'turn-start');
    const completes = rows.filter((row) => row.event === 'turn-complete');
    assert.equal(new Set(starts.map((row) => row.pid)).size, 2, '세션마다 app-server가 분리되어야 함');
    const leftStart = starts.find((row) => row.prompt === 'PARALLEL-LEFT');
    const rightStart = starts.find((row) => row.prompt === 'PARALLEL-RIGHT');
    const leftComplete = completes.find((row) => row.prompt === 'PARALLEL-LEFT');
    assert.ok(rightStart.at < leftComplete.at, '오른쪽 세션은 왼쪽 세션이 끝나기 전에 시작해야 함');
    assert.match(result.stdout, /완료 PARALLEL-LEFT/);
    assert.match(result.stdout, /완료 PARALLEL-RIGHT/);
    const report = JSON.parse(result.stdout.trim().split('\n').at(-1));
    assert.deepEqual([report.leftPid, report.rightPid], [String(leftStart.pid), String(rightStart.pid)]);
  } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('선택 질문이 대기 중이어도 다른 개인 Codex 세션은 먼저 끝난다', () => {
  const { home, work, log, fake, app } = prepareFixture('codex-parallel-question-');
  try {
    const script = `
      const { setLocation } = await import(${JSON.stringify(`${app}ai/locate.mjs`)});
      setLocation('codex', ${JSON.stringify(fake)});
      const { runCodex, stopCodex } = await import(${JSON.stringify(`${app}ai/codex.mjs`)});
      let asking;
      const waiting = new Promise(r => { asking = r; });
      let respond;
      const answer = new Promise(resolve => { respond = resolve; });
      const run = (scope, prompt, askUser) => runCodex({ mode: 'chat', foreign: true, scope, cwd: ${JSON.stringify(work)}, prompt, system: undefined, askApproval: async () => 'deny', askUser });
      try {
        const left = run('solo:codex:question', 'PARALLEL-QUESTION', () => { asking(); return answer; });
        await waiting;
        const right = run('solo:codex:right-question', 'PARALLEL-RIGHT', undefined);
        const rightResult = await Promise.race([right, new Promise((_, reject) => setTimeout(() => reject(Error('오른쪽 세션이 질문 대기 세션에 막혔어요')), 1500))]);
        respond({ order: '먼저' });
        const leftResult = await left;
        console.log(JSON.stringify({ left: leftResult.text, right: rightResult.text }));
      } finally { stopCodex(); }
    `;
    const result = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], {
      env: { ...process.env, FAKE_CODEX_PARALLEL_LOG: log },
      encoding: 'utf8',
      timeout: 10_000,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /완료 PARALLEL-QUESTION/);
    assert.match(result.stdout, /완료 PARALLEL-RIGHT/);
  } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('watchdog가 멈춘 개인 세션의 app-server만 종료하고 다른 세션은 완료한다', () => {
  const { home, work, log, fake, app } = prepareFixture('codex-parallel-watchdog-');
  try {
    const script = `
      const { setLocation } = await import(${JSON.stringify(`${app}ai/locate.mjs`)});
      setLocation('codex', ${JSON.stringify(fake)});
      const { runCodex, stopCodex, setCodexTimeouts } = await import(${JSON.stringify(`${app}ai/codex.mjs`)});
      setCodexTimeouts({ initMs: 3000, requestMs: 3000, infoMs: 1000, stuckMs: 120 });
      let startedLeft, askedRight, releaseRight;
      const leftReady = new Promise(resolve => { startedLeft = resolve; });
      const rightReady = new Promise(resolve => { askedRight = resolve; });
      const run = (scope, prompt, signal) => runCodex({ mode: 'chat', foreign: true, scope, cwd: ${JSON.stringify(work)}, prompt, signal,
        onProgress: text => { if (signal && text === '답을 쓰고 있어요') startedLeft(); },
        askApproval: async () => 'deny', askUser: () => new Promise(r => { releaseRight = r; askedRight(); }) });
      try {
        const abort = new AbortController();
        const left = run('solo:codex:watchdog', 'PARALLEL-WATCHDOG', abort.signal).catch((e) => ({ error: e.code }));
        const right = run('solo:codex:right-watchdog', 'PARALLEL-RIGHT-WATCHDOG');
        await Promise.all([leftReady, rightReady]);
        abort.abort();
        const leftResult = await left;
        releaseRight({ order: '나중' });
        const rightResult = await right;
        console.log(JSON.stringify({ left: leftResult.error, right: rightResult.text }));
      } finally { stopCodex(); }
    `;
    const result = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], {
      env: { ...process.env, SHELL: '/bin/sh', FAKE_CODEX_PARALLEL_LOG: log },
      encoding: 'utf8',
      timeout: 15_000,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /"left":"(?:aborted|codex_exit)"/);
    assert.match(result.stdout, /완료 PARALLEL-RIGHT-WATCHDOG/);
  } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('Codex thread/compacted는 해당 개인 세션 콜백만 호출한다', () => {
  const { home, work, log, fake, app } = prepareFixture('codex-compacted-');
  try {
    const script = `
      const { setLocation } = await import(${JSON.stringify(`${app}ai/locate.mjs`)});
      setLocation('codex', ${JSON.stringify(fake)});
      const { runCodex, stopCodex } = await import(${JSON.stringify(`${app}ai/codex.mjs`)});
      const seen = [];
      try {
        const r = await runCodex({ mode: 'chat', foreign: true, scope: 'solo:codex:compact', cwd: ${JSON.stringify(work)}, prompt: 'PARALLEL-COMPACT', system: undefined, askApproval: async () => 'deny', onContextCompacted: event => seen.push(event) });
        console.log(JSON.stringify({ text: r.text, seen }));
      } finally { stopCodex(); }
    `;
    const result = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], { env: { ...process.env, FAKE_CODEX_PARALLEL_LOG: log }, encoding: 'utf8', timeout: 10000 });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /완료 PARALLEL-COMPACT/);
    const { seen } = JSON.parse(result.stdout.trim().split('\n').at(-1));
    assert.deepEqual(seen.map(e => e.turnId), ['compact-item','compact-notice']);
    assert.ok(seen.every(e => e.threadId.startsWith('parallel-')));
  } finally { rmSync(home, { recursive: true, force: true, maxRetries: 3 }); }
});

test('Codex 세션 내보내기용 첫 차례 번호는 다른 스레드 알림을 제외하고 실패한 차례도 한 번만 알린다', () => {
  const { home, work, log, fake, app } = prepareFixture('codex-export-turn-');
  try {
    const script = `
      const { setLocation } = await import(${JSON.stringify(`${app}ai/locate.mjs`)});
      setLocation('codex', ${JSON.stringify(fake)});
      const { runCodex, stopCodex } = await import(${JSON.stringify(`${app}ai/codex.mjs`)});
      try {
        const observed = [];
        const session = [];
        const base = { mode:'chat', cwd:${JSON.stringify(work)}, system:'', askApproval:async()=>'deny',
          onSession:id=>session.push(id),
          onTurnStarted:turn=>observed.push(turn) };
        const ok = await runCodex({...base,prompt:'PARALLEL-TURN-IDENTITY'});
        try { await runCodex({...base,threadId:ok.threadId,threadAccess:ok.access,prompt:'PARALLEL-TURN-FAIL'}); }
        catch(e) { if(e.code!=='codex_turn'||e.providerMessage!=='합성 실패') throw e; }
        console.log(JSON.stringify({observed, sid:ok.threadId, session}));
      } finally { stopCodex(); }
    `;
    const out = spawnSync(process.execPath,['--no-warnings','--input-type=module','-e',script],{env:{...process.env,HOME:home,FAKE_CODEX_PARALLEL_LOG:log},encoding:'utf8',timeout:12000});
    assert.equal(out.status,0,out.stderr);
    const {observed,sid} = JSON.parse(out.stdout.trim().split('\n').at(-1));
    assert.deepEqual(observed,[{threadId:sid,turnId:'identity-own'},{threadId:sid,turnId:'failure-own'}]);
  } finally { rmSync(home,{recursive:true,force:true}); }
});
