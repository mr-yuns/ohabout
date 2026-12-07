// 폰에 알리는 사용 한도(Claude·Codex 의 5시간·주간 한도). Mac 화면이 쓰는 조회(claudeInfo·codexInfo)를 그대로 쓰되,
// 폰이 열 때마다 플랫폼에 다시 묻지 않게 Mac 이 받아 둔 값을 TTL 동안 돌려줍니다(Mac 화면의 갱신 주기와 같은 60초).
// 읽지 못하면(시간 초과 등) 전에 읽어 둔 값을 계속 보여 주고, 둘 다 없으면 그 플랫폼은 빼요.
export const LIMITS_TTL_MS = 60e3;

const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

/** 한도 한 줄을 폰에 보낼 모양으로: { label, used(0 이상 정수 %), resetsAt(ISO 글 또는 null) }. 모양이 다르면 null. */
export function slimLimit(l) {
  if (!l || typeof l !== 'object' || typeof l.used !== 'number' || !Number.isFinite(l.used)) return null;
  const label = text(l.label, 20);
  if (!label) return null;
  const at = typeof l.resetsAt === 'string' ? Date.parse(l.resetsAt) : NaN;
  return { label, used: Math.max(0, Math.min(999, Math.round(l.used))), resetsAt: Number.isFinite(at) ? new Date(at).toISOString() : null };
}

/**
 * @param {object} o
 * @param {() => string[]} o.ids 지금 이 Mac 에서 연결한 플랫폼(claude·codex 가 아니면 한도 정보가 없어 건너뜀)
 * @param {Record<string, () => Promise<{limits?: object[]}>>} o.fetchers 플랫폼별 조회(claudeInfo·codexInfo)
 * @param {(id: string) => string} o.nameOf 화면에 보일 플랫폼 이름
 */
export function createRemoteLimits({ ids, fetchers, nameOf = (id) => id, now = Date.now, ttl = LIMITS_TTL_MS }) {
  const kept = new Map(); // id → { at, limits }
  const loads = new Map(); // 도는 조회는 함께 기다립니다
  async function one(id) {
    const hit = kept.get(id);
    if (hit && now() - hit.at < ttl) return hit.limits;
    if (!loads.has(id)) {
      const load = (async () => {
        const info = await Promise.resolve().then(() => fetchers[id]()).catch(() => null);
        const limits = (Array.isArray(info?.limits) ? info.limits : []).map(slimLimit).filter(Boolean).slice(0, 6);
        const before = kept.get(id)?.limits || [];
        // 읽었는데 한도가 없으면(Codex 가 한도를 주지 않을 때) 그 결과도 TTL 동안 기억해 요청마다 다시 읽지 않아요(전에 읽어 둔 값은 그대로 보여 줌).
        // 아예 못 읽었으면(시간 초과 등) 전에 읽어 둔 값을 그대로 두고, 읽은 시각은 바꾸지 않아 다음 요청이 다시 시도해요.
        if (info) kept.set(id, { at: now(), limits: limits.length ? limits : before });
        return limits.length ? limits : before;
      })().finally(() => loads.delete(id));
      loads.set(id, load);
    }
    return loads.get(id);
  }
  return async function read() {
    const want = [...new Set(ids())].filter((id) => typeof fetchers[id] === 'function');
    const rows = await Promise.all(want.map(async (id) => ({ id, name: text(nameOf(id), 40) || id, limits: await one(id) })));
    return { platforms: rows.filter((r) => r.limits.length) };
  };
}
