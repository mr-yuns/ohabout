// 사용 한도(Claude·Codex 의 5시간·주간 한도, Antigravity 의 주간 한도 등). 폰의 에이전트 탭과 Mac 의 대화 화면이 함께 써요.
// Mac 화면이 쓰는 조회(claudeInfo·codexInfo·ai/platformLimits.mjs)를 그대로 쓰되, 열 때마다 플랫폼에 다시 묻지 않게 받아 둔 값을 TTL 동안 돌려줍니다(Mac 화면의 갱신 주기와 같은 60초).
// 이 Mac 에서 연결한 플랫폼은 모두 한 줄씩 보내요: { id, name, limits, source(읽을 곳이 있는지), checking(읽을 곳은 있는데 아직 한 번도 다 읽지 못함) }.
// 화면은 app/core/aiLimits.mjs 의 limitState 로 "한도를 볼 수 없어요"(source 없음)·"확인 중"·"한도를 읽지 못했어요"를 갈라 보여요(옛 폰은 모르는 필드를 무시).
// 읽지 못하면(시간 초과 등) 전에 읽어 둔 값을 계속 보여 줘요. 느린 조회 하나가 다른 플랫폼을 붙잡지 않게 플랫폼마다 기다리는 시간을 따로 둬요(그 조회는 뒤에서 마저 받아 둠).
import { cleanWin } from '../core/aiLimits.mjs';

export const LIMITS_TTL_MS = 60e3;
export const LIMITS_WAIT_MS = 12e3; // 폰 요청(30초)보다 넉넉히 짧게
export const LIMITS_FORCE_MIN_MS = 5e3; // [새로고침]을 거듭 눌러도 이 시간 안에 끝난 조회는 다시 부르지 않아요(CLI 를 연달아 띄우지 않게)
export const LIMITS_STALE_MS = 30 * 60e3; // 새로 읽지 못할 때 전에 읽은 값을 보여 주는 최대 시간(그 뒤엔 "한도를 읽지 못했어요")

const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

/** 한도 한 줄을 폰에 보낼 모양으로: { label, win(구간 코드, 있을 때만), used(0 이상 정수 %), resetsAt(ISO 글 또는 null) }. 모양이 다르면 null. */
export function slimLimit(l) {
  if (!l || typeof l !== 'object' || typeof l.used !== 'number' || !Number.isFinite(l.used)) return null;
  const label = text(l.label, 20);
  if (!label) return null;
  const at = typeof l.resetsAt === 'string' ? Date.parse(l.resetsAt) : NaN;
  return { label, used: Math.max(0, Math.min(999, Math.round(l.used))), resetsAt: Number.isFinite(at) ? new Date(at).toISOString() : null, ...(cleanWin(l.win) ? { win: cleanWin(l.win) } : {}) };
}

/**
 * @param {object} o
 * @param {() => string[]} o.ids 지금 이 Mac 에서 연결한 플랫폼(설정 › 봇의 에이전트 고르기와 같은 규칙: 대화로 쓰는 플랫폼 중 연결한 것)
 * @param {Record<string, () => Promise<{limits?: object[]}>>} o.fetchers 플랫폼별 조회(claudeInfo·codexInfo·platformLimitReaders). 없는 플랫폼은 부르지 않고 빈 목록
 * @param {(id: string) => string} o.nameOf 화면에 보일 플랫폼 이름
 * @returns {(() => Promise<{platforms: {id, name, limits}[]}>) & { of: (id: string, force?: boolean) => Promise<object[]> }}
 */
export function createRemoteLimits({ ids, fetchers, nameOf = (id) => id, now = Date.now, ttl = LIMITS_TTL_MS, wait = LIMITS_WAIT_MS, forceMin = LIMITS_FORCE_MIN_MS }) {
  const kept = new Map(); // id → { at(마지막으로 끝난 시각), okAt(한도 값을 받은 마지막 시각), limits }
  const loads = new Map(); // 도는 조회는 함께 기다립니다
  const tried = new Set(); // 한 번이라도 조회가 끝난(성공·실패) 플랫폼
  let epoch = 0; // reset 마다 올라가요: 그 전에 시작한 조회(예전 언어)의 결과는 저장하지 않아요
  // 받아 둔 값 중 아직 믿을 수 있는 것: 다시 채워질 시각(resetsAt)이 지난 줄과, 너무 오래된(LIMITS_STALE_MS) 값은 버려요.
  const usable = (hit) => (!hit || now() - hit.okAt > LIMITS_STALE_MS ? [] : hit.limits.filter((l) => !l.resetsAt || Date.parse(l.resetsAt) > now()));
  async function one(id, force = false, floor = false) {
    if (typeof fetchers[id] !== 'function') return [];
    const hit = kept.get(id);
    // 받아 둔 값이 TTL 안이어도 지난 줄이 있으면 다시 읽어요(한도가 이미 채워졌을 수 있음)
    if (!force && hit && now() - hit.at < ttl && usable(hit).length === hit.limits.length) return hit.limits;
    if (force && floor && hit && now() - hit.at < forceMin && usable(hit).length === hit.limits.length) return hit.limits; // 모두 새로고침: 방금 읽은 값
    if (!loads.has(id)) {
      const mine = epoch;
      const load = (async () => {
        const info = await Promise.resolve().then(() => fetchers[id]()).catch(() => null);
        const limits = (Array.isArray(info?.limits) ? info.limits : []).map(slimLimit).filter(Boolean).filter((l) => !l.resetsAt || Date.parse(l.resetsAt) > now()).slice(0, 6); // 읽은 값 중 이미 지난 줄은 저장하지 않아요(TTL 을 건너뛰며 매번 다시 읽지 않게)
        if (mine !== epoch) return limits; // 언어가 바뀐 사이에 끝난 조회: 예전 언어 이름표라 저장하지 않아요
        tried.add(id);
        const prev = kept.get(id);
        const before = usable(prev);
        // 읽었는데 한도가 없으면(Codex 가 한도를 주지 않을 때) 그 결과도 TTL 동안 기억해 요청마다 다시 읽지 않아요(전에 읽어 둔 값은 믿을 수 있는 동안만 보여 줌).
        // 아예 못 읽었으면(시간 초과 등) 전에 읽어 둔 값을 그대로 두고, 읽은 시각은 바꾸지 않아 다음 요청이 다시 시도해요.
        if (info) kept.set(id, { at: now(), okAt: limits.length ? now() : prev?.okAt ?? 0, limits: limits.length ? limits : before });
        return limits.length ? limits : before;
      })().finally(() => { if (loads.get(id) === load) loads.delete(id); });
      loads.set(id, load);
    }
    return loads.get(id);
  }
  // 플랫폼 하나를 wait 동안만 기다려요. 넘으면 전에 읽어 둔 값(없으면 빈 목록)을 보내고, 도는 조회는 끝까지 받아 둬 다음 요청에 써요.
  function within(id, force = false) {
    let timer;
    const late = new Promise((resolve) => { timer = setTimeout(() => resolve(usable(kept.get(id))), wait); });
    return Promise.race([one(id, force, force), late]).finally(() => clearTimeout(timer));
  }
  /** 연결한 플랫폼 모두. force 면 받아 둔 값을 건너뛰고 모두 다시 읽어요(에이전트 탭의 [새로고침], Mac·폰). 기다리는 시간 제한은 같아요. */
  async function read({ force = false } = {}) {
    const want = [...new Set(ids())];
    return { platforms: await Promise.all(want.map(async (id) => {
      const source = typeof fetchers[id] === 'function';
      const limits = source ? await within(id, force === true) : [];
      return { id, name: text(nameOf(id), 40) || id, limits, source, checking: source && !limits.length && !tried.has(id) };
    })) };
  }
  /** 플랫폼 하나의 한도(Mac 의 대화 화면). force 면 받아 둔 값을 건너뛰고 다시 읽어요. */
  read.of = (id, force = false) => one(id, !!force);
  /** 받아 둔 값과 도는 조회를 비웁니다(언어가 바뀌면 구간 이름이 예전 언어로 남지 않게. 비우기 전에 시작한 조회의 결과는 저장하지 않음). */
  read.reset = () => { epoch += 1; kept.clear(); loads.clear(); tried.clear(); };
  /** 그 플랫폼에 한도를 읽을 곳이 있는지 */
  read.has = (id) => typeof fetchers[id] === 'function';
  return read;
}
