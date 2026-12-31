// ACP 에이전트(Kiro·Gemini·Cursor 등)의 세션 설정(모델·모드·생각 수준 등)과 ohabout 승인 방식을 다루는 순수 함수(시험: test/acpOptions.test.mjs).
// - 세션 설정: ACP 표준 configOptions(select 종류 전부, category 와 상관없이)를 먼저 쓰고, 없으면 modes(session/set_mode)·옛 models(session/set_model)로 대신해요.
//   Orca(stablyai/orca)의 src/main/acp/options 와 같은 우선순위예요. configOptions 가 modes 를 대신한다는 것은 ACP 문서(Session Config Options)에 있어요.
// - 승인 방식: ACP 에는 공통 승인 모드가 없어서 ohabout 이 session/request_permission 에 대신 답해요(acpAutoAnswer).
//   도구 종류(toolCall.kind)와 경로로 판단하고, 비밀 파일·보호 파일(workGuard)은 어느 방식이든 사람에게 물어요.
import { lstatSync, readlinkSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { ACP_ID, ACP_VALUE, usualSetting } from '../aiOptions.mjs';
import { isSensitivePath, isSensitivePattern } from './sensitive.mjs';
import { guardedPath } from './workGuard.mjs';
import { acpMemoryWrite } from './memoryFile.mjs';
import { asksOption, isAskSetting, riskyOption, saysReadOnly, unclearOption } from './acpKo.mjs';
import { koT } from '../../core/i18n/index.mjs'; // 원본 설정 이름은 언어와 상관없이 같게(보이는 이름은 acpKo 가 id 로 찾음)
import { fullModelName } from './modelCatalog.mjs';

const SETTINGS_MAX = 12; // 한 에이전트에서 받는 설정 수
const OPTIONS_MAX = 200; // 설정 하나의 고를 것 수
const text = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** 모델 설정인지(category 'model', 없으면 id 'model') */
export const isModelSetting = (s) => s?.category === 'model' || (!s?.category && s?.id === 'model');
/** 에이전트 모드 설정인지(category 'mode') */
export const isModeSetting = (s) => s?.category === 'mode';

// 고를 것 목록: 평면 목록이나 묶음 목록({ group, name, options }) 모두 한 줄 목록으로 폅니다(묶음 이름은 group 에 남김).
function flatOptions(list, pick) {
  const out = [];
  const seen = new Set();
  const add = (o, group = '') => {
    const value = pick.value(o);
    if (typeof value !== 'string' || !ACP_VALUE.test(value) || seen.has(value) || out.length >= OPTIONS_MAX) return;
    seen.add(value);
    out.push({ value, name: text(pick.name(o), 80) || value, ...(text(o?.description, 200) ? { description: text(o.description, 200) } : {}), ...(group ? { group } : {}) });
  };
  for (const o of Array.isArray(list) ? list : []) {
    if (o && Array.isArray(o.options)) for (const x of o.options) add(x, text(o.name, 40) || text(o.group, 40));
    else add(o);
  }
  return out;
}
const CONFIG_PICK = { value: (o) => o?.value, name: (o) => o?.name };

/** 설정 한 줄을 아는 모양으로(캐시 파일·화면에서 받은 것도 이것으로 다시 봅니다). 맞지 않으면 null. */
export function cleanSetting(s) {
  if (!s || typeof s !== 'object' || !ACP_ID.test(s.id) || !['config', 'mode', 'model'].includes(s.via)) return null;
  const options = flatOptions(s.options, CONFIG_PICK);
  if (!options.length) return null;
  for (const [o, raw] of options.map((x, i) => [x, s.options[i]])) if (typeof raw?.group === 'string' && text(raw.group, 40)) o.group = text(raw.group, 40);
  return {
    id: s.id, name: text(s.name, 40) || s.id, via: s.via,
    category: typeof s.category === 'string' ? text(s.category, 40) : '',
    ...(text(s.description, 200) ? { description: text(s.description, 200) } : {}),
    current: typeof s.current === 'string' && ACP_VALUE.test(s.current) ? s.current : '',
    ...(typeof s.own === 'string' && ACP_VALUE.test(s.own) ? { own: s.own } : {}), // 고르지 않았을 때 플랫폼이 쓰는 값
    options,
  };
}
export const cleanSettings = (list) => (Array.isArray(list) ? list.map(cleanSetting).filter(Boolean).slice(0, SETTINGS_MAX) : []);

/**
 * 세션 응답·알림에서 받은 값을 고를 설정 목록으로(순수 함수).
 * state: { configOptions, modes, models } (session/new·load·resume 응답, config_option_update 등으로 갱신한 것)
 * → [{ id, name, category, via: 'config'|'mode'|'model', current, options: [{ value, name, description?, group? }] }]
 */
export function acpSettings({ configOptions, modes, models } = {}) {
  const out = [];
  for (const c of Array.isArray(configOptions) ? configOptions : []) {
    if (c?.type !== 'select' || !ACP_ID.test(c.id)) continue; // boolean 은 클라이언트가 알린 경우에만 오므로 받지 않습니다
    const options = flatOptions(c.options, CONFIG_PICK);
    if (!options.length) continue;
    out.push({ id: c.id, name: text(c.name, 40) || c.id, via: 'config', category: typeof c.category === 'string' ? text(c.category, 40) : '', ...(text(c.description, 200) ? { description: text(c.description, 200) } : {}), current: typeof c.currentValue === 'string' ? c.currentValue : '', options });
  }
  // configOptions 에 모드가 없을 때만 modes 로 대신합니다(둘 다 주는 에이전트는 같은 값이라 configOptions 를 씀).
  if (!out.some(isModeSetting) && Array.isArray(modes?.availableModes) && modes.availableModes.length) {
    const options = flatOptions(modes.availableModes, { value: (m) => m?.id, name: (m) => m?.name });
    if (options.length) out.push({ id: 'mode', name: koT('agents.acp.mode'), via: 'mode', category: 'mode', current: typeof modes.currentModeId === 'string' ? modes.currentModeId : '', options });
  }
  if (!out.some(isModelSetting) && Array.isArray(models?.availableModels) && models.availableModels.length) {
    const options = flatOptions(models.availableModels, { value: (m) => m?.modelId, name: (m) => m?.name });
    if (options.length) out.push({ id: 'model', name: koT('agents.acp.model'), via: 'model', category: 'model', current: typeof models.currentModelId === 'string' ? models.currentModelId : '', options });
  }
  return out.slice(0, SETTINGS_MAX);
}

/** 화면에 넘길 모델 목록(aiOptions 의 models 모양: { id, name, description?, isDefault }) */
export function acpModels(settings) {
  const s = (settings || []).find(isModelSetting);
  return s ? s.options.map((o) => ({ id: o.value, name: fullModelName(o.name, o.description) || o.value, ...(o.description ? { description: o.description } : {}), isDefault: o.value === s.current })) : [];
}

/**
 * 고른 값 가운데 지금 세션과 다른 것을 바꿀 차례대로(순수 함수). 목록에 없는 값은 건너뜁니다(에이전트가 바뀌었거나 다른 에이전트의 값).
 * wanted: { model, config: { 설정 id: 값 } } (ohabout 에 저장한 값. 모델은 model 칸, 그 밖은 config)
 * 차례: 모드 → 모델 → 나머지(모델을 바꾸면 생각 수준 같은 목록이 바뀔 수 있어 Orca 처럼 뒤에 씀)
 */
export function acpWrites(settings, { model = '', config = {} } = {}) {
  const want = new Map(Object.entries(config && typeof config === 'object' ? config : {}));
  const modelSetting = (settings || []).find(isModelSetting);
  if (modelSetting) { want.delete(modelSetting.id); if (model) want.set(modelSetting.id, model); }
  const rank = (s) => (isModeSetting(s) ? 0 : s === modelSetting ? 1 : 2);
  return [...(settings || [])]
    .sort((a, b) => rank(a) - rank(b))
    .filter((s) => { const v = want.get(s.id); return v && v !== s.current && s.options.some((o) => o.value === v); })
    .map((s) => ({ id: s.id, via: s.via, value: want.get(s.id) }));
}

/**
 * 고르지 않은 설정('')에 쓸 값(usualSetting: 모델·모드는 맨 위, 생각 수준은 보통, 나머지는 플랫폼의 값)만 모은 wanted(순수 함수, 2026-12-18 소유자 결정: "기본 설정" 없이 화면이 맨 위를 골라 보여 주는 것과 같게 실행).
 * 고른 값은 넣지 않아요(이미 앞에서 썼거나 거절된 값을 다시 쓰지 않게). withConfig 가 false 면 모델만(남의 글을 다루는 안전 실행은 safeRunPlan 이 정함).
 */
export function acpTopWanted(settings, { model = '', config = {} } = {}, { withConfig = true } = {}) {
  const chosen = config && typeof config === 'object' ? config : {};
  const out = { model: '', config: {} };
  for (const s of settings || []) {
    const top = usualSetting(s);
    if (!top) continue;
    if (isModelSetting(s)) { if (!model) out.model = top; } else if (withConfig && !chosen[s.id]) out.config[s.id] = top;
  }
  return out;
}

/** 설정 하나의 지금 값을 바꾼 목록(set_mode·set_model 처럼 새 목록을 돌려주지 않는 요청 뒤, current_mode_update 를 받았을 때) */
export function withCurrent(settings, match, value) {
  return (settings || []).map((s) => (match(s) ? { ...s, current: value } : s));
}

// ── 승인 방식(ohabout 정책)
const EDITS = new Set(['edit', 'delete', 'move']);
const READS = new Set(['read', 'search', 'think']);

const PATH_KEY = /path|file|dir|folder|dest|source|target|cwd|location|uri|root/i;
const PATTERN_KEY = /pattern|glob|query|regex|include|exclude/i;
const PATHISH = /^(\/|~|\.\.?\/|file:\/\/)/;
/** rawInput 안의 글자 값을 (키, 값)으로 모두(깊이 4, 200개까지). 키 이름이 플랫폼마다 달라서(absolute_path·dir_path·notebook_path 등) 통째로 훑어요. */
function rawStrings(raw, depth = 0, key = '', out = []) {
  if (out.length >= 200 || depth > 4 || raw === null || raw === undefined) return out;
  if (typeof raw === 'string') out.push([key, raw]);
  else if (Array.isArray(raw)) for (const v of raw) rawStrings(v, depth + 1, key, out);
  else if (typeof raw === 'object') for (const [k, v] of Object.entries(raw)) rawStrings(v, depth + 1, k, out);
  return out;
}
/** 도구 호출이 건드리는 경로들(locations·diff·rawInput 의 경로처럼 생긴 값 전부) */
function callPaths(call) {
  const out = [];
  for (const l of Array.isArray(call?.locations) ? call.locations : []) if (typeof l?.path === 'string') out.push(l.path);
  for (const d of Array.isArray(call?.content) ? call.content : []) if (d?.type === 'diff' && typeof d.path === 'string') out.push(d.path);
  for (const [k, v] of rawStrings(call?.rawInput)) {
    const t = v.trim();
    if (!t || t.length > 4096 || /\n/.test(t)) continue;
    if (PATHISH.test(t) || (PATH_KEY.test(k) && !PATTERN_KEY.test(k) && !/\s/.test(t))) out.push(t.replace(/^file:\/\//, ''));
  }
  return [...new Set(out.filter(Boolean))];
}
/** 찾기 패턴(glob·정규식 등)이 비밀 파일을 겨냥하는지 */
const sensitivePattern = (call) => rawStrings(call?.rawInput).some(([k, v]) => PATTERN_KEY.test(k) && isSensitivePattern(v));

/**
 * 링크를 따라간 실제 경로(재검토 N5): 파일이 있으면 그 실제 경로, 없으면 있는 가장 가까운 위 폴더를 실제 경로로 바꾸고 나머지를 붙여요.
 * 작업 폴더 안의 링크 폴더(예: docs → ~/.ssh)를 거쳐 비밀 파일을 고치는 요청을 알아보려고 써요. 알 수 없으면 ''.
 */
export function realParentPath(path, cwd = '', depth = 0) {
  const s = String(path || '');
  if (!s || s.startsWith('~')) return '';
  const abs = isAbsolute(s) ? s : cwd && isAbsolute(cwd) ? resolve(cwd, s) : '';
  if (!abs) return '';
  try { return realpathSync(abs); } catch { /* 없는 파일: 위 폴더로 */ }
  // 가리키는 곳이 없는 링크 파일: 쓰면 링크가 가리키는 곳에 파일이 생기므로 그 경로로 봐요
  try { if (depth < 8 && lstatSync(abs).isSymbolicLink()) return realParentPath(resolve(dirname(abs), readlinkSync(abs)), '', depth + 1); } catch { /* 읽을 수 없음: 아래로 */ }
  let dir = dirname(abs);
  const tail = [basename(abs)];
  for (let i = 0; i < 64; i++) {
    try { return join(realpathSync(dir), ...tail); } catch { /* 없는 폴더: 더 위로 */ }
    const up = dirname(dir);
    if (up === dir) return '';
    tail.unshift(basename(dir));
    dir = up;
  }
  return '';
}

// 작업 폴더 기준으로 본 경로: { inside, rel }. '~' 로 시작하는 경로와 '..' 이 든 상대 경로는 밖으로 봐요.
function place(path, cwd, realCwd, realBase = '') {
  if (!cwd || path.startsWith('~')) return { inside: false, rel: path };
  if (!isAbsolute(path)) return { inside: !path.split(/[\\/]+/).includes('..'), rel: path };
  for (const base of new Set([cwd, realCwd, realBase].filter(Boolean))) {
    const rel = relative(base, path);
    if (rel && !rel.startsWith('..') && !isAbsolute(rel)) return { inside: true, rel };
  }
  return { inside: false, rel: path };
}

/**
 * 승인 방식대로 권한 요청에 저절로 답할지(순수 함수). → { optionId } 로 답, { cancel: true } 로 취소, null 이면 사람에게 물음.
 * 사람이 고르는 방식(ACP_MODES):
 * - ''(매번 묻기): 늘 물음
 * - acceptEdits(편집 자동 수락): 작업 폴더 안 파일 수정과 읽기·찾기는 허용, 명령 실행·웹·그 밖은 물음
 * - bypassPermissions(모든 권한 건너뛰기): 모두 허용
 * 어느 방식이든 비밀 파일(sensitive.mjs)·보호 파일(workGuard: .git·.claude·CLAUDE.md 등)을 건드리거나, 모드 바꾸기(계획 끝내기 등)는 물어요.
 * guardFree(서비스 봇 '모든 권한' 실행만): 보호 파일은 따로 묻지 않고 승인 방식대로 답해요(비밀 파일·모드 바꾸기는 그대로 물음).
 * memory(memoryFile.mjs): 앱이 적으라고 시킨 기억 파일만 고치는지 보는 함수. 그 고침은 사람이 고르는 어느 방식에서도 묻지 않아요(알린 것이 모자라거나 모르는 모양이면 물음, acpMemoryWrite).
 * ohabout 이 정하는 방식(채널의 일회용 실행, 사람에게 묻지 않음):
 * - deny(도구 없는 실행: 요약·심판 등): 모두 거절
 * - readOnly(남의 질문 조사·할 일 제안): 작업 폴더 안 읽기·찾기(비밀 파일 아님)만 허용, 나머지는 거절
 * - readAsk(내 채널의 기준 문서 조사): 읽기·찾기는 허용, 파일 수정은 거절, 그 밖은 물음
 * reads(tools/runs.mjs toolReads): 앱에 추가한 도구의 스킬 폴더만 읽는지 보는 함수. 그 읽기는 어느 방식에서도 묻지 않아요.
 * 저절로 하는 허용은 allow_once 뿐이에요. 에이전트가 "늘 허용"으로 기억하면 승인 방식을 다시 바꿔도 묻지 않으니까요.
 * 한 번 허용을 주지 않은 요청은 사람에게 묻고(카드가 그 사실을 말함), 묻지 않는 실행(readOnly)은 거절해요.
 */
export function acpAutoAnswer(policy, call, options = [], { cwd = '', realCwd = '', guardFree = false, memory = null, reads = null } = {}) {
  const allow = options.find((o) => o?.kind === 'allow_once');
  const reject = options.find((o) => o?.kind === 'reject_once') || options.find((o) => o?.kind === 'reject_always');
  const no = reject?.optionId ? { optionId: reject.optionId } : { cancel: true };
  const yes = allow?.optionId ? { optionId: allow.optionId } : null;
  if (policy === 'deny') return no;
  const kind = call?.kind || 'other';
  // 적힌 경로와 링크를 따라간 실제 경로를 둘 다 봐요(재검토 N5): 하나라도 비밀·보호 파일이면 묻고, 둘 다 폴더 안이어야 폴더 안이에요.
  const realBase = realParentPath(cwd);
  const paths = callPaths(call).flatMap((p) => {
    const real = p.startsWith('~') ? '' : realParentPath(p, realCwd || cwd);
    return [place(p, cwd, realCwd, realBase), ...(real && real !== p ? [place(real, cwd, realCwd, realBase)] : [])];
  });
  const touchy = sensitivePattern(call) || paths.some((p) => isSensitivePath(p.rel) || isSensitivePath(p.rel.replace(/^[~/]+/, '')) || (!guardFree && p.inside && guardedPath(p.rel)));
  // 경로를 알고 그 경로가 모두 작업 폴더 안일 때만 "폴더 안"(경로를 모르면 허용하지 않음)
  const inside = paths.length > 0 && paths.every((p) => p.inside);
  if (policy === 'readOnly') return READS.has(kind) && !touchy && inside && yes ? yes : no;
  if (policy === 'readAsk') {
    if (EDITS.has(kind)) return no;
    return READS.has(kind) && !touchy && inside && yes ? yes : null;
  }
  if (yes && acpMemoryWrite(memory, call, cwd)) return yes;
  if (yes && reads && READS.has(kind) && !touchy && reads(callPaths(call).map((p) => (p.startsWith('~') ? '' : realParentPath(p, realCwd || cwd))))) return yes;
  if (policy !== 'acceptEdits' && policy !== 'bypassPermissions') return null;
  if (!yes || kind === 'switch_mode' || touchy) return null;
  if (policy === 'bypassPermissions') return yes;
  // 편집 자동 수락: 폴더 안 수정·읽기만(Claude 의 acceptEdits 처럼 읽기도 폴더 안으로)
  return (EDITS.has(kind) || READS.has(kind)) && inside ? yes : null;
}

// ── 위험한 에이전트 설정과 일회용 실행의 안전한 모드
// 승인을 건너뛰게 하는 모드(이름·값·설명으로 판단). Gemini 의 yolo("Auto-approves all tools"), Kiro 의 autonomous·Autopilot,
// Hermes 의 Don't Ask, CodeBuddy 의 bypassPermissions·fullAccess 처럼 에이전트가 묻지 않고 실행하게 되는 값이에요.
/** 설정 값 하나가 승인을 건너뛰게 하는지. 설정 목록을 모르면({ id } 나 null) 값만 봐요. agent: 플랫폼 id(아는 플랫폼은 표로, acpKo.mjs riskyOption) */
export function riskyChoice(setting, value, agent = '') {
  return !!value && riskyOption(agent, setting, optionOf(setting, value));
}
/**
 * 바꾸는 설정 가운데 승인을 건너뛰게 하는 것(전에 고른 값과 같으면 빼요). → [{ id, name, value, label }]
 * settings: 고를 목록(열린 세션이나 기억한 것, 모르면 []) · next·before: { 설정 id: 값 }
 */
export function riskyConfig(settings, next = {}, before = {}, agent = '') {
  return Object.entries(next || {}).filter(([id, v]) => v && v !== before?.[id]).map(([id, v]) => {
    const s = (settings || []).find((x) => x.id === id);
    return { id, value: v, name: s?.name || id, label: s?.options?.find((o) => o.value === v)?.name || v, risky: riskyChoice(s || { id }, v, agent) };
  }).filter((x) => x.risky).map(({ risky, ...x }) => x); // eslint-disable-line no-unused-vars
}
const optionOf = (setting, value) => setting?.options?.find((x) => x.value === value) || { value };
/** 묻거나 고치지 않는 값이라고 아는지(acpKo.mjs asksOption). 앱이 값을 고르는 안전한 자리는 이 값만 써요 */
export const askingChoice = (setting, value, agent = '') => !!value && asksOption(agent, setting, optionOf(setting, value));
/** 지금 값이 위험하거나, 승인·실행을 말하는데 묻는지 알 수 없는지(acpKo.mjs unclearOption). 확인 카드 없이 남의 글을 보낼 때와 [묻고 실행]에 봐요 */
export const unclearChoice = (setting, value, agent = '') => !!value && unclearOption(agent, setting, optionOf(setting, value));
/** 묻는 값의 이름 */
const ASKING = /^(default|ask|normal|manual|supervised|approve)$/i;
/**
 * 일회용 실행(남의 글을 다루는 요약·질문 조사 등)에 쓸 모드: 모드 설정마다 읽기 전용·계획·대화만 하는 모드, 없으면 기본(묻는) 모드를 골라요.
 * 묻거나 고치지 않는다고 아는 값만 골라요(askingChoice). 고를 것이 없는 모드 설정은 빠져요(safeRunPlan 이 실행을 거절). → { 설정 id: 값 }
 * chatFirst: AI에게 묻기처럼 도구가 필요 없는 실행은 "대화만" 모드(chat)를 먼저 골라요.
 * answerFirst: 답 형식이 정해진 실행(기준 문서·할 일 제안·질문 조사)은 답만 하는 모드(읽기 전용·ask·chat)를 먼저 고르고, 계획 모드는
 *   에이전트가 보낸 설명이 읽기 전용·수정 없음이라고 할 때만 묻는 기본 모드보다 앞에 둬요. 계획 문서를 쓰는 plan 은 우리가 준 형식 대신
 *   자기 계획 보고서로 답하기 때문이에요(platform-parity-findings §3). 화면용 사전(acpKo)의 설명은 보지 않아요(플랫폼마다 가르지 않게).
 * web: 웹을 찾아보고 답하는 실행은 계획 모드보다 묻는 기본 모드를 먼저 골라요. 계획 모드에는 웹 도구가 없는 플랫폼이 있어요(Kiro 의 계획 모드는 찾기 도구가 없음).
 *   대화만(chat) 모드를 따로 주는 플랫폼(goose)은 원래 웹 도구가 없어 전처럼 그 모드예요.
 *   웹 밖의 도구는 실행부가 거절하거나 끊어요(acp.mjs web).
 */
export function safeModeConfig(settings, { chatFirst = false, answerFirst = false, web = false, agent = '' } = {}) {
  const out = {};
  for (const s of (settings || []).filter(isModeSetting)) {
    const known = s.options.filter((o) => askingChoice(s, o.value, agent));
    const pick = (re, ok = () => true) => known.find((o) => (re.test(o.value) || re.test(o.name)) && ok(o));
    const o = (web && (pick(/^chat$/i) || pick(ASKING))) || (answerFirst
      ? (chatFirst && pick(/^chat$/i)) || pick(/^(read[-_ ]?only|readonly|ask|chat)$/i) || pick(/^plan(?:[-_ ]?(?:mode|only))?$/i, (x) => saysReadOnly(x.description)) || pick(ASKING) || pick(/^plan$/i)
      : (chatFirst && pick(/^chat$/i)) || pick(/^(read[-_ ]?only|readonly|plan|chat)$/i) || pick(ASKING));
    if (o || known[0]) out[s.id] = (o || known[0]).value; // 이름을 모르는 값뿐이면 설명이 묻는다고 하는 것
  }
  return out;
}
/** 계획·읽기 전용·대화만 하는 모드의 이름 */
const LOWER = /^(?:plan|chat|read[-_ ]?only)/i;
/** 세션이 지금 계획·대화만·읽기만 하는 모드인지. 기억 파일을 묻지 않고 적는 예외를 쓰지 않아요(Claude 의 계획 모드와 같음) */
export const planningNow = (settings) => (settings || []).some((s) => isModeSetting(s) && (LOWER.test(s.current || '') || LOWER.test(optionOf(s, s.current).name || '')));
/** 계획·읽기 전용·대화만 하는 모드이고, 묻거나 고치지 않는다고 아는지 */
export const lowerChoice = (setting, value, agent = '') => isModeSetting(setting) && askingChoice(setting, value, agent) && (LOWER.test(value) || LOWER.test(optionOf(setting, value).name || ''));
/**
 * [묻고 실행](3a-2): 이 차례만 에이전트가 묻게 할 계획(순수 함수). safeRunPlan 과 달리 읽기 전용·계획 모드로 낮추지 않고(일은 해야 함),
 * 지금 값이 승인을 건너뛰게 하거나 묻는지 알 수 없는 설정(yolo·Autopilot 등)만 묻는다고 아는 값으로 바꿔요. 바꿀 값이 없으면 unsafe.
 * → { config: { 설정 id: 값 }, unsafe: [설정 이름] }
 */
export function calmRunPlan(settings, agent = '') {
  const config = {};
  const unsafe = [];
  for (const s of settings || []) {
    if (!unclearChoice(s, s.current, agent)) continue;
    const known = (s.options || []).filter((o) => askingChoice(s, o.value, agent));
    // 묻는 값만 골라요(계획·읽기 전용·대화만으로 낮추지 않음). 그런 값이 없으면 아무 값이나 고르지 않고 맞출 수 없는 설정으로 둬요(그 차례를 보내지 않음).
    const o = known.find((x) => ASKING.test(x.value) || ASKING.test(x.name || '')) || known.find((x) => !LOWER.test(x.value) && !LOWER.test(x.name || '') && !saysReadOnly(x.description));
    if (o) config[s.id] = o.value; else unsafe.push(s.name);
  }
  return { config, unsafe };
}
/** 모드가 아닌 설정의 지금 값을 안전 실행에 그대로 둬도 되는지 */
const settled = (s, agent) => (isAskSetting(s) ? askingChoice(s, s.current, agent) : !riskyChoice(s, s.current, agent));
/**
 * 남의 글을 다루는 실행(safe)을 안전한 상태로 맞출 계획(순수 함수). 모든 설정의 지금 값을 다시 봐요.
 * - 모드 설정: 읽기 전용·계획·대화(없으면 기본) 값으로(safeModeConfig). 고를 것이 없으면 unsafe.
 * - 그 밖의 설정: 지금 값이 승인을 건너뛰게 하면(예: Kiro Autopilot on) 묻는다고 아는 값으로(off·Supervised). 승인을 정하는 설정은 지금 값부터 묻는 값이어야 해요. 없으면 unsafe.
 * → { config: { 설정 id: 값 }, unsafe: [설정 이름] }
 */
export function safeRunPlan(settings, opts = {}) {
  const { agent = '' } = opts;
  const config = safeModeConfig(settings, opts);
  const unsafe = [];
  for (const s of settings || []) {
    if (isModeSetting(s)) { if (!config[s.id]) unsafe.push(s.name); continue; }
    if (settled(s, agent)) continue;
    const o = s.options.find((x) => askingChoice(s, x.value, agent));
    if (o) config[s.id] = o.value; else unsafe.push(s.name);
  }
  return { config, unsafe };
}
/** 맞춘 뒤에도 안전하지 않은 설정 이름(모드는 계획한 값이 아니면, 그 밖은 지금 값을 그대로 둘 수 없으면) */
export function unsafeLeft(settings, config, agent = '') {
  return (settings || []).filter((s) => (isModeSetting(s) ? s.current !== config[s.id] : !settled(s, agent))).map((s) => s.name);
}
