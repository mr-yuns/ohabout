// 앱 일 카탈로그: 물어보기 창의 AI가 제안할 수 있는 일(D 방식)의 목록과 실행·되돌리기.
// 순수 모듈이에요(Electron·Node 내장 없음). 설정 읽기·쓰기는 ctx 로 받아요.
// 아무 일도 사용자가 [적용]을 누르기 전에는 실행되지 않아요(실행은 호출하는 쪽 몫).
import { cleanTheme, THEME_ACCENTS, THEME_MODES, keywordList, KEYWORD_MAX, KEYWORD_LEN } from './settings.mjs';
import { t } from './i18n/index.mjs';

// AI가 절대 건드리면 안 되는 보안·공유 설정 키(X 방식). 어떤 일도 이 키를 쓰지 않아요.
export const X_PREF_KEYS = ['reviewBeforeShare', 'investigateWithMySettings', 'aiAutoAnswer', 'flowAutoJoin', 'remoteAi', 'remoteApprovals', 'limits', 'usageWarnAt', 'askAiNoticed'];

// AI에게 묻기의 처음 안내 판. 묻기가 읽는 것이 넓어지면(채널·사람 목록·내 설정·서비스 봇 정보, DESIGN §4.6) 올려서 새 안내를 한 번 다시 보여 줘요.
// 안내를 본 기록(askAiNoticed)은 '<에이전트 id>@<판>' 이에요. 도구 없이 답하는 에이전트(assist 아님)는 목록·설정을 보내지 않아 좁은 안내를 보여 주고, 그 기록에는 '/plain' 을 붙여요.
export const ASK_NOTICE_VERSION = 2;
export const askNoticeKey = (agentId, assist = true) => `${agentId}@${ASK_NOTICE_VERSION}${assist ? '' : '/plain'}`;
/** 저장된 기록(saved)이 지금 보내는 것까지 알린 안내인지. 넓은 안내를 본 기록은 늘 통하고, 좁은 안내만 본 기록은 에이전트가 도구를 쓰게 되면 통하지 않아 다시 물어요. */
export const askNoticeSeen = (saved, agentId, assist) => saved === askNoticeKey(agentId) || (!assist && saved === askNoticeKey(agentId, false));

// 카드 글은 읽을 때 옮겨요(모듈을 불러올 때 t 를 부르지 않음).
const ACCENT_IDS = ['blue', 'indigo', 'violet', 'purple', 'pink', 'rose', 'red', 'orange', 'brown', 'mustard', 'olive', 'green', 'teal', 'sky', 'mono'];
export const ACCENT_LABEL = Object.defineProperties({}, Object.fromEntries(ACCENT_IDS.map((id) => [id, { enumerable: true, get: () => t(`ai.card.accent.${id}`) }])));

const KEYWORDS_PER_PROPOSAL = 5;
const isObject = (v) => v && typeof v === 'object' && !Array.isArray(v);
// 키 순서와 상관없이 같은 값인지 보는 글자 표현
const stable = (v) => JSON.stringify(v, (_, x) => (isObject(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x));

// 설정 한 덩어리를 바꾸는 일: patchOf(prefs, args) → { 키: 새 값 }
async function applyPatch(patchOf, args, ctx) {
  const prefs = await ctx.getPrefs();
  const patch = patchOf(prefs, args);
  const before = {};
  for (const k of Object.keys(patch)) before[k] = prefs[k];
  const next = await ctx.setPrefs(patch);
  const applied = {};
  for (const k of Object.keys(patch)) applied[k] = next && k in next ? next[k] : patch[k];
  return { before, applied };
}

// 적용 때의 값 그대로일 때만 되돌려요. 그사이 바뀌었으면 건드리지 않아요.
async function undoPatch(record, ctx) {
  const prefs = await ctx.getPrefs();
  const same = Object.keys(record.applied).every((k) => stable(prefs[k]) === stable(record.applied[k]));
  if (!same) return 'changed';
  await ctx.setPrefs(record.before);
  return 'undone';
}

// 낱말 알림에 더할 수 있는지: 있던 낱말(대소문자만 다른 것은 같은 낱말)에 없는 새 낱말까지 세어 한도를 넘으면 안내 글, 괜찮으면 ''.
// 일부만 넣고 "바꿨어요"라고 하지 않게, 넘치면 카드 전체를 거절해요.
function keywordsProblem(prefs, words) {
  const before = keywordList(prefs?.notifyKeywords);
  const fresh = words.filter((w) => !before.some((b) => b.toLowerCase() === w.toLowerCase()));
  if (before.length + fresh.length <= KEYWORD_MAX) return '';
  const room = Math.max(0, KEYWORD_MAX - before.length);
  return t('ai.card.keywordsFull', { max: KEYWORD_MAX, now: before.length, room });
}

const onOff = (args) => (isObject(args) && typeof args.on === 'boolean' ? { on: args.on } : null);

export const APP_ACTIONS = [
  {
    id: 'notify.keywords.add', mode: 'D', area: 'notify', feature: { area: '5', name: '낱말 알림' }, // hangul-ok: 기능 표(test/fixtures/featureTable) 대조용 이름, 화면에 보이지 않음
    about: '낱말 알림에 낱말을 더해요', // hangul-ok: AI-facing(list_actions 결과), 화면에 보이지 않음
    clean(args) {
      if (!isObject(args) || !Array.isArray(args.words)) return null;
      const words = [];
      for (const w of args.words) {
        if (typeof w !== 'string') return null;
        const k = w.replace(/[\u0000-\u001f]/g, ' ').trim();
        if (!k) continue;
        if (k.length > KEYWORD_LEN) return null;
        if (!words.some((o) => o.toLowerCase() === k.toLowerCase())) words.push(k);
      }
      return words.length >= 1 && words.length <= KEYWORDS_PER_PROPOSAL ? { words } : null;
    },
    summary: (args) => t('ai.card.keywordsAdd', { words: args.words }),
    problem: (args, prefs) => keywordsProblem(prefs, args.words),
    run: (args, ctx) => applyPatch((prefs) => {
      const problem = keywordsProblem(prefs, args.words);
      if (problem) throw new Error(problem);
      return { notifyKeywords: keywordList([...keywordList(prefs.notifyKeywords), ...args.words]) };
    }, args, ctx),
    undo: undoPatch,
  },
  {
    id: 'notify.dnd', mode: 'D', area: 'notify', feature: { area: '5', name: '방해 금지' }, // hangul-ok: 기능 표(test/fixtures/featureTable) 대조용 이름, 화면에 보이지 않음
    about: '방해 금지를 켜거나 꺼요', // hangul-ok: AI-facing(list_actions 결과), 화면에 보이지 않음
    clean: onOff,
    summary: (args) => t(args.on ? 'ai.card.dndOn' : 'ai.card.dndOff'),
    run: (args, ctx) => applyPatch((_, a) => ({ dnd: a.on }), args, ctx),
    undo: undoPatch,
  },
  {
    id: 'notify.enabled', mode: 'D', area: 'notify', feature: { area: '5', name: '알림 켜기·끄기' }, // hangul-ok: 기능 표(test/fixtures/featureTable) 대조용 이름, 화면에 보이지 않음
    about: '이 Mac의 알림을 켜거나 꺼요', // hangul-ok: AI-facing(list_actions 결과), 화면에 보이지 않음
    clean: onOff,
    summary: (args) => t(args.on ? 'ai.card.notifyOn' : 'ai.card.notifyOff'),
    run: (args, ctx) => applyPatch((_, a) => ({ notifications: a.on }), args, ctx),
    undo: undoPatch,
  },
  {
    id: 'appearance.mode', mode: 'D', area: 'appearance', account: true, feature: { area: '7', name: '밝게·어둡게 바꾸기' }, // hangul-ok: 기능 표(test/fixtures/featureTable) 대조용 이름, 화면에 보이지 않음
    about: '화면 밝기를 바꿔요', // hangul-ok: AI-facing(list_actions 결과), 화면에 보이지 않음
    clean: (args) => (isObject(args) && THEME_MODES.includes(args.mode) ? { mode: args.mode } : null),
    summary: (args) => t(args.mode === 'dark' ? 'ai.card.modeDark' : args.mode === 'light' ? 'ai.card.modeLight' : 'ai.card.modeSystem'),
    run: (args, ctx) => applyPatch((prefs, a) => ({ theme: { ...cleanTheme(prefs.theme), mode: a.mode } }), args, ctx),
    undo: undoPatch,
  },
  {
    id: 'appearance.accent', mode: 'D', area: 'appearance', account: true, feature: { area: '7', name: '강조색 바꾸기' }, // hangul-ok: 기능 표(test/fixtures/featureTable) 대조용 이름, 화면에 보이지 않음
    about: '강조색을 바꿔요', // hangul-ok: AI-facing(list_actions 결과), 화면에 보이지 않음
    clean: (args) => (isObject(args) && THEME_ACCENTS.includes(args.accent) && args.accent !== 'custom' ? { accent: args.accent } : null),
    summary: (args) => t('ai.card.accentTo', { color: ACCENT_LABEL[args.accent] }),
    run: (args, ctx) => applyPatch((prefs, a) => ({ theme: { ...cleanTheme(prefs.theme), accent: a.accent } }), args, ctx),
    undo: undoPatch,
  },
];

export const actionById = (id) => APP_ACTIONS.find((a) => a.id === id) || null;

const changed = () => new Error(t('ai.card.changed'));
/**
 * 카드(D·C) 실행: 카드에 적힌 값 그대로만, 다시 정리해 같을 때만 실행해요. ctx = { getPrefs, setPrefs }(setPrefs 는 저장에 실패하면 던져요).
 * Mac 화면의 카드(src/lib/askCards.js)와 폰의 원격 카드(main.mjs remoteAsk.card)가 이 함수 하나를 써요.
 * account: 계정 설정(서버에 맞추는 theme)을 바꾸는 일이라 폰은 자기 계정 설정 길로, 그 밖의 일(이 Mac 의 알림 설정)은 Mac 이 바꿔요.
 */
export async function applyCard(card, ctx) {
  const clean = cleanProposal(card?.action, card?.args);
  if (!clean || JSON.stringify(clean.args) !== JSON.stringify(card.args)) throw changed();
  return actionById(card.action).run(clean.args, ctx);
}

/** [되돌리기]. 적용 뒤에 그 설정이 바뀌었으면 건드리지 않고 'changed'. */
export async function undoCard(card, record, ctx) {
  const action = actionById(card?.action);
  if (!action) throw changed();
  return action.undo(record, ctx);
}

/** 제안 하나를 카드 모양으로 정리해요. 모르는 일이거나 값이 틀리면 null. */
export function cleanProposal(id, args, known = {}) {
  const a = actionById(id);
  if (!a) return null;
  const clean = a.clean(args, known);
  return clean ? { kind: a.mode, action: a.id, args: clean, summary: a.summary(clean) } : null;
}

/**
 * 정리한 제안(cleanProposal 의 args)을 지금 설정으로는 실행할 수 없는지 미리 봐요. 실행할 수 없으면 안내 글, 괜찮거나 모르면 ''.
 * 카드를 올리기 전에 이 Mac 의 설정으로만 확인해요. 실행할 때도 같은 확인을 다시 해요.
 */
export function proposalProblem(id, args, prefs) {
  const a = actionById(id);
  return a?.problem && isObject(prefs) ? a.problem(args, prefs) : '';
}

export const actionList = (area = null) => APP_ACTIONS.filter((a) => !area || a.area === area).map(({ id, mode, area: ar, about }) => ({ id, mode, area: ar, about }));

// ── 화면 열기(B 방식): 사용자가 누르면 앱이 그 화면을 열기만 해요. 설정은 바꾸지 않아요. ──
// 차례와 이름은 Settings.jsx 의 왼쪽 메뉴 그대로예요. need 는 그 탭이 보이는 조건이에요.
export const SETTINGS_TABS = [
  { id: 'account', get label() { return t('settings.nav.account'); }, need: null, feature: { area: '17', name: '설정 › 계정 탭 열기' } }, // hangul-ok: 기능 표(test/fixtures/featureTable) 대조용 이름, 화면에 보이지 않음
  { id: 'notify', get label() { return t('settings.nav.notify'); }, need: null, feature: { area: '17', name: '설정 › 알림 탭 열기' } }, // hangul-ok: 기능 표(test/fixtures/featureTable) 대조용 이름, 화면에 보이지 않음
  { id: 'appearance', get label() { return t('settings.nav.appearance'); }, need: null, feature: { area: '17', name: '설정 › 화면 탭 열기' } }, // hangul-ok: 기능 표(test/fixtures/featureTable) 대조용 이름, 화면에 보이지 않음
  { id: 'language', get label() { return t('settings.nav.language'); }, need: null, feature: { area: '17', name: '설정 › 언어 탭 열기' } }, // hangul-ok: 기능 표(test/fixtures/featureTable) 대조용 이름, 화면에 보이지 않음
  { id: 'bot', get label() { return t('settings.nav.bot'); }, need: null, feature: { area: '17', name: '설정 › 봇 탭 열기' } }, // hangul-ok: 기능 표(test/fixtures/featureTable) 대조용 이름, 화면에 보이지 않음
  { id: 'rules', get label() { return t('settings.nav.rules'); }, need: null, feature: { area: '17', name: '설정 › 작업 공간 탭 열기' } }, // hangul-ok: 기능 표(test/fixtures/featureTable) 대조용 이름, 화면에 보이지 않음
  { id: 'ai', get label() { return t('settings.nav.ai'); }, need: null, feature: { area: '17', name: '설정 › 에이전트 연결 탭 열기' } }, // hangul-ok: 기능 표(test/fixtures/featureTable) 대조용 이름, 화면에 보이지 않음
  { id: 'services', get label() { return t('settings.nav.services'); }, need: 'connectors', feature: { area: '17', name: '설정 › 연결한 서비스 탭 열기' } }, // hangul-ok: 기능 표(test/fixtures/featureTable) 대조용 이름, 화면에 보이지 않음
  { id: 'org', get label() { return t('settings.nav.org'); }, need: 'org', feature: { area: '17', name: '설정 › 회사 탭 열기' } }, // hangul-ok: 기능 표(test/fixtures/featureTable) 대조용 이름, 화면에 보이지 않음
  { id: 'users', get label() { return t('settings.nav.users'); }, need: 'admin', feature: { area: '17', name: '설정 › 사용자 관리 탭 열기(관리자)' } }, // hangul-ok: 기능 표(test/fixtures/featureTable) 대조용 이름, 화면에 보이지 않음
  { id: 'feedback', get label() { return t('settings.nav.feedback'); }, need: 'admin', feature: { area: '17', name: '설정 › 개선 요청 탭(관리자)' } }, // hangul-ok: 기능 표(test/fixtures/featureTable) 대조용 이름, 화면에 보이지 않음
  { id: 'moderation', get label() { return t('settings.nav.moderation'); }, need: 'adminReports', feature: { area: '17', name: '설정 › 신고 관리(관리자)' } }, // hangul-ok: 기능 표(test/fixtures/featureTable) 대조용 이름, 화면에 보이지 않음
  { id: 'server', get label() { return t('settings.nav.server'); }, need: 'admin', feature: { area: '17', name: '서버 감사 기록·서버 상태' } }, // hangul-ok: 기능 표(test/fixtures/featureTable) 대조용 이름, 화면에 보이지 않음
  { id: 'consent', get label() { return t('settings.nav.consent'); }, need: null, feature: { area: '17', name: '설정 › 에이전트에 보내는 자료 탭 열기' } }, // hangul-ok: 기능 표(test/fixtures/featureTable) 대조용 이름, 화면에 보이지 않음
  { id: 'blocked', get label() { return t('settings.nav.blocked'); }, need: 'blocks', feature: { area: '17', name: '설정 › 차단한 사용자' } }, // hangul-ok: 기능 표(test/fixtures/featureTable) 대조용 이름, 화면에 보이지 않음
  { id: 'reports', get label() { return t('settings.nav.reports'); }, need: 'reports', feature: { area: '17', name: '설정 › 내 신고' } }, // hangul-ok: 기능 표(test/fixtures/featureTable) 대조용 이름, 화면에 보이지 않음
  { id: 'about', get label() { return t('settings.nav.about'); }, need: null, feature: { area: '17', name: '설정 › 앱 정보 탭 열기' } }, // hangul-ok: 기능 표(test/fixtures/featureTable) 대조용 이름, 화면에 보이지 않음
];

export const SCREENS = [
  { id: 'home', menu: 'home', need: null, get summary() { return t('ai.card.screen.home'); }, feature: { area: '7', name: '홈 열기' } }, // hangul-ok: 기능 표(test/fixtures/featureTable) 대조용 이름, 화면에 보이지 않음
  { id: 'svcBots', menu: 'svcBots', need: null, get summary() { return t('ai.card.screen.svcBots'); }, feature: { area: '7', name: '서비스 봇 화면 열기' } }, // hangul-ok: 기능 표(test/fixtures/featureTable) 대조용 이름, 화면에 보이지 않음
  { id: 'help', menu: 'help', need: null, get summary() { return t('ai.card.screen.help'); }, feature: { area: '7', name: '바로 가기와 사용법' } }, // hangul-ok: 기능 표(test/fixtures/featureTable) 대조용 이름, 화면에 보이지 않음
  { id: 'replaySetup', menu: 'replaySetup', need: null, get summary() { return t('ai.card.screen.replaySetup'); }, feature: { area: '18', name: '처음 설정 다시 보기' } }, // hangul-ok: 기능 표(test/fixtures/featureTable) 대조용 이름, 화면에 보이지 않음
  { id: 'newRoom', menu: 'newRoom', need: null, get summary() { return t('ai.card.screen.newRoom'); }, feature: { area: '1', name: '새 채널 만들기' } }, // hangul-ok: 기능 표(test/fixtures/featureTable) 대조용 이름, 화면에 보이지 않음
  { id: 'newDm', menu: 'newDm', need: null, get summary() { return t('ai.card.screen.newDm'); }, feature: { area: '2', name: '새 다이렉트 메시지 열기' } }, // hangul-ok: 기능 표(test/fixtures/featureTable) 대조용 이름, 화면에 보이지 않음
  { id: 'newTask', menu: 'newTask', need: null, get summary() { return t('ai.card.screen.newTask'); }, feature: { area: '9', name: '새 작업 시작' } }, // hangul-ok: 기능 표(test/fixtures/featureTable) 대조용 이름, 화면에 보이지 않음
  ...SETTINGS_TABS.map((tab) => ({ id: `settings.${tab.id}`, tab: tab.id, need: tab.need, get summary() { return t('ai.card.screenSettings', { label: tab.label }); }, feature: tab.feature })),
];

/** 그 탭·화면을 이 사용자가 열 수 있는지. */
export function screenAllowed(need, user) {
  switch (need) {
    case 'admin': return user?.isAdmin === true;
    case 'adminReports': return user?.isAdmin === true && user?.moderationReports === true;
    case 'blocks': return user?.userBlocks === true;
    case 'connectors': return user?.features?.svcBotConnectors === true;
    case 'reports': return user?.moderationReports === true;
    default: return true; // null, 'org'(회사 정보가 있는지는 settingsTabFor 가 봐요)
  }
}

/** 화면 열기 제안 하나를 카드 모양으로 정리해요. 1단계는 미리 채우기를 받지 않고 버려요. */
export function cleanScreen(id, _prefill, user) {
  const s = SCREENS.find((x) => x.id === id);
  if (!s || !screenAllowed(s.need, user)) return null;
  return { kind: 'B', action: s.id, args: {}, summary: s.summary };
}

/** 설정 창을 열 탭. 모르는 탭·열 수 없는 탭은 계정, 회사는 회사 정보가 있을 때만. */
export function settingsTabFor(tab, { user, hasOrg = false } = {}) {
  const t = SETTINGS_TABS.find((x) => x.id === tab);
  if (!t || !screenAllowed(t.need, user)) return 'account';
  if (t.need === 'org' && !hasOrg) return 'account';
  return t.id;
}
