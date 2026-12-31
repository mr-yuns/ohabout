// 내 AI 세부 설정(모델·추론 강도·속도 등)을 고르고 맞추는 순수 함수. 화면(AiPanel)과 메인 프로세스가 함께 씁니다.
// - 고를 수 있는 값은 각 플랫폼이 돌려준 모델 목록에서만 나옵니다.
//   Claude: supportedModels() 의 supportedEffortLevels·supportsFastMode·supportsThinkingOff
//   Codex: model/list 의 supportedReasoningEfforts·defaultReasoningEffort·serviceTiers
// - 빈 값('')은 "고르지 않음"이에요. Claude·Codex 앱처럼 "기본 설정"이라는 것은 없고(2026-12-18 소유자 결정), 실제로 쓰는 값이 골라져 보여요.
//   모델(ACP 는 설정도)은 맨 위 값, 추론 강도는 보통, Codex 답 길이는 짧게, 추론 요약은 끄기(Codex 의 원래 값)로 실행하고(topAiOptions), Codex 승인 방식은 보내지 않아 플랫폼이 자기 값을 써요.
//   화면은 그 값을 알 때 보여 주고(shownAiOptions·claudeMode·codexOwnMode), 모르면 지어내지 않아요. 켜고 끄는 칸의 ''는 실제 상태(보통·생각하며 답하기)예요.
import { ACP_PLATFORM_IDS, isAcpPlatform, platformName } from './agentPlatforms.mjs';
import { t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';

// 프로토타입이 없는 표('constructor' 같은 id 로 찾아도 함수가 나오지 않게)
export const AI_KEYS = Object.assign(Object.create(null), {
  claude: ['model', 'effort', 'speed', 'thinking', 'permission'],
  codex: ['model', 'effort', 'speed', 'summary', 'verbosity', 'approval', 'collab'],
  // ACP 에이전트(Kiro·Gemini·Cursor 등): 모델, ohabout 승인 방식(approval), 그 밖에 에이전트가 주는 세션 설정(config: { 설정 id: 값 }, 예: 모드·생각 수준).
  // 고를 목록은 에이전트가 세션을 열 때 알려 줍니다(ai/acpOptions.mjs). 값의 모양만 여기서 보고, 목록에 있는지는 실행부가 봅니다.
  ...Object.fromEntries(ACP_PLATFORM_IDS.map((id) => [id, ['model', 'approval', 'config']])),
});
/** ACP 세션 설정의 id·값 모양(에이전트가 준 것만 받지만 저장·IPC 에서 한 번 더 봅니다). 모델 값에는 '/'가 들어갈 수 있습니다(opencode/…). */
export const ACP_ID = /^[A-Za-z0-9._:/-]{1,64}$/;
export const ACP_VALUE = /^[A-Za-z0-9._:@/+\-[\]() ]{1,160}$/;
const ACP_CONFIG_MAX = 12;
// 승인 방식(권한 모드)은 모델에 매이지 않고, 세부 설정 팝오버가 아니라 모델 줄의 따로 된 단추에서 고릅니다.
// Codex 계획 모드(collab: 'plan', #9)도 같은 단추에서 고르지만 승인 방식(approval)과 따로 둡니다(계획을 승인하면 원래 승인 방식으로 돌아감).
const MODE_KEYS = new Set(['permission', 'approval', 'collab']);

// 이름표는 읽을 때 말(t)로 찾아요(모듈이 열릴 때 t 를 부르지 않아서 언어를 바꿔도 새 말이 나와요). 객체·배열 모양은 그대로예요.
const labelsOf = (prefix, ids) => Object.defineProperties({}, Object.fromEntries(ids.map((id) => [id, { enumerable: true, get: () => t(`${prefix}.${id}`) }])));
const modeOf = (value, key, extra = {}) => Object.defineProperties({ value, ...extra }, { label: { enumerable: true, get: () => t(`${key}.label`) }, desc: { enumerable: true, get: () => t(`${key}.desc`) } });
export const EFFORT_LABEL = labelsOf('main.aiOptions.effort', ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent']);
const CLAUDE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']; // SDK 의 EffortLevel
const CODEX_SUMMARY = labelsOf('main.aiOptions.summary', ['auto', 'concise', 'detailed', 'none']); // ReasoningSummary
const CODEX_VERBOSITY = labelsOf('main.aiOptions.verbosity', ['low', 'medium', 'high']); // Verbosity

/**
 * 내 AI 의 승인 방식. 실행부마다 그 도구가 쓰는 모드와 이름을 그대로 따릅니다(ohabout 이 따로 좁히거나 막지 않음).
 * - Claude: Claude Code 의 permissionMode 와 1:1(모든 권한 건너뛰기 bypassPermissions 포함. 고를 때는 메인 프로세스의 확인 창을 거침).
 * - Codex: Codex 의 승인 프리셋(샌드박스 + 승인 방식, Codex 의 Read Only·Auto·Full Access). 고르지 않았으면('') 예전처럼 내 Codex 설정(config.toml)대로 실행하고,
 *   화면은 그 설정이 실제로 여는 방식의 이름을 보여 줘요(codexOwnMode, "내 Codex 설정 따르기" 줄은 없음, 2026-12-18).
 * desc 는 메뉴의 한 줄 설명(무엇을 묻고 무엇을 묻지 않는지)입니다.
 */
export const CLAUDE_MODES = [
  modeOf('default', 'main.aiOptions.claudeMode.ask'),
  modeOf('acceptEdits', 'main.aiOptions.claudeMode.acceptEdits'),
  modeOf('auto', 'main.aiOptions.claudeMode.auto'),
  modeOf('plan', 'main.aiOptions.claudeMode.plan'),
  modeOf('bypassPermissions', 'main.aiOptions.claudeMode.bypass', { danger: true }),
];
export const CODEX_MODES = [
  modeOf('read-only', 'main.aiOptions.codexMode.readOnly'),
  modeOf('auto', 'main.aiOptions.codexMode.auto'),
  modeOf('full-access', 'main.aiOptions.codexMode.fullAccess', { danger: true }),
  modeOf('plan', 'main.aiOptions.codexMode.plan', { collab: true }),
];
/**
 * ACP 에이전트의 승인 방식(ohabout 정책). ACP 에는 공통 승인 모드가 없어서, 에이전트가 session/request_permission 으로 물으면
 * 고른 방식대로 ohabout 이 대신 답하거나 승인 카드로 묻습니다(ai/acpOptions.mjs 의 acpAutoAnswer). 이름은 Claude 와 같은 것을 씁니다.
 * 비밀 파일·보호 파일(.git·.claude·CLAUDE.md 등)과 모드 바꾸기는 어느 방식이든 묻습니다.
 */
export const ACP_MODES = [
  modeOf('', 'main.aiOptions.acpMode.ask'),
  modeOf('acceptEdits', 'main.aiOptions.acpMode.acceptEdits'),
  modeOf('bypassPermissions', 'main.aiOptions.acpMode.bypass', { danger: true }),
];
const ACP_APPROVAL = () => Object.fromEntries(ACP_MODES.map((m) => [m.value, m.label]));
const CLAUDE_PERMISSION = () => Object.fromEntries(CLAUDE_MODES.map((m) => [m.value, m.label]));
const CODEX_APPROVAL = () => Object.fromEntries(CODEX_MODES.filter((m) => m.value && !m.collab).map((m) => [m.value, m.label]));
/**
 * Codex 의 승인 방식 단추에서 지금 쓰는 것: 계획 모드면 'plan', 고른 승인 방식, 고르지 않았으면 내 Codex 설정이 실제로 여는 방식(own: codexOwnMode 의 값).
 * own 을 모르면 ''(메뉴에 체크 없음).
 */
export const codexModeNow = (opts = {}, own = '') => (opts.collab === 'plan' ? 'plan' : opts.approval || own || '');
/**
 * 승인 방식을 고르지 않았을 때 Codex 가 실제로 여는 방식(순수 함수). config: config/read 의 config(못 읽었으면 null → '').
 * - sandbox_mode read-only → 'read-only' · danger-full-access 또는 approval_policy never → 'full-access' · workspace-write + on-request → 'auto'
 * - workspace-write + 그 밖의 승인 방식(untrusted·on-failure) → 'write-ask' · 권한 프로필(default_permissions) → 'profile'
 * - 샌드박스를 정하지 않았으면 app-server 가 폴더 신뢰에 따라 엶: 신뢰한 프로젝트는 workspace-write, 아니면 read-only(둘 다 on-request,
 *   codex-cli 0.177.4 의 thread/start 응답으로 확인) → 'by-trust'(승인 방식이 never 면 위처럼 'full-access')
 * 프리셋 값('read-only'·'auto'·'full-access')은 CODEX_MODES 의 그 줄에 체크하고, 나머지는 codexOwnLabel 의 이름으로만 보여요.
 */
export function codexOwnMode(config) {
  if (!config || typeof config !== 'object') return '';
  if (config.default_permissions) return 'profile';
  const sandbox = config.sandbox_mode;
  const policy = config.approval_policy || 'on-request';
  if (sandbox === 'read-only') return 'read-only';
  if (sandbox === 'danger-full-access' || policy === 'never') return 'full-access';
  if (sandbox === 'workspace-write') return policy === 'on-request' ? 'auto' : 'write-ask';
  return 'by-trust';
}
const CODEX_OWN = new Set(['by-trust', 'write-ask', 'profile']);
/** codexOwnMode 값의 이름: 프리셋이면 그 이름, 그 밖은 실제로 여는 방식을 쉬운 말로. 모르면(설정을 못 읽음) 그렇다고 말해요. */
export function codexOwnLabel(own) {
  const preset = CODEX_MODES.find((m) => m.value === own && !m.collab);
  if (preset) return preset.label;
  return t(`main.aiOptions.codexOwn.${CODEX_OWN.has(own) ? own.replace(/-(\w)/g, (_, c) => c.toUpperCase()) : 'unknown'}`);
}
/** 계획 카드의 값('plan-<방식>') → 보는 쪽의 말로 붙인 { label, description }. 모르는 값이면 null(받은 글을 써요) */
export function planModeText(ai, value) {
  const given = String(value || '').replace(/^plan-/, ''), id = ai === 'codex' && given === 'acceptEdits' ? 'auto' : given; // acceptEdits: 옛 Mac 이 Codex 의 '알아서 판단'에 쓰던 값
  const mode = (ai === 'claude' ? CLAUDE_MODES : ai === 'codex' ? CODEX_MODES : []).find((m) => m.value === id && !m.collab);
  if (mode) return { label: mode.label, description: mode.desc };
  if (ai !== 'codex') return null;
  return id === 'now' ? { label: t('agents.codex.planNow'), description: '' } : CODEX_OWN.has(id) ? { label: codexOwnLabel(id), description: '' } : null;
}
/** Codex 승인 방식 단추에서 고른 값 → 저장할 칸(계획 모드는 승인 방식을 그대로 두고 collab 만, 그 밖은 승인 방식을 바꾸고 계획 모드를 끔) */
export const codexModePatch = (value) => (value === 'plan' ? { collab: 'plan' } : { approval: value || '', collab: '' });
// Codex 승인 프리셋이 실제로 넘기는 값(thread/start 의 sandbox·approvalPolicy). 실제 app-server 응답으로 확인한 이름입니다.
const CODEX_PRESET = {
  'read-only': { sandbox: 'read-only', approvalPolicy: 'on-request' },
  auto: { sandbox: 'workspace-write', approvalPolicy: 'on-request' },
  'full-access': { sandbox: 'danger-full-access', approvalPolicy: 'never' },
};
/** Codex 승인 프리셋의 샌드박스·승인 방식. 모르는 값(''=고르지 않음 포함)이면 null(그러면 내 Codex 설정대로, codex.mjs chatAccess). */
export function codexPreset(value) {
  return Object.hasOwn(CODEX_PRESET, value) ? { ...CODEX_PRESET[value] } : null;
}
// 내 Claude 설정(permissions.defaultMode)에서 따르는 권한 모드(Claude Code 가 받는 것 모두).
export const FOLLOW_MODES = new Set(['default', 'acceptEdits', 'plan', 'dontAsk', 'auto', 'bypassPermissions']);

/**
 * 지금 쓰는 Claude 승인 방식: 앱에서 고른 것, 없으면 내 Claude 설정의 defaultMode(따르는 것만), 없으면 매번 묻기.
 * 화면 표시와 실행(claudeOptions)이 같은 규칙을 씁니다.
 */
export function claudeMode(opts = {}, userMode = '') {
  if (Object.hasOwn(CLAUDE_PERMISSION(), opts.permission)) return opts.permission;
  return FOLLOW_MODES.has(userMode) ? userMode : 'default';
}
/**
 * 흐름 작업(내가 승인한 할 일, 3a-2)의 Claude 권한 모드: 작업 공간에서 고른 승인 방식을 따르되, 일을 하는 것이 목적이라
 * 계획 모드(plan)와 묻지 않고 거절(dontAsk)은 매번 묻기로 돌립니다. 모든 권한 건너뛰기는 남의 글이 들면 [묻지 않고 실행]을 거친 차례에만 와요.
 */
export function workMode(mode) {
  // 흐름 작업(3a-2): 일을 하는 차례라 계획 모드·묻지 않고 거절만 매번 묻기로. 모든 권한 건너뛰기는 [묻지 않고 실행]을 거친 차례에만 오므로 그대로 둬요.
  return mode === 'plan' || mode === 'dontAsk' ? 'default' : mode;
}
/**
 * 기준 문서 조사(내 채널의 일을 위한 읽기 조사)의 Claude 권한 모드: 이 채널에서 고른 승인 방식(없으면 내 Claude 설정)을 따릅니다.
 * 자동이면 Claude Code 처럼 Claude 가 위험하다고 본 것만 묻습니다. 파일 수정은 어느 방식이든 앱이 막습니다(조사만 함).
 * 이 조사는 내가 보낸 요청이 아니라 채널의 링크·지침이 바뀌면 저절로 돌고 남이 쓴 글을 읽으므로, 다음은 낮춥니다:
 * - 모든 권한 건너뛰기 → 매번 묻기(보안 검토 3: 남이 고칠 수 있는 지침·링크 문서가 실리는 자동 실행이라, 자동 모드의 분류기나 내 허용 규칙에 맡기지 않고 웹·명령은 물어요)
 * - 편집 자동 수락 → 매번 묻기(편집은 어차피 막히고, 명령으로 고치는 것을 묻지 않고 허용하지 않게)
 * - 계획 모드 → 매번 묻기(조사 중에 계획 승인을 묻지 않게)
 */
export function briefMode(mode) {
  return mode === 'bypassPermissions' || mode === 'plan' || mode === 'acceptEdits' ? 'default' : mode;
}
/** 모델 줄의 승인 방식 단추에 보일 이름. Claude 의 dontAsk 는 메뉴에 없지만 내 설정이면 그대로 보여 줍니다. userMode: Claude 는 내 설정의 defaultMode, Codex 는 codexOwnMode 값. */
export function modeLabel(ai, opts = {}, userMode = '') {
  if (isAcpPlatform(ai)) return ACP_APPROVAL()[opts.approval || ''] || ACP_MODES[0].label;
  if (ai === 'claude') {
    const mode = claudeMode(opts, userMode);
    return CLAUDE_PERMISSION()[mode] || (mode === 'dontAsk' ? t('main.aiOptions.declineWithoutAsking') : mode);
  }
  if (opts.collab === 'plan') return t('main.aiOptions.codexMode.plan.label');
  return CODEX_APPROVAL()[opts.approval] || codexOwnLabel(userMode); // Codex 의 userMode: codexOwnMode 값(ai:info)
}

// ACP 에이전트가 주는 모드(세션 설정) 가운데 그 에이전트의 보통 모드. 'ask'는 답만 하는 모드인 곳(Cursor·Kilo 의 mode)이 있어 승인 설정(edit_approval_policy 등)에서만 보통으로 봐요.
const PLAIN_AGENT_MODE = new Set(['default', 'standard', 'normal', 'vibe', 'build', 'agent', 'code', 'act', 'approve']);
const modeWord = (v) => String(v ?? '').split('#').pop().toLowerCase().replace(/[^a-z0-9]/g, '');
/**
 * ACP 에이전트의 자기 모드 가운데 승인 방식과 함께 칩에 보일 것(MA5b-23): 보통 모드가 아닌 것(자동 수정·계획 등)과, 종류를 몰라도 묻지 않게 하는 값(risky, 예: Kiro 의 Autopilot).
 * 승인 방식만 보이면 "매번 묻기"인데 실제로는 묻지 않는 일이 생겨요. 묻지 않게 하는 것을 앞에 둬요.
 * settings: 화면에 넘기는 설정 목록(이름은 사전으로 바뀐 것, 묻지 않게 하는 값은 risky) · config: 지금 값(shownAiOptions 의 config) → [{ name, risky }]
 */
export function acpAgentModes(settings, config = {}) {
  const out = [];
  for (const s of Array.isArray(settings) ? settings : []) {
    if (!s || acpModelSetting(s)) continue;
    const value = config?.[s.id] || s.current;
    const o = (Array.isArray(s.options) ? s.options : []).find((x) => x?.value === value);
    if (!o) continue;
    const word = modeWord(value);
    const plain = s.category !== 'mode' || PLAIN_AGENT_MODE.has(word) || (word === 'ask' && modeWord(s.id) !== 'mode');
    if (plain && !o.risky) continue;
    const name = String(o.name || value);
    if (!out.some((x) => x.name === name)) out.push({ name, risky: o.risky === true });
  }
  return out.sort((a, b) => Number(b.risky) - Number(a.risky));
}
/**
 * 에이전트 모드(앞)와 승인 방식 이름을 한 줄로("계획 · 파일 수정은 묻지 않기"). 모드가 없으면 승인 방식만, 같은 이름은 한 번만.
 * ask: 승인 방식이 '매번 묻기'인지. 모드가 걸려 있으면 덧붙이지 않아요("모두 자동 승인 · 매번 묻기"처럼 어긋나 보이지 않게).
 */
export const modeLine = (approval, modes = [], ask = false) => [...new Set([...modes.map((m) => m.name), ask && modes.length ? '' : approval].filter(Boolean))].join(' · ');

const NAME = /^[A-Za-z0-9._:\-[\]]{1,120}$/;
const WORD = /^[a-z][a-z0-9_-]{0,31}$/;

// 모델 이름을 계열과 버전으로 나눕니다: "Opus 5.5" → 계열 "opus", 버전 [5, 5]. 숫자가 없으면 이름 전체가 계열입니다.
function modelParts(name) {
  const text = String(name || '');
  const m = /\d+(?:\.\d+)*/.exec(text);
  if (!m) return { family: text.trim().toLowerCase(), version: [] };
  return { family: text.slice(0, m.index).replace(/[\s\-_]+$/, '').trim().toLowerCase(), version: m[0].split('.').map(Number) };
}

/**
 * 모델 목록을 알아보기 쉬운 차례로 놓습니다: 같은 계열끼리 모으고(계열 차례는 플랫폼이 준 목록에 처음 나온 순서),
 * 계열 안에서는 새 버전이 위입니다. 예) Opus 5.5 → Fable 5.2 → Fable 5.1 → Sonnet 5.5 → Sonnet 5 → Haiku 5.5 → Haiku 4.5
 * 버전까지 같으면 받은 순서를 지킵니다.
 */
export function sortModels(models = []) {
  const rows = models.map((m, n) => ({ m, n, ...modelParts(m?.name || m?.id) }));
  const firstOf = new Map();
  for (const r of rows) if (!firstOf.has(r.family)) firstOf.set(r.family, r.n);
  const byVersion = (a, b) => {
    for (let i = 0; i < Math.max(a.length, b.length); i += 1) if ((a[i] || 0) !== (b[i] || 0)) return (b[i] || 0) - (a[i] || 0);
    return 0;
  };
  rows.sort((a, b) => firstOf.get(a.family) - firstOf.get(b.family) || byVersion(a.version, b.version) || a.n - b.n);
  return rows.map((r) => r.m);
}

/** 화면→메인으로 온 설정을 아는 키·모양만 남깁니다(임의 옵션을 넣을 수 없게). 값이 모델에 맞는지는 normalizeAiOptions 가 봅니다. */
export function cleanAiOptions(ai, raw) {
  const keys = AI_KEYS[ai];
  if (!keys) throw localError(t('main.app.platformNameIsntValid'));
  if (isAcpPlatform(ai)) return cleanAcpOptions(raw);
  const out = Object.fromEntries(keys.map((k) => [k, '']));
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const k of keys) {
    const v = raw[k];
    if (v === undefined || v === null || v === '') continue;
    if (typeof v !== 'string') throw localError(t('main.app.settingValueIsntValid'));
    // 권한 모드 이름에는 대문자가 있습니다(acceptEdits). 값은 아래에서 아는 이름인지로 다시 봅니다.
    if (!(k === 'model' ? NAME : k === 'permission' ? /^[A-Za-z]{1,32}$/ : WORD).test(v)) throw localError(t('main.app.settingValueIsntValid'));
    out[k] = v;
  }
  if (ai === 'claude') {
    if (out.effort && !CLAUDE_EFFORTS.includes(out.effort)) throw localError(t('main.aiOptions.reasoningEffortValueIsnt'));
    if (out.speed && out.speed !== 'fast') throw localError(t('main.aiOptions.speedValueIsntValid'));
    if (out.thinking && out.thinking !== 'off') throw localError(t('main.aiOptions.thinkingValueIsntValid'));
    if (out.permission && !Object.hasOwn(CLAUDE_PERMISSION(), out.permission)) throw localError(t('main.aiOptions.permissionModeValueIsnt'));
  } else {
    if (out.approval && !Object.hasOwn(CODEX_APPROVAL(), out.approval)) throw localError(t('main.aiOptions.approvalModeValueIsnt'));
    if (out.collab && out.collab !== 'plan') throw localError(t('main.aiOptions.planModeValueIsnt'));
    if (out.summary && !CODEX_SUMMARY[out.summary]) throw localError(t('main.aiOptions.reasoningSummaryValueIsnt'));
    if (out.verbosity && !CODEX_VERBOSITY[out.verbosity]) throw localError(t('main.aiOptions.answerLengthValueIsnt'));
  }
  return out;
}

/** ACP 설정 묶음 { model, approval, config } 의 모양만 봅니다(빈 값은 "에이전트 기본값"이라 넣지 않음). */
function cleanAcpOptions(raw) {
  const out = { model: '', approval: '', config: {} };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  if (raw.model !== undefined && raw.model !== null && raw.model !== '') {
    if (typeof raw.model !== 'string' || !ACP_VALUE.test(raw.model)) throw localError(t('main.app.settingValueIsntValid'));
    out.model = raw.model;
  }
  if (raw.approval !== undefined && raw.approval !== null && raw.approval !== '') {
    if (typeof raw.approval !== 'string' || !Object.hasOwn(ACP_APPROVAL(), raw.approval)) throw localError(t('main.aiOptions.approvalModeValueIsnt'));
    out.approval = raw.approval;
  }
  if (raw.config !== undefined && raw.config !== null) {
    if (typeof raw.config !== 'object' || Array.isArray(raw.config)) throw localError(t('main.app.settingValueIsntValid'));
    const entries = Object.entries(raw.config).filter(([, v]) => v !== '' && v !== null && v !== undefined);
    if (entries.length > ACP_CONFIG_MAX) throw localError(t('main.app.settingValueIsntValid'));
    for (const [id, v] of entries) {
      if (!ACP_ID.test(id) || typeof v !== 'string' || !ACP_VALUE.test(v) || id === '__proto__') throw localError(t('main.app.settingValueIsntValid'));
      out.config[id] = v;
    }
  }
  return out;
}

/** 저장된 값(옛 prefs.models 의 모델 이름만 있던 것 포함)을 AI 별 설정 묶음으로 읽습니다. */
export function storedAiOptions(prefs, ai) {
  const saved = prefs?.aiOptions?.[ai];
  const model = typeof prefs?.models?.[ai] === 'string' ? prefs.models[ai] : '';
  try {
    return cleanAiOptions(ai, { ...(saved && typeof saved === 'object' ? saved : {}), model });
  } catch {
    return cleanAiOptions(ai, { model: NAME.test(model) ? model : '' });
  }
}

/**
 * 세션(채널의 세션, 홈의 각 세션)마다 기억한 모델·세부 설정·승인 방식. 그 세션에서 고른 적이 없으면 AI 별 전역값(prefs)을 따릅니다.
 * own: 그 세션에 저장된 값(없거나 모양이 맞지 않으면 전역값) · base: 고르지 않은 칸이 따를 값(채널 봇은 botBaseOptions)
 */
export function scopedAiOptions(prefs, ai, own, base = storedAiOptions(prefs, ai)) {
  if (!own || typeof own !== 'object' || Array.isArray(own)) return base;
  let cleaned;
  try { cleaned = cleanAiOptions(ai, own); } catch { return base; } // 깨진 값은 전역값으로
  // 그 세션에 적힌 칸만 덮습니다(승인 방식만 기억한 세션은 모델 등은 전역값을 따름).
  for (const k of AI_KEYS[ai]) if (Object.hasOwn(own, k)) base[k] = cleaned[k];
  return base;
}

// 가벼운 모델을 알아보는 이름(앞의 것일수록 더 가벼움). Claude 는 Haiku 계열, Codex 는 nano·mini.
const LIGHT_NAMES = { claude: [/haiku/i], codex: [/(^|[^a-z])nano([^a-z]|$)/i, /(^|[^a-z])mini([^a-z]|$)/i] };

/** 모델 목록에서 가장 가벼운 모델(별칭이 있으면 별칭, 없으면 새 버전). 모르면 Claude 는 별칭 haiku, 그 밖은 ''(기본 모델). */
export function lightestModel(ai, models) {
  const list = sortModels((Array.isArray(models) ? models : []).filter((m) => m?.id && m.id !== 'default' && NAME.test(m.id)));
  for (const re of LIGHT_NAMES[ai] || []) {
    const hits = list.filter((m) => re.test(m.id) || re.test(m.name || ''));
    if (hits.length) return (hits.find((m) => !/\d/.test(m.id)) || hits[0]).id;
  }
  return ai === 'claude' && !list.length ? 'haiku' : '';
}

/**
 * 채널 봇의 처음 값(그 방에서 봇 값을 고른 적이 없을 때, 2026-12-15 소유자 결정): 가장 가벼운 모델과 가장 낮은 추론 강도.
 * Claude·Codex: 가벼운 모델 + 낮음(그 모델에 없으면 가장 낮은 단계). ACP: 에이전트 기본 모델 + 가장 낮은 생각 수준.
 * 나머지 칸(빠르게·승인 방식 등)은 기본값이에요. 기억한 값(새 작업의 시작 값)은 따르지 않아요.
 * settings: ACP 에이전트가 알려 준 세션 설정(모르면 생각 수준도 기본값)
 */
export function botBaseOptions(ai, models, settings = []) {
  const base = cleanAiOptions(ai, {});
  if (isAcpPlatform(ai)) {
    const thought = (Array.isArray(settings) ? settings : []).find((x) => x?.category === 'thought_level' && x.options?.length > 1);
    if (thought && ACP_ID.test(thought.id) && ACP_VALUE.test(thought.options[0].value || '')) base.config = { [thought.id]: thought.options[0].value };
    return base;
  }
  base.model = lightestModel(ai, models);
  const efforts = (modelInfo(models, base.model)?.efforts || []).filter((e) => WORD.test(e));
  if (efforts.length) base.effort = efforts.includes('low') ? 'low' : efforts[0];
  if (ai === 'claude' && base.effort && !CLAUDE_EFFORTS.includes(base.effort)) base.effort = '';
  return base;
}

/**
 * 방에 기억한 모델·세부 설정 칸. use 'bot' 은 채널 봇 전용 칸(botOptions), 아니면 에이전트(내 AI)의 칸(aiOptions).
 * 둘은 서로 덮지 않아요(봇의 모델을 바꿔도 작업 공간 모델 칩 칸은 그대로).
 */
export const roomOptionsKey = (use) => (use === 'bot' ? 'botOptions' : 'aiOptions');
export const roomOptionsOf = (room, ai, use) => room?.[roomOptionsKey(use)]?.[ai];
export const roomOptionsPatch = (room, ai, options, use) => {
  const key = roomOptionsKey(use);
  return { [key]: { ...(room?.[key] || {}), [ai]: options } };
};

/** 승인 방식 칸의 이름(Claude permission, Codex approval) */
export const MODE_KEY = { claude: 'permission', codex: 'approval', ...Object.fromEntries(ACP_PLATFORM_IDS.map((id) => [id, 'approval'])) };

/**
 * 플랫폼마다 마지막으로 고른 값(순수 함수): 다음 새 작업이 이 값으로 시작해요(설정 › 에이전트 연결의 기본 모델·기본 승인 방식 줄을 대신함).
 * 자리는 예전 기본값 자리(prefs.models·prefs.aiOptions) 그대로라 처음에는 예전 기본값이 기억한 값이에요(한 번 옮겨 심기, 옛 판도 그대로 읽음).
 * 모델·추론 강도·켜고 끈 설정·승인 방식을 모두 기억하되, 보호를 크게 낮추는 승인 방식(WIDE_MODE: 전체 접근·모든 권한 건너뛰기)은
 * 기억하지 않고 앞서 기억한 값을 둬요(확인 창을 거친 그 작업 밖으로, 다른 작업·새 작업에 번지지 않게).
 * riskyConfig: ACP 에서 묻지 않게 하는 에이전트 설정('id=값' 목록)도 같은 까닭으로 기억하지 않아요.
 */
export function rememberedAfterSave(prefs, ai, options, riskyConfig = []) {
  const before = storedAiOptions(prefs, ai);
  const next = { ...options };
  // 단계가 없는 모델로 바꿔 비워진 추론 강도는 마지막에 고른 값을 둬요(사람이 비우는 자리는 없음)
  if (Object.hasOwn(before, 'effort') && !next.effort) next.effort = before.effort;
  const [key, wide] = WIDE_MODE[ai] || [];
  if (key && next[key] === wide) next[key] = before[key];
  if (next.config && typeof next.config === 'object') {
    const risky = new Set(riskyConfig);
    const config = {};
    for (const [id, v] of Object.entries(next.config)) {
      if (!risky.has(`${id}=${v}`)) config[id] = v;
      else if (before.config?.[id] && !risky.has(`${id}=${before.config[id]}`)) config[id] = before.config[id];
    }
    next.config = config;
  }
  return next;
}

/**
 * 보호를 크게 낮추는 승인 방식(Codex 전체 접근, Claude 모든 권한 건너뛰기)으로 바꾸는 저장에 확인 창이 필요한지(순수 함수).
 * 저장 대상이 지금 그 방식이 아니면 묻습니다. 사용자를 막는 것이 아니라, 화면에 끼어든 스크립트가 몰래 바꾸지 못하게 메인 프로세스에서 한 번 더 받는 것입니다.
 * 세션 범위 저장은 그 세션에 적힌 값으로만 봅니다(전역값을 물려받은 것은 그 세션이 고른 것이 아님).
 */
export const WIDE_MODE = { codex: ['approval', 'full-access'], claude: ['permission', 'bypassPermissions'], ...Object.fromEntries(ACP_PLATFORM_IDS.map((id) => [id, ['approval', 'bypassPermissions']])) };
/** 전체 권한 확인 창의 글(메인 프로세스·폰). mac: 폰에서 묻는 Mac 의 이름(없으면 "이 Mac") */
export function fullAccessQuestion(ai, mac = '') {
  if (ai === 'codex') return { ask: mac ? t('main.aiOptions.giveCodexFullAccessOn', { mac }) : t('main.aiOptions.giveCodexFullAccess'), no: t('main.aiOptions.didntSwitchFullAccess') };
  if (ai === 'claude') return { ask: mac ? t('main.aiOptions.skipAllClaudesPermissionOn', { mac }) : t('main.aiOptions.skipAllClaudesPermission'), no: t('main.aiOptions.didntSwitchSkippingAll') };
  return { ask: t('main.aiOptions.skipAllPermissionChecks', { platformName: platformName(ai), platformName2: platformName(ai) }), no: t('main.aiOptions.didntSwitchSkippingAll') };
}
export function fullAccessNeedsConfirm(ai, patch, { scoped = false, own = undefined, global = {} } = {}) {
  const [key, value] = WIDE_MODE[ai] || [];
  if (!key || patch?.[key] !== value) return false;
  return scoped ? own?.[key] !== value : global?.[key] !== value;
}

/** 승인 방식 목록에 있는 값 → 저장할 칸(Codex 계획 모드는 목록에 없음). 없는 값이면 null */
function listedMode(ai, value) {
  const modes = isAcpPlatform(ai) ? ACP_MODES : ai === 'claude' ? CLAUDE_MODES : ai === 'codex' ? CODEX_MODES : [];
  if (typeof value !== 'string' || !modes.some((m) => m.value === value && !m.collab)) return null;
  return ai === 'codex' ? codexModePatch(value) : { [MODE_KEY[ai]]: value };
}
/**
 * 폰이 새 작업 시트(PH-018)나 시작한 작업·작업 공간(D-34)에서 고른 승인 방식 → 저장할 칸. 폰을 믿지 않고 Mac 이 다시 봐요: 그 플랫폼 목록에 있는 값인지,
 * 보호를 크게 낮추는 방식(WIDE_MODE)이면 Mac 과 같은 글(fullAccessQuestion)로 폰에서 확인을 받았는지(confirmed). own: 그 범위에 적힌 값(새 작업은 없음)
 */
export function phoneTaskMode(ai, value, { own, confirmed = false } = {}) {
  const patch = listedMode(ai, value);
  if (!patch) throw localError(t('main.remoteAi.modeMacOnly'), { code: 'bad_request', remote: true });
  if (!confirmed && fullAccessNeedsConfirm(ai, patch, { scoped: true, own })) throw localError(fullAccessQuestion(ai).no, { code: 'mode_confirm', remote: true });
  return patch;
}

/** 저장할 prefs 조각: 모델은 옛 자리(prefs.models)에도 그대로 둡니다(옛 버전과 호환). */
export function prefsWithAiOptions(prefs, ai, opts) {
  const p = prefs || {};
  const { model, ...rest } = opts;
  return { ...p, models: { ...(p.models || {}), [ai]: model || '' }, aiOptions: { ...(p.aiOptions || {}), [ai]: rest } };
}

/**
 * 모델 고르기에 보이는 목록(그 차례가 곧 "맨 위"): ACP 는 에이전트가 준 차례 그대로, Claude·Codex 는 'default' 줄을 빼고 계열끼리 모아 새 버전이 위(sortModels).
 */
export function pickerModels(ai, models) {
  const list = (Array.isArray(models) ? models : []).map((m) => (typeof m === 'string' ? { id: m, name: m } : m)).filter((m) => m && m.id);
  return isAcpPlatform(ai) ? list : sortModels(list.filter((m) => m.id !== 'default'));
}

/** 모델 목록에서 그 모델의 정보를 찾습니다. 빈 값이면 맨 위 모델(pickerModels 의 첫째)이에요. */
export function modelInfo(models, id) {
  const list = (Array.isArray(models) ? models : []).map((m) => typeof m === 'string' ? { id: m, name: m } : m);
  if (id) return list.find((m) => m.id === id) || null;
  return sortModels(list.filter((m) => m?.id && m.id !== 'default'))[0] || null;
}

/**
 * 고른 모델에서 고를 수 있는 값들. "기본 설정" 줄은 없어요(2026-12-18 소유자 결정). 고르지 않았으면('') shownAiOptions 가 보여 줄 실제 값이 골라진 것이에요.
 * 다만 ''가 실제 상태인 켜고 끄는 칸은 그 이름으로 첫 줄에 둬요(고를 수 있는 상태를 잃지 않게):
 * - speed '' = 보통(빠르게 아님) · thinking '' = 생각하며 답하기(Claude 가 생각을 켬)
 * - 추론 강도·Codex 추론 요약·답 길이는 ''를 빼고 실제 값만 둬요. 고르지 않은 추론 강도는 보통(usualEffort), 답 길이는 짧게,
 *   추론 요약은 끄기(Codex 의 원래 값)예요. 화면에 골라져 보이는 값으로 실행해요(topAiOptions).
 * @returns {Record<string, Array<{ value: string, label: string }>>} 고를 것이 없는 항목은 빠집니다.
 */
// 고르지 않은 추론 강도로 쓰는 단계(2026-12-31 소유자 결정): 보통. 보통이 없는 모델은 플랫폼이 알려 준 기본값(own), 그것도 없으면 가운데(짝수면 낮은 쪽), 단계가 없으면 ''.
export const usualEffort = (efforts, own = '') => {
  const list = (Array.isArray(efforts) ? efforts : []).filter((e) => WORD.test(e));
  return ['medium', own].find((e) => list.includes(e)) || list[(list.length - 1) >> 1] || '';
};
/**
 * 모델마다 고르지 않은 추론 강도로 쓸 단계를 defaultEffort 에 적어요(화면·폰·실행이 모두 이 값을 봐요).
 * ownOf(모델 id): 내 Claude·Codex 설정에 직접 적어 둔 단계(없거나 읽지 못했으면 ''). 그 모델에 있으면 그것, 없으면 보통. 보통이 없는 모델만 플랫폼이 알려 준 기본값(m.defaultEffort)을 따라요.
 * own(Codex): 내 Codex 설정에 적어 둔 추론 요약·답 길이. 고르지 않은 칸이 따르게 defaultSummary·defaultVerbosity 로 적어요.
 */
export function withUsualEffort(models, ownOf = () => '', own = null) {
  return (Array.isArray(models) ? models : []).map((m) => {
    if (!m || typeof m !== 'object') return m;
    const level = ownOf(m.id);
    return { ...m, defaultEffort: level && Array.isArray(m.efforts) && m.efforts.includes(level) ? level : usualEffort(m.efforts, m.defaultEffort), ...(own ? { defaultSummary: own.summary || '', defaultVerbosity: own.verbosity || '' } : {}) };
  });
}
/**
 * ACP 설정에서 고르지 않았을 때 쓸 값(2026-12-31 소유자 결정): 생각 수준은 보통(값이나 이름이 medium). 그 밖과 보통이 없는 것은 플랫폼이 세션을 열 때 알려 준 값(own, ai/acp.mjs mark),
 * 그것도 없으면 생각 수준은 가운데, 나머지는 목록 맨 위. 모드와 모델은 own 을 적지 않아 늘 맨 위인데, 맨 위가 계획·대화만·읽기 전용이면 일을 하지 못해 그다음 모드예요(Qwen·Cline 은 계획이 맨 위).
 * usual: 화면에 넘기는 목록은 이름을 한국어로 바꾸므로, 바꾸기 전에 정한 값을 적어 보내요(main.mjs acpView).
 */
const word = (v) => String(v || '').split('#').pop();
/** 계획·읽기 전용·대화만 하는 모드의 이름 */
export const LOWER = /^(?:plan|chat|read[-_ ]?only)/i;
/** 할 때마다 묻는 모드의 이름 */
export const ASKING = /^(?:default|ask|normal|manual|supervised|approve)$/i;
const FREE = /accept|yolo|bypass|auto|full|danger|never|skip|unrestricted/i;
const works = (o) => ![o?.value, o?.name].some((v) => LOWER.test(word(v)));
/** 맨 위가 계획·읽기 전용인 목록에서 처음 고를 모드: 묻는 모드, 없으면 묻지 않는 것으로 보이지 않는 첫 모드 */
const usualMode = (list) => list.find((o) => [o?.value, o?.name].some((v) => ASKING.test(word(v)))) || list.find((o) => works(o) && ![o?.value, o?.name].some((v) => FREE.test(word(v))));
export function usualSetting(s) {
  const list = Array.isArray(s?.options) ? s.options : [];
  if (s?.usual && list.some((o) => o?.value === s.usual)) return s.usual;
  const level = s?.category === 'thought_level';
  const usual = level ? list.find((o) => [o?.value, o?.name].some((v) => /^medium$/i.test(v || ''))) : null;
  return (usual || (s?.own && list.find((o) => o?.value === s.own)) || (s?.category === 'mode' && !works(list[0]) && usualMode(list)) || list[level ? (list.length - 1) >> 1 : 0])?.value || '';
}
/**
 * 저장할 값: 그 자리(own: 작업·채널·봇 칸)에 고른 추론 강도는 단계가 없는 모델로 바꿔도 지우지 않아요. 다시 그 단계가 있는 모델로 바꾸면 그대로 살아나요.
 * 보이는 값과 실행하는 값은 normalizeAiOptions·topAiOptions 가 그때의 모델에 맞춰요. 다른 작업에서 고른 값은 가져오지 않아요.
 */
export const keptEffort = (options, own) => (Object.hasOwn(options, 'effort') && !options.effort && typeof own?.effort === 'string' && own.effort ? { ...options, effort: own.effort } : options);
/** 폰에서 고른 칸(pick)만 그 작업·채널에 적은 값(own)에 옮겨요. options: 모델에 맞춘 값, kept: 단계가 없는 모델로 바꿀 때 남길 강도가 적힌 값(keptEffort) */
export function ownAfterPick(own, pick, options, kept) {
  const next = keptEffort(options, kept);
  return { ...(own || {}), ...Object.fromEntries(Object.keys(pick).map((k) => [k, next[k]])) };
}

const isFast = (tier) => tier.id === 'priority' || /^fast$/i.test(tier.name);
export function optionChoices(ai, models, model) {
  if (isAcpPlatform(ai)) return {}; // ACP 의 생각 수준 등은 에이전트가 준 설정(config)으로 고릅니다
  const m = modelInfo(models, model);
  const out = {};
  const add = (key, values, none = '') => { if (values.length) out[key] = none ? [{ value: '', label: none }, ...values] : values; };
  const efforts = (m?.efforts || []).filter((e) => WORD.test(e));
  add('effort', efforts.map((e) => ({ value: e, label: EFFORT_LABEL[e] || e })));
  if (ai === 'claude') {
    add('speed', m?.fast ? [{ value: 'fast', label: t('main.aiOptions.fast'), fast: true }] : [], t('main.aiOptions.speedNormal'));
    add('thinking', m?.thinkingOff ? [{ value: 'off', label: t('main.aiOptions.answerWithoutThinking') }] : [], t('main.aiOptions.thinkingOn'));
  } else {
    add('speed', (m?.tiers || []).filter((tier) => WORD.test(tier.id)).map((tier) => ({ value: tier.id, label: isFast(tier) ? t('main.aiOptions.fast') : tier.name || tier.id, ...(isFast(tier) ? { fast: true } : {}) })), t('main.aiOptions.speedNormal'));
    add('summary', Object.entries(CODEX_SUMMARY).map(([value, label]) => ({ value, label })));
    add('verbosity', Object.entries(CODEX_VERBOSITY).map(([value, label]) => ({ value, label })));
  }
  return out;
}

// ACP 설정이 모델 설정인지(ai/acpOptions.mjs isModelSetting 과 같은 규칙. 그 모듈이 이 모듈을 불러 서로 부르지 않게 따로 둠)
const acpModelSetting = (s) => s?.category === 'model' || (!s?.category && s?.id === 'model');

/**
 * 고르지 않은 칸('') 가운데 앱이 정하는 것을 목록 맨 위 값으로 채웁니다(2026-12-18 소유자 결정: "기본 설정·기본 모델" 없이 맨 위가 골라진 것).
 * 실행(runAiOptions, ACP 는 ai/acp.mjs 의 acpTopWanted)과 화면(shownAiOptions)이 같은 규칙이라 보이는 모델로 실행해요.
 * - 모델: pickerModels 의 첫째 · ACP: 에이전트 설정(settings 를 줄 때) 각각 usualSetting(생각 수준은 보통, 나머지는 플랫폼의 값, 모르면 첫 값)
 * - 추론 강도: 모델에 적힌 defaultEffort(withUsualEffort), 없으면 보통
 * - Codex 추론 요약은 끄기, 답 길이는 짧게(내 Codex 설정에 적어 둔 값이 있으면 그것)
 * - Codex 승인 방식은 채우지 않아요: 고르지 않으면 플랫폼이 자기 값(내 설정, 없으면 폴더 신뢰)을 써요.
 * - 목록을 모르면(아직 못 읽음) '' 그대로(값을 지어내지 않음). 저장된 값은 바꾸지 않아요(부른 쪽이 표시·실행에만 씀).
 */
export function topAiOptions(ai, opts = {}, models = [], settings = []) {
  const out = { ...(opts || {}) };
  const first = pickerModels(ai, models)[0];
  if (!out.model && first) out.model = first.id;
  if (isAcpPlatform(ai)) {
    const config = { ...(out.config && typeof out.config === 'object' ? out.config : {}) };
    for (const s of Array.isArray(settings) ? settings : []) {
      const top = usualSetting(s);
      if (!top || acpModelSetting(s) || config[s.id]) continue;
      config[s.id] = top;
    }
    out.config = config;
    return out;
  }
  const m = out.model ? modelInfo(models, out.model) : null;
  if (!m) return out;
  if (!out.effort || !(m.efforts || []).includes(out.effort)) out.effort = (m.efforts || []).includes(m.defaultEffort) ? m.defaultEffort : usualEffort(m.efforts);
  if (ai === 'codex') {
    if (!out.summary) out.summary = CODEX_SUMMARY[m.defaultSummary] ? m.defaultSummary : 'none';
    if (!out.verbosity) out.verbosity = CODEX_VERBOSITY[m.defaultVerbosity] ? m.defaultVerbosity : 'low';
  }
  return out;
}

/** 화면에 보일 값: 실행하는 값과 같아요. ''가 실제 상태인 칸(speed 보통·thinking 생각하기)은 그대로, 승인 방식은 claudeMode·codexModeNow 가 보여 줘요. */
export const shownAiOptions = topAiOptions;

/**
 * 모델에 맞지 않는 값은 고르지 않음('')으로 돌립니다(모델을 바꿔 지원하지 않게 된 값 포함. 그러면 맨 위 값이 쓰여요).
 * 모델 목록을 모르면(아직 못 읽었거나 실패) 값을 그대로 둡니다.
 */
export function normalizeAiOptions(ai, opts, models) {
  const out = cleanAiOptions(ai, opts);
  if (!Array.isArray(models) || !models.length) return out;
  if (out.model && !modelInfo(models, out.model)) out.model = '';
  if (isAcpPlatform(ai)) return out;
  const choices = optionChoices(ai, models, out.model);
  for (const k of AI_KEYS[ai]) {
    if (k === 'model' || MODE_KEYS.has(k) || !out[k]) continue;
    if (!(choices[k] || []).some((c) => c.value === out[k])) out[k] = '';
  }
  return out;
}

/**
 * 실행할 때 넘길 값: 저장된 값을 지금 모델 목록에 맞추고, 고르지 않은 모델(ACP 는 설정도)은 화면처럼 맨 위 값으로 채웁니다(topAiOptions).
 * 고르지 않은 추론 강도·요약·답 길이는 화면에 보이는 값으로 보내고, 승인 방식은 '' 그대로 둬서 보내지 않아요(플랫폼이 자기 값을 씀).
 * 모델 목록을 일시적으로 읽지 못해도 사용자가 저장한 값은 유지합니다. 실행부가 모델의 실제 지원 여부를 최종 판단하므로 목록 조회 실패가
 * 대화의 추론 강도·속도·생각하기 설정을 조용히 바꾸지 않습니다(목록을 모르면 고르지 않은 칸은 '' 그대로).
 */
export function runAiOptions(ai, opts, models) {
  const known = Array.isArray(models) && models.length;
  return topAiOptions(ai, known ? normalizeAiOptions(ai, opts, models) : cleanAiOptions(ai, opts), known ? models : []);
}

/**
 * 모델 칸의 값을 조각으로: model 모델 이름(고르지 않았으면 맨 위 모델, 목록을 모르면 '') · effort 추론 강도 이름(고르지 않았으면 보통, 단계가 없는 모델이면 '') ·
 * extras 고른 그 밖의 값(빠르게·생각 없이·요약·답 길이). 입력칸의 칩은 한 줄 요약(optionsSummary)으로, 내 봇 선택 창은 줄마다(모델·추론 강도) 나눠 보여요.
 */
export function optionsParts(ai, opts, models) {
  const top = shownAiOptions(ai, opts, models);
  const m = top.model ? modelInfo(models, top.model) : null;
  const model = top.model ? m?.name || top.model : '';
  if (isAcpPlatform(ai)) return { model, effort: '', extras: [] };
  const extras = [];
  if (opts.speed) extras.push(ai === 'claude' || opts.speed === 'priority' ? t('main.aiOptions.fast') : opts.speed);
  if (ai === 'claude' && opts.thinking === 'off') extras.push(t('main.aiOptions.noThinking'));
  if (ai === 'codex' && opts.summary) extras.push(t('main.aiOptions.summaryPart', { summary: CODEX_SUMMARY[opts.summary] }));
  if (ai === 'codex' && opts.verbosity) extras.push(t('main.aiOptions.lengthPart', { length: CODEX_VERBOSITY[opts.verbosity] }));
  return { model, effort: top.effort ? EFFORT_LABEL[top.effort] || top.effort : '', extras };
}

/** 모델 줄에 보일 짧은 요약. 예: "Opus 5.5 · 강도 높음 · 빠르게". 승인 방식은 옆의 따로 된 단추에 보입니다. */
export function optionsSummary(ai, opts, models) {
  const p = optionsParts(ai, opts, models);
  return [...(p.model ? [p.model] : []), ...(p.effort ? [t('main.aiOptions.effortPart', { effort: p.effort })] : []), ...p.extras].join(' · ');
}

/**
 * Claude Agent SDK 옵션으로 바꿉니다(Options.effort, Options.thinking, Options.settings.fastMode, Options.permissionMode).
 * permission(앱에서 고른 승인 방식)은 내 비공개 대화·흐름 작업(chat)에서만 씁니다(기준 문서 조사는 claudeOptions 가 briefMode 로 따로 정함).
 * 질문 조사·요약은 앱이 정한 권한 흐름을 그대로 둡니다.
 * 고르지 않았을 때 따를 내 Claude 설정과 흐름 작업의 규칙은 claudeOptions(ai/claude.mjs)가 claudeMode·workMode 로 정합니다.
 */
export function claudeRunOptions(opts = {}, mode = 'chat') {
  const out = {};
  if (CLAUDE_EFFORTS.includes(opts.effort)) out.effort = opts.effort;
  if (opts.thinking === 'off') out.thinking = { type: 'disabled' };
  // Agent SDK 에서 빠른 모드는 flag 설정의 fastMode: true 로 켭니다(켜지 않으면 sdk_opt_in_required 로 막힘).
  if (opts.speed === 'fast') out.fastMode = true;
  if (mode === 'chat' && Object.hasOwn(CLAUDE_PERMISSION(), opts.permission)) out.permissionMode = opts.permission;
  return out;
}

/**
 * Codex app-server 옵션으로 바꿉니다. thread/start·thread/resume 의 serviceTier 와 config(model_reasoning_effort,
 * model_reasoning_summary, model_verbosity)에 넣어, 이어 가는 스레드에도 매번 다시 적용됩니다.
 */
export function codexRunOptions(opts = {}) {
  const config = {};
  if (opts.effort && WORD.test(opts.effort)) config.model_reasoning_effort = opts.effort;
  if (CODEX_SUMMARY[opts.summary]) config.model_reasoning_summary = opts.summary;
  if (CODEX_VERBOSITY[opts.verbosity]) config.model_verbosity = opts.verbosity;
  const out = { config };
  if (opts.speed && WORD.test(opts.speed)) out.serviceTier = opts.speed;
  return out;
}
