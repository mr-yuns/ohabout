// 서비스 봇의 코드 일이 띄운 프로세스를 실행이 끝날 때 끝내는지(app/electron/serviceBots/runProcs.mjs). 실제 AI 는 부르지 않아요:
// 세 실행부(Claude·Codex·ACP)가 가짜 실행 파일을 진짜 길로 띄우고, 그 파일은 새 세션으로 떼어 낸 프로세스를 남기고 끝나요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, constants, copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { platformOf } from '../electron/agentPlatforms.mjs';
import { AcpPool } from '../electron/ai/acp.mjs';
import { runClaude } from '../electron/ai/claude.mjs';
import { runCodex } from '../electron/ai/codex.mjs';
import { processDeps } from '../electron/ai/isolation.mjs';
import { setLocation } from '../electron/ai/locate.mjs';
import { runProcs } from '../electron/serviceBots/runProcs.mjs';
import { until } from './support/until.mjs';

const mac = process.platform === 'darwin';
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const env = { ...process.env };
delete env.OHABOUT_RUN;
const WAIT = ['-e', 'setTimeout(()=>{},60000)'];
const made = (f) => { try { return readFileSync(f, 'utf8'); } catch { return ''; } };
// runProcs 가 프로세스 목록(ps)을 읽을 때마다 세어요. 바쁜 Mac 에서는 한 번 보는 데 몇 초도 걸려, 정해 둔 시간을 기다려서는 이미 봤는지 알 수 없어요
let reads = 0;
let ps0 = processDeps.ps;
Object.defineProperty(processDeps, 'ps', { get: () => { reads += 1; return ps0; }, set: (v) => { ps0 = v; }, enumerable: true, configurable: true });
/** 지금 있는 것을 도는 중의 감시가 끝까지 봄: 이제부터 읽기 시작한 목록이 하나 있고, 그다음 것을 읽기 시작함(하나씩만 보므로 앞의 것은 끝났어요) */
const looked = () => { const from = reads; return until(() => reads >= from + 2, '감시가 목록을 다시 보지 않음'); };
// 가짜 프로그램이 스스로 끝나는 때도 시험이 정해요: when(파일, 할 일)
const WHEN = `const when=(f,fn)=>{const t=setInterval(()=>{if(require('fs').existsSync(f)){clearInterval(t);fn()}},20)};`;

/** 시험 하나: 폴더 하나와, 여기서 띄운 것(started)만 끝에 번호로 치워요 */
async function scene(t, fn) {
  if (!mac) return t.skip('macOS 가 아니에요');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'svc-procs-')));
  const started = [];
  // 띄운 쪽이 바로 끝나 launchd 아래로 간 프로그램(사람이 켠 앱·편집기 흉내) → 번호
  const orphan = async (cmd, args, o = {}) => {
    const mid = spawn(process.execPath, ['-e', `const c=require('child_process').spawn(${JSON.stringify(cmd)},${JSON.stringify(args)},{detached:true,stdio:'ignore'});c.unref();process.stdout.write(String(c.pid))`], { env, ...o, stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    mid.stdout.on('data', (b) => { out += b; });
    await new Promise((r) => mid.once('close', r));
    started.push(Number(out));
    await pause(200);
    assert.ok(alive(Number(out)));
    return Number(out);
  };
  // 실행부처럼 새 그룹으로 띄우고 적은 에이전트. code 가 도는 동안 살아 있고, stop() 하면 끝나요
  const agent = (procs, code, cwd) => {
    const c = spawn(process.execPath, ['-e', `${code};setTimeout(()=>{},60000)`], { cwd, env: { ...env, ...procs.env }, detached: true, stdio: 'ignore' });
    started.push(c.pid);
    procs.addGroup(c.pid);
    return { pid: c.pid, stop: () => new Promise((r) => { c.once('exit', () => setTimeout(r, 200)); c.kill('SIGKILL'); }) };
  };
  const wt = (name) => { const d = join(root, name); mkdirSync(d); return d; };
  try { return await fn({ root, started, orphan, agent, wt }); } finally {
    for (const p of started) { if (p > 1) try { process.kill(p, 'SIGKILL'); } catch { /* 끝남 */ } }
    rmSync(root, { recursive: true, force: true });
  }
}

test('세 실행부가 띄운 것이 새 세션으로 떼어 낸 프로세스까지 끝나고, 다른 것은 그대로예요', { timeout: 120e3 }, async (t) => {
  if (!mac) return t.skip('macOS 가 아니에요');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'svc-procs-')));
  const started = [];
  // 떼어 낸 것 셋: 시스템 프로그램(환경이 보이지 않음), 표지를 가진 채 폴더를 옮긴 것, 환경을 비운 것
  const fake = join(root, 'fake-agent');
  const [log, go] = [join(root, 'log'), join(root, 'go')];
  writeFileSync(fake, `#!${process.execPath}
const cp = require('child_process');
const off = (cmd, args, o = {}) => { const c = cp.spawn(cmd, args, { detached: true, stdio: 'ignore', ...o }); c.unref(); return c.pid; };
const wait = ['-e', 'setTimeout(()=>{},60000)'];
const pids = [off('/bin/sh', ['-c', '/bin/sleep 60; :']), off(process.execPath, wait, { cwd: '/' }), off(process.execPath, wait, { env: {} })];
require('fs').writeFileSync(${JSON.stringify(log)}, JSON.stringify({ mark: process.env.OHABOUT_RUN || '', pids }));
${WHEN}when(${JSON.stringify(go)}, () => process.exit(1));
`);
  chmodSync(fake, 0o755);
  const acp = 'goose';
  for (const name of ['claude', 'codex', platformOf(acp).cmd]) setLocation(name, fake);
  const pool = new AcpPool();
  const runs = {
    claude: (o) => runClaude({ mode: 'chat', botRun: true, noRecord: true, ...o }),
    codex: (o) => runCodex({ mode: 'chat', botRun: true, noRecord: true, codexHome: join(root, 'codex-home'), ...o }),
    acp: (o) => pool.run({ agent: acp, once: true, ...o }),
  };
  mkdirSync(join(root, 'codex-home'));
  try {
    for (const [name, run] of Object.entries(runs)) {
      const cwd = join(root, `wt-${name}`);
      mkdirSync(cwd);
      const other = spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { cwd, stdio: 'ignore' }); // 같은 폴더에서 도는 주인의 프로그램
      started.push(other.pid);
      const procs = runProcs(cwd, { everyMs: 100 });
      // 실행이 시작된 뒤에 켜졌고 부모가 launchd 인 주인의 프로그램
      const mid = spawn(process.execPath, ['-e', `const c=require('child_process').spawn(process.execPath,${JSON.stringify(WAIT)},{detached:true,stdio:'ignore'});c.unref();process.stdout.write(String(c.pid))`], { cwd, env, stdio: ['ignore', 'pipe', 'ignore'] });
      const late = Number(await new Promise((r) => mid.stdout.once('data', (b) => r(String(b)))));
      started.push(late);
      const ran = run({ cwd, prompt: 'x', system: 'x', askApproval: async () => 'deny', signal: AbortSignal.timeout(60e3), procs }).catch(() => {}); // 가짜라 실행은 실패해요
      await until(() => made(log), `${name}: 켜지지 않음`);
      await looked();
      writeFileSync(go, '');
      await ran;
      await pause(300);
      const { mark, pids } = JSON.parse(readFileSync(log, 'utf8'));
      started.push(...pids);
      assert.equal(mark, procs.env.OHABOUT_RUN, `${name}: 표지`);
      assert.deepEqual(pids.map(alive), [true, true, true], `${name}: 떼어 낸 것은 실행이 끝나도 살아 있어요(재현)`);
      await procs.end();
      assert.deepEqual(pids.map(alive), [false, false, false], `${name}: 끝내요`);
      assert.ok(alive(other.pid) && alive(late), `${name}: 다른 프로그램은 그대로`);
      rmSync(log);
      rmSync(go);
    }
  } finally {
    for (const p of started) { try { process.kill(p, 'SIGKILL'); } catch { /* 끝남 */ } }
    pool.closeAll();
    rmSync(root, { recursive: true, force: true });
  }
});

test('실행보다 늦게 켜져 worktree 에서 도는 것: 이 실행의 자손으로 본 적이 없으면 끝내지 않고 확인하지 못했다고 답해요', { timeout: 120e3 }, (t) => scene(t, async ({ root, orphan, wt }) => {
  const dir = wt('wt');
  const procs = runProcs(dir, { everyMs: 100 });
  const editor = await orphan(process.execPath, WAIT, { cwd: dir });
  const shell = await orphan('/bin/sh', ['-c', '/bin/sleep 60; :'], { cwd: dir });
  assert.equal(await procs.end(), -1);
  assert.ok(alive(editor) && alive(shell));
  // 봇이 worktree 를 옮기고 그 자리에 링크를 둬도 링크 너머의 것은 그대로
  const [moved, project] = [wt('moved'), wt('project')];
  const linked = runProcs(moved, { everyMs: 100 });
  const theirs = await orphan(process.execPath, WAIT, { cwd: project });
  renameSync(moved, join(root, 'old'));
  symlinkSync(project, moved);
  await linked.end();
  assert.ok(alive(theirs));
}));

test('봇이 켠 앱(worktree 밖의 .app)과 그 자식은 에이전트와 같은 node 로 돌아도 끝내지 않고, 봇이 worktree 에서 만들어 켠 앱은 끝내요', { timeout: 120e3 }, (t) => scene(t, async ({ orphan, agent, wt, started }) => {
  const dir = wt('wt');
  // 스크립트로 된 앱이라 실행 파일은 node 예요
  const app = (at) => {
    const [bin, kid] = [join(at, 'Blank.app/Contents/MacOS'), join(at, 'kid')];
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'run'), `#!${process.execPath}\nconst c=require('child_process').spawn(process.execPath,${JSON.stringify(WAIT)},{cwd:'/',stdio:'ignore'});require('fs').writeFileSync(${JSON.stringify(kid)},JSON.stringify([process.pid,c.pid]));setTimeout(()=>{},60000)\n`);
    chmodSync(join(bin, 'run'), 0o755);
    const up = async () => { const pids = JSON.parse(await until(() => made(kid), '앱이 켜지지 않음')); started.push(...pids); return pids; };
    return { bin, up };
  };
  // open 으로 켠 것처럼: 부모는 launchd, 표지는 물려받음
  for (const relative of [false, true]) {
    const procs = runProcs(dir, { everyMs: 100 });
    const { bin, up } = app(wt(`open-${relative}`));
    await orphan(relative ? './run' : join(bin, 'run'), [], { cwd: relative ? bin : '/', env: { ...env, ...procs.env } });
    const pids = await up();
    assert.equal(await procs.end(), -1);
    assert.deepEqual(pids.map(alive), [true, true], `상대 경로 ${relative}`);
  }
  // 에이전트가 직접 켠 것
  for (const [at, left] of [[wt('out'), true], [dir, false]]) {
    const procs = runProcs(dir, { everyMs: 100 });
    const { bin, up } = app(at);
    const lead = agent(procs, `require('child_process').spawn(${JSON.stringify(join(bin, 'run'))},{detached:true,stdio:'ignore'}).unref()`, dir);
    const pids = await up();
    await looked();
    await lead.stop();
    const answer = await procs.end();
    assert.deepEqual(pids.map(alive), [left, left], left ? 'worktree 밖의 앱' : '봇이 worktree 에서 만든 앱');
    if (left) assert.equal(answer, -1);
  }
}));

test('환경의 표지만 있고 자손으로 본 적이 없는 것은 끝내지 않고 -1 로 답해요(봇이 켠 앱이 사람의 프로그램에 물려줬을 수 있음)', { timeout: 120e3 }, (t) => scene(t, async ({ orphan, agent, wt }) => {
  const dir = wt('wt');
  const procs = runProcs(dir, { everyMs: 100 });
  const lead = agent(procs, '', dir);
  const theirs = await orphan(process.execPath, WAIT, { env: { ...env, ...procs.env } });
  await looked();
  await lead.stop();
  assert.equal(await procs.end(), -1);
  assert.ok(alive(theirs));
}));

test('도는 동안 시간대가 서쪽으로 바뀌어도 자손은 끝내고, 그 뒤에 켜진 모르는 것이 있으면 -1 로 답해요', { timeout: 120e3 }, (t) => scene(t, async ({ root, orphan, agent, wt, started }) => {
  const dir = wt('wt');
  const out = join(root, 'pid');
  const ps = join(root, 'ps');
  writeFileSync(ps, '#!/bin/sh\nTZ="${TZ:-Pacific/Pago_Pago}" exec /bin/ps "$@"\n'); // Mac 의 시간대가 바뀐 흉내: TZ 를 정해 주지 않으면 새 시간대로 적어요
  chmodSync(ps, 0o755);
  const prev = processDeps.ps;
  try {
    const procs = runProcs(dir, { everyMs: 100 });
    const lead = agent(procs, `const c=require('child_process').spawn(process.execPath,${JSON.stringify(WAIT)},{detached:true,stdio:'ignore'});c.unref();require('fs').writeFileSync(${JSON.stringify(out)},String(c.pid))`, dir);
    const kid = Number(await until(() => made(out), '켜지지 않음'));
    started.push(kid);
    await looked();
    processDeps.ps = ps;
    const other = await orphan('/bin/sh', ['-c', '/bin/sleep 60; :']);
    await looked();
    await lead.stop();
    assert.equal(await procs.end(), -1);
    assert.deepEqual([kid, other].map(alive), [false, true]);
  } finally { processDeps.ps = prev; }
}));

test('.app 밖의 링크로 켠 앱(/opt/homebrew/bin/emacs 등)도 도는 동안 알아봐, 앱을 닫은 뒤에도 거기서 띄운 것은 끝내지 않아요(그때 lsof 가 되지 않아도)', { timeout: 120e3 }, (t) => scene(t, async ({ root, agent, wt, started }) => {
  const dir = wt('wt');
  const bin = join(root, 'Editor.app/Contents/MacOS');
  mkdirSync(bin, { recursive: true });
  copyFileSync(process.execPath, join(bin, 'editor'), constants.COPYFILE_FICLONE);
  if (spawnSync(join(bin, 'editor'), ['-e', '']).status !== 0) return t.skip('이 node 는 옮겨 놓으면 돌지 않아요(라이브러리를 따로 둠)');
  const { lsof } = processDeps;
  try {
    for (const broken of [false, true]) {
      const [link, out] = [join(root, `editor-${broken}`), join(root, `pids-${broken}`)];
      symlinkSync(join(bin, 'editor'), link);
      const code = `${WHEN}when(${JSON.stringify(`${out}.open`)},()=>{const c=require('child_process').spawn(${JSON.stringify(process.execPath)},${JSON.stringify(WAIT)},{detached:true,stdio:'ignore',cwd:'/'});c.unref();require('fs').writeFileSync(${JSON.stringify(out)},JSON.stringify([process.pid,c.pid]))});when(${JSON.stringify(`${out}.quit`)},()=>process.exit());require('fs').writeFileSync(${JSON.stringify(`${out}.up`)},'1')`;
      if (broken) processDeps.lsof = '/no/such/lsof';
      const procs = runProcs(dir, { everyMs: 100 });
      const lead = agent(procs, `require('child_process').spawn(${JSON.stringify(link)},['-e',${JSON.stringify(code)}],{detached:true,stdio:'ignore'}).unref()`, dir);
      await until(() => made(`${out}.up`), '앱이 켜지지 않음');
      await looked();
      writeFileSync(`${out}.open`, '');
      const [editor, theirs] = JSON.parse(await until(() => made(out), '앱이 다른 것을 켜지 않음'));
      started.push(editor, theirs);
      await looked();
      writeFileSync(`${out}.quit`, '');
      await until(() => !alive(editor), '앱이 닫히지 않음');
      processDeps.lsof = lsof;
      await looked();
      await lead.stop();
      assert.equal(await procs.end(), -1);
      assert.ok(alive(theirs), `lsof 안 됨 ${broken}`);
    }
  } finally { processDeps.lsof = lsof; }
}));

test('끝난 뒤에 온 addGroup 은 아무것도 하지 않아요', { timeout: 120e3 }, (t) => scene(t, async ({ root, agent, wt }) => {
  const dir = wt('wt');
  const [ps, log] = [join(root, 'ps'), join(root, 'log')];
  writeFileSync(ps, `#!/bin/sh\necho x >> '${log}'\nexec /bin/ps "$@"\n`);
  chmodSync(ps, 0o755);
  const procs = runProcs(dir, { everyMs: 100 });
  await procs.end();
  const prev = processDeps.ps;
  try {
    processDeps.ps = ps;
    const late = agent(procs, '', dir);
    await pause(500);
    assert.equal(made(log), '');
    assert.ok(alive(late.pid));
  } finally { processDeps.ps = prev; }
}));

test('터미널이 붙은 것과 그것을 띄운 서버, 거기서 나와 뒤로 간 것은 끝내지 않아요(봇이 켠 tmux 를 사람이 이어 쓸 때)', { timeout: 120e3 }, (t) => scene(t, async ({ root, agent, wt, started }) => {
  const dir = wt('wt');
  const out = join(root, 'pids');
  // script: 새 터미널(pty)을 만들어 그 안에서 명령을 돌리는 macOS 의 도구. 창 안의 셸이 뒤로 돌린 것(job)은 터미널을 떠나요
  const pane = `const cp=require('child_process');const j=cp.spawn(process.execPath,${JSON.stringify(WAIT)},{detached:true,stdio:'ignore'});require('fs').writeFileSync(${JSON.stringify(out)},JSON.stringify([process.ppid,process.pid,j.pid]));setTimeout(()=>{},60000)`;
  const procs = runProcs(dir, { everyMs: 100 });
  // 서버(tmux 흉내)는 창 말고 터미널 없는 작업(상태 줄 스크립트 등)도 띄워요
  const extra = join(root, 'extra');
  const server = `const cp=require('child_process');cp.spawn('/usr/bin/script',['-q','/dev/null',process.execPath,'-e',${JSON.stringify(pane)}],{stdio:'ignore'});const j=cp.spawn(process.execPath,${JSON.stringify(WAIT)},{env:{},stdio:'ignore'});require('fs').writeFileSync(${JSON.stringify(extra)},JSON.stringify([process.pid,j.pid]));setTimeout(()=>{},60000)`;
  const lead = agent(procs, `const c=require('child_process').spawn(process.execPath,['-e',${JSON.stringify(server)}],{detached:true,stdio:'ignore'});c.unref()`, dir);
  const pids = [...JSON.parse(await until(() => made(out), '창이 켜지지 않음')), ...JSON.parse(await until(() => made(extra), '서버가 켜지지 않음'))];
  started.push(...pids);
  await looked();
  await lead.stop();
  assert.deepEqual(pids.map(alive), pids.map(() => true));
  assert.equal(await procs.end(), -1);
  assert.deepEqual(pids.map(alive), pids.map(() => true));
}));

test('이 실행의 것인지 볼 수 없으면(ps·lsof 를 쓸 수 없음, 표지도 없고 자손으로 본 적도 없음) 끝내지 않고 -1 로 답해요', { timeout: 120e3 }, (t) => scene(t, async ({ orphan, wt }) => {
  const dir = wt('wt');
  const prev = { ...processDeps };
  for (const broken of [{ ps: '/no/such/ps' }, { lsof: '/no/such/lsof' }]) {
    const procs = runProcs(dir, { everyMs: 100 });
    const pid = await orphan(process.execPath, WAIT, { cwd: dir, env: { ...env, ...procs.env } });
    try { Object.assign(processDeps, broken); assert.equal(await procs.end(), -1); } finally { Object.assign(processDeps, prev); }
    assert.ok(alive(pid), JSON.stringify(broken));
  }
}));

test('앱 꾸러미 안에 든 에이전트(Claude·Codex 앱)가 먼저 끝나도, 스스로를 한 번 더 띄운 것은 앱으로 보지 않고 끝내요', { timeout: 120e3 }, (t) => scene(t, async ({ root, wt, started }) => {
  const dir = wt('wt');
  const bin = join(root, 'Agent.app/Contents/MacOS');
  mkdirSync(bin, { recursive: true });
  copyFileSync(process.execPath, join(bin, 'agent'), constants.COPYFILE_FICLONE);
  const out = join(root, 'pid');
  const procs = runProcs(dir, { everyMs: 100 });
  const lead = spawn(join(bin, 'agent'), ['-e', `const c=require('child_process').spawn(process.execPath,${JSON.stringify(WAIT)},{detached:true,stdio:'ignore'});c.unref();require('fs').writeFileSync(${JSON.stringify(out)},String(c.pid));${WHEN}when(${JSON.stringify(`${out}.quit`)},()=>{})`], { cwd: dir, env: { ...env, ...procs.env }, detached: true, stdio: 'ignore' });
  started.push(lead.pid);
  procs.addGroup(lead.pid);
  let code = null;
  const gone = new Promise((r) => lead.once('exit', (n) => { code = n ?? -1; r(); }));
  await until(() => made(out) || code !== null, '켜지지 않음');
  if (code) return t.skip('이 node 는 옮겨 놓으면 돌지 않아요(라이브러리를 따로 둠)');
  await looked();
  writeFileSync(`${out}.quit`, '');
  await gone;
  const again = Number(made(out));
  started.push(again);
  assert.ok(alive(again));
  await procs.end();
  assert.equal(alive(again), false);
}));

test('띄운 에이전트가 살아 있으면 그 아래의 것까지 끝내고, 여러 번 불러도 한 번만 해요', { timeout: 120e3 }, (t) => scene(t, async ({ root, agent, wt, started }) => {
  const dir = wt('wt');
  const out = join(root, 'pid');
  const procs = runProcs(dir, { everyMs: 100 });
  const lead = agent(procs, `const c=require('child_process').spawn('/bin/sh',['-c','trap "" TERM; while :; do /bin/sleep 1; done'],{detached:true,stdio:'ignore'});require('fs').writeFileSync(${JSON.stringify(out)},String(c.pid))`, dir);
  const loop = Number(await until(() => made(out), '켜지지 않음'));
  started.push(loop);
  const first = procs.end();
  assert.equal(procs.end(), first);
  await first;
  assert.deepEqual([lead.pid, loop].map(alive), [false, false], 'TERM 을 듣지 않아도');
}));

test('목록(ps)을 읽은 뒤 실행 파일(lsof)을 보기 전에 짧게 도는 자식이 끝나도, 그것을 되풀이해 띄우는 것은 끝내요(바쁜 Mac)', { timeout: 120e3 }, (t) => scene(t, async ({ root, agent, wt, started }) => {
  const dir = wt('wt');
  const [out, lsof] = [join(root, 'pid'), join(root, 'lsof')];
  writeFileSync(lsof, `#!/bin/sh\n/bin/sleep 0.5\nexec ${processDeps.lsof} "$@"\n`); // 자식(0.2초)보다 늦은 lsof
  chmodSync(lsof, 0o755);
  const prev = processDeps.lsof;
  try {
    const procs = runProcs(dir, { everyMs: 100 });
    const lead = agent(procs, `const c=require('child_process').spawn('/bin/sh',['-c','trap "" TERM; while :; do /bin/sleep 0.2; done'],{detached:true,stdio:'ignore'});require('fs').writeFileSync(${JSON.stringify(out)},String(c.pid))`, dir);
    const loop = Number(await until(() => made(out), '켜지지 않음'));
    started.push(loop);
    processDeps.lsof = lsof;
    await procs.end();
    assert.deepEqual([lead.pid, loop].map(alive), [false, false]);
  } finally { processDeps.lsof = prev; }
}));

test('부모가 끝나는 순간에 목록을 읽어 부모의 명령줄이 (node) 로만 보여도, 전에 자손으로 본 것은 끝내요', { timeout: 120e3 }, (t) => scene(t, async ({ root, agent, wt, started }) => {
  const dir = wt('wt');
  const [out, go, ps] = [join(root, 'pids'), join(root, 'go'), join(root, 'ps')];
  // go 가 생기면 한 번: 목록을 읽은 뒤 부모(go 에 적힌 번호)를 끝내고 그 명령줄을 (node) 로 적어요
  writeFileSync(ps, `#!/bin/sh
if [ "$1" = -axww ] && mv '${go}' '${go}.now' 2>/dev/null; then
  p=$(cat '${go}.now'); ${processDeps.ps} "$@" > '${root}/rows'; kill -9 "$p"; /bin/sleep 0.2
  sed -E "s/^( *$p .*:[0-9][0-9] [0-9]{4} ).*/\\1(node)/" '${root}/rows'; mv '${go}.now' '${go}.done'
else exec ${processDeps.ps} "$@"; fi
`);
  chmodSync(ps, 0o755);
  const prev = processDeps.ps;
  try {
    const procs = runProcs(dir, { everyMs: 100 });
    const mid = `const c=require('child_process').spawn(process.execPath,${JSON.stringify(WAIT)},{detached:true,stdio:'ignore'});require('fs').writeFileSync(${JSON.stringify(out)},JSON.stringify([process.pid,c.pid]));setTimeout(()=>{},60000)`;
    const lead = agent(procs, `require('child_process').spawn(process.execPath,['-e',${JSON.stringify(mid)}],{detached:true,stdio:'ignore'})`, dir);
    const [parent, kid] = JSON.parse(await until(() => made(out), '켜지지 않음'));
    started.push(parent, kid);
    await looked();
    processDeps.ps = ps;
    writeFileSync(`${go}.new`, String(parent));
    renameSync(`${go}.new`, go);
    await until(() => made(`${go}.done`), '목록을 읽지 않음');
    await looked();
    await lead.stop();
    await procs.end();
    assert.deepEqual([parent, kid].map(alive), [false, false]);
  } finally { processDeps.ps = prev; }
}));

test('목록을 읽은 뒤 끝났는데 부모가 거두지 않은 자식(좀비)은 살아 있다고 보지 않아, 그 부모를 끝내요', { timeout: 120e3 }, (t) => scene(t, async ({ root, agent, wt, started }) => {
  const dir = wt('wt');
  const [out, lsof] = [join(root, 'pid'), join(root, 'lsof')];
  writeFileSync(lsof, `#!/bin/sh\n/bin/sleep 0.6\nexec ${processDeps.lsof} "$@"\n`); // 자식(0.2초)보다 늦은 lsof
  chmodSync(lsof, 0o755);
  const prev = processDeps.lsof;
  try {
    const procs = runProcs(dir, { everyMs: 100 });
    const lead = agent(procs, `const c=require('child_process').spawn('/usr/bin/perl',['-e','while(1){ if(!fork()){ select(undef,undef,undef,0.2); exit } select(undef,undef,undef,0.1) }'],{detached:true,stdio:'ignore'});require('fs').writeFileSync(${JSON.stringify(out)},String(c.pid))`, dir);
    const loop = Number(await until(() => made(out), '켜지지 않음'));
    started.push(loop);
    await looked();
    processDeps.lsof = lsof;
    await procs.end();
    assert.deepEqual([lead.pid, loop].map(alive), [false, false]);
  } finally { processDeps.lsof = prev; }
}));

test('신호를 보내기 직전에 시작 시각을 다시 봐, 그사이 그 번호를 다른 프로그램이 이어받았으면 끝내지 않아요', { timeout: 120e3 }, (t) => scene(t, async ({ root, agent, wt, started }) => {
  const dir = wt('wt');
  const [out, ps] = [join(root, 'pid'), join(root, 'ps')];
  // 번호로 다시 물을 때만 시작한 해를 바꿔 적어요: 다른 프로그램이 그 번호를 이어받은 흉내
  writeFileSync(ps, `#!/bin/sh\ncase " $* " in *" -p "*) /bin/ps "$@" | sed -E 's/[0-9]{4} *$/2001/';; *) exec /bin/ps "$@";; esac\n`);
  chmodSync(ps, 0o755);
  const prev = processDeps.ps;
  try {
    const procs = runProcs(dir, { everyMs: 100 });
    const lead = agent(procs, `const c=require('child_process').spawn(process.execPath,${JSON.stringify(WAIT)},{detached:true,stdio:'ignore'});require('fs').writeFileSync(${JSON.stringify(out)},String(c.pid))`, dir);
    const kid = Number(await until(() => made(out), '켜지지 않음'));
    started.push(kid);
    await looked();
    processDeps.ps = ps;
    assert.notEqual(await procs.end(), 0, '끝냈다고 하지 않아요');
    assert.deepEqual([lead.pid, kid].map(alive), [true, true]);
  } finally { processDeps.ps = prev; }
}));
