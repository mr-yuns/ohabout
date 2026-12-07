// ACP 에이전트가 주는 세션 설정(모드·모델·생각 수준 등)의 한국어 이름·설명 사전이에요(순수 자료와 함수, node·Electron 을 쓰지 않음).
// Mac 의 메인 프로세스(화면에 넘길 때)와 폰(app/electron 을 그대로 가져옴)이 함께 써요. 시험: test/acpKo.test.mjs
// - 근거: 이 Mac 의 kiro-cli·agy 에서 받은 목록, 각 플랫폼의 공개 ACP 코드(gemini-cli·qwen-code·opencode·kilocode·MiMo-Code·kimi-code·goose·cline·
//   hermes-agent·oh-my-pi), 공식 문서(cursor·copilot·devin·factory), Orca(stablyai/orca)의 실행 명세. 자세한 표는 docs/ACP.md "설정 이름 한국어".
// - 실시간 AI 번역은 쓰지 않아요. 사전에 없는 값은 에이전트가 준 원문을 그대로 보여요.
// - 모델 이름(claude-sonnet-4.5 등) 같은 고유명사는 바꾸지 않고, auto·default 같은 일반어만 바꿔요.
// - 위험 판정(acpOptions.riskyChoice)은 원문으로 해요. 이 사전은 보이는 글만 바꿔요.

// 승인을 건너뛰게 하는 값(이름·값·설명으로 판단, acpOptions.riskyChoice 가 씀). 이 사전도 그런 값의 설명은 공통 사전으로 덮지 않아요.
// turbo: 터미널 명령을 묻지 않고 바로 실행하는 값(Antigravity 등의 "Terminal auto execution")
import { t } from '../../core/i18n/index.mjs';

export const RISKY = /\b(yolo|autonomous|autopilot|turbo|bypass\w*|dangerous\w*|dont[-_ ]?ask|don'?t ask|full[-_ ]?access|trust[-_ ]?all|skip[-_ ]?(all[-_ ]?)?permissions?|auto[-_ ]?approve[-_ ]?all)\b|approves? all|all tools without|without (any )?(asking|approval|confirmation) for (all|any|every)/i;

const own = (tbl, k) => (tbl && Object.hasOwn(tbl, k) ? tbl[k] : null); // 표에 있는 것만('constructor' 같은 값으로 Object 의 함수를 찾지 않게)
const norm = (v) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

// ── 설정(분류) 이름: 설정 id·category·영문 이름을 norm 한 키로 찾아요.
const SETTING = {
  mode: 'agents.acp.mode', sessionmode: 'agents.acp.mode', agentmode: 'agents.acp.mode', approvalpreset: 'agents.acp.approvalPreset', permissionmode: 'agents.acp.permissionMode',
  model: 'agents.acp.model',
  thoughtlevel: 'agents.acp.thinkingLevel', thinkinglevel: 'agents.acp.thinkingLevel', thinking: 'agents.acp.thinkingLevel', thinkingeffort: 'agents.acp.thinkingLevel', effort: 'agents.acp.thinkingLevel', reasoningeffort: 'agents.acp.thinkingLevel', reasoning: 'agents.acp.thinkingLevel',
  speed: 'agents.acp.speed', fast: 'agents.acp.fastMode', fastmode: 'agents.acp.fastMode', servicetier: 'agents.acp.serviceTier',
  provider: 'agents.acp.provider', account: 'agents.acp.account', organization: 'agents.acp.billingAccount',
  workflowmode: 'agents.acp.workflowMode', editapprovalpolicy: 'agents.acp.editApproval', edits: 'agents.acp.editApproval', autoapprove: 'agents.acp.toolAutoApprove',
  autopilot: 'agents.acp.autopilot', memoryreflection: 'agents.acp.memoryReflection', sessiontoolsmessaging: 'agents.acp.sessionMessaging', sessionmessaging: 'agents.acp.sessionMessaging', contentcollection: 'agents.acp.contentCollection',
  agent: 'agents.acp.agent',
};
const SETTING_DESC = {
  mode: 'agents.acp.descAgentMode', model: 'agents.acp.descModel',
  thoughtlevel: 'agents.acp.descThinkingLevel', thinkinglevel: 'agents.acp.descThinkingLevel', effort: 'agents.acp.descThinkingLevel',
  reasoningeffort: 'agents.acp.descThinkingLevel', thinking: 'agents.acp.descThinkingLevel', thinkingeffort: 'agents.acp.descThinkingEffort',
  workflowmode: 'agents.acp.descWorkflowMode', memoryreflection: 'agents.acp.descMemoryReflection',
  sessiontoolsmessaging: 'agents.acp.descSessionMessaging', sessionmessaging: 'agents.acp.descSessionMessaging',
  autoapprove: 'agents.acp.descApproveAllCalls', provider: 'agents.acp.descProvider', organization: 'agents.acp.descBillingAccount',
};

// 이름·설명은 사전 키로 들고 있다가 읽을 때(use time) 지금 언어로 찾아요(모듈을 불러올 때 글을 굳히지 않음).
const v = (name, desc) => (desc ? { get name() { return t(name); }, get desc() { return t(desc); } } : { get name() { return t(name); } });

// ── 모드 값(플랫폼 공통). 키는 norm 한 값(auto-edit·auto_edit·autoEdit 은 모두 autoedit).
const MODE = {
  default: v('agents.acp.default', 'agents.acp.descAskBeforeEditOrRun'),
  manual: v('agents.acp.manual', 'agents.acp.descAlwaysAsk'),
  normal: v('agents.acp.normal', 'agents.acp.descAskBeforeChange'),
  ask: v('agents.acp.ask', 'agents.acp.descAskBeforeChange'),
  plan: v('agents.acp.plan', 'agents.acp.descPlanOnly'),
  readonly: v('agents.acp.readOnly', 'agents.acp.descReadFilesOnly'),
  chat: v('agents.acp.chatOnly', 'agents.acp.descChatNoTools'),
  autoedit: v('agents.acp.autoAcceptEdits', 'agents.acp.descAcceptFileEdits'),
  acceptedits: v('agents.acp.autoAcceptEdits', 'agents.acp.descAcceptEditsInFolder'),
  auto: v('agents.acp.auto', 'agents.acp.descAutoSafe'),
  yolo: v('agents.acp.approveAllYolo', 'agents.acp.descApproveAllTools'),
  bypasspermissions: v('agents.acp.skipPermissionChecks', 'agents.acp.descSkipAllPermissionChecks'),
  bypass: v('agents.acp.skipPermissionChecks', 'agents.acp.descSkipAllPermissionChecks'),
  dontask: v('agents.acp.dontAsk', 'agents.acp.descProceedWithoutAsking'),
  fullaccess: v('agents.acp.fullAccess', 'agents.acp.descNoAskOutsideFolder'),
  autonomous: v('agents.acp.autonomous', 'agents.acp.descAgentRunsItself'),
  autopilot: v('agents.acp.autopilot', 'agents.acp.descRunToEndNoConfirm'),
  agent: v('agents.acp.agent', 'agents.acp.descUsesAllTools'),
  code: v('agents.acp.code', 'agents.acp.descDefaultAgentPermissions'),
  build: v('agents.acp.build', 'agents.acp.descDefaultAgentPermissions'),
  debug: v('agents.acp.debug', 'agents.acp.descDebugSystematically'),
  orchestrator: v('agents.acp.orchestrator', 'agents.acp.descSplitAmongAgents'),
  architect: v('agents.acp.architect', 'agents.acp.descDesignBeforeChange'),
  act: v('agents.acp.act', 'agents.acp.descChangesCode'),
  approve: v('agents.acp.askEveryTime', 'agents.acp.descAskEveryTool'),
  smartapprove: v('agents.acp.askOnlySensitive', 'agents.acp.descAskSensitiveCalls'),
  smart: v('agents.acp.smart', 'agents.acp.descAskRisky'),
  standard: v('agents.acp.standard', 'agents.acp.descAskBeforeChange'),
  autolow: v('agents.acp.autoLow', 'agents.acp.descAutoLowRisk'),
  automedium: v('agents.acp.autoMedium', 'agents.acp.descAutoMediumRisk'),
  autohigh: v('agents.acp.autoHigh', 'agents.acp.descAutoHighRisk'),
  spec: v('agents.acp.spec', 'agents.acp.descSpecFlow'),
};
// ── 생각 수준 값(Claude·Codex 의 추론 강도 이름표 aiOptions.mjs EFFORT_LABEL 과 같은 말)
const THOUGHT = {
  default: v('agents.acp.default', 'agents.acp.descFollowProviderDefault'),
  auto: v('agents.acp.auto', 'agents.acp.descDecidePerMessage'),
  none: v('agents.acp.none'), off: v('agents.acp.off'), on: v('agents.acp.on'),
  minimal: v('agents.acp.minimal'), low: v('agents.acp.low'), medium: v('agents.acp.medium'), high: v('agents.acp.high'),
  xhigh: v('agents.acp.veryHigh'), extrahigh: v('agents.acp.veryHigh'), extra: v('agents.acp.veryHigh'), max: v('agents.acp.max'), ultra: v('agents.acp.ultra'),
  thinkingoff: v('agents.acp.noThinking'), thinkingon: v('agents.acp.thinking'),
  thinkinglow: v('agents.acp.low'), thinkingmedium: v('agents.acp.medium'), thinkinghigh: v('agents.acp.high'), thinkingxhigh: v('agents.acp.veryHigh'), thinkingmax: v('agents.acp.max'),
};
// ── 속도·서비스 등급 값
const SPEED = {
  normal: v('agents.acp.normal'), standard: v('agents.acp.normal'), fast: v('agents.acp.fast'), ultrafast: v('agents.acp.veryFast'), auto: v('agents.acp.auto'), cold: v('agents.acp.slowCheap'), priority: v('agents.acp.priority'), flex: v('agents.acp.flex'),
};
// ── 켜기·끄기 같은 일반 값(모델이 아닌 설정 모두)
const TOGGLE = {
  on: v('agents.acp.on'), off: v('agents.acp.off'), true: v('agents.acp.on'), false: v('agents.acp.off'), yes: v('agents.acp.yes'), no: v('agents.acp.no'),
  enabled: v('agents.acp.enabled'), disabled: v('agents.acp.disabled'), enable: v('agents.acp.enabled'), disable: v('agents.acp.disabled'),
  default: v('agents.acp.default'), auto: v('agents.acp.auto'), none: v('agents.acp.none'), personal: v('agents.acp.personal'),
};
// ── 모델 값: 일반어만(모델 이름은 그대로)
const MODEL = {
  auto: v('agents.acp.auto', 'agents.acp.descPickModelForTask'),
  default: v('agents.acp.default', 'agents.acp.descAgentDefaultModel'),
};

// ── 플랫폼마다 다른 뜻(공통 사전보다 먼저 봄). 키: 설정 키(norm 한 id, 없으면 '*') → 값 키(norm) → { name, desc }
const PLATFORM = {
  kiro: {
    mode: {
      vibe: v('agents.acp.default', 'agents.acp.descGeneralCoding'),
      spec: v('agents.acp.spec', 'agents.acp.descSpecFlow'),
      quickspec: v('agents.acp.quickSpec', 'agents.acp.descQuickSpec'),
      bugfix: v('agents.acp.bugFix', 'agents.acp.descBugFix'),
      plan: v('agents.acp.plan', 'agents.acp.descPlanNoChanges'),
      autonomous: v('agents.acp.autonomous', 'agents.acp.descAgentRunsItself'),
      semanticreviewer: v('agents.acp.semanticReview', 'agents.acp.descSemanticReview'),
    },
    model: { auto: v('agents.acp.auto', 'agents.acp.descPickModelBalance') },
    autopilot: { on: v('agents.acp.autopilot', 'agents.acp.descRunToolsNoConfirm'), off: v('agents.acp.supervised', 'agents.acp.descAskBeforeFileChange') },
    contentcollection: { enabled: v('agents.acp.allow', 'agents.acp.descAllowContentUse'), disabled: v('agents.acp.deny', 'agents.acp.descOptOutContent') },
  },
  antigravity: {
    mode: {
      default: v('agents.acp.default', 'agents.acp.descAskPerPermissionSettings'),
      acceptedits: v('agents.acp.autoAcceptEdits', 'agents.acp.descAcceptEditsInFolder'),
      auto: v('agents.acp.auto', 'agents.acp.descAutoEditsAndSafeCommands'),
      plan: v('agents.acp.plan', 'agents.acp.descPlanCarefully'),
      autoedit: v('agents.acp.autoAcceptEdits', 'agents.acp.descAcceptFileEditTools'),
      yolo: v('agents.acp.approveAllYolo', 'agents.acp.descApproveAllTools'),
    },
  },
  gemini: {
    mode: {
      default: v('agents.acp.default', 'agents.acp.descAsksApproval'),
      autoedit: v('agents.acp.autoAcceptEdits', 'agents.acp.descAcceptEditTools'),
      yolo: v('agents.acp.approveAllYolo', 'agents.acp.descApproveAllTools'),
      plan: v('agents.acp.plan', 'agents.acp.descReadOnly'),
    },
  },
  'qwen-code': {
    mode: {
      plan: v('agents.acp.plan', 'agents.acp.descAnalyzeOnly'),
      default: v('agents.acp.default', 'agents.acp.descApproveEditsAndShell'),
      autoedit: v('agents.acp.autoAcceptEdits', 'agents.acp.descAcceptFileEdits'),
      acceptedits: v('agents.acp.autoAcceptEdits', 'agents.acp.descAcceptEditTools'),
      auto: v('agents.acp.auto', 'agents.acp.descClassifier'),
      dontask: v('agents.acp.dontAsk', 'agents.acp.descDeclineInsteadOfAsk'),
      yolo: v('agents.acp.approveAllYolo', 'agents.acp.descApproveAllTools'),
    },
    reasoningeffort: { none: v('agents.acp.noThinking', 'agents.acp.descThinkingOffSession'), default: v('agents.acp.default', 'agents.acp.descFollowProviderDefault') },
  },
  opencode: { mode: { build: v('agents.acp.build', 'agents.acp.descDefaultAgentRunsTools'), plan: v('agents.acp.plan', 'agents.acp.descReadOnlyThenPlan') } },
  opencode2: { mode: { build: v('agents.acp.build', 'agents.acp.descDefaultAgentRunsTools'), plan: v('agents.acp.plan', 'agents.acp.descReadOnlyThenPlan') } },
  kilo: {
    mode: {
      code: v('agents.acp.code', 'agents.acp.descDefaultAgentRunsTools'),
      plan: v('agents.acp.plan', 'agents.acp.descPlanFilesOnly'),
      debug: v('agents.acp.debug', 'agents.acp.descSystematicDebugging'),
      orchestrator: v('agents.acp.orchestrator', 'agents.acp.descSplitAmongAgents'),
      ask: v('agents.acp.question', 'agents.acp.descAnswerOnly'),
    },
  },
  'mimo-code': {
    mode: {
      build: v('agents.acp.build', 'agents.acp.descRunToolsPerPermissions'),
      plan: v('agents.acp.plan', 'agents.acp.descNoEditTools'),
      max: v('agents.acp.maxExperimental', 'agents.acp.descMaxExperimental'),
    },
  },
  kimi: {
    mode: {
      default: v('agents.acp.default', 'agents.acp.descApproveYourself'),
      plan: v('agents.acp.plan', 'agents.acp.descPlanReadOnlyNoTools'),
      auto: v('agents.acp.auto', 'agents.acp.descRunSensitiveUnwatched'),
      yolo: v('agents.acp.approveAllYolo', 'agents.acp.descApproveRoutine'),
    },
  },
  goose: {
    mode: {
      auto: v('agents.acp.auto', 'agents.acp.descApproveToolCalls'),
      approve: v('agents.acp.askEveryTime', 'agents.acp.descAskEveryTool'),
      smartapprove: v('agents.acp.askOnlySensitive', 'agents.acp.descAskSensitiveCalls'),
      chat: v('agents.acp.chatOnly', 'agents.acp.descChatNoTools'),
    },
  },
  cline: { mode: { plan: v('agents.acp.plan', 'agents.acp.descLookAndPlan'), act: v('agents.acp.act', 'agents.acp.descChangesCode') } },
  hermes: {
    mode: {
      default: v('agents.acp.default', 'agents.acp.descAskBeforeEdit'),
      acceptedits: v('agents.acp.autoAcceptEdits', 'agents.acp.descNoAskWorkTempAskSensitive'),
      dontask: v('agents.acp.dontAsk', 'agents.acp.descNoAskSessionExceptSensitive'),
    },
    editapprovalpolicy: {
      ask: v('agents.acp.default', 'agents.acp.descAskBeforeEdit'),
      workspacesession: v('agents.acp.autoAcceptEdits', 'agents.acp.descNoAskWorkTempAskSensitive'),
      session: v('agents.acp.dontAsk', 'agents.acp.descNoAskSessionExceptSensitive'),
    },
  },
  omp: {
    mode: { default: v('agents.acp.default', 'agents.acp.descStandardMode'), plan: v('agents.acp.plan', 'agents.acp.descPlanMarkdown') },
    thinking: { auto: v('agents.acp.auto', 'agents.acp.descDecidePerMessage') },
  },
  cursor: {
    mode: { agent: v('agents.acp.agent', 'agents.acp.descUsesAllTools'), plan: v('agents.acp.plan', 'agents.acp.descPlanOnlyReadOnly'), ask: v('agents.acp.question', 'agents.acp.descAnswerOnlyReadOnly') },
  },
  copilot: { mode: { agent: v('agents.acp.agent'), standard: v('agents.acp.standard'), plan: v('agents.acp.plan'), autopilot: v('agents.acp.autopilot', 'agents.acp.descRunToEndNoConfirm') } },
  devin: {
    mode: {
      ask: v('agents.acp.ask', 'agents.acp.descAskBeforeChange'), normal: v('agents.acp.normal'), acceptedits: v('agents.acp.autoAcceptEdits'), smart: v('agents.acp.smart', 'agents.acp.descAskRisky'),
      bypass: v('agents.acp.skipPermissionChecks', 'agents.acp.descSkipAllPermissionChecks'), autonomous: v('agents.acp.autonomous'), plan: v('agents.acp.plan'), code: v('agents.acp.code'),
    },
  },
  droid: { mode: { normal: v('agents.acp.normal', 'agents.acp.descAskBeforeChange'), spec: v('agents.acp.spec', 'agents.acp.descWriteSpecFirst') } },
  codebuddy: { mode: { default: v('agents.acp.default'), acceptedits: v('agents.acp.autoAcceptEdits'), auto: v('agents.acp.auto'), fullaccess: v('agents.acp.fullAccess', 'agents.acp.descDoAllNoAsking') } },
  grok: {
    '*': {
      xhigh: v('agents.acp.veryHigh', 'agents.acp.descThinkDeepestHardest'), high: v('agents.acp.high', 'agents.acp.descThinkCarefully'),
      medium: v('agents.acp.medium', 'agents.acp.descBalanceQualitySpeed'), low: v('agents.acp.low', 'agents.acp.descFastestAnswers'),
    },
  },
};

// 모델 설명에 자주 나오는 틀(모델 이름은 그대로 두고 앞뒤 말만 바꿔요)
const MODEL_DESC = [
  [/^Models? chosen by task for optimal usage and consistent quality\.?$/i, () => t('agents.acp.descPickModelBalance')],
  [/^Experimental preview of (.+?)\.?$/i, (m) => t('agents.acp.modelDescExperimental', { name: m[1] })],
  [/^The latest (.+?) model\.?$/i, (m) => t('agents.acp.modelDescLatest', { name: m[1] })],
  [/^(.+?) model\.?$/i, (m) => t('agents.acp.modelDescPlain', { name: m[1] })],
];

/** 설정 종류: model · mode · thought · speed · other */
function kindOf(s) {
  const id = norm(s?.id);
  const cat = norm(s?.category);
  if (cat === 'model' || (!cat && id === 'model')) return 'model';
  if (cat === 'mode' || id === 'mode') return 'mode';
  if (cat === 'thoughtlevel' || ['thoughtlevel', 'thinkinglevel', 'thinking', 'thinkingeffort', 'effort', 'reasoningeffort'].includes(id)) return 'thought';
  if (cat === 'speed' || ['speed', 'servicetier'].includes(id)) return 'speed';
  return 'other';
}

/** 설정 이름(분류 이름)의 한국어. 모르면 에이전트가 준 이름. */
export function koSettingName(agent, s) {
  const keys = [norm(s?.id), norm(s?.name), norm(String(s?.category || '').replace(/^_/, ''))];
  for (const k of keys) if (k && own(SETTING, k)) return t(own(SETTING, k));
  const kind = kindOf(s);
  if (kind === 'model') return t('agents.acp.model');
  if (kind === 'mode') return t('agents.acp.mode');
  if (kind === 'thought') return t('agents.acp.thinkingLevel');
  if (kind === 'speed') return t('agents.acp.speed');
  return String(s?.name || s?.id || '');
}

/** 그 플랫폼 사전의 항목(없으면 null) */
function platformOption(agent, s, value) {
  const key = norm(value);
  if (!key) return null;
  const p = Object.hasOwn(PLATFORM, agent) ? PLATFORM[agent] : {};
  const sid = norm(s?.id);
  const kind = kindOf(s);
  const byKind = kind === 'mode' ? 'mode' : kind === 'model' ? 'model' : '';
  return own(own(p, sid), key) || (byKind && own(own(p, byKind), key)) || own(own(p, '*'), key) || null;
}
/** 값 하나의 사전 항목(없으면 null). 플랫폼 사전 → 종류별 공통 사전 → 켜기·끄기 같은 일반 값 차례로 봐요. */
export function koOption(agent, s, value) {
  return platformOption(agent, s, value) || commonOption(s, value);
}
/** 플랫폼과 상관없는 공통 사전의 항목(없으면 null). 이름은 믿고 쓰되, 설명은 koSetting 이 성격을 보고 골라 써요. */
function commonOption(s, value) {
  const key = norm(value);
  if (!key) return null;
  const kind = kindOf(s);
  if (kind === 'model') return own(MODEL, key);
  if (kind === 'mode') return own(MODE, key);
  if (kind === 'thought') return own(THOUGHT, key);
  if (kind === 'speed') return own(SPEED, key) || own(TOGGLE, key);
  return own(TOGGLE, key);
}

const modelDesc = (text) => {
  const raw = String(text || '').trim();
  for (const [re, fn] of MODEL_DESC) { const m = raw.match(re); if (m) return fn(m); }
  return raw;
};

/**
 * 설정 한 줄을 한국어로 보이는 모양으로(순수 함수). 원래 값(value·id)은 그대로 두고 name·description 만 바꿔요.
 * 사전에 없는 값은 원문 그대로예요(설명이 사전에 없으면 원문 설명을 둠). 원래 이름은 rawName 에 남겨요(찾기·도움말용).
 */
export function koSetting(agent, s) {
  if (!s || typeof s !== 'object') return s;
  const kind = kindOf(s);
  const name = koSettingName(agent, s);
  const descKey = own(SETTING_DESC, norm(s.id)) || own(SETTING_DESC, norm(s.name));
  const desc = descKey ? t(descKey) : null;
  const options = (s.options || []).map((o) => {
    const plat = platformOption(agent, s, o.value) || (kind !== 'model' ? platformOption(agent, s, o.name) : null);
    const common = plat ? null : commonOption(s, o.value) || (kind !== 'model' ? commonOption(s, o.name) : null);
    const hit = plat || common;
    // 설명: 그 플랫폼 사전의 설명이 먼저예요. 공통 사전의 설명은 뜻이 확실한 값(생각 수준·속도 등)에만 쓰고,
    // 권한·승인 성격의 값(모드)과 승인을 건너뛰게 하는 값(위험)은 플랫폼마다 뜻이 달라 원문 설명을 둬요(예: 어떤 플랫폼의 auto 는 모두 승인).
    const risky = !!o.risky || RISKY.test(`${o.value} ${o.name || ''} ${o.description || ''}`);
    const trustCommon = common && kind !== 'mode' && !risky;
    const description = plat?.desc || (trustCommon && common.desc) || (kind === 'model' ? modelDesc(o.description) : o.description) || '';
    const out = { ...o, name: hit?.name || o.name };
    if (description) out.description = description; else delete out.description;
    if (hit && hit.name !== o.name) out.rawName = o.name;
    return out;
  });
  return { ...s, name, ...(desc || s.description ? { description: desc || s.description } : {}), ...(name !== s.name ? { rawName: s.name } : {}), options };
}
export const koSettings = (agent, list) => (Array.isArray(list) ? list.map((s) => koSetting(agent, s)) : []);

/** 모델 목록({ id, name, description?, isDefault })의 일반어만 한국어로(모델 이름은 그대로) */
export function koModels(agent, models) {
  const s = { id: 'model', category: 'model' };
  return (Array.isArray(models) ? models : []).map((m) => {
    const hit = koOption(agent, s, m.id);
    const description = hit?.desc || modelDesc(m.description);
    return { ...m, name: hit?.name || m.name, ...(description ? { description } : {}) };
  });
}

/** 설정 값 하나의 보이는 이름(설정 목록을 몰라도 값만으로). 알림 문장(위험 설정 확인 창 등)에 써요. */
export const koOptionName = (agent, s, value) => koOption(agent, s, value)?.name || s?.options?.find((o) => o.value === value)?.name || String(value ?? '');

/** 사전이 아는 플랫폼과 값 수(문서·시험용) */
export function koCoverage() {
  const out = {};
  for (const [agent, table] of Object.entries(PLATFORM)) out[agent] = Object.values(table).reduce((n, t) => n + Object.keys(t).length, 0);
  return { platforms: out, common: { mode: Object.keys(MODE).length, thought: Object.keys(THOUGHT).length, speed: Object.keys(SPEED).length, toggle: Object.keys(TOGGLE).length, settings: Object.keys(SETTING).length } };
}
