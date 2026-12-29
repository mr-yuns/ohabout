// 답 하나가 쓴 토큰·비용을 셉니다. 공급자가 주는 값은 답 하나의 값이 아니라 누적이라, 앞에서 받은 값을 빼야 합니다.
// Claude: result 의 modelUsage(모델마다, 보조 에이전트 포함)·total_cost_usd 는 그 프로세스의 누적이고, 세션을 이어 열면 앞 차례의 값도 되살아납니다(Claude Code 2.1.277 부터).
//   차례 하나의 값은 usage 뿐인데 본 차례의 토큰만 있습니다. 근거: sdk.d.ts SDKResultSuccess, https://code.claude.com/docs/en/agent-sdk/cost-tracking (2026-12-26 확인)
// ACP: usage_update 의 cost 는 세션의 누적입니다. 근거: https://agentclientprotocol.com/rfds/session-usage.md (2026-12-26 확인)

const ZERO = Object.freeze({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 });
const COUNTS = ['input', 'output', 'cacheRead', 'cacheWrite'];
const dollars = (v) => Math.round((Number(v) || 0) * 1e6) / 1e6;
const KEEP = 500; // 마지막 누적값을 기억할 세션 수

/** 세션 번호 → 그 세션에서 마지막으로 본 누적값(닫았다 이어 열 때 뺄 값). 오래된 것부터 잊습니다. */
class Marks extends Map {
  put(id, value) { if (!id) return; this.delete(id); this.set(id, value); if (this.size > KEEP) this.delete(this.keys().next().value); }
}
const claudeMarks = new Marks();

/** result 메시지의 누적 토큰·비용(순수 함수): modelUsage 를 모두 더하고 total_cost_usd 를 씁니다. */
export function claudeTokens(msg = {}) {
  const sum = (k) => Object.values(msg.modelUsage || {}).reduce((a, m) => a + (Number(m?.[k]) || 0), 0);
  const out = { input: sum('inputTokens'), output: sum('outputTokens'), cacheRead: sum('cacheReadInputTokens'), cacheWrite: sum('cacheCreationInputTokens') };
  const cost = dollars(msg.total_cost_usd);
  if (cost > 0) out.cost = cost;
  return out;
}

/** result 의 usage: 이 차례의 본 차례 토큰만(보조 에이전트·다른 모델은 빠짐). 없으면 null. */
function ownTokens(u) {
  if (!u || typeof u !== 'object') return null;
  const n = (k) => Number(u[k]) || 0;
  return { input: n('input_tokens'), output: n('output_tokens'), cacheRead: n('cache_read_input_tokens'), cacheWrite: n('cache_creation_input_tokens') };
}

/** 사용량 둘을 더합니다(한 요청이 result 를 여럿 받을 때). 비용을 모르는 것이 섞이면 비용은 비웁니다. */
export function addTokens(a, b) {
  if (!a || !b) return a || b;
  const out = Object.fromEntries(COUNTS.map((k) => [k, (a[k] || 0) + (b[k] || 0)]));
  const cost = dollars((a.cost || 0) + (b.cost || 0));
  if (a.costUnknown || b.costUnknown) out.costUnknown = true;
  else if (cost > 0) out.cost = cost;
  return out;
}

/**
 * Claude 프로세스 하나의 미터. sessionId: 이어 연(또는 갈라져 나온) 세션이면 그 번호.
 * see(msg): 받은 순서대로 모두 넣습니다. result 면 그 차례의 { input, output, cacheRead, cacheWrite, cost? }, 그 밖은 null. 같은 메시지는 한 번만 셉니다.
 * costUnknown: 앞 차례까지의 비용을 몰라 이 차례의 비용을 말할 수 없음.
 */
export function claudeMeter(sessionId = '') {
  let last = sessionId ? claudeMarks.get(sessionId) || null : ZERO; // null: 이어 열었는데 앞 차례까지의 값을 모름
  let first = !!sessionId;
  const seen = new WeakMap();
  const count = (msg) => {
    if (msg?.type === 'conversation_reset' && (!msg.trigger || msg.trigger === 'clear')) { last = ZERO; first = false; return null; } // /clear: 누적이 0부터 다시 셈
    if (msg?.type !== 'result') return null;
    const now = { ...ZERO, ...claudeTokens(msg) };
    if (!now.cost && COUNTS.every((k) => !now[k])) return null; // 시작하지 못했거나 죽으며 비워 보낸 값: 누적이 0 이 된 것이 아님
    const own = ownTokens(msg.usage);
    const less = last && Object.fromEntries(COUNTS.map((k) => [k, now[k] - last[k]]));
    const grew = !!less && COUNTS.every((k) => less[k] >= 0);
    let turn;
    if (!first) turn = grew ? { ...less, cost: dollars(now.cost - last.cost) } : now; // 줄었으면 0부터 다시 센 것
    // 이어 연 뒤 첫 차례: 앞 차례 값이 되살아났는지, 0부터 세는 판인지 본 차례의 토큰으로 가립니다.
    else if (grew && (!own || COUNTS.every((k) => less[k] >= own[k]))) turn = { ...less, cost: dollars(now.cost - last.cost) };
    else if (own && COUNTS.every((k) => now[k] === own[k])) turn = now;
    else turn = { ...(own || ZERO), costUnknown: true };
    first = false;
    last = now;
    claudeMarks.put(msg.session_id || sessionId, now);
    const { cost, ...rest } = turn;
    return { ...rest, ...(cost > 0 ? { cost } : {}) };
  };
  return {
    see(msg) {
      if (!msg || typeof msg !== 'object') return null;
      if (!seen.has(msg)) seen.set(msg, count(msg));
      return seen.get(msg);
    },
  };
}

/** 지금 대화하는 모델의 컨텍스트 창. modelUsage 에는 앞서 쓴 모델과 보조 에이전트의 모델도 들어 있어 이름으로 고르고, 못 찾으면 가장 큰 것. */
export function claudeWindow(modelUsage = {}, model = '', picked = '') {
  const plain = (s) => String(s || '').replace(/\[[^\]]*\]$/, ''); // 'claude-…[1m]' 의 창 표시를 뗀 이름
  const rows = Object.entries(modelUsage || {}).map(([name, m]) => ({ name, plain: plain(name), canonical: m?.canonicalModel, size: Number(m?.contextWindow) || 0 }));
  const same = model ? rows.filter((r) => r.plain === plain(model) || r.canonical === plain(model)) : [];
  const exact = same.filter((r) => r.name === picked);
  return Math.max(0, ...(exact.length ? exact : same.length ? same : rows).map((r) => r.size));
}

/** ACP 세션의 누적 비용에서 차례 하나의 비용을 냅니다. 세션 번호로 기억해, 프로세스를 닫았다 이어 열어도 앞 차례 값을 뺍니다. */
export class CostMarks {
  marks = new Marks();
  /** 받은 누적값을 적어 둠(차례 밖에서 온 것도) */
  note(sessionId, amount) { if (amount >= 0) this.marks.put(sessionId, amount); }
  /** 차례를 시작할 때까지의 누적. fresh: 새로 연 세션(0부터). 모르면 null */
  at(sessionId, fresh = false) { return this.marks.get(sessionId) ?? (fresh ? 0 : null); }
  /** 누적 total 에서 before 를 뺀 이 차례의 비용. 말할 수 없으면 0 */
  static spent(before, total) { return before === null || !(total > 0) ? 0 : dollars(total >= before ? total - before : total); }
}
