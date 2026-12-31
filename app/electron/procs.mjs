// 앱이 띄운 자식 프로세스(claude, codex app-server, 추가한 도구의 MCP 서버 등)를 적어 두고 정리하는 곳입니다.
// - 띄울 때: 프로세스 번호와 시작 시각을 파일에 적어 둡니다.
// - 앱을 끌 때: 프로세스 묶음(그 프로세스가 띄운 것까지)을 함께 끝냅니다.
// - 앱이 강제로 꺼졌다가 다시 켜질 때: 파일에 남은 것 가운데 아직 살아 있는 것을 찾아 끝냅니다.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

let file = '';
const live = new Map(); // pid -> { pid, name, started }

const ps = (pid, field) => {
  try {
    return execFileSync('/bin/ps', ['-o', `${field}=`, '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000, env: { ...process.env, LC_ALL: 'C' } }).trim(); // 시작 시각의 글이 앱을 연 곳의 언어에 따라 달라지지 않게
  } catch {
    return '';
  }
};

function save() {
  if (!file) return;
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, JSON.stringify([...live.values()]), { mode: 0o600 });
  } catch {}
}

// 프로세스 묶음 전체에 신호를 보냅니다(묶음이 아니면 그 프로세스에만).
function signal(pid, sig) {
  try { process.kill(-pid, sig); return true; } catch {}
  try { process.kill(pid, sig); return true; } catch {}
  return false;
}

/** 띄운 자식 프로세스를 적어 둡니다. 끝나면 스스로 목록에서 빠집니다. */
export function track(child, name) {
  const pid = child?.pid;
  if (!pid) return child;
  live.set(pid, { pid, name, started: ps(pid, 'lstart') });
  save();
  child.once('exit', () => {
    live.delete(pid);
    save();
  });
  return child;
}

/** 앱을 끌 때: 지금 떠 있는 자식 프로세스를 모두 끝냅니다. */
export function killAll() {
  for (const { pid } of live.values()) signal(pid, 'SIGTERM');
  const pids = [...live.keys()];
  live.clear();
  save();
  // 조금 기다려도 남아 있으면 강제로 끝냅니다(앱이 꺼지는 중이라 기다리는 프로세스를 따로 둡니다).
  if (pids.length) {
    try {
      execFileSync('/bin/sh', ['-c', `(sleep 2; for p in ${pids.map((p) => Number(p)).join(' ')}; do kill -9 -$p 2>/dev/null; kill -9 $p 2>/dev/null; done) >/dev/null 2>&1 &`], { stdio: 'ignore', timeout: 3000 });
    } catch {}
  }
}

/**
 * 지난번에 적어 둔 프로세스 가운데 아직 살아 있는 것을 끝냅니다(앱이 강제로 꺼졌을 때 남은 것).
 * 번호가 다른 프로그램에 다시 쓰였을 수 있으므로, 시작 시각과 실행 파일 이름이 적어 둔 것과 같을 때만 끝냅니다.
 * 추가한 도구의 MCP 서버(mcp)는 명령이 저마다라 이름으로 가릴 수 없어요. 대신 앱이 띄울 때의 모습 그대로인지 봐요:
 * 시작 시각이 같고, 스스로 묶음의 머리이고(detached), 띄운 앱이 없어져 launchd 에 맡겨진 것(부모 1)만 끝내요.
 * @returns {Array<{pid:number,name:string}>} 끝낸 프로세스
 */
export function sweepLeftovers(path) {
  file = path;
  let old = [];
  try { old = JSON.parse(readFileSync(path, 'utf8')); } catch {}
  const killed = [];
  for (const p of Array.isArray(old) ? old : []) {
    const pid = Number(p?.pid);
    if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) continue;
    const started = ps(pid, 'lstart');
    if (!started || started !== p.started) continue; // 이미 끝났거나 다른 프로세스
    const command = ps(pid, 'command');
    if (p.name === 'mcp') { if (ps(pid, 'ppid') !== '1' || ps(pid, 'pgid') !== String(pid)) continue; } else if (!/(^|\/)(claude|codex)(\s|$)/.test(command) && !/claude|codex/i.test(command.split(' ')[0])) continue;
    if (signal(pid, 'SIGTERM')) killed.push({ pid, name: p.name });
  }
  if (killed.length) setTimeout(() => { for (const { pid } of killed) signal(pid, 'SIGKILL'); }, 2000).unref?.();
  save();
  return killed;
}

export const trackedCount = () => live.size;
/** 앱이 띄운 자식 프로세스인지(다른 앱이 연 Claude 세션을 가릴 때 자기 것을 빼는 데 씀). */
export const isTracked = (pid) => live.has(pid);
