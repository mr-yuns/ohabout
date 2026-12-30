// 접속 알림 묶음(설계 H3b, P9)의 비용을 잽니다. 서버는 따로 띄운 자식 프로세스라 서버만의 CPU·이벤트 루프 지연을 따로 잽니다.
//   node --no-warnings scripts/bench-presence.mjs [--ws 2000] [--toggles 100] [--gap 50] [--rounds 3] [--modes old,new,mixed] [--server ../src/server.js] [--json out.json]
//   --ws: 열 소켓 수(1~ws 번 사용자, scale-fixture 1 자료). --toggles: 접속 바뀜 수(1~toggles 번 사람이 한 번씩 자리 비움).
//   --gap: 바뀜 사이 간격(ms, 0 이면 한꺼번에). --modes: old(모두 옛 앱) · new(모두 묶음) · mixed(절반씩).
//   --server: 잴 서버 모듈(묶음 전 서버와 견줄 때 그 서버의 src/server.js). old 는 그 서버에 묶음 표시 없이 붙어요.
// 잰 값(붙기: 2,000명이 100명씩 차례로 붙는 동안, 바뀜: 다 붙고 조용해진 뒤 toggles 번): 소켓 모두가 받은 접속 알림 프레임 수·바이트, 서버 CPU(user+system), 서버 이벤트 루프 지연(p50·p99·최대), 바뀜 → 받기 지연(표본 소켓 20개).
// 운영 서버·운영 DB 는 건드리지 않습니다(임시 폴더에 만들고 끝나면 지웁니다). 서버 자식 프로세스는 끝날 때 끝내요.
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fork } from 'node:child_process';
import { createRequire } from 'node:module';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? fallback : process.argv[i + 1]; };

// ---------- 자식: 서버 ----------
if (process.argv.includes('--child')) {
  const { createRoomServer } = await import(pathToFileURL(resolve(arg('server', ''))).href);
  const srv = createRoomServer({ dbPath: arg('db', ''), privateProfiles: false, rateLimit: false, backupDir: '', presenceAwayMs: 0, presencePerMin: 1e9, purgeEmptyRooms: false,
    dueCheckMs: 3600e3, sessionCheckMs: 3600e3, watchMs: 3600e3, gitlabTickMs: 3600e3, requestLog: 'off' });
  srv.server.maxConnections = 1e5;
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const eld = monitorEventLoopDelay({ resolution: 5 });
  let cpu0 = null;
  process.on('message', async (m) => {
    if (m === 'start') { eld.reset(); eld.enable(); cpu0 = process.cpuUsage(); process.send({ started: true }); }
    if (m === 'stop') {
      const cpu = process.cpuUsage(cpu0);
      eld.disable();
      process.send({ cpuMs: (cpu.user + cpu.system) / 1000, eldP50: eld.percentile(50) / 1e6, eldP99: eld.percentile(99) / 1e6, eldMax: eld.max / 1e6 });
    }
    if (m === 'close') { await srv.close(); process.exit(0); }
  });
  process.send({ port: srv.server.address().port });
} else {
  await main();
}

async function main() {
  const { openDb, sessionKey } = await import('../src/db.js');
  const { fillScale, sessionsFor } = await import('./scale-fixture.mjs');
  const WebSocket = createRequire(import.meta.url)('ws');
  const wsCount = Number(arg('ws', 2000));
  const toggles = Number(arg('toggles', 100));
  const gap = Number(arg('gap', 50));
  const rounds = Number(arg('rounds', 3));
  const modes = arg('modes', 'old,new,mixed').split(',');
  const serverPath = resolve(arg('server', new URL('../src/server.js', import.meta.url).pathname));
  const jsonOut = arg('json', '');
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-bench-presence-'));
  const children = new Set();
  const users = Array.from({ length: wsCount }, (_, i) => i + 1);
  let tokens = null;
  try {
    const base = join(dir, 'base.db');
    let db = openDb(base, { privateProfiles: false });
    fillScale(db, { scale: 1 });
    tokens = sessionsFor(db, users, sessionKey);
    db.close();
    const results = [];
    for (let r = 0; r < rounds; r += 1) {
      for (const mode of modes) {
        const path = join(dir, `run-${r}-${mode}.db`);
        copyFileSync(base, path);
        results.push({ round: r + 1, mode, ...(await run(mode, path)) });
        const x = results.at(-1);
        console.log(`${r + 1}회 ${mode} 붙기: 프레임 ${x.join.frames}, ${Math.round(x.join.bytes / 1024)}KB, 서버 CPU ${x.join.cpuMs.toFixed(0)}ms, 루프 지연 p99 ${x.join.eldP99.toFixed(1)} 최대 ${x.join.eldMax.toFixed(1)}ms`);
        console.log(`${r + 1}회 ${mode} 바뀜: 프레임 ${x.frames}, ${Math.round(x.bytes / 1024)}KB, 서버 CPU ${x.cpuMs.toFixed(0)}ms, 루프 지연 p50 ${x.eldP50.toFixed(1)} p99 ${x.eldP99.toFixed(1)} 최대 ${x.eldMax.toFixed(1)}ms, 받기 지연 p50 ${x.delayP50.toFixed(0)} p95 ${x.delayP95.toFixed(0)} 최대 ${x.delayMax.toFixed(0)}ms`);
      }
    }
    if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ ws: wsCount, toggles, gap, rounds, server: serverPath, results }, null, 2));
  } finally {
    for (const c of children) c.kill();
    rmSync(dir, { recursive: true, force: true });
  }

  async function run(mode, path) {
    const child = fork(new URL(import.meta.url).pathname, ['--child', '--server', serverPath, '--db', path], { execArgv: ['--no-warnings'], stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    children.add(child);
    const ask = (m, key) => new Promise((r) => { const on = (x) => { if (key in x) { child.off('message', on); r(x); } }; child.on('message', on); if (m) child.send(m); });
    const { port } = await ask(null, 'port');
    const url = `ws://127.0.0.1:${port}/ws`;
    let counting = false;
    let lastAt = 0; // 마지막으로 접속 알림을 받은 때(조용해졌는지 볼 때)
    let joinFrames = 0; // 붙는 동안(2,000명이 차례로 접속) 받은 접속 알림
    let joinBytes = 0;
    const quiet = async (ms) => { await new Promise((r) => setTimeout(r, ms)); while (performance.now() - lastAt < ms) await new Promise((r) => setTimeout(r, 250)); };
    let frames = 0;
    let bytes = 0;
    const sentAt = new Map(); // 자리를 비운 사람 → 보낸 때
    const delays = [];
    const connect = (uid, i) => new Promise((resolve, reject) => {
      const s = new WebSocket(url);
      const batch = mode === 'new' || (mode === 'mixed' && i % 2 === 1);
      const sample = i % Math.max(1, Math.floor(wsCount / 20)) === 7;
      s.on('message', (m) => {
        const text = String(m);
        if (!text.startsWith('{"type":"presence')) { if (text.startsWith('{"type":"hello"')) resolve(s); return; }
        lastAt = performance.now();
        if (!counting) { joinFrames += 1; joinBytes += Buffer.byteLength(text); return; }
        frames += 1;
        bytes += Buffer.byteLength(text);
        if (!sample) return;
        const msg = JSON.parse(text);
        const now = performance.now();
        for (const x of msg.type === 'presence.batch' ? msg.items : [msg]) if (x.online === false && sentAt.has(x.userId)) delays.push(now - sentAt.get(x.userId));
      });
      s.on('error', reject);
      s.on('open', () => s.send(JSON.stringify({ type: 'auth', token: tokens.get(uid), proto: 3, ...(batch ? { presenceBatch: true } : {}) })));
    });
    const opened = [];
    await ask('start', 'started');
    for (let i = 0; i < users.length; i += 100) opened.push(...await Promise.all(users.slice(i, i + 100).map((uid, k) => connect(uid, i + k))));
    await quiet(2000); // 붙을 때의 접속 알림(묶음 포함)이 모두 도착해 조용해질 때까지
    const join = await ask('stop', 'cpuMs');
    counting = true;
    await ask('start', 'started');
    for (let i = 0; i < toggles; i += 1) {
      sentAt.set(users[i], performance.now());
      opened[i].send(JSON.stringify({ type: 'presence', away: true }));
      if (gap) await new Promise((r) => setTimeout(r, gap));
    }
    await quiet(2000); // 조용해질 때까지(묶음 간격 1초 + 여유)
    const stat = await ask('stop', 'cpuMs');
    counting = false;
    for (const s of opened) s.terminate();
    const exited = new Promise((r) => child.once('exit', r));
    child.send('close');
    await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
    child.kill();
    children.delete(child);
    const sorted = delays.sort((a, b) => a - b);
    const at = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;
    return { join: { frames: joinFrames, bytes: joinBytes, cpuMs: join.cpuMs, eldP99: join.eldP99, eldMax: join.eldMax }, frames, bytes, ...stat, delayP50: at(0.5), delayP95: at(0.95), delayMax: sorted.at(-1) ?? 0, delayN: sorted.length };
  }
}
