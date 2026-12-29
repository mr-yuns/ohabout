// Codex 컴퓨터 사용(ChatGPT 앱에 든 cua_repl)이 묻는 "이 앱을 조작해도 될까요?".
// - 물음은 MCP 도구 승인의 모양으로 오지만 도구가 아니라 앱을 물어요. 허락도 Codex 가 대화마다·앱마다 기억해요(computer-use-policy.js, 2026-12-24 확인).
// - 승인 방식이 자동 검토일 때 Codex 는 바깥 호출(cua_repl 의 js)만 검토자에게 보내고 앱별 물음은 그대로 앱에 보내요
//   (openai/codex rust-v0.179.0·0.180.0 codex-rs/ext/guardian-reviewer/src/elicitation.rs: codex_request_type 이 approval_request 인 물음만 검토). 그래서 검토가 끝난 호출의 물음인지 여기서 맞춰 봐요.
import { at, askText, sealAsk } from '../../core/askParts.mjs';
import { t as tr } from '../../core/i18n/index.mjs';

const REPL = new Set(['cua_repl', 'node_repl']);
const RECORD = 'start_audio_recording';
const isMap = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const text = (x) => (typeof x === 'string' ? x.trim() : '');
const M = (...k) => at('_meta', ...k);
/** 이 물음을 낸 호출의 번호. Codex 는 callId 를 읽고(codex-rs/core/src/session/mcp.rs), 컴퓨터 사용 도구는 tool_call_id 로 적어요. 둘 다 없을 수도 있어요 */
export const callOf = (m = {}) => text(m.callId) || text(m.tool_call_id);

/** 컴퓨터 사용의 물음이면 { app, id, action, persist }, 아니면 null(순수 함수). 다른 MCP 서버가 같은 이름을 적어 보낸 것은 받지 않아요 */
function controlAsk(params = {}) {
  const m = params?._meta;
  if (!REPL.has(params?.serverName) || !isMap(m) || m.codex_approval_kind !== 'mcp_tool_call' || m.connector_id !== 'computer-use') return null;
  if (Object.keys(params.requestedSchema?.properties || {}).length) return null;
  const action = text(m.tool_name);
  const id = isMap(m.tool_params) ? text(m.tool_params.app) : '';
  const shown = Array.isArray(m.tool_params_display) && isMap(m.tool_params_display[0]) && m.tool_params_display[0].name === 'app' ? text(m.tool_params_display[0].value) : '';
  const app = action === RECORD ? '' : shown || id;
  if (!action || (action !== RECORD && !app)) return null;
  return { app, id, action, persist: (Array.isArray(m.persist) ? m.persist : [m.persist]).filter((x) => x === 'session' || x === 'always') };
}

/** 컴퓨터 사용의 물음이면 그 물음을 낸 호출과 앱 { call, app }, 아니면 null. 호출은 코드(js)라, 어느 앱의 일인지는 이 물음이 와야 알아요(대화 줄의 "컴퓨터 사용 · 계산기") */
export function controlTarget(params) {
  const ask = controlAsk(params);
  return ask && { call: callOf(params._meta), app: ask.app };
}

const TURN = 'x-codex-turn-metadata';
/**
 * Codex 와 그 부품이 물음에 붙이는 안쪽 정보 → { about: [자세히]에 둘 줄, trust: 앞면의 줄로 붙이지 않을 칸 }(순수 함수). 사람이 정할 일이 아니라서 앞면에서 [자세히]로 자리만 옮겨요.
 * - environmentId: 이 Mac 에서 도는 것('local')만. 다른 곳이면 앞면에 남아요.
 * - _meta 의 x-codex-turn-metadata: 이 차례의 번호·모델·작업 폴더. 도구 호출에 실려 간 것을 node_repl(컴퓨터 사용)이 물음에 그대로 돌려줘요. Codex 가 스스로 만드는 도구 승인과
 *   명령·파일·권한 요청에는 없어요(openai/codex rust-v0.179.0 core/src/mcp_tool_call.rs, 0.180.0 실제 확인). 아는 모양(이름 붙은 값들)이 아니면 모르는 칸처럼 앞면에 남아요.
 */
export function askBackstage(params = {}) {
  const about = [];
  const trust = [];
  if (params.environmentId === 'local') { about.push(['environmentId', 'local']); trust.push('environmentId'); }
  const turn = isMap(params._meta) ? params._meta[TURN] : undefined;
  let named = turn;
  if (typeof turn === 'string') { try { named = JSON.parse(turn); } catch {} }
  if (isMap(named)) { about.push([`_meta.${TURN}`, typeof turn === 'string' ? turn : JSON.stringify(turn)]); trust.push(M(TURN)); }
  return { about, trust };
}

/** 도구 호출이 시작할 때 에이전트가 적은 설명(컴퓨터 사용의 js 는 title: "Short user-facing description of what the code does"). 없으면 '' */
export const controlTitle = (item) => (item?.type === 'mcpToolCall' && REPL.has(item.server) && item.tool === 'js' && isMap(item.arguments) ? text(item.arguments.title) : '');

/**
 * 컴퓨터 사용의 물음 → 승인 카드(순수 함수). 컴퓨터 사용이 아니면 null. 모르는 값은 모두 줄로 붙어요(core/askParts.mjs sealAsk).
 * title: 이 물음을 낸 호출에 에이전트가 적은 설명(controlTitle). 물음에는 앱과 동작 이름만 와서, 무엇을 누르는지는 이 글이 있을 때만 알 수 있어요
 */
export function describeControl(params, skip = [], title = '') {
  const ask = controlAsk(params);
  if (!ask) return null;
  const meta = params._meta;
  const { app, id, action, persist } = ask;
  const high = meta.riskLevel === 'high';
  const parts = { ask: 'control', ...(high ? { risk: 'high' } : {}), fields: [...(app ? [['app', app]] : []), ['tool_name', action, 'tool']] };
  const said = [];
  const trust = ['serverName', at('requestedSchema', 'type'), at('requestedSchema', '$schema'), M('codex_approval_kind'), M('persist'), M('connector_id'), M('tool_name')];
  if (['form', undefined, null].includes(params.mode)) trust.push('mode');
  if (meta.connector_name === 'Computer Use') trust.push(M('connector_name'));
  if (meta.codex_request_type === 'approval_request') trust.push(M('codex_request_type'));
  if (high || meta.riskLevel === 'low') trust.push(M('riskLevel'));
  if (app) trust.push(...['name', 'value', 'display_name'].map((k) => M('tool_params_display', 0, k)));
  const message = text(params.message);
  if (message === (app ? `Allow Computer Use to use "${app}"?` : 'Allow Computer Use to record computer audio?')) trust.push('message'); else if (message) { parts.note = message; said.push('message'); }
  // 앱 번호와 받은 경고(영어)는 [자세히]에. 경고의 뜻은 카드가 두 언어로 말해요
  const about = [...(id && id !== app ? [['app', id]] : []), ...(high && text(meta.subtitle) ? [['subtitle', text(meta.subtitle)]] : [])];
  const back = askBackstage(params);
  if (about.length || back.about.length) parts.about = [...about, ...back.about];
  trust.push(...back.trust);
  if (title) parts.why = title;
  if (id) trust.push(M('tool_params', 'app'));
  if (high && text(meta.subtitle)) trust.push(M('subtitle'));
  const { parts: out, rest } = sealAsk(parts, params, { said, trust, skip: [...skip, M('tool_call_id'), M('callId')], open: M('tool_params') });
  const name = app ? tr('agents.codex.controlApp', { app }) : tr('agents.codex.controlAudio');
  return {
    kind: 'other', request: 'control', tool: name, server: 'computer-use', detail: askText(out, { ...rest, ...Object.fromEntries([...about.map(([k, v]) => [`_meta.${k}`, v]), ...back.about]) }, { head: name }), parts: out,
    ...(persist.includes('session') ? { rememberLabel: tr('agents.remember.label'), rememberTip: tr('agents.remember.tip') } : { noRemember: true }),
    ...(persist.includes('always') ? { rule: { label: name, raw: '', dests: [], dest: '' } } : {}),
  };
}

/**
 * 한 차례 동안의 자동 검토 결과. note 로 Codex 알림을 받아 적고, allowed 로 이 물음이 이미 허용된 호출의 것인지 봐요.
 * 확실히 맞는 것만 허용으로 봐요: 물음에 적힌 호출이 허용됐거나, 번호가 없으면 지금 도는 컴퓨터 사용 호출이 모두 허용됐을 때.
 */
export function controlReviews() {
  const calls = new Map(); // "대화|호출" → 'running' | 'inProgress' | 'approved' | 'denied' | 'timedOut' | 'aborted'
  const waiting = new Set();
  const wake = () => { for (const go of [...waiting]) go(); };
  const isCall = (server, tool) => REPL.has(server) && tool === 'js';
  const verdict = (thread, call) => {
    if (call) return calls.get(`${thread}|${call}`) || '';
    const now = [...calls].filter(([k]) => k.startsWith(`${thread}|`)).map(([, v]) => v);
    return !now.length ? '' : now.every((v) => v === 'approved') ? 'approved' : now.every((v) => v === 'approved' || v === 'inProgress') ? 'inProgress' : 'other';
  };
  return {
    note(method, params = {}) {
      const { threadId, item, action, targetItemId: target } = params;
      if (method === 'item/started' && item?.type === 'mcpToolCall' && isCall(item.server, item.tool)) { if (!calls.has(`${threadId}|${item.id}`)) calls.set(`${threadId}|${item.id}`, 'running'); }
      else if (method === 'item/completed' && item?.type === 'mcpToolCall') calls.delete(`${threadId}|${item.id}`);
      else if (/^item\/autoApprovalReview\/(?:started|completed)$/.test(method) && target && action?.type === 'mcpToolCall' && isCall(action.server, action.toolName)) calls.set(`${threadId}|${target}`, String(params.review?.status || ''));
      else return;
      wake();
    },
    /** 자동 검토자가 이 호출을 이미 허용했는지. 검토가 도는 중이면 끝날 때까지(또는 멈출 때까지) 기다려요 */
    async allowed(params, signal) {
      const m = params?._meta;
      // 검토자는 바깥 호출만 봤어요. 앱에 붙은 경고나 사람이 답하라는 표시는 보지 못했으니 사람에게 물어요
      if (!controlAsk(params) || m.riskLevel !== 'low' || m.subtitle || m.codex_sensitive_action || m.codex_requires_user_input) return false;
      const look = () => verdict(params.threadId, callOf(m));
      while (look() === 'inProgress' && !signal?.aborted) {
        await new Promise((done) => {
          const go = () => { waiting.delete(go); signal?.removeEventListener('abort', go); done(); };
          waiting.add(go);
          signal?.addEventListener('abort', go);
        });
      }
      return !signal?.aborted && look() === 'approved';
    },
    clear() { calls.clear(); wake(); },
  };
}
