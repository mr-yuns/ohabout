// 서비스 봇이 저장소에서 일하는 실행(주인 방식)이 띄운 프로세스를 실행이 끝날 때 끝내요. 남아 있으면 앱이 git 설정을 확인한 뒤에 바꿀 수 있어서예요.
// 주인이 켠 프로그램은 끝내지 않아요. 가두지 않은 실행이라 같은 폴더에 주인의 편집기·터미널도 있을 수 있어, 폴더·이름으로는 찾지 않고
// 도는 동안 이 실행의 자손으로 본 것만 (번호, 시작 시각)으로 하나씩 끝내요: 실행부가 띄운 에이전트와 그 그룹 아래를 everyMs 마다 적어 둬서, 부모가 끝나
// launchd 아래로 가도 알아봐요. 확실하지 않으면 두고 -1(확인하지 못함)로 답해요.
// 환경의 표지(OHABOUT_RUN)만 있는 것도 두고 -1 이에요: 봇이 켠 앱이나 이미 켜져 있던 편집기가 사람의 프로그램에 물려줬을 수 있어요.
// 자손이어도 빼는 것: worktree 밖의 .app, 터미널(tty)이 붙은 것, 그 둘의 자손과 조상(조상을 끝내면 함께 끝나요).
// 봇이 먼저 켠 관리자(pm2·Gradle 데몬 등)는 이 실행의 자손이라 끝나고, 주인이 거기에 더한 일도 함께 끝나요. 받아들인 한계예요(docs/ACP.md).
// 살아남은 것이 나중에 설정을 바꾸는 것은 받아들인 한계예요(docs/ACP.md 의 남는 위험). ps·lsof 는 앱이 멈추지 않게 비동기로 불러요.
// 시험: test/svcRunProcs.test.mjs
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { groupLog, lsofFiles, processDeps } from '../ai/isolation.mjs';

const EVERY_MS = 2000;
const TERM_MS = 1500; // TERM 뒤 기다리는 때
const KILL_MS = 1000;
const LIST_COLS = 'pid=,ppid=,pgid=,uid=,tty=,stat=,lstart=,command=';
const ROW = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\S+\s+\S+\s+\d+\s+[\d:]+\s+\d+)\s+(.*)$/;
const LAUNCHD = 1;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 실패하면 null. TZ: 도는 동안 Mac 의 시간대가 바뀌어도 시작 시각이 그대로이게(isolation.mjs startOf 와 같게). partial: 그사이 끝난 번호가 있어 1 로 끝나도 나온 것은 써요
const run = (cmd, args, partial = false) => new Promise((done) => {
  execFile(cmd, args, { maxBuffer: 256 * 1024 * 1024, timeout: 5000, env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } }, (e, out) => done(!e || (partial && e.code === 1) ? String(out) : null));
});
/** 모든 프로세스 → Map(번호 → { pid, ppid, pgid, mine, tty, start(글), at(ms), command }). 볼 수 없으면 null */
async function snapshot() {
  const out = await run(processDeps.ps, ['-axww', '-o', LIST_COLS]);
  if (out === null) return null;
  const rows = new Map();
  for (const l of out.split('\n')) {
    const m = ROW.exec(l);
    if (!m || m[6].startsWith('Z')) continue;
    rows.set(Number(m[1]), { pid: Number(m[1]), ppid: Number(m[2]), pgid: Number(m[3]), mine: Number(m[4]) === process.getuid(), tty: !/^\?+$/.test(m[5]), start: m[7], at: Date.parse(`${m[7]} UTC`), command: m[8] });
  }
  return rows;
}
/**
 * rows 가운데 지금도 그 프로세스인 것(번호와 시작 시각이 같음). 그 번호를 다른 프로그램이 다시 쓰는 것과, 끝났는데 부모가 거두지 않은 것(좀비)은 빼요
 * (process.kill(번호, 0) 은 둘 다 살아 있다고 해요). 볼 수 없으면 null
 */
async function still(rows) {
  const out = rows.length ? await run(processDeps.ps, ['-o', 'pid=,stat=,lstart=', '-p', rows.map((r) => r.pid).join(',')], true) : '';
  if (out === null) return null;
  const now = new Map(out.split('\n').map((l) => /^\s*(\d+)\s+([^Z\s]\S*)\s+(.*?)\s*$/.exec(l)).filter(Boolean).map((m) => [Number(m[1]), m[3]]));
  return rows.filter((r) => now.get(r.pid) === r.start);
}
/** 환경에 표지가 있는 번호들. ps -E 는 명령줄과 환경을 이어 보여 줘, 명령줄만 본 것과 견줘요. 볼 수 없으면 null */
async function marked(id) {
  const [withEnv, plain] = await Promise.all([['-E'], []].map((x) => run(processDeps.ps, ['-ax', '-ww', ...x, '-o', 'pid=,command='])));
  if (withEnv === null || plain === null) return null;
  const read = (s) => new Map(s.split('\n').map((l) => /^\s*(\d+)\s+(.*)$/.exec(l)).filter(Boolean).map((m) => [Number(m[1]), m[2]]));
  const args = read(plain);
  const mark = new RegExp(`(?:^|\\s)OHABOUT_RUN=${id}(?:\\s|$)`);
  return new Set([...read(withEnv)].filter(([pid, s]) => args.has(pid) && mark.test(s) && !mark.test(args.get(pid))).map(([pid]) => pid));
}

// .app 꼴이지만 터미널 프로그램인 것: Xcode 의 개발 도구, python
const TOOLS = /\/(?:Xcode[^/]*\.app\/Contents\/Developer\/(?!Applications\/)|Python3?\.framework\/Versions\/[^/]+\/Resources\/Python\.app\/)/g;
// 명령줄에서 실행 파일이나 (셸·node 로 도는 앱이면) 스크립트의 자리
const COMMAND_APP = /^(?:\S+ (?:-\S+ )*)?(\/(?:(?! [/-]).)*?\.app\/)/i;
// ps 는 끝나는 중이라 명령줄을 읽을 수 없는 것을 (이름)으로 적어요
const leaving = (row) => /^\(.*\)$/.test(row.command);
const inDir = (dir, p) => p === dir || p.startsWith(`${dir}/`);

/** dir: 이 실행만 쓰는 worktree → { env: 실행부가 더할 환경, addGroup(pid): 새 그룹으로 띄운 것을 적음, end(): 끝냄(여러 번 불러도 한 번) → 남은 수, -1 은 확인하지 못함 } */
export function runProcs(dir, { everyMs = EVERY_MS } = {}) {
  const id = randomBytes(8).toString('hex');
  const since = Date.now() - 1000; // ps 의 시작 시각은 초까지
  const groups = groupLog();
  const ours = new Map(); // 이 실행의 자손으로 본 것: 번호 → 시작 시각
  const spared = new Map(); // 앱·터미널이거나 그 아래에 있던 것. 부모가 끝나도 끝내지 않아요
  const looked = new Map(); // 실행 파일까지 본 자손: 번호 → { start, command, app }
  const led = new Map(); // 실행부가 띄운 에이전트: 번호 → 시작 시각. 목록을 읽은 바로 뒤에 끝나도 무엇인지 알아요
  let ended = null;
  let timer = null;
  let looking = null;
  let agent = null; // 에이전트의 실행 파일을 알아보는 중
  let real = dir; // 봇이 worktree 를 링크로 바꾸기 전에 한 번만 정해요
  try { real = realpathSync(dir); } catch { /* 아직 없음 */ }

  const appPath = (p) => /\.app\//i.test(String(p || '').replace(TOOLS, '/')) && !inDir(real, p);
  // 앱 꾸러미에 든 에이전트(Claude·Codex)의 실행 파일과 같은 꾸러미의 도구는 앱으로 보지 않아요
  const agents = [];
  const agentOwn = (s) => agents.some((exe) => /\.app\//i.test(exe) && (s === exe || s.startsWith(`${exe} `) || s.startsWith(exe.replace(/\.app\/.*$/i, '.app/Contents/Resources/'))));
  const filesOf = async (pids) => { const out = pids.length ? await run(processDeps.lsof, ['-nP', '-w', '-a', '-d', 'cwd,txt', '-p', pids.join(','), '-Fpfn'], true) : ''; return lsofFiles(out || ''); };
  const seen = (row) => { const l = looked.get(row.pid); return l?.start === row.start && l.command === row.command ? l : null; }; // 같은 번호가 다른 프로그램을 돌리면(exec) 다시 봐요
  const appRow = (row) => !agentOwn(row.command) && (appPath(COMMAND_APP.exec(row.command)?.[1]) || !!seen(row)?.app);
  const isAt = (map, row) => !!row && map.get(row.pid) === row.start;
  const leadsIn = (rows) => new Set(groups.list().filter((g) => g.start && rows.get(g.pgid)?.start === g.start).map((g) => g.pgid));
  /** row 의 조상들(가까운 것부터). 우리가 띄운 에이전트나 앱 자신을 만나면 그 앞까지 */
  const above = (rows, leads, row) => {
    const out = [];
    for (let p = rows.get(row.ppid); p && p.pid > LAUNCHD && p.pid !== process.pid && !leads.has(p.pid) && !out.includes(p); p = rows.get(p.ppid)) out.push(p);
    return out;
  };
  const childrenOf = (rows) => { const kids = new Map(); for (const r of rows.values()) { if (!kids.has(r.ppid)) kids.set(r.ppid, []); kids.get(r.ppid).push(r); } return kids; };

  /** 지금의 프로세스에서 이 실행의 자손과 그 가운데 뺄 것을 적어요 */
  const note = async (rows) => {
    const leads = leadsIn(rows);
    for (const pid of looked.keys()) if (!rows.get(pid) || !seen(rows.get(pid))) looked.delete(pid);
    for (const m of [ours, spared]) for (const pid of m.keys()) if (!isAt(m, rows.get(pid))) m.delete(pid);
    const before = new Map(ours);
    const kids = childrenOf(rows);
    const kept = new Set(groups.list().map((g) => g.pgid).filter((g) => leads.has(g) || !rows.has(g))); // 리더가 끝났거나, 살아 있으면 적어 둔 그 리더
    const done = new Set();
    const walk = (row, out) => {
      if (done.has(row.pid) || row.pid === process.pid) return;
      done.add(row.pid);
      const spare = !leads.has(row.pid) && (out || isAt(spared, row) || row.tty || appRow(row));
      (spare ? spared : ours).set(row.pid, row.start);
      if (spare) ours.delete(row.pid);
      for (const k of kids.get(row.pid) || []) walk(k, spare);
    };
    for (const m of [spared, ours]) for (const pid of [...m.keys()]) walk(rows.get(pid), m === spared);
    for (const pid of leads) walk(rows.get(pid), false);
    for (const row of rows.values()) if (row.mine && kept.has(row.pgid)) walk(row, false);
    // .app 밖의 링크로 켠 앱은 명령줄로 알 수 없어, 처음 보는 자손은 실행 파일로도 봐요
    const fresh = [...ours.keys()].map((pid) => rows.get(pid)).filter((r) => r && !leads.has(r.pid) && !isAt(led, r) && !seen(r));
    const files = await filesOf(fresh.map((r) => r.pid));
    for (const r of fresh) {
      const exe = files.get(r.pid)?.exe;
      if (exe) looked.set(r.pid, { start: r.start, command: r.command, app: appPath(exe) && !agentOwn(exe) });
    }
    done.clear();
    for (const r of fresh) {
      if (appRow(r)) walk(r, true);
      else if (!seen(r)) for (const k of kids.get(r.pid) || []) if (!leaving(r) || !isAt(before, k)) walk(k, true); // 앱인지 보지 못했으면(lsof 실패) 그 아래의 것은 두어요. 끝나는 중이면 전에 자손으로 본 것은 그대로예요
    }
    // 앱·터미널을 띄운 쪽(tmux 서버 등)도 사람이 이어 쓰는 것이라, 그 아래의 것까지 모두 빼요
    const up = [...spared.keys()].map((pid) => rows.get(pid)).filter((r) => r && (r.tty || appRow(r))).flatMap((r) => above(rows, leads, r)).filter((r) => isAt(ours, r));
    done.clear();
    for (const row of up) walk(row, true);
  };
  const watch = () => {
    if (timer || ended) return;
    timer = setTimeout(async () => {
      looking = Promise.resolve(agent).then(snapshot).then((rows) => rows && note(rows)).catch(() => {});
      await looking;
      looking = timer = null;
      watch();
    }, everyMs);
    timer.unref?.();
  };

  /** 지금 끝낼 것과, 모두 확인했는지 → { hit: [row], sure } */
  const look = async () => {
    const rows = await snapshot();
    if (!rows) return { hit: [], sure: false };
    await note(rows);
    const leads = leadsIn(rows);
    const has = await marked(id);
    const own = rows.get(process.pid)?.pgid;
    const found = [...rows.values()].filter((r) => r.mine && r.pid !== process.pid && !leads.has(r.pid) && (isAt(ours, r) || isAt(spared, r) || has?.has(r.pid)));
    const cand = found.filter((r) => r.pgid !== own && isAt(ours, r));
    const kids = childrenOf(rows);
    const below = (row, out = []) => { for (const k of kids.get(row.pid) || []) if (!out.includes(k)) { out.push(k); below(k, out); } return out; };
    const kin = new Map(cand.map((r) => [r, [r, ...above(rows, leads, r), ...below(r)].filter((x) => x.mine)]));
    const all = [...new Set([...kin.values()].flat())];
    const files = await filesOf(all.map((r) => r.pid));
    const here = new Set(await still(all.filter((r) => !files.get(r.pid)?.exe)) || all);
    const theirs = (r, of) => {
      const f = files.get(r.pid);
      if (r.tty || appRow(r)) return true;
      // 볼 수 없는 것도 두어요. 목록을 읽은 뒤 끝난 위아래의 것은 빼고요: 짧게 도는 자식(sleep 등)을 되풀이해 띄우는 것이 매번 남아요. 끝난 것이 앱인지 몰랐으면 그 아래는 note 가 이미 뺐어요
      if (!f?.exe) return r === of || (here.has(r) && !leaving(r));
      return appPath(`${f.cwd}/`) || (appPath(f.exe) && !agentOwn(f.exe));
    };
    const hit = [...[...leads].map((p) => rows.get(p)), ...cand.filter((r) => !kin.get(r).some((x) => theirs(x, r)))];
    // 표지만 있는 것과, 새로 켜졌는데 부모가 없는 다른 것은 이 실행의 것인지 몰라요
    const sure = !!has && hit.length === found.length + leads.size && ![...rows.values()].some((r) => r.mine && r.ppid <= LAUNCHD && r.at >= since && !hit.includes(r));
    return { hit, sure };
  };
  const finish = async () => {
    clearTimeout(timer);
    await Promise.all([agent, looking]);
    let now = await look();
    for (const [sig, ms] of [['SIGTERM', TERM_MS], ['SIGKILL', KILL_MS], ['SIGKILL', KILL_MS]]) {
      if (!now.hit.length) break;
      // 보는 사이에 끝나고 다른 프로그램이 번호를 이어받았을 수 있어 보내기 직전에 한 번 더 봐요. 볼 수 없으면 보내지 않아요
      for (const r of await still(now.hit) || []) { try { process.kill(r.pid, sig); } catch { /* 이미 끝남 */ } }
      for (const until = Date.now() + ms; Date.now() < until && (await still(now.hit))?.length !== 0;) await sleep(100);
      now = await look();
    }
    groups.stop();
    return now.hit.length || (now.sure ? 0 : -1);
  };
  return {
    env: { OHABOUT_RUN: id },
    addGroup(pid) {
      if (ended) return;
      groups.add(pid);
      led.set(pid, groups.list().find((g) => g.pgid === pid)?.start);
      if (Number.isSafeInteger(pid)) agent = Promise.all([agent, filesOf([pid]).then((f) => { const exe = f.get(pid)?.exe; if (exe) agents.push(exe); })]);
      watch();
    },
    end: () => (ended ||= finish()),
  };
}
