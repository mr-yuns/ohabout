// 앱 안 사용 안내. 상단 막대(⌘K)의 "AI에게 묻기"가 앱 사용법·활용 질문에 답할 때 근거로 읽는 글이에요(electron/askRun.mjs 의 pickGuide).
// 화면 없이 글만 있는 순수 모듈이고, 사용자에게 그대로 보여 줘도 되는 쉬운 해요체로 씁니다. 시험: test/appGuide.test.mjs
//
// 항목: { id, title, keys, body, examples, open? }
//   · id       고정 이름. 바꾸지 않아요(다국어가 끝나면 언어별 그림·영상을 이 이름에 붙여요).
//   · keys     질문에서 찾을 낱말(사용자가 쓸 말 위주)
//   · body     설명(150~700자). 메뉴는 "설정 › 봇"처럼 실제 이름으로 적어요.
//   · examples 이렇게 써 보세요(1~3줄). AI가 답할 때 알맞은 예시를 함께 들어 줘요.
//   · open     그 기능이 있는 설정 탭(GUIDE_TABS). 묻기 창의 "참고한 곳"을 누르면 이 화면이 열려요.
// 기능이 바뀌면 이 글도 함께 고쳐요(docs/features.md 가 개발자용 원본이에요).
// 글은 언어별 원문 표(core/appGuideText.mjs)에 있고, 보는 사람의 언어로 골라 읽어요(appGuide).

import { getLocale } from './i18n/index.mjs';
import { GUIDE_TEXT } from './appGuideText.mjs';

export const GUIDE_OVERVIEW_ID = 'overview';
/** open 에 쓸 수 있는 설정 탭(src/dialogs/Settings.jsx 의 tabs id) */
export const GUIDE_TABS = Object.freeze(['account', 'connections', 'notify', 'appearance', 'bot', 'rules', 'ai', 'org', 'about']);

/** 사용 안내 줄을 눌러 열 설정 탭. 회사 탭은 회사 정보가 보일 때만(없거나 아직 못 읽었으면 빈 화면이 되니까), 모르는 탭이면 계정 탭이에요. */
export const guideSettingsTab = (open, { hasOrg = false } = {}) => (open === 'org' && !hasOrg) || !GUIDE_TABS.includes(open) ? 'account' : open;

const freeze = (x) => Object.freeze({ ...x, examples: Object.freeze([...x.examples]) });
const tables = new Map();
/** 그 언어의 사용 안내(없는 언어는 영어, 영어도 없으면 한국어). 항목 id·차례·open 은 언어마다 같아요. */
export function appGuide(locale = getLocale()) {
  const code = Object.hasOwn(GUIDE_TEXT, locale) ? locale : Object.hasOwn(GUIDE_TEXT, 'en') ? 'en' : 'ko';
  if (!tables.has(code)) tables.set(code, Object.freeze(GUIDE_TEXT[code].map(freeze)));
  return tables.get(code);
}

/** 한국어 원문 표(항목 이름·차례·글 길이를 시험이 이 표로 봐요). 묻기는 appGuide() 로 보는 사람의 언어를 읽어요. */
export const APP_GUIDE = appGuide('ko');

/** 이름으로 항목 찾기 */
export const guideById = (id, locale = getLocale()) => appGuide(locale).find((x) => x.id === id);
