// 작업이 자리를 옮길 때(에이전트 화면 ↔ 채널 작업 공간) 이어 쓸 승인 방식: 두 곳 가운데 좁은 쪽(S2A-54).
// 옮겼다고 사람이 고른 것보다 말없이 느슨해지지 않게 해요. 모델 같은 다른 칸은 받는 곳의 것을 그대로 써요.
import { claudeMode, usualSetting } from './aiOptions.mjs';
import { widerMode } from './ai/claudeLive.mjs';
import { isModelSetting, lowerChoice, riskyChoice, unclearChoice } from './ai/acpOptions.mjs';

// 좁은 것부터. '': 내 Codex 설정이 무엇을 여는지 모름(권한 프로필 포함) → 전체 접근일 수도 있어 "알아서 판단"보다 넓게 봐요.
const CODEX = ['read-only', 'write-ask', 'by-trust', 'auto', '', 'full-access'];
const ACP = ['', 'acceptEdits', 'bypassPermissions'];
const at = (scale, v, unknown) => { const i = scale.indexOf(v); return i < 0 ? unknown : i; };

/** ACP 세션 설정의 값 하나가 얼마나 느슨한지: 계획·읽기만 0 · 보통 1 · 묻는지 모름 2 · 묻지 않음 3 */
const loose = (s, v, ai) => (riskyChoice(s, v, ai) ? 3 : unclearChoice(s, v, ai) ? 2 : lowerChoice(s, v, ai) ? 0 : 1);

/**
 * 받는 곳(to)이 있던 곳(from)보다 느슨한 칸을 있던 곳의 값으로(순수 함수). from·to: 그 범위에서 지금 고른 값(scopedAiOptions).
 * own: 고르지 않았을 때 플랫폼 설정이 여는 방식(Claude 의 defaultMode, codexOwnMode 값) · settings: ACP 에이전트의 설정 목록(모르면 [])
 * → to 에 덮을 칸만({} 이면 그대로)
 */
export function narrowerMode(ai, from = {}, to = {}, { own = '', settings = [] } = {}) {
  if (ai === 'claude') return widerMode(claudeMode(to, own), claudeMode(from, own)) ? { permission: from.permission || '' } : {};
  if (ai === 'codex') {
    const wide = (o) => at(CODEX, o.approval || own, CODEX.indexOf(''));
    return { ...(wide(to) > wide(from) ? { approval: from.approval || '' } : {}), ...(from.collab === 'plan' && to.collab !== 'plan' ? { collab: 'plan' } : {}) };
  }
  const config = { ...(to.config || {}) };
  let changed = false;
  const known = new Map((settings || []).filter((s) => s?.id && !isModelSetting(s)).map((s) => [s.id, s]));
  for (const id of new Set([...known.keys(), ...Object.keys(from.config || {}), ...Object.keys(config)])) {
    const s = known.get(id) || { id };
    const value = (o) => o.config?.[id] || usualSetting(s); // 고르지 않은 설정은 맨 위 값으로 실행해요(acpTopWanted)
    if (loose(s, value(to), ai) <= loose(s, value(from), ai)) continue;
    changed = true;
    if (value(from)) config[id] = value(from); else delete config[id];
  }
  const wide = (o) => at(ACP, o.approval || '', ACP.length);
  return { ...(wide(to) > wide(from) ? { approval: from.approval || '' } : {}), ...(changed ? { config } : {}) };
}

// 가져온 작업의 방식은 그 작업에만(결정 112): 채널에는 지금 도는 방식(aiOptions)과 가져오기 전의 값(modeBefore)을 한 번에 함께 적어 두고,
// 그 작업이 떠나거나 새로 시작하면 되돌려요. 사이에 사람이 칩에서 바꾼 칸은 그 값이 채널의 것이라 되돌리지 않아요.
// before: { 칸: 원래 값(null: 고르지 않았음), config: { own: 설정을 채널에서 고른 적이 있는지, ids: { 설정: 원래 값 } } }
const has = (o, k) => !!o && Object.hasOwn(o, k);

const MODES = { claude: ['permission'], codex: ['approval', 'collab'] }; // ACP: ohabout 승인 방식(approval)과 에이전트의 모드(config)
/**
 * 그 자리에 적히지 않은 방식 칸을 지금 값으로(순수). 적어 두지 않으면 기억한 값(다른 작업에서 마지막으로 고른 것)을 따라 말없이 바뀌어요(S2A-82).
 * own: 그 채널·작업에 적힌 값, now: 고르지 않은 칸까지 푼 지금 값(scopedAiOptions) → 더 적을 칸만({} 이면 모두 적혀 있음)
 */
export function pinnedMode(ai, own, now = {}) {
  return Object.fromEntries((MODES[ai] || ['approval', 'config']).filter((k) => !has(own, k)).map((k) => [k, k === 'config' ? { ...now.config } : now[k] || '']));
}

/** 채널에 적힌 값(own)에 patch 를 덮고 원래 값을 before 에 더함(순수). base: 고르지 않은 칸까지 푼 지금 값(scopedAiOptions) → { own, before } */
export function holdMode(own, patch, before = {}, base = own) {
  const was = { ...before };
  for (const k of Object.keys(patch)) if (k !== 'config' && !has(was, k)) was[k] = has(own, k) ? own[k] : null;
  if (patch.config) {
    const now = base?.config || {}, ids = { ...was.config?.ids }, mine = was.config?.own ?? has(own, 'config');
    for (const id of new Set([...Object.keys(now), ...Object.keys(patch.config)])) if (!has(ids, id) && now[id] !== patch.config[id]) ids[id] = now[id] ?? null;
    if (!mine || Object.keys(ids).length) was.config = { own: mine, ids }; // 고른 적 없던 채널이면 같은 값이어도(되돌릴 때 통째로 뺌)
  }
  return { own: { ...own, ...patch }, before: was };
}

const put = (o, k, v) => { if (v === null || v === undefined) delete o[k]; else o[k] = v; };
/** 좁히기 전으로(순수). 채널에 적힌 것이 하나도 없게 되면 undefined(기억한 값을 따름) */
export function restoreMode(own, before) {
  const { config, ...was } = before || {}, out = { ...own };
  for (const [k, v] of Object.entries(was)) put(out, k, v);
  if (config && !config.own) delete out.config;
  else if (config) { out.config = { ...out.config }; for (const [id, v] of Object.entries(config.ids)) put(out.config, id, v); }
  return Object.keys(out).length ? out : undefined;
}

/** 사람이 칩에서 저장한 뒤 남는 원래 값(순수): 바꾼 칸은 뺌. cur·next: 저장하기 앞과 뒤에 채널에 적힌 값. 남은 것이 없으면 undefined */
export function pickedMode(before, cur, next) {
  if (!before) return undefined;
  const out = {};
  for (const [k, v] of Object.entries(before)) if (k !== 'config' && (cur?.[k] || '') === (next?.[k] || '')) out[k] = v;
  if (before.config) {
    const a = cur?.config || {}, b = next?.config || {};
    const changed = [...new Set([...Object.keys(a), ...Object.keys(b)])].some((id) => a[id] !== b[id]);
    const ids = Object.fromEntries(Object.entries(before.config.ids).filter(([id]) => a[id] === b[id]));
    const own = before.config.own || changed;
    if (!own || Object.keys(ids).length) out.config = { own, ids };
  }
  return Object.keys(out).length ? out : undefined;
}

/** 다음 새 작업이 이어받을 값(기억)에서 가져온 작업 때문에 좁힌 칸을 뺌(순수). stored: 지금 기억한 값 */
export function withoutHeld(picked, before, stored) {
  if (!before) return picked;
  const { config, ...was } = before, out = { ...picked };
  for (const k of Object.keys(was)) delete out[k];
  if (config && !config.own) delete out.config; // 사람이 설정을 하나도 고르지 않음
  else if (config && out.config) { out.config = { ...out.config }; for (const id of Object.keys(config.ids)) put(out.config, id, stored?.config?.[id]); }
  return out;
}
