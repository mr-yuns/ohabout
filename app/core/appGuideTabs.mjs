// 사용 안내 항목(appGuide.mjs)의 open 으로 여는 설정 탭. 화면(App.jsx)은 이것만 써요: 안내 글(appGuideText.mjs, 언어마다 긴 글)은 답을 만드는 메인만 읽고,
// 처음 받는 화면 묶음에 딸려 오지 않게 따로 뒀어요.

/** open 에 쓸 수 있는 설정 탭(src/dialogs/Settings.jsx 의 tabs id) */
export const GUIDE_TABS = Object.freeze(['account', 'notify', 'appearance', 'bot', 'rules', 'ai', 'org', 'about']);

/** 사용 안내 줄을 눌러 열 설정 탭. 회사 탭은 회사 정보가 보일 때만(없거나 아직 못 읽었으면 빈 화면이 되니까), 모르는 탭이면 계정 탭이에요. */
export const guideSettingsTab = (open, { hasOrg = false } = {}) => (open === 'org' && !hasOrg) || !GUIDE_TABS.includes(open) ? 'account' : open;
