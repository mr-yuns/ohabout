// 앱 일 카탈로그: 물어보기 창의 AI가 제안할 수 있는 일(D 방식)의 목록과 실행·되돌리기.
// 순수 모듈이에요(Electron·Node 내장 없음). 설정 읽기·쓰기는 ctx 로 받아요.
// 아무 일도 사용자가 [적용]을 누르기 전에는 실행되지 않아요(실행은 호출하는 쪽 몫).
import { cleanTheme, THEME_ACCENTS, THEME_MODES, keywordList, KEYWORD_MAX, KEYWORD_LEN } from './settings.mjs';

// AI가 절대 건드리면 안 되는 보안·공유 설정 키(X 방식). 어떤 일도 이 키를 쓰지 않아요.
export const X_PREF_KEYS = ['reviewBeforeShare', 'investigateWithMySettings', 'aiAutoAnswer', 'flowAutoJoin', 'remoteAi', 'remoteApprovals', 'limits', 'usageWarnAt', 'askAiNoticed'];

export const ACCENT_LABEL = { blue: '파랑', indigo: '남색', violet: '보라', pink: '분홍', red: '빨강', orange: '주황', green: '초록', teal: '청록', mono: '무채색' };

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

const onOff = (args) => (isObject(args) && typeof args.on === 'boolean' ? { on: args.on } : null);

export const APP_ACTIONS = [
  {
    id: 'notify.keywords.add', mode: 'D', area: 'notify', feature: { area: '5', name: '낱말 알림' },
    about: '낱말 알림에 낱말을 더해요',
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
    summary: (args) => `${args.words.map((w) => `‘${w}’`).join('·')}가 들어간 메시지가 오면 알려요`,
    run: (args, ctx) => applyPatch((prefs) => {
      const before = keywordList(prefs.notifyKeywords);
      if (before.length >= KEYWORD_MAX) throw new Error(`낱말 알림은 ${KEYWORD_MAX}개까지예요. 설정 › 알림에서 지운 뒤 다시 해 주세요.`);
      return { notifyKeywords: keywordList([...before, ...args.words]) };
    }, args, ctx),
    undo: undoPatch,
  },
  {
    id: 'notify.dnd', mode: 'D', area: 'notify', feature: { area: '5', name: '방해 금지' },
    about: '방해 금지를 켜거나 꺼요',
    clean: onOff,
    summary: (args) => (args.on ? '방해 금지를 켜요. 알림 대신 Dock 숫자만 보여요' : '방해 금지를 꺼요'),
    run: (args, ctx) => applyPatch((_, a) => ({ dnd: a.on }), args, ctx),
    undo: undoPatch,
  },
  {
    id: 'notify.enabled', mode: 'D', area: 'notify', feature: { area: '5', name: '알림 켜기·끄기' },
    about: '이 Mac의 알림을 켜거나 꺼요',
    clean: onOff,
    summary: (args) => (args.on ? '이 Mac의 알림을 켜요' : '이 Mac의 알림을 모두 꺼요'),
    run: (args, ctx) => applyPatch((_, a) => ({ notifications: a.on }), args, ctx),
    undo: undoPatch,
  },
  {
    id: 'appearance.mode', mode: 'D', area: 'appearance', feature: { area: '7', name: '밝게·어둡게 바꾸기' },
    about: '화면 밝기를 바꿔요',
    clean: (args) => (isObject(args) && THEME_MODES.includes(args.mode) ? { mode: args.mode } : null),
    summary: (args) => (args.mode === 'dark' ? '화면을 어둡게 바꿔요' : args.mode === 'light' ? '화면을 밝게 바꿔요' : '화면 밝기를 Mac 설정에 맞춰요'),
    run: (args, ctx) => applyPatch((prefs, a) => ({ theme: { ...cleanTheme(prefs.theme), mode: a.mode } }), args, ctx),
    undo: undoPatch,
  },
  {
    id: 'appearance.accent', mode: 'D', area: 'appearance', feature: { area: '7', name: '강조색 바꾸기' },
    about: '강조색을 바꿔요',
    clean: (args) => (isObject(args) && THEME_ACCENTS.includes(args.accent) && args.accent !== 'custom' ? { accent: args.accent } : null),
    summary: (args) => `강조색을 ‘${ACCENT_LABEL[args.accent]}’ 색으로 바꿔요`,
    run: (args, ctx) => applyPatch((prefs, a) => ({ theme: { ...cleanTheme(prefs.theme), accent: a.accent } }), args, ctx),
    undo: undoPatch,
  },
];

export const actionById = (id) => APP_ACTIONS.find((a) => a.id === id) || null;

/** 제안 하나를 카드 모양으로 정리해요. 모르는 일이거나 값이 틀리면 null. */
export function cleanProposal(id, args, known = {}) {
  const a = actionById(id);
  if (!a) return null;
  const clean = a.clean(args, known);
  return clean ? { kind: a.mode, action: a.id, args: clean, summary: a.summary(clean) } : null;
}

export const actionList = (area = null) => APP_ACTIONS.filter((a) => !area || a.area === area).map(({ id, mode, area: ar, about }) => ({ id, mode, area: ar, about }));
