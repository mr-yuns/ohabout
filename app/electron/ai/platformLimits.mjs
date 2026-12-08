// Claude·Codex 밖의 에이전트 플랫폼 사용 한도를 이 Mac 에서 읽어요(설치된 CLI 가 스스로 알려 주는 값만).
// 새 네트워크 주소를 부르거나 로그인 정보를 직접 다루지 않고, CLI 의 한도 보기 명령을 그대로 실행해 그 출력만 읽어요(토큰을 쓰지 않는 조회).
// 지금 읽을 수 있는 곳: Antigravity(`agy usage --json`, 주간 한도). 나머지 플랫폼은 CLI 에 한도 보기 명령이 없거나(Cursor·Kiro 등)
// 대화 화면 안에서만 보여 줘서(Grok 의 /usage 등) 이 Mac 에서 읽을 곳이 없고, 화면에는 "한도를 볼 수 없어요"로 보여요.
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { t as tr } from '../../core/i18n/index.mjs';

export const LIMIT_READ_TIMEOUT_MS = 20e3; // claudeInfo 의 한도 조회와 같은 시간

const WINDOW_LABEL = { weekly: 'agents.limit.weekly', week: 'agents.limit.weekly', five_hour: 'agents.limit.fiveHour', '5h': 'agents.limit.fiveHour' };

const fraction = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : null);

/** 한도 구간 이름: 아는 구간(주간·5시간·하루)은 사전 글, 모르면 그 CLI 가 붙인 이름. */
function windowLabel(bucket) {
  const w = String(bucket?.window || '').toLowerCase();
  if (WINDOW_LABEL[w]) return tr(WINDOW_LABEL[w]);
  if (w === 'daily' || w === 'day') return tr('agents.limit.days', { n: 1 });
  return typeof bucket?.name === 'string' ? bucket.name.trim() : '';
}

/**
 * `agy usage --json` 출력 → 한도 줄 [{ label, used(%), resetsAt }].
 * 모양: { command: { data: { groups: [{ name, buckets: [{ window, name, remaining_fraction(0~1), reset_time }] }] } } }
 * 묶음(모델 무리)이 여럿이면 이름 앞에 묶음 이름을 붙여 구분해요("Gemini 주간"). 모르는 모양은 빈 목록.
 */
export function agyLimits(out) {
  const groups = Array.isArray(out?.command?.data?.groups) ? out.command.data.groups : [];
  const many = groups.length > 1;
  const rows = [];
  for (const g of groups) {
    const head = typeof g?.name === 'string' ? g.name.replace(/\s*models?$/i, '').trim() : '';
    for (const b of Array.isArray(g?.buckets) ? g.buckets : []) {
      const left = fraction(b?.remaining_fraction);
      const label = windowLabel(b);
      if (left === null || !label) continue;
      rows.push({ label: (many && head ? `${head} ${label}` : label).slice(0, 20), used: Math.round((1 - left) * 100), resetsAt: typeof b.reset_time === 'string' ? b.reset_time : null });
    }
  }
  return rows;
}

/** CLI 를 실행해 표준 출력을 JSON 으로 읽어요. 실패·시간 초과·JSON 이 아니면 null. */
export function runJson(bin, args, { env, timeout = LIMIT_READ_TIMEOUT_MS, exec = execFile } = {}) {
  return new Promise((resolve) => {
    try {
      exec(bin, args, { env, cwd: tmpdir(), timeout, maxBuffer: 1024 * 1024, windowsHide: true }, (err, stdout) => {
        if (err) return resolve(null);
        try { resolve(JSON.parse(String(stdout || ''))); } catch { resolve(null); }
      });
    } catch { resolve(null); }
  });
}

/**
 * 플랫폼별 한도 조회(remoteLimits 의 fetchers 와 같은 모양: () => Promise<{ limits } | null>). 못 읽으면 null(전에 읽은 값 유지).
 * @param {object} o
 * @param {(id: string) => Promise<string|null>} o.locate 그 플랫폼의 실행 파일 경로
 * @param {() => object} o.env 자식 프로세스 환경(childEnv)
 */
export function platformLimitReaders({ locate, env, exec, timeout } = {}) {
  return {
    antigravity: async () => {
      const bin = await locate('antigravity');
      if (!bin) return null;
      // 자동 업데이트를 끄고(ACP 실행과 같은 값) 한도만 물어요. 프롬프트를 보내지 않아 한도를 쓰지 않아요.
      const out = await runJson(bin, ['usage', '--json'], { env: { ...env(), AGY_CLI_DISABLE_AUTO_UPDATE: 'true' }, exec, timeout });
      return out ? { limits: agyLimits(out) } : null;
    },
  };
}
