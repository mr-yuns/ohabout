// ACP 에이전트가 주는 세션 설정(모드·모델·생각 수준 등)의 한국어 이름·설명 사전이에요(순수 자료와 함수, node·Electron 을 쓰지 않음).
// Mac 의 메인 프로세스(화면에 넘길 때)와 폰(app/electron 을 그대로 가져옴)이 함께 써요. 시험: test/acpKo.test.mjs
// - 근거: 이 Mac 의 kiro-cli·agy 에서 받은 목록, 각 플랫폼의 공개 ACP 코드(gemini-cli·qwen-code·opencode·kilocode·MiMo-Code·kimi-code·goose·cline·
//   hermes-agent·oh-my-pi), 공식 문서(cursor·copilot·devin·factory), Orca(stablyai/orca)의 실행 명세. 자세한 표는 docs/ACP.md "설정 이름 한국어".
// - 실시간 AI 번역은 쓰지 않아요. 사전에 없는 값은 에이전트가 준 원문을 그대로 보여요.
// - 모델 이름(claude-sonnet-4.5 등) 같은 고유명사는 바꾸지 않고, auto·default 같은 일반어만 바꿔요.
// - 위험 판정(acpOptions.riskyChoice)은 원문으로 해요. 이 사전은 보이는 글만 바꿔요.

// 승인을 건너뛰게 하는 값(이름·값·설명으로 판단, acpOptions.riskyChoice 가 씀). 이 사전도 그런 값의 설명은 공통 사전으로 덮지 않아요.
// turbo: 터미널 명령을 묻지 않고 바로 실행하는 값(Antigravity 등의 "Terminal auto execution")
export const RISKY = /\b(yolo|autonomous|autopilot|turbo|bypass\w*|dangerous\w*|dont[-_ ]?ask|don'?t ask|full[-_ ]?access|trust[-_ ]?all|skip[-_ ]?(all[-_ ]?)?permissions?|auto[-_ ]?approve[-_ ]?all)\b|approves? all|all tools without|without (any )?(asking|approval|confirmation) for (all|any|every)/i;

const own = (t, k) => (t && Object.hasOwn(t, k) ? t[k] : null); // 표에 있는 것만('constructor' 같은 값으로 Object 의 함수를 찾지 않게)
const norm = (v) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

// ── 설정(분류) 이름: 설정 id·category·영문 이름을 norm 한 키로 찾아요.
const SETTING = {
  mode: '모드', sessionmode: '모드', agentmode: '모드', approvalpreset: '승인 프리셋', permissionmode: '권한 모드',
  model: '모델',
  thoughtlevel: '생각 수준', thinkinglevel: '생각 수준', thinking: '생각 수준', thinkingeffort: '생각 수준', effort: '생각 수준', reasoningeffort: '생각 수준', reasoning: '생각 수준',
  speed: '속도', fast: '빠른 모드', fastmode: '빠른 모드', servicetier: '서비스 등급',
  provider: '제공자', account: '계정', organization: '청구 계정',
  workflowmode: '워크플로 방식', editapprovalpolicy: '편집 승인', edits: '편집 승인', autoapprove: '도구 자동 승인',
  autopilot: '자동 실행', memoryreflection: '기억 돌아보기', sessiontoolsmessaging: '세션 간 메시지', sessionmessaging: '세션 간 메시지', contentcollection: '콘텐츠 수집',
  agent: '에이전트',
};
const SETTING_DESC = {
  mode: '에이전트가 일하는 방식이에요.', model: '답에 쓸 모델이에요.',
  thoughtlevel: '답하기 전에 얼마나 깊이 생각할지예요.', thinkinglevel: '답하기 전에 얼마나 깊이 생각할지예요.', effort: '답하기 전에 얼마나 깊이 생각할지예요.',
  reasoningeffort: '답하기 전에 얼마나 깊이 생각할지예요.', thinking: '답하기 전에 얼마나 깊이 생각할지예요.', thinkingeffort: '생각을 지원하는 모델에서 생각 강도를 정해요.',
  workflowmode: '이 세션에서 워크플로 실행을 먼저 쓸지예요.', memoryreflection: '이 세션이 새 기억을 돌아볼 수 있게 해요.',
  sessiontoolsmessaging: '다른 세션과 이 세션이 서로 메시지를 주고받게 해요.', sessionmessaging: '다른 세션과 이 세션이 서로 메시지를 주고받게 해요.',
  autoapprove: '모든 도구 호출을 묻지 않고 승인해요.', provider: '로그인에 쓸 제공자예요.', organization: '사용량을 청구할 계정이에요.',
};

const v = (name, desc) => (desc ? { name, desc } : { name });

// ── 모드 값(플랫폼 공통). 키는 norm 한 값(auto-edit·auto_edit·autoEdit 은 모두 autoedit).
const MODE = {
  default: v('기본', '편집·명령 전에 승인을 물어요.'),
  manual: v('수동', '바꾸기 전에 늘 물어요.'),
  normal: v('보통', '바꾸기 전에 물어요.'),
  ask: v('묻기', '바꾸기 전에 물어요.'),
  plan: v('계획', '바꾸지 않고 계획만 세워요.'),
  readonly: v('읽기 전용', '파일을 읽기만 해요. 편집이나 인터넷 접근은 승인을 받아요.'),
  chat: v('대화만', '도구 없이 대화만 해요.'),
  autoedit: v('편집 자동 수락', '파일 편집은 묻지 않고 승인해요.'),
  acceptedits: v('편집 자동 수락', '작업 폴더 안 파일 편집은 묻지 않고 승인해요.'),
  auto: v('자동', '안전한 일은 알아서 승인하고, 위험한 일은 물어요.'),
  yolo: v('모두 자동 승인(YOLO)', '모든 도구를 묻지 않고 승인해요.'),
  bypasspermissions: v('권한 확인 건너뛰기', '모든 권한 확인을 건너뛰어요.'),
  bypass: v('권한 확인 건너뛰기', '모든 권한 확인을 건너뛰어요.'),
  dontask: v('묻지 않기', '묻지 않고 진행해요.'),
  fullaccess: v('전체 권한', '작업 폴더 밖 편집과 인터넷 접근도 묻지 않아요.'),
  autonomous: v('자율 실행', '에이전트가 스스로 실행해요.'),
  autopilot: v('자동 실행', '확인 없이 끝까지 실행해요.'),
  agent: v('에이전트', '모든 도구를 써서 일해요.'),
  code: v('코드', '설정한 권한대로 도구를 실행하는 기본 에이전트예요.'),
  build: v('빌드', '설정한 권한대로 도구를 실행하는 기본 에이전트예요.'),
  debug: v('디버그', '체계적으로 문제를 진단하고 고쳐요.'),
  orchestrator: v('조율', '일을 나눠 전문 에이전트에게 함께 맡겨요.'),
  architect: v('설계', '바꾸기 전에 구조를 설계해요.'),
  act: v('실행', '코드를 바꿔요.'),
  approve: v('매번 묻기', '도구를 쓸 때마다 물어요.'),
  smartapprove: v('민감한 것만 묻기', '민감한 도구 호출만 물어요.'),
  smart: v('스마트', '위험해 보이는 일만 물어요.'),
  standard: v('표준', '바꾸기 전에 물어요.'),
  autolow: v('자동(낮음)', '위험이 낮은 일만 묻지 않고 실행해요.'),
  automedium: v('자동(중간)', '위험이 중간까지인 일을 묻지 않고 실행해요.'),
  autohigh: v('자동(높음)', '위험이 높은 일까지 묻지 않고 실행해요.'),
  spec: v('스펙', '요구사항·설계·작업 순서로 기능을 만들어요.'),
};
// ── 생각 수준 값(Claude·Codex 의 추론 강도 이름표 aiOptions.mjs EFFORT_LABEL 과 같은 말)
const THOUGHT = {
  default: v('기본', '모델이나 제공자의 기본값을 따라요.'),
  auto: v('자동', '말마다 알아서 정해요.'),
  none: v('없음'), off: v('끔'), on: v('켬'),
  minimal: v('아주 낮음'), low: v('낮음'), medium: v('보통'), high: v('높음'),
  xhigh: v('매우 높음'), extrahigh: v('매우 높음'), extra: v('매우 높음'), max: v('최대'), ultra: v('최고'),
  thinkingoff: v('생각 안 함'), thinkingon: v('생각함'),
  thinkinglow: v('낮음'), thinkingmedium: v('보통'), thinkinghigh: v('높음'), thinkingxhigh: v('매우 높음'), thinkingmax: v('최대'),
};
// ── 속도·서비스 등급 값
const SPEED = {
  normal: v('보통'), standard: v('보통'), fast: v('빠름'), ultrafast: v('매우 빠름'), auto: v('자동'), cold: v('느림(저렴)'), priority: v('우선'), flex: v('유연'),
};
// ── 켜기·끄기 같은 일반 값(모델이 아닌 설정 모두)
const TOGGLE = {
  on: v('켬'), off: v('끔'), true: v('켬'), false: v('끔'), yes: v('예'), no: v('아니요'),
  enabled: v('사용'), disabled: v('사용 안 함'), enable: v('사용'), disable: v('사용 안 함'),
  default: v('기본'), auto: v('자동'), none: v('없음'), personal: v('개인'),
};
// ── 모델 값: 일반어만(모델 이름은 그대로)
const MODEL = {
  auto: v('자동', '일에 맞춰 모델을 골라요.'),
  default: v('기본', '에이전트의 기본 모델이에요.'),
};

// ── 플랫폼마다 다른 뜻(공통 사전보다 먼저 봄). 키: 설정 키(norm 한 id, 없으면 '*') → 값 키(norm) → { name, desc }
const PLATFORM = {
  kiro: {
    mode: {
      vibe: v('기본', '일반적인 코딩을 도와요.'),
      spec: v('스펙', '요구사항·설계·작업 순서로 기능을 만들어요.'),
      quickspec: v('빠른 스펙', '먼저 확인한 뒤 요구사항·설계·작업을 저절로 만들어요.'),
      bugfix: v('버그 수정', '조사·진단·해결 순서로 버그를 고쳐요.'),
      plan: v('계획', '아무것도 바꾸지 않고 아이디어를 구현 계획으로 나눠요.'),
      autonomous: v('자율 실행', '에이전트가 스스로 실행해요.'),
      semanticreviewer: v('동작 중심 코드 검토', '로컬이나 PR 의 diff 를 동작·흐름 중심으로 검토하고, 검토 문서와 판정을 남겨요.'),
    },
    model: { auto: v('자동', '일에 맞춰 모델을 골라 사용량과 품질을 고르게 맞춰요.') },
    autopilot: { on: v('자동 실행', '확인 없이 도구를 실행해요.'), off: v('감독', '파일을 바꾸기 전에 승인을 물어요.') },
    contentcollection: { enabled: v('허용', '서비스 개선에 콘텐츠를 쓰도록 허용해요.'), disabled: v('거부', '콘텐츠 수집에서 빠져요.') },
  },
  antigravity: {
    mode: {
      default: v('기본', '권한 설정에 따라 편집·명령 전에 물어요.'),
      acceptedits: v('편집 자동 수락', '작업 폴더 안 파일 편집은 묻지 않고 승인해요.'),
      auto: v('자동', '편집과 안전한 명령은 승인하고, 되돌릴 수 없는 일은 물어요.'),
      plan: v('계획', '실행하기 전에 꼼꼼히 계획해요.'),
      autoedit: v('편집 자동 수락', '파일 편집 도구는 묻지 않고 승인해요.'),
      yolo: v('모두 자동 승인(YOLO)', '모든 도구를 묻지 않고 승인해요.'),
    },
  },
  gemini: {
    mode: {
      default: v('기본', '승인을 물어요.'),
      autoedit: v('편집 자동 수락', '편집 도구는 묻지 않고 승인해요.'),
      yolo: v('모두 자동 승인(YOLO)', '모든 도구를 묻지 않고 승인해요.'),
      plan: v('계획', '읽기 전용이에요.'),
    },
  },
  'qwen-code': {
    mode: {
      plan: v('계획', '분석만 하고 파일 수정·명령 실행은 하지 않아요.'),
      default: v('기본', '파일 편집이나 셸 명령은 승인을 받아요.'),
      autoedit: v('편집 자동 수락', '파일 편집은 묻지 않고 승인해요.'),
      acceptedits: v('편집 자동 수락', '편집 도구는 묻지 않고 승인해요.'),
      auto: v('자동', '분류기가 안전한 일은 승인하고 위험한 일은 막아요.'),
      dontask: v('묻지 않기', '묻는 대신 거절해요.'),
      yolo: v('모두 자동 승인(YOLO)', '모든 도구를 묻지 않고 승인해요.'),
    },
    reasoningeffort: { none: v('생각 안 함', '이 세션에서 생각을 꺼요.'), default: v('기본', '모델이나 제공자의 기본값을 따라요.') },
  },
  opencode: { mode: { build: v('빌드', '기본 에이전트예요. 설정한 권한대로 도구를 실행해요.'), plan: v('계획', '읽기 전용으로 코드를 살펴보고, 구현 전에 계획을 세워요.') } },
  opencode2: { mode: { build: v('빌드', '기본 에이전트예요. 설정한 권한대로 도구를 실행해요.'), plan: v('계획', '읽기 전용으로 코드를 살펴보고, 구현 전에 계획을 세워요.') } },
  kilo: {
    mode: {
      code: v('코드', '기본 에이전트예요. 설정한 권한대로 도구를 실행해요.'),
      plan: v('계획', '계획 파일만 고칠 수 있고, 그 밖의 파일 변경은 거절해요.'),
      debug: v('디버그', '체계적인 디버깅으로 문제를 진단하고 고쳐요.'),
      orchestrator: v('조율', '일을 나눠 전문 에이전트에게 함께 맡겨요.'),
      ask: v('질문', '코드를 바꾸지 않고 답과 설명만 해요.'),
    },
  },
  'mimo-code': {
    mode: {
      build: v('빌드', '설정한 권한대로 도구를 실행해요.'),
      plan: v('계획', '편집 도구를 쓰지 않아요.'),
      max: v('최대(실험)', '단계마다 여러 후보를 함께 생각해 가장 나은 것을 실행해요. 권한은 빌드와 같아요.'),
    },
  },
  kimi: {
    mode: {
      default: v('기본', '직접 승인해요. 도구는 보통대로 실행해요.'),
      plan: v('계획', '읽기 전용으로 계획해요. 도구를 실행하지 않아요.'),
      auto: v('자동', '민감한 작업까지 지켜보지 않고 실행해요. 명시한 거절 규칙은 지켜요.'),
      yolo: v('모두 자동 승인(YOLO)', '일상적인 작업은 묻지 않고 승인해요. 민감한 작업은 확인을 물을 수 있어요.'),
    },
  },
  goose: {
    mode: {
      auto: v('자동', '도구 호출을 묻지 않고 승인해요.'),
      approve: v('매번 묻기', '도구를 쓸 때마다 물어요.'),
      smartapprove: v('민감한 것만 묻기', '민감한 도구 호출만 물어요.'),
      chat: v('대화만', '도구 없이 대화만 해요.'),
    },
  },
  cline: { mode: { plan: v('계획', '파일을 바꾸지 않고 코드를 살펴 계획해요.'), act: v('실행', '코드를 바꿔요.') } },
  hermes: {
    mode: {
      default: v('기본', '편집 전에 물어요.'),
      acceptedits: v('편집 자동 수락', '작업 폴더·임시 폴더 편집은 묻지 않아요. 민감한 경로는 물어요.'),
      dontask: v('묻지 않기', '이 세션의 파일 편집을 묻지 않아요. 민감한 경로는 빼요.'),
    },
    editapprovalpolicy: {
      ask: v('기본', '편집 전에 물어요.'),
      workspacesession: v('편집 자동 수락', '작업 폴더·임시 폴더 편집은 묻지 않아요. 민감한 경로는 물어요.'),
      session: v('묻지 않기', '이 세션의 파일 편집을 묻지 않아요. 민감한 경로는 빼요.'),
    },
  },
  omp: {
    mode: { default: v('기본', '표준 모드예요.'), plan: v('계획', '코드를 바꾸기 전에 계획을 markdown 파일로 써요(읽기 전용).') },
    thinking: { auto: v('자동', '말마다 알아서 정해요.') },
  },
  cursor: {
    mode: { agent: v('에이전트', '모든 도구를 써서 일해요.'), plan: v('계획', '계획만 세워요(읽기 전용).'), ask: v('질문', '질문에 답만 해요(읽기 전용).') },
  },
  copilot: { mode: { agent: v('에이전트'), standard: v('표준'), plan: v('계획'), autopilot: v('자동 실행', '확인 없이 끝까지 실행해요.') } },
  devin: {
    mode: {
      ask: v('묻기', '바꾸기 전에 물어요.'), normal: v('보통'), acceptedits: v('편집 자동 수락'), smart: v('스마트', '위험해 보이는 일만 물어요.'),
      bypass: v('권한 확인 건너뛰기', '모든 권한 확인을 건너뛰어요.'), autonomous: v('자율 실행'), plan: v('계획'), code: v('코드'),
    },
  },
  droid: { mode: { normal: v('보통', '바꾸기 전에 물어요.'), spec: v('스펙', '구현 전에 명세를 써요.') } },
  codebuddy: { mode: { default: v('기본'), acceptedits: v('편집 자동 수락'), auto: v('자동'), fullaccess: v('전체 권한', '묻지 않고 모든 일을 해요.') } },
  grok: {
    '*': {
      xhigh: v('매우 높음', '가장 어려운 일에 가장 깊이 생각해요.'), high: v('높음', '꼼꼼하게 생각해 품질을 높여요.'),
      medium: v('보통', '품질과 속도를 고르게 맞춰요.'), low: v('낮음', '가장 빨리 답해요. 간단한 일에 좋아요.'),
    },
  },
};

// 모델 설명에 자주 나오는 틀(모델 이름은 그대로 두고 앞뒤 말만 바꿔요)
const MODEL_DESC = [
  [/^Models? chosen by task for optimal usage and consistent quality\.?$/i, () => '일에 맞춰 모델을 골라 사용량과 품질을 고르게 맞춰요.'],
  [/^Experimental preview of (.+?)\.?$/i, (m) => `${m[1]} 실험 미리보기예요.`],
  [/^The latest (.+?) model\.?$/i, (m) => `최신 ${m[1]} 모델이에요.`],
  [/^(.+?) model\.?$/i, (m) => `${m[1]} 모델이에요.`],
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
  for (const k of keys) if (k && own(SETTING, k)) return own(SETTING, k);
  const kind = kindOf(s);
  if (kind === 'model') return '모델';
  if (kind === 'mode') return '모드';
  if (kind === 'thought') return '생각 수준';
  if (kind === 'speed') return '속도';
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
  const t = String(text || '').trim();
  for (const [re, fn] of MODEL_DESC) { const m = t.match(re); if (m) return fn(m); }
  return t;
};

/**
 * 설정 한 줄을 한국어로 보이는 모양으로(순수 함수). 원래 값(value·id)은 그대로 두고 name·description 만 바꿔요.
 * 사전에 없는 값은 원문 그대로예요(설명이 사전에 없으면 원문 설명을 둠). 원래 이름은 rawName 에 남겨요(찾기·도움말용).
 */
export function koSetting(agent, s) {
  if (!s || typeof s !== 'object') return s;
  const kind = kindOf(s);
  const name = koSettingName(agent, s);
  const desc = own(SETTING_DESC, norm(s.id)) || own(SETTING_DESC, norm(s.name));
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
