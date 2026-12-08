// Claude·Codex 밖의 에이전트 플랫폼 사용 한도를 이 Mac 에서 읽어요(설치된 CLI 가 스스로 알려 주는 값만).
// 새 네트워크 주소를 부르거나 로그인 정보를 직접 다루지 않고, CLI 의 한도 보기 명령을 그대로 실행해 그 출력만 읽어요(토큰을 쓰지 않는 조회).
// 지금 읽을 수 있는 곳: Antigravity(`agy usage --json`, 주간 한도). 나머지 플랫폼은 CLI 에 한도 보기 명령이 없거나(Cursor·Kiro 등)
// 대화 화면 안에서만 보여 줘서(Grok 의 /usage 등) 이 Mac 에서 읽을 곳이 없고, 화면에는 "한도를 볼 수 없어요"로 보여요.
import { spawn as nodeSpawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { t as tr } from '../../core/i18n/index.mjs';
import { track } from '../procs.mjs';

export const LIMIT_READ_TIMEOUT_MS = 20e3; // claudeInfo 의 한도 조회와 같은 시간
const OUT_MAX = 1024 * 1024;
const LABEL_MAX = 20;

// 구간 이름은 늘 사전 글이에요(CLI 가 붙인 영어 이름을 그대로 보이지 않음). 모르는 구간은 일반 이름 "사용 한도".
const WINDOW_KEY = { weekly: 'agents.limit.weekly', week: 'agents.limit.weekly', five_hour: 'agents.limit.fiveHour', '5h': 'agents.limit.fiveHour', monthly: 'agents.limit.monthly', month: 'agents.limit.monthly' };

const fraction = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : null);

function windowLabel(bucket) {
  const w = String(bucket?.window || '').toLowerCase();
  if (WINDOW_KEY[w]) return tr(WINDOW_KEY[w]);
  if (w === 'daily' || w === 'day') return tr('agents.limit.days', { n: 1 });
  return tr('ai.chat.limits');
}

/** 묶음이 여럿일 때 붙이는 머리: 모델 계열 이름(첫 낱말, 예: "Gemini Models" → "Gemini"), 없으면 순번 "#2". */
const groupHead = (g, i) => (typeof g?.name === 'string' && g.name.trim() ? g.name.trim().match(/^\S+/)[0] : `#${i + 1}`);

/** 머리 + 구간 이름을 20자 안으로: 구간 이름은 자르지 않고 머리 쪽을 줄여요. */
function joinLabel(head, label) {
  if (!head) return label.slice(0, LABEL_MAX);
  const room = LABEL_MAX - label.length - 1;
  return room > 0 ? `${head.slice(0, room)} ${label}` : label.slice(0, LABEL_MAX);
}

/**
 * `agy usage --json` 출력 → 한도 줄 [{ label, used(%), resetsAt }].
 * 모양: { command: { data: { groups: [{ name, buckets: [{ window, remaining_fraction(0~1), reset_time }] }] } } }
 * 묶음(모델 무리)이 여럿이면 이름 앞에 묶음 머리를 붙여 구분해요("Gemini 주간"). 모르는 모양은 빈 목록.
 */
export function agyLimits(out) {
  const groups = Array.isArray(out?.command?.data?.groups) ? out.command.data.groups : [];
  const many = groups.length > 1;
  const rows = [];
  groups.forEach((g, gi) => {
    for (const b of Array.isArray(g?.buckets) ? g.buckets : []) {
      const left = fraction(b?.remaining_fraction);
      if (left === null) continue;
      rows.push({ label: joinLabel(many ? groupHead(g, gi) : '', windowLabel(b)), used: Math.round((1 - left) * 100), resetsAt: typeof b.reset_time === 'string' ? b.reset_time : null });
    }
  });
  return rows;
}

/**
 * CLI 를 실행해 표준 출력을 JSON 으로 읽어요. 실패·시간 초과·JSON 이 아니면 null(던지지 않음).
 * 빈 임시 폴더에서 띄우고(CLI 가 남기는 파일이 다른 곳에 섞이지 않게, 끝나면 지움), 프로세스 묶음으로 띄워 앱이 꺼질 때·시간 초과 때 손자 프로세스까지 끝내요(procs.mjs track).
 */
export function runJson(bin, args, { env, timeout = LIMIT_READ_TIMEOUT_MS, spawn = nodeSpawn, name = 'limits' } = {}) {
  return new Promise((resolve) => {
    let cwd = '';
    let child;
    let timer;
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (cwd) setTimeout(() => { try { rmSync(cwd, { recursive: true, force: true }); } catch {} }, 1000).unref?.();
      resolve(value);
    };
    try {
      cwd = mkdtempSync(join(tmpdir(), 'ohabout-limits-'));
      child = track(spawn(bin, args, { cwd, env, stdio: ['ignore', 'pipe', 'ignore'], detached: true, windowsHide: true }), name);
    } catch { finish(null); return; }
    let out = '';
    child.stdout?.setEncoding?.('utf8');
    child.stdout?.on('data', (d) => { out += d; if (out.length > OUT_MAX) { stop(); finish(null); } });
    const stop = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch {} } };
    timer = setTimeout(() => { stop(); finish(null); }, timeout);
    child.on('error', () => finish(null));
    child.on('close', (code) => {
      try { process.kill(-child.pid, 'SIGTERM'); } catch {} // 남은 손자 프로세스 정리
      if (code !== 0) return finish(null);
      try { finish(JSON.parse(out)); } catch { finish(null); }
    });
  });
}

/**
 * 플랫폼별 한도 조회(remoteLimits 의 fetchers 와 같은 모양: () => Promise<{ limits } | null>). 못 읽으면 null(전에 읽은 값 유지).
 * @param {object} o
 * @param {(id: string) => Promise<string|null>} o.locate 그 플랫폼의 실행 파일 경로
 * @param {() => object} o.env 자식 프로세스 환경(childEnv)
 */
export function platformLimitReaders({ locate, env, spawn, timeout } = {}) {
  return {
    antigravity: async () => {
      const bin = await locate('antigravity');
      if (!bin) return null;
      // 자동 업데이트를 끄고(ACP 실행과 같은 값) 한도만 물어요. 프롬프트를 보내지 않아 한도를 쓰지 않아요.
      const out = await runJson(bin, ['usage', '--json'], { env: { ...env(), AGY_CLI_DISABLE_AUTO_UPDATE: 'true' }, spawn, timeout, name: 'agy' });
      return out ? { limits: agyLimits(out) } : null;
    },
  };
}
